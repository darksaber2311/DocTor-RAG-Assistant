import {
  ApiClientError,
  type ChatResponse,
  type CitationRecord,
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

export const DEFAULT_CHAT_TOP_K = 5;
export const MAX_QUESTION_LENGTH = 1000;
export const CHAT_TIMEOUT_MS = 60000;
const WORKSPACE_CACHE_MISS_CODE = 'WORKSPACE_CACHE_MISS';

export type ChatOutcomeStatus = 'ok' | 'empty_workspace';

export interface ChatOutcome {
  status: ChatOutcomeStatus;
  answer: string;
  insufficientContext: boolean;
  citations: CitationRecord[];
  modelName: string | null;
  cacheHit: boolean;
  recoveredFromCacheMiss: boolean;
  chunkCount: number;
  totalEndpointMs: number | null;
}

interface RawChatSuccess {
  ok: true;
  data: ChatResponse;
}

interface RawCacheMiss {
  ok: false;
  cacheMiss: true;
}

type PostChatResult = RawChatSuccess | RawCacheMiss;

function isWorkspaceCacheMissPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  return (payload as { code?: unknown }).code === WORKSPACE_CACHE_MISS_CODE;
}

function extractSafeChatError(payload: unknown, status: number): string {
  if (status === 503) {
    if (payload && typeof payload === 'object') {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail;
      }
    }
    return 'Gemini API is not configured on the backend server.';
  }
  if (status === 429) {
    if (payload && typeof payload === 'object') {
      const code = (payload as { code?: unknown }).code;
      const detail = (payload as { detail?: unknown }).detail;
      if (
        (code === 'RATE_LIMIT_EXCEEDED' || code === 'CONCURRENCY_LIMIT_EXCEEDED') &&
        typeof detail === 'string' &&
        detail.trim()
      ) {
        return detail;
      }
    }
    return 'Gemini rate limit or quota reached. Please wait a moment and try again.';
  }
  if (status === 504) {
    return 'Answer generation timed out while waiting for Gemini. Please retry.';
  }
  if (payload && typeof payload === 'object' && status >= 400 && status < 500) {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  }
  if (status === 502) {
    if (payload && typeof payload === 'object') {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail;
      }
    }
    return 'The answer generation service returned an unexpected response. Please try again.';
  }
  return `Answer generation failed (status ${status}).`;
}

async function postChat(
  payload: RetrieveProbePayload | RetrieveSyncPayload,
  signal?: AbortSignal,
): Promise<PostChatResult> {
  if (!IS_API_CONFIGURED) {
    throw new ApiClientError('network', 'Backend API URL is not configured.');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CHAT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new ApiClientError('timeout', 'Request was canceled.');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const authHeaders = await getWorkspaceAuthHeaders();
    const doPost = (headers: Record<string, string>) =>
      fetch(`${API_BASE_URL}/api/chat`, {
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

      // Only retry when HTTP 409 explicitly carries code "WORKSPACE_CACHE_MISS".
      if (response.status === 409 && isWorkspaceCacheMissPayload(errPayload)) {
        return { ok: false, cacheMiss: true };
      }

      throw new ApiClientError(
        'http',
        extractSafeChatError(errPayload, response.status),
        response.status,
      );
    }

    if (!isJson) {
      throw new ApiClientError(
        'invalid_response',
        'Unexpected response format from backend.',
      );
    }

    let data: ChatResponse;
    try {
      data = (await response.json()) as ChatResponse;
    } catch {
      throw new ApiClientError(
        'invalid_response',
        'Unable to parse chat response from backend.',
      );
    }

    if (typeof data.answer !== 'string' || !Array.isArray(data.citations)) {
      throw new ApiClientError(
        'invalid_response',
        'Backend returned an incomplete answer payload.',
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
        'Answer generation timed out. Please retry with a shorter question.',
      );
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiClientError('timeout', 'Request was canceled.');
    }
    throw new ApiClientError('network', 'Unable to reach the backend service.');
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function toOutcome(
  data: ChatResponse,
  recoveredFromCacheMiss: boolean,
): ChatOutcome {
  return {
    status: 'ok',
    answer: data.answer,
    insufficientContext: Boolean(data.insufficient_context),
    citations: data.citations,
    modelName: data.model_name ?? null,
    cacheHit: Boolean(data.workspace_cache_hit),
    recoveredFromCacheMiss,
    chunkCount: data.chunk_count,
    totalEndpointMs:
      typeof data.timings_ms?.total_endpoint_ms === 'number'
        ? data.timings_ms.total_endpoint_ms
        : null,
  };
}

/**
 * Ask a grounded RAG question against FastAPI POST /api/chat.
 * Reuses the exact warm-cache probe + strict 409 WORKSPACE_CACHE_MISS recovery protocol.
 */
export async function askWorkspaceQuestion(
  rawQuestion: string,
  options: { topK?: number; signal?: AbortSignal } = {},
): Promise<ChatOutcome> {
  const question = rawQuestion.trim();
  if (!question) {
    throw new Error('Please enter a question.');
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    throw new Error(`Question exceeds maximum length of ${MAX_QUESTION_LENGTH} characters.`);
  }

  const topK = options.topK ?? DEFAULT_CHAT_TOP_K;
  const probePayload = await buildRetrieveProbePayload(question, topK);
  if (!probePayload) {
    return {
      status: 'empty_workspace',
      answer: '',
      insufficientContext: true,
      citations: [],
      modelName: null,
      cacheHit: false,
      recoveredFromCacheMiss: false,
      chunkCount: 0,
      totalEndpointMs: null,
    };
  }

  const probeResult = await postChat(probePayload, options.signal);
  if (probeResult.ok) {
    return toOutcome(probeResult.data, false);
  }

  const syncPayload = await buildRetrieveSyncPayload(question, topK);
  if (!syncPayload) {
    return {
      status: 'empty_workspace',
      answer: '',
      insufficientContext: true,
      citations: [],
      modelName: null,
      cacheHit: false,
      recoveredFromCacheMiss: true,
      chunkCount: 0,
      totalEndpointMs: null,
    };
  }

  const syncResult = await postChat(syncPayload, options.signal);
  if (!syncResult.ok) {
    throw new ApiClientError(
      'http',
      'Workspace could not be synchronized with the backend. Please retry.',
      409,
    );
  }

  return toOutcome(syncResult.data, true);
}
