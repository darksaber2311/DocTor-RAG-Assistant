import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } from '../config';
import { TOKEN_TIMEOUT_MS, ensureWorkspaceToken } from '../workspaceAuth';
import { apiRequest } from '../apiClient';
import { ApiClientError } from '../../types/api';

describe('frontend cold-start timeout defaults', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses ~30-second defaults for health checks and workspace token requests', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(30000);
    expect(API_TIMEOUT_MS).toBe(30000);
    expect(TOKEN_TIMEOUT_MS).toBe(30000);
  });

  it('maps aborted requests due to timeout into ApiClientError(timeout)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = apiRequest('/api/health', { timeoutMs: 25 });
    const caught = promise.catch((err) => err);
    await vi.advanceTimersByTimeAsync(30);
    const error = await caught;
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).kind).toBe('timeout');
  });

  it('deduplicates concurrent workspace token requests so only one mint call fires', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const p1 = ensureWorkspaceToken({ forceRenew: true });
    const p2 = ensureWorkspaceToken({ forceRenew: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(
        JSON.stringify({
          workspace_id: 'ws_dedup_test_0123456789abcdef',
          workspace_token: 'tok.dedup',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const [t1, t2] = await Promise.all([p1, p2]);
    expect(t1).toBe('tok.dedup');
    expect(t2).toBe('tok.dedup');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
