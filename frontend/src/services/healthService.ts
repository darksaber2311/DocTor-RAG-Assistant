import { ApiClientError, type HealthResponse } from '../types/api';
import { apiRequest } from './apiClient';

function isValidHealthResponse(data: unknown): data is HealthResponse {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  const record = data as Record<string, unknown>;
  return record.status === 'ok';
}

/**
 * Checks the existing FastAPI `/api/health` endpoint and measures client roundtrip latency.
 */
export async function checkBackendHealth(signal?: AbortSignal): Promise<{
  latencyMs: number;
  isHealthy: boolean;
}> {
  const startedAt = performance.now();
  const payload = await apiRequest<unknown>('/api/health', {
    method: 'GET',
    signal,
  });

  if (!isValidHealthResponse(payload)) {
    throw new ApiClientError('invalid_response', 'Unexpected health response received.');
  }

  return {
    latencyMs: Math.round(performance.now() - startedAt),
    isHealthy: payload.status === 'ok',
  };
}
