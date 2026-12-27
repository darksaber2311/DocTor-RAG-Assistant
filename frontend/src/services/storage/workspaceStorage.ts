import type {
  EmbeddingEncoding,
  IngestResponse,
} from '../../types/api';
import {
  DB_SCHEMA_VERSION,
  INDEX_NAMES,
  STORE_NAMES,
  StorageError,
  WORKSPACE_META_KEY,
  type RetrieveProbePayload,
  type RetrieveSyncPayload,
  type StoredChunk,
  type StoredDocument,
  type WorkspaceMetadata,
  type WorkspaceSnapshot,
  type WorkspaceSyncDataset,
} from '../../types/storage';
import {
  classifyDomStorageError,
  openWorkspaceDb,
  requestToPromise,
  transactionDone,
} from './indexedDb';
import { computeWorkspaceHash, toRetrieveChunkRecord } from './workspaceHash';

const DEFAULT_ENCODING: EmbeddingEncoding = 'base64_f16';
const DEFAULT_TOP_K = 5;

export const MAX_DOCUMENTS_PER_WORKSPACE = 25;
export const MAX_WORKSPACE_TOTAL_CHUNKS = 1000;
export const MAX_WORKSPACE_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MiB local safety cap

/**
 * Simple in-module mutex so sequential mutations compute workspace counts and
 * SHA-256 hashes from a consistent snapshot before opening their write tx.
 */
let mutationQueue: Promise<void> = Promise.resolve();

