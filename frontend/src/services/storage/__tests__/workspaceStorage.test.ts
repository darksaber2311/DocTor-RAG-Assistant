import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IngestResponse } from '../../../types/api';
import {
  DB_NAME,
  DB_SCHEMA_VERSION,
  INDEX_NAMES,
  STORE_NAMES,
  StorageError,
} from '../../../types/storage';
import {
  openWorkspaceDb,
  resetDbConnection,
} from '../indexedDb';
import {
  buildRetrieveProbePayload,
  buildRetrieveSyncPayload,
  deleteDocument,
  getAllChunks,
  getChunksByDocumentId,
  getDocumentById,
  getWorkspaceMetadata,
  getWorkspaceSyncDataset,
  initializeWorkspace,
  listDocuments,
  saveIngestedDocument,
} from '../workspaceStorage';
import { computeWorkspaceHash } from '../workspaceHash';

function makeIngestResponse(overrides: {
  documentId: string;
  filename: string;
  fileType?: 'pdf' | 'docx' | 'txt';
  fileSizeBytes?: number;
  contentHash?: string;
  chunkCount?: number;
  encoding?: 'base64_f16' | 'base64_f32' | 'json_float';
  pages?: number[];
  warnings?: string[];
}): IngestResponse {
  const {
    documentId,
    filename,
    fileType = 'pdf',
    fileSizeBytes = 2048,
    contentHash = 'abc123def4567890',
    chunkCount = 2,
    encoding = 'base64_f16',
    pages = [1, 2],
    warnings = [],
  } = overrides;

  const chunks = Array.from({ length: chunkCount }, (_, idx) => {
    const chunkId = `${documentId}_chunk_${String(idx).padStart(4, '0')}_hash${idx}`;
    const pageNum = pages[idx] ?? pages[pages.length - 1] ?? 1;
    const base = {
      id: chunkId,
      text: `Chunk ${idx} content for ${filename}.`,
      metadata: {
        document_id: documentId,
        chunk_id: chunkId,
        filename,
        file_type: fileType,
        chunk_index: idx,
        char_count: 30 + idx,
        ...(fileType === 'pdf'
          ? { page_start: pageNum, page_end: pageNum, pages: [pageNum] }
          : {}),
      },
    };
    return encoding === 'json_float'
      ? { ...base, embedding: [0.1, 0.2, 0.3] }
      : { ...base, embedding_b64: `b64vec_${documentId}_${idx}==` };
  });

  return {
    document: {
      document_id: documentId,
      filename,
      file_type: fileType,
      file_size_bytes: fileSizeBytes,
      content_hash: contentHash,
    },
    extraction: {
      raw_char_count: chunkCount * 40,
      cleaned_char_count: chunkCount * 35,
      word_count: chunkCount * 6,
      total_pages: fileType === 'pdf' ? pages.length : null,
      pages_with_text: fileType === 'pdf' ? pages.length : null,
      empty_pages: [],
      encoding_used: fileType === 'txt' ? 'utf-8-sig' : null,
      warnings,
    },
    chunk_count: chunkCount,
    avg_chunk_chars: 30.5,
    embedding_model: 'BAAI/bge-small-en-v1.5',
    embedding_dimension: 384,
    embedding_encoding: encoding,
    model_initialized_this_request: false,
    load_source: 'cache_offline',
    persisted: false,
    chunks,
    timings_ms: { total_endpoint_ms: 42 },
    memory_mb: { rss_mb: 250, peak_mb: 260 },
  };
}

let originalIndexedDb: IDBFactory;

