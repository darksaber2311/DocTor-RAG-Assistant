"""Pydantic request and response schemas for the Phase 0.1 POC."""

import os
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from poc.config import MAX_EMBED_BATCH_TEXTS, MAX_EMBED_TEXT_CHARS, MAX_QUESTION_LENGTH
from poc.encoding import EmbeddingEncoding


def _env_int_limit(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    try:
        return max(1, int(raw)) if raw else default
    except ValueError:
        return default


class ChunkRecord(BaseModel):
    """A single document chunk with its precomputed embedding vector.

    Supports either plain JSON floats (`embedding`) or compact base64 binary
    encoding (`embedding_b64`, controlled by request-level `embedding_encoding`).
    """

    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., min_length=1, max_length=256, description="Unique identifier for the chunk.")
    text: str = Field(..., min_length=1, description="Raw chunk text.")
    embedding: Optional[List[float]] = Field(
        default=None, description="Precomputed float vector (json_float encoding)."
    )
    embedding_b64: Optional[str] = Field(
        default=None,
        description="Precomputed base64-encoded vector (base64_f32 or base64_f16 encoding).",
    )
    metadata: Dict[str, Any] = Field(
        default_factory=dict, description="Optional JSON-serializable metadata."
    )

    @model_validator(mode="after")
    def require_one_embedding_field(self) -> "ChunkRecord":
        if self.embedding is None and not self.embedding_b64:
            raise ValueError(
                f"Chunk '{self.id}' must provide either 'embedding' or 'embedding_b64'."
            )
        if self.embedding is not None and len(self.embedding) == 0:
            raise ValueError(f"Chunk '{self.id}' has an empty 'embedding' list.")
        return self


class EmbedRequest(BaseModel):
    """Request payload for Test B: embed chunks and/or a question."""

    model_config = ConfigDict(extra="forbid")

    texts: List[str] = Field(default_factory=list, description="Texts to embed.")
    question: Optional[str] = Field(
        default=None, description="Optional question text to embed."
    )

    @field_validator("texts")
    @classmethod
    def validate_texts_limits(cls, texts: List[str]) -> List[str]:
        max_batch = _env_int_limit("MAX_EMBED_BATCH_TEXTS", MAX_EMBED_BATCH_TEXTS)
        max_chars = _env_int_limit("MAX_EMBED_TEXT_CHARS", MAX_EMBED_TEXT_CHARS)
        if len(texts) > max_batch:
            raise ValueError(f"Too many texts in embedding request (max {max_batch}).")
        for idx, item in enumerate(texts):
            if len(item) > max_chars:
                raise ValueError(
                    f"Text item at index {idx} exceeds maximum length of {max_chars} characters."
                )
        return texts

    @field_validator("question")
    @classmethod
    def validate_question_len(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        max_q = _env_int_limit("MAX_QUESTION_LENGTH", MAX_QUESTION_LENGTH)
        if len(value) > max_q:
            raise ValueError(f"Question exceeds maximum length of {max_q} characters.")
        return value


class EmbedResponse(BaseModel):
    """Response payload for Test B."""

    model_name: str
    embedding_dimension: int
    model_initialized_this_request: bool
    load_source: Optional[str] = None
    document_embeddings: List[List[float]]
    question_embedding: Optional[List[float]] = None
    dimensions_match: Optional[bool] = None
    timings_ms: Dict[str, float]
    memory_mb: Dict[str, Optional[float]]


class WorkspaceTokenResponse(BaseModel):
    """Signed anonymous workspace capability token issued by POST /api/workspace/token."""

    workspace_id: str
    workspace_token: str
    issued_at: int
    expires_at: int
    ephemeral_secret: bool = False


class RetrieveRequest(BaseModel):
    """Request payload for Test D / Phase 0.1 retrieval.

    Modes:
    - Stateless: supply `chunks` (with `json_float`, `base64_f32`, or `base64_f16`).
    - Warm-cache query: supply `workspace_id` + `workspace_hash` without `chunks`.
      If the serverless instance does not hold that exact workspace version in RAM,
      the API responds with HTTP 409 (`WORKSPACE_CACHE_MISS`) so the client retries
      with `chunks` from IndexedDB.
    """

    model_config = ConfigDict(extra="forbid")

    collection_name: str = Field(
        default="poc_ephemeral_collection",
        min_length=1,
        max_length=128,
        description="Logical collection identifier.",
    )
    workspace_id: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="Optional client workspace ID for best-effort warm-instance caching.",
    )
    workspace_hash: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="Content/version hash of the workspace chunks & embeddings.",
    )
    embedding_encoding: EmbeddingEncoding = Field(
        default="json_float",
        description="Vector encoding used in `chunks`: json_float, base64_f32, or base64_f16.",
    )
    chunks: Optional[List[ChunkRecord]] = Field(
        default=None,
        description="Precomputed document chunks (omit only when probing warm workspace cache).",
    )
    question: str = Field(
        ..., min_length=1, description="Incoming user question to embed and query."
    )
    top_k: int = Field(default=5, ge=1, le=20, description="Number of results to return.")

    @field_validator("question")
    @classmethod
    def validate_question_length(cls, value: str) -> str:
        max_q = _env_int_limit("MAX_QUESTION_LENGTH", MAX_QUESTION_LENGTH)
        if len(value) > max_q:
            raise ValueError(f"Question exceeds maximum length of {max_q} characters.")
        return value

    @model_validator(mode="after")
    def validate_mode(self) -> "RetrieveRequest":
        has_chunks = self.chunks is not None and len(self.chunks) > 0
        has_ws_key = bool(self.workspace_id and self.workspace_hash)
        if not has_chunks and not has_ws_key:
            raise ValueError(
                "Provide non-empty 'chunks', or both 'workspace_id' and 'workspace_hash' "
                "to query a warm-cached workspace."
            )
        return self


