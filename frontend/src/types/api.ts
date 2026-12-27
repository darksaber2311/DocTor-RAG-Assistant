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

export type EmbeddingEncoding = 'json_float' | 'base64_f32' | 'base64_f16';

export interface IngestedChunkMetadata {
  document_id: string;
  chunk_id: string;
  filename: string;
  file_type: string;
  chunk_index: number;
  char_count: number;
  page_start?: number;
  page_end?: number;
  pages?: number[];
  [key: string]: unknown;
}

export interface IngestedChunk {
  id: string;
  text: string;
  embedding?: number[];
  embedding_b64?: string;
  metadata: IngestedChunkMetadata;
}

export interface DocumentMetadata {
  document_id: string;
  filename: string;
  file_type: string;
  file_size_bytes: number;
  content_hash: string;
}

export interface ExtractionStats {
  raw_char_count: number;
  cleaned_char_count: number;
  word_count: number;
  total_pages: number | null;
  pages_with_text: number | null;
  empty_pages: number[];
  encoding_used: string | null;
  warnings: string[];
}

export interface IngestResponse {
  document: DocumentMetadata;
  extraction: ExtractionStats;
  chunk_count: number;
  avg_chunk_chars: number;
  embedding_model: string;
  embedding_dimension: number;
  embedding_encoding: EmbeddingEncoding;
  model_initialized_this_request: boolean;
  load_source: string | null;
  persisted: boolean;
  chunks: IngestedChunk[];
  timings_ms: Record<string, number>;
  memory_mb: BackendMemoryUsage;
}

export interface RetrievedChunk {
  id: string;
  text: string;
  metadata: IngestedChunkMetadata;
  distance: number;
}

export interface RetrieveResponse {
  model_name: string;
  collection_name: string;
  workspace_id: string | null;
  workspace_hash: string | null;
  workspace_cache_hit: boolean;
  lifecycle_action: string | null;
  embedding_encoding: EmbeddingEncoding;
  chunk_count: number;
  embedding_dimension: number;
  document_embeddings_regenerated: boolean;
  model_initialized_this_request: boolean;
  model_load_count: number;
  load_source: string | null;
  results: RetrievedChunk[];
  timings_ms: Record<string, number>;
  memory_mb: BackendMemoryUsage;
}

export interface WorkspaceCacheMissResponse {
  code: 'WORKSPACE_CACHE_MISS';
  message?: string;
  workspace_id?: string | null;
  workspace_hash?: string | null;
}

export interface CitationRecord {
  source_number: number;
  document_id: string | null;
  filename: string;
  chunk_id: string;
  chunk_index: number | null;
  page_start: number | null;
  page_end: number | null;
  pages: number[];
  distance: number;
  text: string;
}

export interface ChatResponse {
  answer: string;
  insufficient_context: boolean;
  model_name: string;
  embedding_model: string;
  workspace_id: string | null;
  workspace_hash: string | null;
  workspace_cache_hit: boolean;
  lifecycle_action: string | null;
  chunk_count: number;
  embedding_dimension: number;
  citations: CitationRecord[];
  timings_ms: Record<string, number>;
  memory_mb: BackendMemoryUsage;
}