describe('Phase 3 IndexedDB workspace storage', () => {
  beforeEach(async () => {
    originalIndexedDb = globalThis.indexedDB;
    await resetDbConnection();
    globalThis.indexedDB = new IDBFactory();
  });

  afterEach(async () => {
    await resetDbConnection();
    globalThis.indexedDB = originalIndexedDb;
  });

  it('initializes database schema, object stores, indexes, and empty workspace metadata', async () => {
    const snapshot = await initializeWorkspace();
    expect(snapshot.metadata.schemaVersion).toBe(DB_SCHEMA_VERSION);
    expect(snapshot.metadata.workspaceId).toMatch(/^ws_[a-z0-9]+$/);
    expect(snapshot.metadata.documentCount).toBe(0);
    expect(snapshot.metadata.totalChunkCount).toBe(0);
    expect(snapshot.metadata.totalSizeBytes).toBe(0);
    expect(snapshot.metadata.workspaceHash).toBeNull();
    expect(snapshot.documents).toEqual([]);

    const db = await openWorkspaceDb();
    expect(db.name).toBe(DB_NAME);
    expect(db.version).toBe(DB_SCHEMA_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual([
      STORE_NAMES.chunks,
      STORE_NAMES.conversations,
      STORE_NAMES.documents,
      STORE_NAMES.messages,
      STORE_NAMES.workspace,
    ]);

    const tx = db.transaction([STORE_NAMES.documents, STORE_NAMES.chunks], 'readonly');
    const docStore = tx.objectStore(STORE_NAMES.documents);
    const chunkStore = tx.objectStore(STORE_NAMES.chunks);
    expect(docStore.indexNames.contains(INDEX_NAMES.documentsByUploadedAt)).toBe(true);
    expect(docStore.indexNames.contains(INDEX_NAMES.documentsByFilename)).toBe(true);
    expect(docStore.indexNames.contains(INDEX_NAMES.documentsByFileType)).toBe(true);
    expect(chunkStore.indexNames.contains(INDEX_NAMES.chunksByDocumentId)).toBe(true);
    expect(chunkStore.indexNames.contains(INDEX_NAMES.chunksByDocumentChunkIndex)).toBe(true);

    // Empty workspace returns null sync payloads.
    expect(await buildRetrieveProbePayload('test?')).toBeNull();
    expect(await buildRetrieveSyncPayload('test?')).toBeNull();
  });

  it('saves a document, Blob, and compact base64_f16 chunks without expanding floats', async () => {
    await initializeWorkspace();
    const ingest = makeIngestResponse({
      documentId: 'doc_1111111111111111',
      filename: 'policy.pdf',
      fileSizeBytes: 4096,
      chunkCount: 3,
      pages: [1, 2, 3],
      warnings: ['1 of 4 page(s) contained no extractable text.'],
    });
    const blob = new Blob(['synthetic pdf bytes'], { type: 'application/pdf' });

    const saved = await saveIngestedDocument(ingest, blob);
    expect(saved.document.documentId).toBe('doc_1111111111111111');
    expect(saved.document.status).toBe('ready');
    expect(saved.document.chunkCount).toBe(3);
    expect(saved.document.extraction.warnings).toHaveLength(1);
    expect(saved.document.originalFile).toBeInstanceOf(Blob);
    expect(saved.metadata.documentCount).toBe(1);
    expect(saved.metadata.totalChunkCount).toBe(3);
    expect(saved.metadata.totalSizeBytes).toBe(4096);
    expect(saved.metadata.workspaceHash).toMatch(/^[0-9a-f]{16}$/);

    const chunks = await getChunksByDocumentId('doc_1111111111111111');
    expect(chunks).toHaveLength(3);
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1, 2]);
    expect(chunks[0].embedding_b64).toBe('b64vec_doc_1111111111111111_0==');
    expect(chunks[0].embedding).toBeUndefined();
    expect(chunks[1].pageStart).toBe(2);
    expect(chunks[1].pages).toEqual([2]);
  });

  it('restores workspace metadata, documents, and chunks across simulated app restart', async () => {
    const initial = await initializeWorkspace();
    const originalWorkspaceId = initial.metadata.workspaceId;

    const ingest = makeIngestResponse({
      documentId: 'doc_aaaa1111bbbb2222',
      filename: 'handbook.docx',
      fileType: 'docx',
      fileSizeBytes: 1200,
      chunkCount: 2,
    });
    const saved = await saveIngestedDocument(ingest, new Blob(['docx']));

    // Simulate full browser close/refresh by closing handle and re-initializing.
    await resetDbConnection();
    const restored = await initializeWorkspace();

    expect(restored.metadata.workspaceId).toBe(originalWorkspaceId);
    expect(restored.metadata.workspaceHash).toBe(saved.metadata.workspaceHash);
    expect(restored.metadata.documentCount).toBe(1);
    expect(restored.metadata.totalChunkCount).toBe(2);
    expect(restored.documents).toHaveLength(1);
    expect(restored.documents[0].filename).toBe('handbook.docx');

    const storedDoc = await getDocumentById('doc_aaaa1111bbbb2222');
    expect(storedDoc?.originalFile?.size).toBe(4);
    expect(await getChunksByDocumentId('doc_aaaa1111bbbb2222')).toHaveLength(2);
  });

  it('deletes a document and its chunks atomically without affecting other documents', async () => {
    await initializeWorkspace();
    const docA = makeIngestResponse({
      documentId: 'doc_aaaaaaaaaaaaaaaa',
      filename: 'alpha.pdf',
      fileSizeBytes: 1000,
      chunkCount: 3,
      pages: [1, 2, 3],
    });
    const docB = makeIngestResponse({
      documentId: 'doc_bbbbbbbbbbbbbbbb',
      filename: 'beta.txt',
      fileType: 'txt',
      fileSizeBytes: 500,
      chunkCount: 2,
    });

    await saveIngestedDocument(docA);
    const afterB = await saveIngestedDocument(docB);
    expect(afterB.metadata.documentCount).toBe(2);
    expect(afterB.metadata.totalChunkCount).toBe(5);
    expect(afterB.metadata.totalSizeBytes).toBe(1500);

    const hashWithBoth = afterB.metadata.workspaceHash;
    const afterDelete = await deleteDocument('doc_aaaaaaaaaaaaaaaa');

    expect(afterDelete.metadata.documentCount).toBe(1);
    expect(afterDelete.metadata.totalChunkCount).toBe(2);
    expect(afterDelete.metadata.totalSizeBytes).toBe(500);
    expect(afterDelete.metadata.workspaceHash).not.toBe(hashWithBoth);
    expect(afterDelete.documents.map((d) => d.documentId)).toEqual(['doc_bbbbbbbbbbbbbbbb']);

    // Deleted document and all its chunks are gone; beta remains intact.
    expect(await getDocumentById('doc_aaaaaaaaaaaaaaaa')).toBeNull();
    expect(await getChunksByDocumentId('doc_aaaaaaaaaaaaaaaa')).toEqual([]);
    const remainingChunks = await getChunksByDocumentId('doc_bbbbbbbbbbbbbbbb');
    expect(remainingChunks).toHaveLength(2);
    expect((await getAllChunks()).map((c) => c.documentId)).toEqual([
      'doc_bbbbbbbbbbbbbbbb',
      'doc_bbbbbbbbbbbbbbbb',
    ]);

    // Deleting the final document resets workspaceHash to null.
    const emptyAgain = await deleteDocument('doc_bbbbbbbbbbbbbbbb');
    expect(emptyAgain.metadata.documentCount).toBe(0);
    expect(emptyAgain.metadata.totalChunkCount).toBe(0);
    expect(emptyAgain.metadata.workspaceHash).toBeNull();
  });

  it('replaces chunks cleanly when re-uploading an identical document ID', async () => {
    await initializeWorkspace();
    const v1 = makeIngestResponse({
      documentId: 'doc_same0000same0000',
      filename: 'guide.pdf',
      chunkCount: 3,
    });
    const v2 = makeIngestResponse({
      documentId: 'doc_same0000same0000',
      filename: 'guide.pdf',
      chunkCount: 2,
    });

    await saveIngestedDocument(v1);
    const savedV2 = await saveIngestedDocument(v2);

    expect(savedV2.metadata.documentCount).toBe(1);
    expect(savedV2.metadata.totalChunkCount).toBe(2);
    expect(await getChunksByDocumentId('doc_same0000same0000')).toHaveLength(2);
    expect(await listDocuments()).toHaveLength(1);
  });

  it('builds probe and full sync payloads matching backend /api/retrieve contract', async () => {
    await initializeWorkspace();
    const doc = makeIngestResponse({
      documentId: 'doc_sync1111sync2222',
      filename: 'security.pdf',
      chunkCount: 2,
    });
    const saved = await saveIngestedDocument(doc);

    const dataset = await getWorkspaceSyncDataset();
    expect(dataset.workspaceId).toBe(saved.metadata.workspaceId);
    expect(dataset.workspaceHash).toBe(saved.metadata.workspaceHash);
    expect(dataset.embeddingEncoding).toBe('base64_f16');
    expect(dataset.documentCount).toBe(1);
    expect(dataset.chunkCount).toBe(2);
    expect(dataset.chunks[0]).toMatchObject({
      id: 'doc_sync1111sync2222_chunk_0000_hash0',
      embedding_b64: 'b64vec_doc_sync1111sync2222_0==',
    });
    expect(dataset.chunks[0].embedding).toBeUndefined();

    const probe = await buildRetrieveProbePayload('What auth is required?', 3);
    expect(probe).toEqual({
      workspace_id: saved.metadata.workspaceId,
      workspace_hash: saved.metadata.workspaceHash,
      embedding_encoding: 'base64_f16',
      question: 'What auth is required?',
      top_k: 3,
    });

    const sync = await buildRetrieveSyncPayload('What auth is required?', 3);
    expect(sync).toEqual({
      ...probe,
      chunks: dataset.chunks,
    });

    // Hash is deterministic regardless of input chunk order.
    const h1 = await computeWorkspaceHash(dataset.chunks);
    const h2 = await computeWorkspaceHash([...dataset.chunks].reverse());
    expect(h1).toBe(h2);
    expect(h1).toBe(saved.metadata.workspaceHash);
  });

  it('rejects invalid ingestion payloads and leaves storage unmodified', async () => {
    await initializeWorkspace();
    const invalid = makeIngestResponse({
      documentId: 'doc_bad00000bad00000',
      filename: 'broken.txt',
      fileType: 'txt',
      chunkCount: 1,
    });
    invalid.chunks[0].embedding_b64 = undefined;

    await expect(saveIngestedDocument(invalid)).rejects.toThrow(StorageError);
    expect(await listDocuments()).toEqual([]);
    expect((await getWorkspaceMetadata())?.documentCount).toBe(0);
  });

  it('rolls back atomically when a write transaction fails with QuotaExceededError', async () => {
    await initializeWorkspace();
    const db = await openWorkspaceDb();
    const originalTx = db.transaction.bind(db);

    // Force QuotaExceededError inside the write transaction on chunk put.
    db.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = originalTx(storeNames, mode);
      if (mode === 'readwrite') {
        const origObjectStore = tx.objectStore.bind(tx);
        tx.objectStore = ((name: string) => {
          const store = origObjectStore(name);
          if (name === STORE_NAMES.chunks) {
            store.put = () => {
              const quotaErr = new Error('Quota exceeded');
              quotaErr.name = 'QuotaExceededError';
              throw quotaErr;
            };
          }
          return store;
        }) as typeof tx.objectStore;
      }
      return tx;
    }) as typeof db.transaction;

    const doc = makeIngestResponse({
      documentId: 'doc_quota000quota000',
      filename: 'big.pdf',
      chunkCount: 2,
    });

    await expect(saveIngestedDocument(doc)).rejects.toMatchObject({
      name: 'StorageError',
      kind: 'quota',
    });

    // Restore original transaction method and verify nothing was partially written.
    db.transaction = originalTx;
    expect(await listDocuments()).toEqual([]);
    expect(await getAllChunks()).toEqual([]);
    expect((await getWorkspaceMetadata())?.documentCount).toBe(0);
    expect((await getWorkspaceMetadata())?.workspaceHash).toBeNull();
  });

  it('throws a clear StorageError when IndexedDB is unavailable', async () => {
    await resetDbConnection();
    // @ts-expect-error simulating missing browser IndexedDB
    globalThis.indexedDB = undefined;

    await expect(initializeWorkspace()).rejects.toMatchObject({
      name: 'StorageError',
      kind: 'unavailable',
    });
  });
});
