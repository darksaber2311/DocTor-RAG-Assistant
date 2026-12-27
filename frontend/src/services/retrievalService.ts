import {
  ApiClientError,
  type RetrieveResponse,
  type RetrievedChunk,
} from '../types/api';
import type {
  RetrieveProbePayload,
  RetrieveSyncPayload,
} from '../types/storage';
import { API_BASE_URL, IS_API_CONFIGURED } from './config';
import {
  buildRetrieveProbePayload,
  buildRetrieveSyncPayload,
  getWorkspaceMetadata,
} from './storage/workspaceStorage';
import { getWorkspaceAuthHeaders, isWorkspaceTokenError } from './workspaceAuth';

export const DEFAULT_RETRIEVE_TOP_K = 5;
export const MAX_QUESTION_LENGTH = 1000;
export const RETRIEVE_TIMEOUT_MS = 30000;
const WORKSPACE_CACHE_MISS_CODE = 'WORKSPACE_CACHE_MISS';

export type RetrievalOutcomeStatus =
  | 'ok'
  | 'empty_workspace'
  | 'empty_results';

export interface RetrievalOutcome {
  status: RetrievalOutcomeStatus;
  query: string;
  results: RetrievedChunk[];
  /** True when the backend answered from its warm in-memory ChromaDB collection. */
  cacheHit: boolean;
  /** True when a 409 WORKSPACE_CACHE_MISS triggered a full IndexedDB resync. */
  recoveredFromCacheMiss: boolean;
  lifecycleAction: string | null;
  workspaceId: string | null;
  workspaceHash: string | null;
  chunkCount: number;
  totalEndpointMs: number | null;
}

interface RawRetrieveResult {
  ok: true;
  data: RetrieveResponse;
}

interface RawCacheMissResult {
  ok: false;
  cacheMiss: true;
}

type PostRetrieveResult = RawRetrieveResult | RawCacheMissResult;

function isWorkspaceCacheMissPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  return (payload as { code?: unknown }).code === WORKSPACE_CACHE_MISS_CODE;
}

function extractSafeErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  }
  return `Retrieval request failed (status ${status}).`;
}

