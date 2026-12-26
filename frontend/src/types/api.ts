/**
 * TypeScript definitions mirroring the DocTor FastAPI backend contracts.
 */

export interface BackendMemoryUsage {
  rss_mb: number | null;
  peak_mb: number | null;
}

export interface EmbeddingModelStatus {
  model_name: string;
  cache_dir: string;
  bundled_dir_present: boolean;
  load_source: string | null;
  model_loaded: boolean;
  model_load_count: number;
  last_init_time_ms: number | null;
  init_pid: number | null;
  current_pid: number;
}

export interface HealthResponse {
  status: string;
  python_version: string;
  platform: string;
  is_vercel: boolean;
  vercel_region: string | null;
  uptime_seconds: number;
  embedding_model?: EmbeddingModelStatus;
  memory_mb?: BackendMemoryUsage;
}

export type ConnectionState = 'connecting' | 'connected' | 'disconnected';

export interface BackendHealthSnapshot {
  state: ConnectionState;
  lastCheckedAt: Date | null;
  latencyMs: number | null;
  statusMessage: string;
}

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'invalid_response';

export class ApiClientError extends Error {
  public readonly kind: ApiErrorKind;
  public readonly statusCode: number | null;

  constructor(kind: ApiErrorKind, message: string, statusCode: number | null = null) {
    super(message);
    this.name = 'ApiClientError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}
