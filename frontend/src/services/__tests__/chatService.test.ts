import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatResponse, IngestResponse } from '../../types/api';
import { askWorkspaceQuestion } from '../chatService';
import { resetDbConnection } from '../storage/indexedDb';
import {
  initializeWorkspace,
  saveIngestedDocument,
  saveWorkspaceSession,
} from '../storage/workspaceStorage';

function makeIngest(docId: string, filename: string): IngestResponse {
  const chunkId = `${docId}_chunk_0000_abcd`;
  return {
    document: {
      document_id: docId,
      filename,
      file_type: 'pdf',
      file_size_bytes: 1024,
      content_hash: 'hash_1234',
    },
    extraction: {
      raw_char_count: 50,
      cleaned_char_count: 47,
      word_count: 7,
      total_pages: 1,
      pages_with_text: 1,
      empty_pages: [],
      encoding_used: null,
      warnings: [],
    },
    chunk_count: 1,
    avg_chunk_chars: 47,
    embedding_model: 'BAAI/bge-small-en-v1.5',
    embedding_dimension: 384,
    embedding_encoding: 'base64_f16',
    model_initialized_this_request: false,
    load_source: 'cache_offline',
    persisted: false,
    chunks: [
      {
        id: chunkId,
        text: 'Customer documents are encrypted using AES-256.',
        embedding_b64: 'b64vec==',
        metadata: {
          document_id: docId,
          chunk_id: chunkId,
          filename,
          file_type: 'pdf',
          chunk_index: 0,
          char_count: 47,
          page_start: 1,
          page_end: 1,
          pages: [1],
        },
      },
    ],
    timings_ms: { total_endpoint_ms: 10 },
    memory_mb: { rss_mb: 200, peak_mb: 210 },
  };
}

function makeChatResponse(overrides: Partial<ChatResponse> = {}): ChatResponse {
  return {
    answer: 'Customer documents are encrypted with AES-256 [Source 1].',
    insufficient_context: false,
    model_name: 'gemini-3.8-flash',
    embedding_model: 'BAAI/bge-small-en-v1.5',
    workspace_id: 'ws_1',
    workspace_hash: 'h1',
    workspace_cache_hit: true,
    lifecycle_action: 'cache_hit',
    chunk_count: 1,
    embedding_dimension: 384,
    citations: [
      {
        source_number: 1,
        document_id: 'doc_1',
        filename: 'security.pdf',
        chunk_id: 'doc_1_chunk_0000_abcd',
        chunk_index: 0,
        page_start: 1,
        page_end: 1,
        pages: [1],
        distance: 0.15,
        text: 'Customer documents are encrypted using AES-256.',
      },
    ],
    timings_ms: { total_endpoint_ms: 350 },
    memory_mb: { rss_mb: 250, peak_mb: 260 },
    ...overrides,
  };
}