async function postRetrieve(
  payload: RetrieveProbePayload | RetrieveSyncPayload,
  signal?: AbortSignal,
): Promise<PostRetrieveResult> {
  if (!IS_API_CONFIGURED) {
    throw new ApiClientError('network', 'Backend API URL is not configured.');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, RETRIEVE_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new ApiClientError('timeout', 'Search was canceled.');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const authHeaders = await getWorkspaceAuthHeaders();
    const doPost = (headers: Record<string, string>) =>
      fetch(`${API_BASE_URL}/api/retrieve`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

    let response = await doPost(authHeaders);

    if (response.status === 401) {
      const ct = response.headers.get('content-type') ?? '';
      const errBody = ct.includes('application/json')
        ? await response.json().catch(() => null)
        : null;
      if (isWorkspaceTokenError(response.status, errBody)) {
        const renewed = await getWorkspaceAuthHeaders({ forceRenew: true });
        if (Object.keys(renewed).length > 0) {
          const refreshedMeta = await getWorkspaceMetadata();
          if (refreshedMeta?.workspaceId) {
            payload.workspace_id = refreshedMeta.workspaceId;
          }
          response = await doPost(renewed);
        }
      }
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!response.ok) {
      let errPayload: unknown = null;
      if (isJson) {
        try {
          errPayload = await response.json();
        } catch {
          errPayload = null;
        }
      }

      // Only treat HTTP 409 with explicit code "WORKSPACE_CACHE_MISS" as a cache miss.
      if (response.status === 409 && isWorkspaceCacheMissPayload(errPayload)) {
        return { ok: false, cacheMiss: true };
      }

      if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        const msg = retryAfter
          ? `Rate limit reached for retrieval. Please retry in ${retryAfter} seconds.`
          : extractSafeErrorMessage(errPayload, response.status);
        throw new ApiClientError('http', msg, 429);
      }

      const safeMessage =
        response.status >= 400 && response.status < 500
          ? extractSafeErrorMessage(errPayload, response.status)
          : `Backend retrieval service returned status ${response.status}.`;
      throw new ApiClientError('http', safeMessage, response.status);
    }

    if (!isJson) {
      throw new ApiClientError(
        'invalid_response',
        'Unexpected response format from backend.',
      );
    }

    let data: RetrieveResponse;
    try {
      data = (await response.json()) as RetrieveResponse;
    } catch {
      throw new ApiClientError(
        'invalid_response',
        'Unable to parse retrieval response from backend.',
      );
    }

    if (!Array.isArray(data.results)) {
      throw new ApiClientError(
        'invalid_response',
        'Retrieval response is missing a valid results list.',
      );
    }

    return { ok: true, data };
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiClientError(
        'timeout',
        'Retrieval timed out while contacting the backend. Please retry.',
      );
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiClientError('timeout', 'Search was canceled.');
    }
    throw new ApiClientError('network', 'Unable to reach the backend service.');
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function buildOutcome(
  query: string,
  data: RetrieveResponse,
  recoveredFromCacheMiss: boolean,
): RetrievalOutcome {
  return {
    status: data.results.length === 0 ? 'empty_results' : 'ok',
    query,
    results: data.results,
    cacheHit: Boolean(data.workspace_cache_hit),
    recoveredFromCacheMiss,
    lifecycleAction: data.lifecycle_action ?? null,
    workspaceId: data.workspace_id ?? null,
    workspaceHash: data.workspace_hash ?? null,
    chunkCount: data.chunk_count,
    totalEndpointMs:
      typeof data.timings_ms?.total_endpoint_ms === 'number'
        ? data.timings_ms.total_endpoint_ms
        : null,
  };
}

/**
 * Retrieve relevant workspace chunks via FastAPI POST /api/retrieve (ChromaDB).
 *
 * Uses the existing backend contract directly:
 *   1. Read the lightweight warm-cache probe payload from IndexedDB (no chunks).
 *      If the workspace is empty, return immediately without calling the API.
 *   2. FastAPI embeds `question` once server-side via the cached FastEmbed singleton
 *      and queries in-memory ChromaDB if `(workspace_id, workspace_hash)` matches.
 *   3. If (and only if) the backend returns HTTP 409 with `code === "WORKSPACE_CACHE_MISS"`,
 *      read the full compact dataset from IndexedDB and retry once so ChromaDB rebuilds.
 */
export async function retrieveRelevantChunks(
  rawQuery: string,
  options: { topK?: number; signal?: AbortSignal } = {},
): Promise<RetrievalOutcome> {
  const query = rawQuery.trim();
  if (!query) {
    throw new Error('Please enter a search question.');
  }
  if (query.length > MAX_QUESTION_LENGTH) {
    throw new Error(`Question exceeds maximum length of ${MAX_QUESTION_LENGTH} characters.`);
  }

  const topK = options.topK ?? DEFAULT_RETRIEVE_TOP_K;
  const probePayload = await buildRetrieveProbePayload(query, topK);

  if (!probePayload) {
    return {
      status: 'empty_workspace',
      query,
      results: [],
      cacheHit: false,
      recoveredFromCacheMiss: false,
      lifecycleAction: null,
      workspaceId: null,
      workspaceHash: null,
      chunkCount: 0,
      totalEndpointMs: null,
    };
  }

  const probeResult = await postRetrieve(probePayload, options.signal);
  if (probeResult.ok) {
    return buildOutcome(query, probeResult.data, false);
  }

  // Cold-cache / stale-workspace recovery: fetch freshest compact chunks from IndexedDB.
  const syncPayload = await buildRetrieveSyncPayload(query, topK);
  if (!syncPayload) {
    return {
      status: 'empty_workspace',
      query,
      results: [],
      cacheHit: false,
      recoveredFromCacheMiss: true,
      lifecycleAction: null,
      workspaceId: null,
      workspaceHash: null,
      chunkCount: 0,
      totalEndpointMs: null,
    };
  }

  const syncResult = await postRetrieve(syncPayload, options.signal);
  if (!syncResult.ok) {
    throw new ApiClientError(
      'http',
      'Workspace could not be synchronized with the retrieval backend. Please retry.',
      409,
    );
  }

  return buildOutcome(query, syncResult.data, true);
}