class RetrievedChunk(BaseModel):
    """A single retrieved result returned by ChromaDB."""

    id: str
    text: str
    metadata: Dict[str, Any]
    distance: float


class RetrieveResponse(BaseModel):
    """Response payload for Test D / Phase 0.1 retrieval."""

    model_name: str
    collection_name: str
    workspace_id: Optional[str] = None
    workspace_hash: Optional[str] = None
    workspace_cache_hit: bool = False
    lifecycle_action: Optional[str] = None
    embedding_encoding: EmbeddingEncoding
    chunk_count: int
    embedding_dimension: int
    document_embeddings_regenerated: bool
    model_initialized_this_request: bool
    model_load_count: int
    load_source: Optional[str] = None
    results: List[RetrievedChunk]
    timings_ms: Dict[str, float]
    memory_mb: Dict[str, Optional[float]]


class WorkspaceTokenResponse(BaseModel):
    """Signed anonymous workspace capability token issued by POST /api/workspace/token."""

    workspace_id: str
    workspace_token: str
    issued_at: int
    expires_at: int
    ephemeral_secret: bool = False


# Reuse ChunkRecord so ingested chunks match /api/retrieve and future IndexedDB storage verbatim.
IngestedChunk = ChunkRecord


class DocumentMetadata(BaseModel):
    """Metadata describing the ingested source document."""

    document_id: str
    filename: str
    file_type: str
    file_size_bytes: int
    content_hash: str


class ExtractionStats(BaseModel):
    """Extraction diagnostics returned by Phase 2 ingestion."""

    raw_char_count: int
    cleaned_char_count: int
    word_count: int
    total_pages: Optional[int] = None
    pages_with_text: Optional[int] = None
    empty_pages: List[int] = Field(default_factory=list)
    encoding_used: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)


class IngestResponse(BaseModel):
    """Structured response from POST /api/ingest (not persisted server-side)."""

    document: DocumentMetadata
    extraction: ExtractionStats
    chunk_count: int
    avg_chunk_chars: float
    embedding_model: str
    embedding_dimension: int
    embedding_encoding: EmbeddingEncoding
    model_initialized_this_request: bool
    load_source: Optional[str] = None
    persisted: bool = False
    chunks: List[IngestedChunk]
    timings_ms: Dict[str, float]
    memory_mb: Dict[str, Optional[float]]


class WorkspaceTokenResponse(BaseModel):
    """Signed anonymous workspace capability token issued by POST /api/workspace/token."""

    workspace_id: str
    workspace_token: str
    issued_at: int
    expires_at: int
    ephemeral_secret: bool = False


class ChatRequest(RetrieveRequest):
    """Request payload for Phase 5 RAG answer generation (same sync/probe contract as /api/retrieve)."""


class CitationRecord(BaseModel):
    """Validated source citation constructed strictly from retrieved ChromaDB chunks."""

    source_number: int = Field(..., ge=1)
    document_id: Optional[str] = None
    filename: str
    chunk_id: str
    chunk_index: Optional[int] = None
    page_start: Optional[int] = None
    page_end: Optional[int] = None
    pages: List[int] = Field(default_factory=list)
    distance: float
    text: str


class ChatResponse(BaseModel):
    """Grounded RAG answer and validated citations returned by POST /api/chat."""

    answer: str
    insufficient_context: bool
    model_name: str
    embedding_model: str
    workspace_id: Optional[str] = None
    workspace_hash: Optional[str] = None
    workspace_cache_hit: bool = False
    lifecycle_action: Optional[str] = None
    chunk_count: int
    embedding_dimension: int
    citations: List[CitationRecord]
    timings_ms: Dict[str, float]
    memory_mb: Dict[str, Optional[float]]


class WorkspaceTokenResponse(BaseModel):
    """Signed anonymous workspace capability token issued by POST /api/workspace/token."""

    workspace_id: str
    workspace_token: str
    issued_at: int
    expires_at: int
    ephemeral_secret: bool = False
