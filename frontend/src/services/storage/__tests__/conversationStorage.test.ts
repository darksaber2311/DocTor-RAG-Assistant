import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CitationRecord } from '../../../types/api';
import {
  DB_NAME,
  DB_SCHEMA_VERSION,
  STORE_NAMES,
} from '../../../types/storage';
import {
  appendConversationMessage,
  createConversation,
  deleteConversation,
  getConversationById,
  getMessagesByConversationId,
  listConversations,
} from '../conversationStorage';
import { openWorkspaceDb, resetDbConnection } from '../indexedDb';
import {
  getChunksByDocumentId,
  getWorkspaceMetadata,
  listDocuments,
} from '../workspaceStorage';

const SAMPLE_CITATION: CitationRecord = {
  source_number: 1,
  document_id: 'doc_sec_1111',
  filename: 'security.pdf',
  chunk_id: 'doc_sec_1111_chunk_0000_abcd',
  chunk_index: 0,
  page_start: 2,
  page_end: 2,
  pages: [2],
  distance: 0.19,
  text: 'Customer documents are encrypted using AES-256.',
};

let originalIndexedDb: IDBFactory;

describe('Phase 5 IndexedDB v2 migration & conversationStorage', () => {
  beforeEach(async () => {
    originalIndexedDb = globalThis.indexedDB;
    await resetDbConnection();
    globalThis.indexedDB = new IDBFactory();
  });

  afterEach(async () => {
    await resetDbConnection();
    globalThis.indexedDB = originalIndexedDb;
  });

  it('migrates an existing v1 database to v2 without losing documents, chunks, or workspace metadata', async () => {
    // Manually seed a v1 IndexedDB database matching Phase 3/4 schema.
    await new Promise<void>((resolve, reject) => {
      const req = globalThis.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const docs = db.createObjectStore('documents', { keyPath: 'documentId' });
        docs.createIndex('by_uploaded_at', 'uploadedAt', { unique: false });
        const chunks = db.createObjectStore('chunks', { keyPath: 'id' });
        chunks.createIndex('by_document_id', 'documentId', { unique: false });
        db.createObjectStore('workspace', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['documents', 'chunks', 'workspace'], 'readwrite');
        tx.objectStore('workspace').put({
          key: 'default',
          workspaceId: 'ws_legacy_v1',
          schemaVersion: 1,
          workspaceHash: 'legacyhash123456',
          documentCount: 1,
          totalChunkCount: 1,
          totalSizeBytes: 512,
          embeddingModel: 'BAAI/bge-small-en-v1.5',
          embeddingDimension: 384,
          embeddingEncoding: 'base64_f16',
          createdAt: '2026-12-27T01:00:00.000Z',
          updatedAt: '2026-12-27T01:00:00.000Z',
        });
        tx.objectStore('documents').put({
          documentId: 'doc_sec_1111',
          workspaceId: 'ws_legacy_v1',
          filename: 'security.pdf',
          fileType: 'pdf',
          fileSizeBytes: 512,
          uploadedAt: '2026-12-27T01:00:00.000Z',
          updatedAt: '2026-12-27T01:00:00.000Z',
          status: 'ready',
          contentHash: 'abcd',
          chunkCount: 1,
          avgChunkChars: 47,
          embeddingModel: 'BAAI/bge-small-en-v1.5',
          embeddingDimension: 384,
          embeddingEncoding: 'base64_f16',
          extraction: {
            raw_char_count: 50,
            cleaned_char_count: 47,
            word_count: 7,
            total_pages: 2,
            pages_with_text: 2,
            empty_pages: [],
            encoding_used: null,
            warnings: [],
          },
          originalFile: null,
        });
        tx.objectStore('chunks').put({
          id: 'doc_sec_1111_chunk_0000_abcd',
          documentId: 'doc_sec_1111',
          chunkIndex: 0,
          text: 'Customer documents are encrypted using AES-256.',
          embedding_b64: 'b64vec==',
          encoding: 'base64_f16',
          pageStart: 2,
          pageEnd: 2,
          pages: [2],
          metadata: {
            document_id: 'doc_sec_1111',
            chunk_id: 'doc_sec_1111_chunk_0000_abcd',
            filename: 'security.pdf',
            file_type: 'pdf',
            chunk_index: 0,
            char_count: 47,
          },
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    // Open with app helper -> upgrades cleanly to v2.
    const db = await openWorkspaceDb();
    expect(db.version).toBe(DB_SCHEMA_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual([
      STORE_NAMES.chunks,
      STORE_NAMES.conversations,
      STORE_NAMES.documents,
      STORE_NAMES.messages,
      STORE_NAMES.workspace,
    ]);

    // All v1 data survived untouched.
    const meta = await getWorkspaceMetadata();
    expect(meta?.workspaceId).toBe('ws_legacy_v1');
    expect(meta?.workspaceHash).toBe('legacyhash123456');
    const docs = await listDocuments();
    expect(docs.map((d) => d.filename)).toEqual(['security.pdf']);
    const chunks = await getChunksByDocumentId('doc_sec_1111');
    expect(chunks).toHaveLength(1);
    expect(chunks[0].embedding_b64).toBe('b64vec==');
  });

  it('creates conversations, orders messages, persists citations, and survives reload', async () => {
    const conv = await createConversation({ workspaceId: 'ws_123' });
    expect(conv.title).toBe('New conversation');

    await appendConversationMessage({
      conversationId: conv.id,
      role: 'user',
      content: 'How are customer documents encrypted?',
    });
    await appendConversationMessage({
      conversationId: conv.id,
      role: 'assistant',
      content: 'Customer documents are encrypted using AES-256 [Source 1].',
      citations: [SAMPLE_CITATION],
      insufficientContext: false,
      modelName: 'gemini-3.8-flash',
      cacheHit: true,
      totalEndpointMs: 420,
    });

    // Simulate browser refresh.
    await resetDbConnection();

    const list = await listConversations();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('How are customer documents encrypted?');
    expect(list[0].messageCount).toBe(2);

    const msgs = await getMessagesByConversationId(conv.id);
    expect(msgs.map((m) => m.order)).toEqual([0, 1]);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[1].citations).toHaveLength(1);
    expect(msgs[1].citations[0].filename).toBe('security.pdf');
    expect(msgs[1].citations[0].page_start).toBe(2);
    expect(msgs[1].modelName).toBe('gemini-3.8-flash');
  });

  it('deletes a single conversation and its messages without affecting others', async () => {
    const c1 = await createConversation({ workspaceId: 'ws_123' });
    const c2 = await createConversation({ workspaceId: 'ws_123' });

    await appendConversationMessage({ conversationId: c1.id, role: 'user', content: 'Q1' });
    await appendConversationMessage({ conversationId: c1.id, role: 'assistant', content: 'A1' });
    await appendConversationMessage({ conversationId: c2.id, role: 'user', content: 'Q2' });

    const remaining = await deleteConversation(c1.id);
    expect(remaining.map((c) => c.id)).toEqual([c2.id]);
    expect(await getConversationById(c1.id)).toBeNull();
    expect(await getMessagesByConversationId(c1.id)).toEqual([]);
    expect(await getMessagesByConversationId(c2.id)).toHaveLength(1);
  });
});
