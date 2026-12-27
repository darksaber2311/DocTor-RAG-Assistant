import { ApiClientError, type EmbeddingEncoding, type IngestResponse } from '../types/api';
import { API_BASE_URL, IS_API_CONFIGURED } from './config';
import { getWorkspaceAuthHeaders, isWorkspaceTokenError } from './workspaceAuth';

export const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.txt'] as const;
export const MAX_UPLOAD_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB (safe under Vercel 4.5 MB limit)
const INGEST_TIMEOUT_MS = 60000;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateSelectedFile(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasAllowedExt) {
    return 'Unsupported file type. Please select a PDF, DOCX, or TXT file.';
  }
  if (file.size === 0) {
    return 'The selected file is empty.';
  }
  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    return 'File exceeds the 4 MB upload limit for serverless processing.';
  }
  return null;
}

export async function ingestDocumentFile(
  file: File,
  options: { embeddingEncoding?: EmbeddingEncoding; signal?: AbortSignal } = {},
): Promise<IngestResponse> {
  if (!IS_API_CONFIGURED) {
    throw new ApiClientError('network', 'Backend API URL is not configured.');
  }

  const formData = new FormData();
  formData.append('file', file);
  if (options.embeddingEncoding) {
    formData.append('embedding_encoding', options.embeddingEncoding);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, INGEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new ApiClientError('timeout', 'Upload was canceled.');
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const authHeaders = await getWorkspaceAuthHeaders();
    const doPost = (headers: Record<string, string>) =>
      fetch(`${API_BASE_URL}/api/ingest`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          ...headers,
        },
        body: formData,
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
          response = await doPost(renewed);
        }
      }
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!response.ok) {
      let safeMessage = `Document processing failed (status ${response.status}).`;
      if (isJson && response.status >= 400 && response.status < 500) {
        try {
          const errPayload = (await response.json()) as { detail?: unknown };
          if (typeof errPayload.detail === 'string' && errPayload.detail.trim()) {
            safeMessage = errPayload.detail;
          }
        } catch {
          // Keep generic safe message.
        }
      }
      if (response.status === 429 && !safeMessage.toLowerCase().includes('retry')) {
        const retryAfter = response.headers.get('retry-after');
        safeMessage = retryAfter
          ? `Too many uploads right now. Please retry in ${retryAfter} seconds.`
          : 'Too many uploads right now. Please wait a moment and retry.';
      }
      throw new ApiClientError('http', safeMessage, response.status);
    }

    if (!isJson) {
      throw new ApiClientError('invalid_response', 'Unexpected response format from backend.');
    }

    return (await response.json()) as IngestResponse;
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiClientError('timeout', 'Processing timed out. Please retry with a smaller file.');
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiClientError('timeout', 'Upload was canceled.');
    }
    throw new ApiClientError('network', 'Unable to reach the backend service.');
  } finally {
    window.clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