function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = mutationQueue.then(operation, operation);
  mutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function generateWorkspaceId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `ws_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `ws_${hex}`;
}

function createInitialWorkspaceMetadata(nowIso: string): WorkspaceMetadata {
  return {
    key: WORKSPACE_META_KEY,
    workspaceId: generateWorkspaceId(),
    schemaVersion: DB_SCHEMA_VERSION,
    workspaceHash: null,
    documentCount: 0,
    totalChunkCount: 0,
    totalSizeBytes: 0,
    embeddingModel: null,
    embeddingDimension: null,
    embeddingEncoding: DEFAULT_ENCODING,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function sortDocumentsNewestFirst(docs: StoredDocument[]): StoredDocument[] {
  return [...docs].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

function sortChunksDeterministically(chunks: StoredChunk[]): StoredChunk[] {
  return [...chunks].sort((a, b) => {
    const docCmp = a.documentId.localeCompare(b.documentId);
    if (docCmp !== 0) return docCmp;
    return a.chunkIndex - b.chunkIndex;
  });
}

function toStoredChunks(
  response: IngestResponse,
): StoredChunk[] {
  const encoding = response.embedding_encoding;
  return response.chunks.map((chunk) => {
    if (encoding === 'json_float') {
      if (!Array.isArray(chunk.embedding) || chunk.embedding.length === 0) {
        throw new StorageError(
          'invalid_data',
          `Chunk '${chunk.id}' is missing its float embedding array.`,
        );
      }
    } else if (typeof chunk.embedding_b64 !== 'string' || !chunk.embedding_b64) {
      throw new StorageError(
        'invalid_data',
        `Chunk '${chunk.id}' is missing its compact base64 embedding payload.`,
      );
    }

    const stored: StoredChunk = {
      id: chunk.id,
      documentId: response.document.document_id,
      chunkIndex:
        typeof chunk.metadata.chunk_index === 'number'
          ? chunk.metadata.chunk_index
          : 0,
      text: chunk.text,
      encoding,
      pageStart:
        typeof chunk.metadata.page_start === 'number'
          ? chunk.metadata.page_start
          : null,
      pageEnd:
        typeof chunk.metadata.page_end === 'number'
          ? chunk.metadata.page_end
          : null,
      pages: Array.isArray(chunk.metadata.pages)
        ? chunk.metadata.pages.filter((p): p is number => typeof p === 'number')
        : [],
      metadata: chunk.metadata,
    };

    if (encoding === 'json_float') {
      stored.embedding = chunk.embedding;
    } else {
      stored.embedding_b64 = chunk.embedding_b64;
    }

    return stored;
  });
}

async function readAllDocumentsAndChunks(
  db: IDBDatabase,
): Promise<{
  metadata: WorkspaceMetadata | undefined;
  documents: StoredDocument[];
  chunks: StoredChunk[];
}> {
  const tx = db.transaction(
    [STORE_NAMES.workspace, STORE_NAMES.documents, STORE_NAMES.chunks],
    'readonly',
  );
  const metaPromise = requestToPromise(
    tx.objectStore(STORE_NAMES.workspace).get(WORKSPACE_META_KEY),
  ) as Promise<WorkspaceMetadata | undefined>;
  const docsPromise = requestToPromise(
    tx.objectStore(STORE_NAMES.documents).getAll(),
  ) as Promise<StoredDocument[]>;
  const chunksPromise = requestToPromise(
    tx.objectStore(STORE_NAMES.chunks).getAll(),
  ) as Promise<StoredChunk[]>;

  const [metadata, documents, chunks] = await Promise.all([
    metaPromise,
    docsPromise,
    chunksPromise,
    transactionDone(tx),
  ]);

  if (
    metadata !== undefined &&
    (typeof metadata.workspaceId !== 'string' || !metadata.workspaceId)
  ) {
    throw new StorageError(
      'corrupted',
      'Stored workspace metadata is missing a valid workspace ID.',
    );
  }

  return { metadata, documents, chunks };
}

/** Delete all chunks referencing `documentId` via the `by_document_id` index. */
function deleteChunksForDocumentInTx(
  chunkStore: IDBObjectStore,
  documentId: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const index = chunkStore.index(INDEX_NAMES.chunksByDocumentId);
    const range = IDBKeyRange.only(documentId);
    const req = index.openCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      } else {
        resolve();
      }
    };
    req.onerror = () =>
      reject(
        classifyDomStorageError(
          req.error,
          `Failed to delete chunks for document '${documentId}'.`,
        ),
      );
  });
}

function buildUpdatedWorkspaceMetadata(
  existing: WorkspaceMetadata,
  remainingDocs: StoredDocument[],
  workspaceHash: string | null,
  nowIso: string,
): WorkspaceMetadata {
  const documentCount = remainingDocs.length;
  const totalChunkCount = remainingDocs.reduce((sum, doc) => sum + doc.chunkCount, 0);
  const totalSizeBytes = remainingDocs.reduce((sum, doc) => sum + doc.fileSizeBytes, 0);
  const latestDoc = sortDocumentsNewestFirst(remainingDocs)[0];

  return {
    ...existing,
    schemaVersion: DB_SCHEMA_VERSION,
    workspaceHash,
    documentCount,
    totalChunkCount,
    totalSizeBytes,
    embeddingModel: latestDoc?.embeddingModel ?? null,
    embeddingDimension: latestDoc?.embeddingDimension ?? null,
    embeddingEncoding: latestDoc?.embeddingEncoding ?? existing.embeddingEncoding,
    updatedAt: nowIso,
  };
}

/**
 * Initialize IndexedDB, ensure a stable workspace metadata record exists,
 * and restore all previously saved documents (newest first).
 */
export async function initializeWorkspace(): Promise<WorkspaceSnapshot> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const { metadata, documents, chunks } = await readAllDocumentsAndChunks(db);
    const nowIso = new Date().toISOString();

    if (metadata) {
      // Reconcile metadata counts if missing/out-of-sync without discarding user data.
      const totalChunkCount = documents.reduce((sum, d) => sum + d.chunkCount, 0);
      const totalSizeBytes = documents.reduce((sum, d) => sum + d.fileSizeBytes, 0);
      const needsSync =
        metadata.documentCount !== documents.length ||
        metadata.totalChunkCount !== totalChunkCount ||
        metadata.totalSizeBytes !== totalSizeBytes ||
        (chunks.length === 0 && metadata.workspaceHash !== null);

      if (!needsSync) {
        return {
          metadata,
          documents: sortDocumentsNewestFirst(documents),
        };
      }

      const workspaceHash = await computeWorkspaceHash(
        sortChunksDeterministically(chunks).map(toRetrieveChunkRecord),
      );
      const reconciled = buildUpdatedWorkspaceMetadata(
        metadata,
        documents,
        workspaceHash,
        nowIso,
      );
      const tx = db.transaction([STORE_NAMES.workspace], 'readwrite');
      tx.objectStore(STORE_NAMES.workspace).put(reconciled);
      await transactionDone(tx);
      return {
        metadata: reconciled,
        documents: sortDocumentsNewestFirst(documents),
      };
    }

    const created = createInitialWorkspaceMetadata(nowIso);
    const tx = db.transaction([STORE_NAMES.workspace], 'readwrite');
    tx.objectStore(STORE_NAMES.workspace).put(created);
    await transactionDone(tx);

    return {
      metadata: created,
      documents: sortDocumentsNewestFirst(documents),
    };
  });
}

/** Read current workspace metadata without modifying storage. */
export async function getWorkspaceMetadata(): Promise<WorkspaceMetadata | null> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.workspace], 'readonly');
  const record = (await requestToPromise(
    tx.objectStore(STORE_NAMES.workspace).get(WORKSPACE_META_KEY),
  )) as WorkspaceMetadata | undefined;
  await transactionDone(tx);
  return record ?? null;
}

/**
 * Persist a server-issued anonymous workspace ID and signed capability token
 * while keeping all existing documents, chunks, and workspaceHash intact.
 */
export async function saveWorkspaceSession(
  workspaceId: string,
  workspaceToken: string,
  workspaceTokenExpiresAt: number,
): Promise<WorkspaceMetadata> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const { metadata: existingMeta, documents } = await readAllDocumentsAndChunks(db);
    const nowIso = new Date().toISOString();
    const base = existingMeta ?? createInitialWorkspaceMetadata(nowIso);
    const updated: WorkspaceMetadata = {
      ...base,
      workspaceId,
      workspaceToken,
      workspaceTokenExpiresAt,
      updatedAt: nowIso,
    };

    const tx = db.transaction([STORE_NAMES.workspace, STORE_NAMES.documents], 'readwrite');
    tx.objectStore(STORE_NAMES.workspace).put(updated);
    // Keep stored document records' workspaceId aligned with the renewed capability token.
    const docStore = tx.objectStore(STORE_NAMES.documents);
    for (const doc of documents) {
      if (doc.workspaceId !== workspaceId) {
        docStore.put({ ...doc, workspaceId });
      }
    }
    await transactionDone(tx);
    return updated;
  });
}

/** List all saved documents ordered newest first. */
export async function listDocuments(): Promise<StoredDocument[]> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.documents], 'readonly');
  const docs = (await requestToPromise(
    tx.objectStore(STORE_NAMES.documents).getAll(),
  )) as StoredDocument[];
  await transactionDone(tx);
  return sortDocumentsNewestFirst(docs);
}

/** Fetch a single saved document record by ID. */
export async function getDocumentById(
  documentId: string,
): Promise<StoredDocument | null> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.documents], 'readonly');
  const doc = (await requestToPromise(
    tx.objectStore(STORE_NAMES.documents).get(documentId),
  )) as StoredDocument | undefined;
  await transactionDone(tx);
  return doc ?? null;
}

/** Fetch all chunks belonging to a specific document, sorted by `chunkIndex`. */
export async function getChunksByDocumentId(
  documentId: string,
): Promise<StoredChunk[]> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.chunks], 'readonly');
  const index = tx.objectStore(STORE_NAMES.chunks).index(INDEX_NAMES.chunksByDocumentId);
  const chunks = (await requestToPromise(
    index.getAll(IDBKeyRange.only(documentId)),
  )) as StoredChunk[];
  await transactionDone(tx);
  return chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
}

/** Fetch all chunks across the entire workspace ordered deterministically. */
export async function getAllChunks(): Promise<StoredChunk[]> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.chunks], 'readonly');
  const chunks = (await requestToPromise(
    tx.objectStore(STORE_NAMES.chunks).getAll(),
  )) as StoredChunk[];
  await transactionDone(tx);
  return sortChunksDeterministically(chunks);
}

/**
 * Atomically persist an `/api/ingest` response (document metadata, optional
 * original File/Blob, compact chunks/embeddings, and updated workspace metadata).
 *
 * Re-uploading an identical document replaces its prior chunks inside the same
 * readwrite transaction so no orphaned chunks are ever left behind.
 */
export async function saveIngestedDocument(
  response: IngestResponse,
  originalFile: Blob | null = null,
): Promise<{
  document: StoredDocument;
  metadata: WorkspaceMetadata;
  documents: StoredDocument[];
}> {
  if (!response.document?.document_id) {
    throw new StorageError(
      'invalid_data',
      'Ingestion response is missing a valid document ID.',
    );
  }
  if (!Array.isArray(response.chunks) || response.chunks.length === 0) {
    throw new StorageError(
      'invalid_data',
      'Ingestion response contains no chunks to store.',
    );
  }

  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const storedChunks = toStoredChunks(response);
    const nowIso = new Date().toISOString();

    const { metadata: existingMeta, documents: existingDocs, chunks: existingChunks } =
      await readAllDocumentsAndChunks(db);

    const baseMeta = existingMeta ?? createInitialWorkspaceMetadata(nowIso);
    const documentId = response.document.document_id;

    const storedDoc: StoredDocument = {
      documentId,
      workspaceId: baseMeta.workspaceId,
      filename: response.document.filename,
      fileType: response.document.file_type,
      fileSizeBytes: response.document.file_size_bytes,
      uploadedAt: nowIso,
      updatedAt: nowIso,
      status: 'ready',
      contentHash: response.document.content_hash,
      chunkCount: response.chunk_count,
      avgChunkChars: response.avg_chunk_chars,
      embeddingModel: response.embedding_model,
      embeddingDimension: response.embedding_dimension,
      embeddingEncoding: response.embedding_encoding,
      extraction: response.extraction,
      originalFile,
    };

    const nextDocs = [
      ...existingDocs.filter((doc) => doc.documentId !== documentId),
      storedDoc,
    ];
    const nextChunks = sortChunksDeterministically([
      ...existingChunks.filter((chunk) => chunk.documentId !== documentId),
      ...storedChunks,
    ]);
    const nextTotalBytes = nextDocs.reduce((sum, d) => sum + d.fileSizeBytes, 0);

    if (nextDocs.length > MAX_DOCUMENTS_PER_WORKSPACE) {
      throw new StorageError(
        'quota',
        `Workspace limit reached (max ${MAX_DOCUMENTS_PER_WORKSPACE} documents). Delete a document before uploading another.`,
      );
    }
    if (nextChunks.length > MAX_WORKSPACE_TOTAL_CHUNKS) {
      throw new StorageError(
        'quota',
        `Workspace limit reached (max ${MAX_WORKSPACE_TOTAL_CHUNKS} indexed chunks). Delete unused documents and try again.`,
      );
    }
    if (nextTotalBytes > MAX_WORKSPACE_TOTAL_BYTES) {
      throw new StorageError(
        'quota',
        'Workspace storage limit reached (max 20 MB total documents). Delete unused documents and try again.',
      );
    }

    // Compute SHA-256 outside the IndexedDB transaction so IDB cannot auto-commit on await.
    const nextWorkspaceHash = await computeWorkspaceHash(
      nextChunks.map(toRetrieveChunkRecord),
    );
    const nextMeta = buildUpdatedWorkspaceMetadata(
      baseMeta,
      nextDocs,
      nextWorkspaceHash,
      nowIso,
    );

    const tx = db.transaction(
      [STORE_NAMES.documents, STORE_NAMES.chunks, STORE_NAMES.workspace],
      'readwrite',
    );
    const donePromise = transactionDone(tx);
    try {
      const docStore = tx.objectStore(STORE_NAMES.documents);
      const chunkStore = tx.objectStore(STORE_NAMES.chunks);
      const workspaceStore = tx.objectStore(STORE_NAMES.workspace);

      await deleteChunksForDocumentInTx(chunkStore, documentId);
      docStore.put(storedDoc);
      for (const chunk of storedChunks) {
        chunkStore.put(chunk);
      }
      workspaceStore.put(nextMeta);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore if transaction already aborted/finished.
      }
      await donePromise.catch(() => undefined);
      throw classifyDomStorageError(
        err,
        'Failed to save document to browser storage.',
      );
    }

    await donePromise;

    return {
      document: storedDoc,
      metadata: nextMeta,
      documents: sortDocumentsNewestFirst(nextDocs),
    };
  });
}

/**
 * Atomically delete a document and all of its associated chunks, then update
 * workspace metadata (counts, size, and workspaceHash).
 * Other documents and their chunks are guaranteed to remain untouched.
 */
export async function deleteDocument(
  documentId: string,
): Promise<WorkspaceSnapshot> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const nowIso = new Date().toISOString();

    const { metadata: existingMeta, documents: existingDocs, chunks: existingChunks } =
      await readAllDocumentsAndChunks(db);

    const baseMeta = existingMeta ?? createInitialWorkspaceMetadata(nowIso);
    const nextDocs = existingDocs.filter((doc) => doc.documentId !== documentId);
    const nextChunks = sortChunksDeterministically(
      existingChunks.filter((chunk) => chunk.documentId !== documentId),
    );

    const nextWorkspaceHash = await computeWorkspaceHash(
      nextChunks.map(toRetrieveChunkRecord),
    );
    const nextMeta = buildUpdatedWorkspaceMetadata(
      baseMeta,
      nextDocs,
      nextWorkspaceHash,
      nowIso,
    );

    const tx = db.transaction(
      [STORE_NAMES.documents, STORE_NAMES.chunks, STORE_NAMES.workspace],
      'readwrite',
    );
    const donePromise = transactionDone(tx);
    try {
      const docStore = tx.objectStore(STORE_NAMES.documents);
      const chunkStore = tx.objectStore(STORE_NAMES.chunks);
      const workspaceStore = tx.objectStore(STORE_NAMES.workspace);

      docStore.delete(documentId);
      await deleteChunksForDocumentInTx(chunkStore, documentId);
      workspaceStore.put(nextMeta);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore if transaction already aborted/finished.
      }
      await donePromise.catch(() => undefined);
      throw classifyDomStorageError(
        err,
        'Failed to delete document from browser storage.',
      );
    }

    await donePromise;

    return {
      metadata: nextMeta,
      documents: sortDocumentsNewestFirst(nextDocs),
    };
  });
}

/**
 * Retrieve the full compact workspace dataset ready to synchronize with
 * FastAPI POST /api/retrieve (e.g., after an HTTP 409 WORKSPACE_CACHE_MISS).
 */
export async function getWorkspaceSyncDataset(): Promise<WorkspaceSyncDataset> {
  const db = await openWorkspaceDb();
  const { metadata: existingMeta, documents, chunks } =
    await readAllDocumentsAndChunks(db);

  if (!existingMeta) {
    throw new StorageError(
      'corrupted',
      'Workspace metadata is missing. Please reload to reinitialize storage.',
    );
  }

  const orderedChunks = sortChunksDeterministically(chunks);
  const records = orderedChunks.map(toRetrieveChunkRecord);
  const workspaceHash =
    existingMeta.workspaceHash ?? (await computeWorkspaceHash(records));

  // Derive the payload encoding from stored chunks (defaults to metadata encoding).
  const encoding = orderedChunks[0]?.encoding ?? existingMeta.embeddingEncoding;
  const hasMixedEncoding = orderedChunks.some((chunk) => chunk.encoding !== encoding);
  if (hasMixedEncoding) {
    throw new StorageError(
      'invalid_data',
      'Stored documents use mixed embedding encodings and cannot be synced in a single /api/retrieve payload.',
    );
  }

  return {
    workspaceId: existingMeta.workspaceId,
    workspaceHash,
    embeddingEncoding: encoding,
    documentCount: documents.length,
    chunkCount: records.length,
    chunks: records,
  };
}

/**
 * Build a lightweight warm-cache probe payload for POST /api/retrieve (no chunks).
 */
export async function buildRetrieveProbePayload(
  question: string,
  topK: number = DEFAULT_TOP_K,
): Promise<RetrieveProbePayload | null> {
  const metadata = await getWorkspaceMetadata();
  if (!metadata || !metadata.workspaceHash || metadata.totalChunkCount === 0) {
    return null;
  }

  return {
    workspace_id: metadata.workspaceId,
    workspace_hash: metadata.workspaceHash,
    embedding_encoding: metadata.embeddingEncoding,
    question,
    top_k: topK,
  };
}

/**
 * Build a full synchronization payload including compact stored chunks for
 * retrying POST /api/retrieve after HTTP 409 WORKSPACE_CACHE_MISS.
 */
export async function buildRetrieveSyncPayload(
  question: string,
  topK: number = DEFAULT_TOP_K,
): Promise<RetrieveSyncPayload | null> {
  const dataset = await getWorkspaceSyncDataset();
  if (!dataset.workspaceHash || dataset.chunks.length === 0) {
    return null;
  }

  return {
    workspace_id: dataset.workspaceId,
    workspace_hash: dataset.workspaceHash,
    embedding_encoding: dataset.embeddingEncoding,
    chunks: dataset.chunks,
    question,
    top_k: topK,
  };
}
