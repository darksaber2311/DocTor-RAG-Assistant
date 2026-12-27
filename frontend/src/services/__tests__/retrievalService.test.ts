import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IngestResponse, RetrieveResponse } from '../../types/api';
import { ApiClientError } from '../../types/api';
import { resetDbConnection } from '../storage/indexedDb';
import {
  deleteDocument,
  initializeWorkspace,
  saveIngestedDocument,
  saveWorkspaceSession,
} from '../storage/workspaceStorage';
import { retrieveRelevantChunks } from '../retrievalService';

function makeIngest(
  docId: string,
  filename: string,
  chunkTexts: string[],
  pages?: number[],
): IngestResponse {
  const chunks = chunkTexts.map((text, idx) => {
    const id = `${docId}_chunk_${String(idx).padStart(4, '0')}_abcd${idx}`;
    const pageNum = pages?.[idx] ?? 1;
    return {
      id,
      text,
      embedding_b64: `b64_${docId}_${idx}==`,
      metadata: {
        document_id: docId,
        chunk_id: id,
        filename,
        file_type: filename.endsWith('.pdf') ? 'pdf' : 'txt',
        chunk_index: idx,
        char_count: text.length,
        ...(filename.endsWith('.pdf')
          ? { page_start: pageNum, page_end: pageNum, pages: [pageNum] }
          : {}),
      },
    };
  });

  return {
    document: {
      document_id: docId,
      filename,
      file_type: filename.endsWith('.pdf') ? 'pdf' : 'txt',
      file_size_bytes: 1024,
      content_hash: `hash_${docId.slice(4, 12)}`,
    },
    extraction: {
      raw_char_count: 100,
      cleaned_char_count: 90,
      word_count: 15,
      total_pages: filename.endsWith('.pdf') ? 2 : null,
      pages_with_text: filename.endsWith('.pdf') ? 2 : null,
      empty_pages: [],
      encoding_used: filename.endsWith('.txt') ? 'utf-8-sig' : null,
      warnings: [],
    },
    chunk_count: chunks.length,
    avg_chunk_chars: 40,
    embedding_model: 'BAAI/bge-small-en-v1.5',
    embedding_dimension: 384,
    embedding_encoding: 'base64_f16',
    model_initialized_this_request: false,
    load_source: 'cache_offline',
    persisted: false,
    chunks,
    timings_ms: { total_endpoint_ms: 25 },
    memory_mb: { rss_mb: 220, peak_mb: 240 },
  };
}

