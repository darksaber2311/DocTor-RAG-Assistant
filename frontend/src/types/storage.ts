import type {
  CitationRecord,
  EmbeddingEncoding,
  ExtractionStats,
  IngestedChunk,
} from './api';

/** Centralized IndexedDB configuration. */
export const DB_NAME = 'doctor_workspace_db';
export const DB_SCHEMA_VERSION = 2;
export const WORKSPACE_META_KEY = 'default';

export const STORE_NAMES = {
  documents: 'documents',
  chunks: 'chunks',
  workspace: 'workspace',
  conversations: 'conversations',
  messages: 'messages',
} as const;

export const INDEX_NAMES = {
  documentsByUploadedAt: 'by_uploaded_at',
  documentsByFilename: 'by_filename',
  documentsByFileType: 'by_file_type',
  chunksByDocumentId: 'by_document_id',
  chunksByDocumentChunkIndex: 'by_document_chunk_index',
  conversationsByUpdatedAt: 'by_updated_at',
  messagesByConversationId: 'by_conversation_id',
  messagesByConversationOrder: 'by_conversation_order',
} as const;

export type DocumentStorageStatus = 'ready' | 'error';

export interface StoredDocument {
  documentId: string;
  workspaceId: string;
  filename: string;
  fileType: string;
  fileSizeBytes: number;
  uploadedAt: string;
  updatedAt: string;
  status: DocumentStorageStatus;
  contentHash: string;
  chunkCount: number;
  avgChunkChars: number;
  embeddingModel: string;
  embeddingDimension: number;
  embeddingEncoding: EmbeddingEncoding;
  extraction: ExtractionStats;
  /** Original uploaded file persisted as a Blob when available. */
  originalFile: Blob | null;
}

export interface StoredChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  /** Compact base64 vector representation (base64_f16 / base64_f32). */
  embedding_b64?: string;
  /** Plain float vector (only used when backend returned json_float). */
  embedding?: number[];
  encoding: EmbeddingEncoding;
  pageStart: number | null;
  pageEnd: number | null;
  pages: number[];
  metadata: IngestedChunk['metadata'];
}

export interface WorkspaceMetadata {
  key: typeof WORKSPACE_META_KEY;
  workspaceId: string;
  /** Server-signed anonymous capability token (Phase 6, optional for v1/v2 compatibility). */
  workspaceToken?: string | null;
  /** Unix epoch seconds when workspaceToken expires. */
  workspaceTokenExpiresAt?: number | null;
  schemaVersion: number;
  workspaceHash: string | null;
  documentCount: number;
  totalChunkCount: number;
  totalSizeBytes: number;
  embeddingModel: string | null;
  embeddingDimension: number | null;
  embeddingEncoding: EmbeddingEncoding;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSnapshot {
  metadata: WorkspaceMetadata;
  documents: StoredDocument[];
}

export interface WorkspaceSyncDataset {
  workspaceId: string;
  workspaceHash: string | null;
  embeddingEncoding: EmbeddingEncoding;
  documentCount: number;
  chunkCount: number;
  chunks: IngestedChunk[];
}

/** Matches backend RetrieveRequest warm-cache probe mode (no chunks sent). */
export interface RetrieveProbePayload {
  workspace_id: string;
  workspace_hash: string;
  embedding_encoding: EmbeddingEncoding;
  question: string;
  top_k: number;
}

/** Matches backend RetrieveRequest sync/fallback mode (after HTTP 409 miss). */
export interface RetrieveSyncPayload extends RetrieveProbePayload {
  chunks: IngestedChunk[];
}

export type StorageErrorKind =
  | 'unavailable'
  | 'quota'
  | 'transaction'
  | 'corrupted'
  | 'invalid_data';

export class StorageError extends Error {
  public readonly kind: StorageErrorKind;
  public readonly cause?: unknown;

  constructor(kind: StorageErrorKind, message: string, cause?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.kind = kind;
    this.cause = cause;
  }
}

export type ChatMessageRole = 'user' | 'assistant';

export interface StoredConversation {
  id: string;
  workspaceId: string | null;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  order: number;
  createdAt: string;
  citations: CitationRecord[];
  insufficientContext: boolean;
  modelName?: string | null;
  cacheHit?: boolean;
  recoveredFromCacheMiss?: boolean;
  totalEndpointMs?: number | null;
}
