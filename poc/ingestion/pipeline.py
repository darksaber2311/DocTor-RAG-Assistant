"""End-to-end document ingestion orchestrator reusing existing FastEmbed and encoding modules."""

import hashlib
import json
import time
import os
from pathlib import Path
from typing import Dict, List, Optional

from poc.config import (
    DEFAULT_INGEST_ENCODING,
    EXPECTED_EMBEDDING_DIM,
    MAX_CHUNKS_PER_DOC,
    MODEL_NAME,
)
from poc.embeddings import embed_texts, get_model_status
from poc.encoding import EmbeddingEncoding, encode_vector
from poc.ingestion.chunker import chunk_segments, generate_document_id
from poc.ingestion.exceptions import EmbeddingValidationError, ResourceLimitExceededError
from poc.ingestion.extractors import extract_document
from poc.metrics import get_memory_usage_mb
from poc.schemas import IngestResponse, IngestedChunk

_SUPPORTED_ENCODINGS = {"json_float", "base64_f32", "base64_f16"}


def _sanitize_filename(raw_name: str) -> str:
    """Strip directory components so filenames are safe display/metadata values."""
    name = Path(raw_name or "document").name.strip()
    return name or "document"


def _compute_workspace_hash(chunks: List[IngestedChunk]) -> str:
    """Compute a deterministic hash matching Phase 0.1+ cache-key semantics."""
    raw = json.dumps(
        [c.model_dump(exclude_none=True) for c in chunks],
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def _validate_embeddings(vectors: List[List[float]], expected_count: int) -> int:
    if len(vectors) != expected_count:
        raise EmbeddingValidationError(
            f"Embedding count mismatch: expected {expected_count}, got {len(vectors)}."
        )
    if not vectors:
        raise EmbeddingValidationError("No embeddings were generated.")
    dim = len(vectors[0])
    if dim != EXPECTED_EMBEDDING_DIM:
        raise EmbeddingValidationError(
            f"Unexpected embedding dimension for {MODEL_NAME}: expected {EXPECTED_EMBEDDING_DIM}, got {dim}."
        )
    for idx, vec in enumerate(vectors[1:], start=1):
        if len(vec) != dim:
            raise EmbeddingValidationError(
                f"Inconsistent embedding dimension at chunk index {idx}: expected {dim}, got {len(vec)}."
            )
    return dim


def ingest_document(
    *,
    filename: str,
    content: bytes,
    content_type: Optional[str] = None,
    embedding_encoding: Optional[EmbeddingEncoding] = None,
    chunk_size: Optional[int] = None,
    chunk_overlap: Optional[int] = None,
) -> IngestResponse:
    """Run extract -> clean -> chunk -> embed -> compact serialize without persisting data."""
    total_start = time.perf_counter()
    safe_name = _sanitize_filename(filename)

    encoding: EmbeddingEncoding = (
        DEFAULT_INGEST_ENCODING  # type: ignore[assignment]
        if embedding_encoding is None
        else embedding_encoding
    )
    if encoding not in _SUPPORTED_ENCODINGS:
        raise ValueError(
            f"Unsupported embedding_encoding '{encoding}'. Choose from: json_float, base64_f32, base64_f16."
        )

    # 1. Extract text
    t_extract = time.perf_counter()
    extracted = extract_document(safe_name, content, content_type=content_type)
    extract_ms = round((time.perf_counter() - t_extract) * 1000.0, 2)

    # 2. Clean & chunk
    t_chunk = time.perf_counter()
    document_id = generate_document_id(content)
    chunks, cleaned_text = chunk_segments(
        document_id=document_id,
        filename=safe_name,
        file_type=extracted.file_type,
        segments=extracted.segments,
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
    )
    chunk_ms = round((time.perf_counter() - t_chunk) * 1000.0, 2)

    raw_max_chunks = os.getenv("MAX_CHUNKS_PER_DOC", "").strip()
    try:
        max_chunks = max(1, int(raw_max_chunks)) if raw_max_chunks else MAX_CHUNKS_PER_DOC
    except ValueError:
        max_chunks = MAX_CHUNKS_PER_DOC
    if len(chunks) > max_chunks:
        raise ResourceLimitExceededError(
            f"Document produces {len(chunks)} chunks, exceeding the maximum allowed limit of {max_chunks} chunks per document.",
            code="CHUNKS_LIMIT_EXCEEDED",
        )

    # 3. Embed using the existing cached FastEmbed singleton
    texts = [chunk.text for chunk in chunks]
    vectors, model_init_now, model_init_ms, embed_ms = embed_texts(texts)
    embedding_dim = _validate_embeddings(vectors, len(chunks))

    # 4. Compact serialization reusing existing encoder
    t_ser = time.perf_counter()
    ingested_chunks: List[IngestedChunk] = []
    for chunk, vec in zip(chunks, vectors):
        encoded = encode_vector(vec, encoding)
        if encoding == "json_float":
            ingested_chunks.append(
                IngestedChunk(
                    id=chunk.chunk_id,
                    text=chunk.text,
                    embedding=encoded,
                    metadata=chunk.metadata,
                )
            )
        else:
            ingested_chunks.append(
                IngestedChunk(
                    id=chunk.chunk_id,
                    text=chunk.text,
                    embedding_b64=encoded,
                    metadata=chunk.metadata,
                )
            )
    serialize_ms = round((time.perf_counter() - t_ser) * 1000.0, 2)

    content_hash = _compute_workspace_hash(ingested_chunks)
    total_ms = round((time.perf_counter() - total_start) * 1000.0, 2)
    status = get_model_status()

    word_count = len(cleaned_text.split())
    avg_chunk_chars = round(sum(len(c.text) for c in chunks) / len(chunks), 1)

    return IngestResponse(
        document={
            "document_id": document_id,
            "filename": safe_name,
            "file_type": extracted.file_type,
            "file_size_bytes": len(content),
            "content_hash": content_hash,
        },
        extraction={
            "raw_char_count": extracted.raw_char_count,
            "cleaned_char_count": len(cleaned_text),
            "word_count": word_count,
            "total_pages": extracted.total_pages,
            "pages_with_text": extracted.pages_with_text,
            "empty_pages": extracted.empty_pages,
            "encoding_used": extracted.encoding_used,
            "warnings": extracted.warnings,
        },
        chunk_count=len(ingested_chunks),
        avg_chunk_chars=avg_chunk_chars,
        embedding_model=MODEL_NAME,
        embedding_dimension=embedding_dim,
        embedding_encoding=encoding,
        model_initialized_this_request=model_init_now,
        load_source=str(status["load_source"]) if status["load_source"] else None,
        persisted=False,
        chunks=ingested_chunks,
        timings_ms={
            "extract_ms": extract_ms,
            "clean_and_chunk_ms": chunk_ms,
            "model_init_ms": model_init_ms,
            "embed_ms": embed_ms,
            "serialize_ms": serialize_ms,
            "total_endpoint_ms": total_ms,
        },
        memory_mb=get_memory_usage_mb(),
    )