function makeRetrieveResponse(
  body: Record<string, unknown>,
  overrides: Partial<RetrieveResponse> = {},
): RetrieveResponse {
  return {
    model_name: 'BAAI/bge-small-en-v1.5',
    collection_name: 'poc_ephemeral_collection',
    workspace_id: (body.workspace_id as string) ?? null,
    workspace_hash: (body.workspace_hash as string) ?? null,
    workspace_cache_hit: true,
    lifecycle_action: 'cache_hit',
    embedding_encoding: 'base64_f16',
    chunk_count: Array.isArray(body.chunks) ? body.chunks.length : 1,
    embedding_dimension: 384,
    document_embeddings_regenerated: false,
    model_initialized_this_request: false,
    model_load_count: 1,
    load_source: 'cache_offline',
    results: [
      {
        id: 'doc_1111111111111111_chunk_0000_abcd0',
        text: 'FIDO2 passkeys are required for production SSH.',
        metadata: {
          document_id: 'doc_1111111111111111',
          chunk_id: 'doc_1111111111111111_chunk_0000_abcd0',
          filename: 'security.pdf',
          file_type: 'pdf',
          chunk_index: 0,
          char_count: 47,
          page_start: 2,
          page_end: 2,
          pages: [2],
        },
        distance: 0.2145,
      },
    ],
    timings_ms: { total_endpoint_ms: 14.5 },
    memory_mb: { rss_mb: 310, peak_mb: 315 },
    ...overrides,
  };
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let originalIndexedDb: IDBFactory;
let originalFetch: typeof globalThis.fetch;

describe('Phase 4 retrievalService', () => {
  beforeEach(async () => {
    originalIndexedDb = globalThis.indexedDB;
    originalFetch = globalThis.fetch;
    await resetDbConnection();
    globalThis.indexedDB = new IDBFactory();
    await initializeWorkspace();
    await saveWorkspaceSession('ws_ret_test', 'tok_ret_valid.sig', Math.floor(Date.now() / 1000) + 3600);
  });

  afterEach(async () => {
    await resetDbConnection();
    globalThis.indexedDB = originalIndexedDb;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('rejects empty or whitespace-only queries without calling the backend', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    await expect(retrieveRelevantChunks('   ')).rejects.toThrow(
      'Please enter a search question.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns empty_workspace without calling the backend when no documents exist', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const outcome = await retrieveRelevantChunks('What is the PTO policy?');
    expect(outcome.status).toBe('empty_workspace');
    expect(outcome.results).toEqual([]);
    expect(outcome.cacheHit).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('performs warm-cache probe retrieval without sending chunks', async () => {
    const saved = await saveIngestedDocument(
      makeIngest('doc_1111111111111111', 'security.pdf', ['FIDO2 passkeys required.'], [2]),
    );

    const fetchSpy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.chunks).toBeUndefined();
      expect(body.workspace_id).toBe(saved.metadata.workspaceId);
      expect(body.workspace_hash).toBe(saved.metadata.workspaceHash);
      expect(body.embedding_encoding).toBe('base64_f16');
      expect(body.question).toBe('How do I SSH into prod?');
      expect(body.top_k).toBe(5);
      return jsonResponse(200, makeRetrieveResponse(body));
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const outcome = await retrieveRelevantChunks('How do I SSH into prod?');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe('ok');
    expect(outcome.cacheHit).toBe(true);
    expect(outcome.recoveredFromCacheMiss).toBe(false);
    expect(outcome.results[0].metadata.filename).toBe('security.pdf');
    expect(outcome.results[0].metadata.page_start).toBe(2);
    expect(outcome.totalEndpointMs).toBe(14.5);
  });

  it('recovers from HTTP 409 WORKSPACE_CACHE_MISS by resending compact chunks from IndexedDB', async () => {
    const saved = await saveIngestedDocument(
      makeIngest('doc_2222222222222222', 'policy.pdf', ['PTO carryover is 5 days.'], [1]),
    );

    const requests: Array<Record<string, unknown>> = [];
    const fetchSpy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push(body);

      if (requests.length === 1) {
        return jsonResponse(409, {
          code: 'WORKSPACE_CACHE_MISS',
          message: 'Workspace not cached.',
          workspace_id: body.workspace_id,
          workspace_hash: body.workspace_hash,
        });
      }

      return jsonResponse(
        200,
        makeRetrieveResponse(body, {
          workspace_cache_hit: false,
          lifecycle_action: 'atomic_swap',
          chunk_count: 1,
        }),
      );
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const outcome = await retrieveRelevantChunks('What is the PTO carryover?', { topK: 3 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(requests[0].chunks).toBeUndefined();
    expect(requests[1].chunks).toHaveLength(1);
    const sentChunk = (requests[1].chunks as Array<Record<string, unknown>>)[0];
    expect(sentChunk.embedding_b64).toBe('b64_doc_2222222222222222_0==');
    expect(sentChunk.embedding).toBeUndefined();
    expect(requests[1].workspace_id).toBe(saved.metadata.workspaceId);
    expect(requests[1].workspace_hash).toBe(saved.metadata.workspaceHash);
    expect(requests[1].top_k).toBe(3);

    expect(outcome.status).toBe('ok');
    expect(outcome.recoveredFromCacheMiss).toBe(true);
    expect(outcome.cacheHit).toBe(false);
    expect(outcome.lifecycleAction).toBe('atomic_swap');
  });

  it('does NOT retry on HTTP 409 when code is not WORKSPACE_CACHE_MISS', async () => {
    await saveIngestedDocument(
      makeIngest('doc_3333333333333333', 'notes.txt', ['Some note.']),
    );

    const fetchSpy = vi.fn(async () =>
      jsonResponse(409, { code: 'OTHER_CONFLICT', detail: 'Concurrent write conflict.' }),
    );
    globalThis.fetch = fetchSpy as typeof fetch;

    await expect(retrieveRelevantChunks('test query')).rejects.toMatchObject({
      name: 'ApiClientError',
      kind: 'http',
      statusCode: 409,
      message: 'Concurrent write conflict.',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('fails cleanly if a second 409 WORKSPACE_CACHE_MISS occurs after full sync', async () => {
    await saveIngestedDocument(
      makeIngest('doc_4444444444444444', 'notes.txt', ['Some note.']),
    );

    const fetchSpy = vi.fn(async () =>
      jsonResponse(409, { code: 'WORKSPACE_CACHE_MISS', message: 'Still missing.' }),
    );
    globalThis.fetch = fetchSpy as typeof fetch;

    await expect(retrieveRelevantChunks('test query')).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('handles unexpected HTTP 500, network errors, and empty results cleanly', async () => {
    await saveIngestedDocument(
      makeIngest('doc_5555555555555555', 'doc.txt', ['Sample content.']),
    );

    // 500 error
    globalThis.fetch = vi.fn(async () =>
      jsonResponse(500, { detail: 'Internal stack trace secret' }),
    ) as typeof fetch;
    await expect(retrieveRelevantChunks('q1')).rejects.toMatchObject({
      kind: 'http',
      statusCode: 500,
      message: 'Backend retrieval service returned status 500.',
    });

    // Network failure
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await expect(retrieveRelevantChunks('q2')).rejects.toMatchObject({
      kind: 'network',
    });

    // Empty results
    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse(200, makeRetrieveResponse(body, { results: [] }));
    }) as typeof fetch;
    const emptyOutcome = await retrieveRelevantChunks('unrelated query');
    expect(emptyOutcome.status).toBe('empty_results');
    expect(emptyOutcome.results).toEqual([]);
  });

  it('synchronizes updated workspace hashes and chunks across upload, delete, and final delete', async () => {
    const cache = new Map<string, Array<Record<string, unknown>>>();

    const fetchSpy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const key = `${String(body.workspace_id)}:${String(body.workspace_hash)}`;
      const incoming = body.chunks as Array<Record<string, unknown>> | undefined;

      if (incoming && incoming.length > 0) {
        cache.set(key, incoming);
        return jsonResponse(
          200,
          makeRetrieveResponse(body, {
            workspace_cache_hit: false,
            lifecycle_action: 'atomic_swap',
            chunk_count: incoming.length,
          }),
        );
      }

      const cached = cache.get(key);
      if (!cached) {
        return jsonResponse(409, { code: 'WORKSPACE_CACHE_MISS' });
      }
      return jsonResponse(
        200,
        makeRetrieveResponse(body, {
          workspace_cache_hit: true,
          lifecycle_action: 'cache_hit',
          chunk_count: cached.length,
        }),
      );
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    // 1. Upload doc A -> cold sync (2 calls)
    await saveIngestedDocument(
      makeIngest('doc_aaaaaaaaaaaaaaaa', 'alpha.pdf', ['Alpha fact.'], [1]),
    );
    const r1 = await retrieveRelevantChunks('alpha');
    expect(r1.recoveredFromCacheMiss).toBe(true);
    expect(r1.chunkCount).toBe(1);

    // 2. Warm hit (1 call)
    const r2 = await retrieveRelevantChunks('alpha again');
    expect(r2.cacheHit).toBe(true);
    expect(r2.recoveredFromCacheMiss).toBe(false);

    // 3. Upload doc B -> hash changes -> 409 recovery sends BOTH A and B
    await saveIngestedDocument(
      makeIngest('doc_bbbbbbbbbbbbbbbb', 'beta.txt', ['Beta fact.']),
    );
    const r3 = await retrieveRelevantChunks('beta');
    expect(r3.recoveredFromCacheMiss).toBe(true);
    expect(r3.chunkCount).toBe(2);

    // 4. Delete doc A -> hash changes -> 409 recovery sends ONLY B
    await deleteDocument('doc_aaaaaaaaaaaaaaaa');
    const r4 = await retrieveRelevantChunks('beta after delete');
    expect(r4.recoveredFromCacheMiss).toBe(true);
    expect(r4.chunkCount).toBe(1);
    const lastKey = `${r4.workspaceId}:${r4.workspaceHash}`;
    expect(cache.get(lastKey)?.map((c) => c.id)).toEqual([
      'doc_bbbbbbbbbbbbbbbb_chunk_0000_abcd0',
    ]);

    // 5. Delete final doc B -> empty_workspace with zero additional fetch calls
    await deleteDocument('doc_bbbbbbbbbbbbbbbb');
    const callsBefore = fetchSpy.mock.calls.length;
    const r5 = await retrieveRelevantChunks('anything');
    expect(r5.status).toBe('empty_workspace');
    expect(fetchSpy).toHaveBeenCalledTimes(callsBefore);
  });
});