function jsonResp(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let origDb: IDBFactory;
let origFetch: typeof globalThis.fetch;

describe('Phase 5 chatService', () => {
  beforeEach(async () => {
    origDb = globalThis.indexedDB;
    origFetch = globalThis.fetch;
    await resetDbConnection();
    globalThis.indexedDB = new IDBFactory();
    await initializeWorkspace();
    await saveWorkspaceSession('ws_test_session', 'tok_valid.sig', Math.floor(Date.now() / 1000) + 3600);
  });

  afterEach(async () => {
    await resetDbConnection();
    globalThis.indexedDB = origDb;
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('returns empty_workspace without calling the backend when no documents exist', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const out = await askWorkspaceQuestion('What is encrypted?');
    expect(out.status).toBe('empty_workspace');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('recovers from 409 WORKSPACE_CACHE_MISS and returns grounded answer + citations', async () => {
    await saveIngestedDocument(makeIngest('doc_1', 'security.pdf'));
    const bodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (_url, init) => {
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(b);
      if (bodies.length === 1) {
        return jsonResp(409, { code: 'WORKSPACE_CACHE_MISS' });
      }
      return jsonResp(200, makeChatResponse({ workspace_cache_hit: false }));
    }) as typeof fetch;

    const out = await askWorkspaceQuestion('How are docs encrypted?');
    expect(bodies).toHaveLength(2);
    expect(bodies[0].chunks).toBeUndefined();
    expect(bodies[1].chunks).toHaveLength(1);
    expect(out.status).toBe('ok');
    expect(out.recoveredFromCacheMiss).toBe(true);
    expect(out.citations[0].filename).toBe('security.pdf');
  });

  it('does NOT retry non-cache-miss 409 and maps 503/429/504/502 cleanly', async () => {
    await saveIngestedDocument(makeIngest('doc_2', 'security.pdf'));

    // Non-cache-miss 409
    const spy409 = vi.fn(async () =>
      jsonResp(409, { code: 'OTHER', detail: 'Conflict error.' }),
    );
    globalThis.fetch = spy409 as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 409,
      message: 'Conflict error.',
    });
    expect(spy409).toHaveBeenCalledTimes(1);

    // 503 missing key
    globalThis.fetch = vi.fn(async () =>
      jsonResp(503, { code: 'GEMINI_NOT_CONFIGURED', detail: 'API key missing.' }),
    ) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 503,
      message: 'API key missing.',
    });

    // 429 rate limit
    globalThis.fetch = vi.fn(async () => jsonResp(429, {})) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 429,
    });

    // 504 timeout
    globalThis.fetch = vi.fn(async () => jsonResp(504, {})) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 504,
    });

    // 502 invalid response
    globalThis.fetch = vi.fn(async () =>
      jsonResp(502, {
        code: 'GEMINI_INVALID_RESPONSE',
        detail: 'Gemini returned an empty or malformed response. Please try again.',
      }),
    ) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 502,
      message: 'Gemini returned an empty or malformed response. Please try again.',
    });

    // 502 generic service error (no detail fallback)
    globalThis.fetch = vi.fn(async () =>
      jsonResp(502, { code: 'GEMINI_SERVICE_ERROR' }),
    ) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 502,
      message: 'The answer generation service returned an unexpected response. Please try again.',
    });

    // Malformed 200 payload
    globalThis.fetch = vi.fn(async () => jsonResp(200, { foo: 'bar' })) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      kind: 'invalid_response',
    });

    // Excessively long question rejected before hitting backend
    const spyLong = vi.fn();
    globalThis.fetch = spyLong as typeof fetch;
    await expect(askWorkspaceQuestion('a'.repeat(1001))).rejects.toThrow(
      'maximum length',
    );
    expect(spyLong).not.toHaveBeenCalled();

    // 429 RATE_LIMIT_EXCEEDED surfaces backend retry detail cleanly
    globalThis.fetch = vi.fn(async () =>
      jsonResp(429, {
        code: 'RATE_LIMIT_EXCEEDED',
        detail: 'Rate limit exceeded for chat generation. Please retry in 12 seconds.',
      }),
    ) as typeof fetch;
    await expect(askWorkspaceQuestion('q')).rejects.toMatchObject({
      statusCode: 429,
      message: 'Rate limit exceeded for chat generation. Please retry in 12 seconds.',
    });
  });

  it('renews expired anonymous workspace token once without losing saved documents', async () => {
    await saveIngestedDocument(makeIngest('doc_renew', 'security.pdf'));
    await saveWorkspaceSession('ws_old', 'tok_old.sig', Math.floor(Date.now() / 1000) + 3600);

    const calls: string[] = [];
    let chatCalls = 0;
    globalThis.fetch = vi.fn(async (url, init) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith('/api/workspace/token')) {
        return jsonResp(200, {
          workspace_id: 'ws_renewed',
          workspace_token: 'tok_new.sig',
          issued_at: Math.floor(Date.now() / 1000),
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        });
      }
      chatCalls += 1;
      const hdrs = init?.headers as Record<string, string>;
      if (chatCalls === 1) {
        expect(hdrs['X-Workspace-Token']).toBe('tok_old.sig');
        return jsonResp(401, { code: 'WORKSPACE_TOKEN_EXPIRED' });
      }
      expect(hdrs['X-Workspace-Token']).toBe('tok_new.sig');
      return jsonResp(200, makeChatResponse({ workspace_id: 'ws_renewed' }));
    }) as typeof fetch;

    const out = await askWorkspaceQuestion('How are docs encrypted?');
    expect(out.status).toBe('ok');
    expect(calls.some((c) => c.endsWith('/api/workspace/token'))).toBe(true);
    expect(chatCalls).toBe(2);
  });
});
