import { ApiClientError } from '../types/api';
import { API_BASE_URL, API_TIMEOUT_MS, IS_API_CONFIGURED } from './config';

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Low-level typed fetch wrapper with timeout handling and sanitized error reporting.
 * Never leaks raw backend stack traces or internal server details to UI callers.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!IS_API_CONFIGURED) {
    throw new ApiClientError('network', 'Backend API URL is not configured.');
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE_URL}${normalizedPath}`;
  const timeoutMs = options.timeoutMs ?? API_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new ApiClientError('timeout', 'Request was canceled.');
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new ApiClientError(
        'http',
        `Backend service returned status ${response.status}.`,
        response.status,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new ApiClientError('invalid_response', 'Unexpected response format from backend.');
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiClientError('invalid_response', 'Unable to parse response from backend.');
    }
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiClientError('timeout', 'Connection timed out while contacting the backend.');
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiClientError('timeout', 'Request was canceled.');
    }
    throw new ApiClientError('network', 'Unable to reach the backend service.');
  } finally {
    window.clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
