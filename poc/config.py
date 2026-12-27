"""Environment-driven configuration for the DocTor backend."""

import logging
import math
import os
import tempfile
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)


def _parse_int_env(
    name: str,
    default: int,
    *,
    minimum: Optional[int] = None,
    maximum: Optional[int] = None,
) -> int:
    """Safely parse an integer env var without crashing module import on blanks/typos."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        logger.warning(
            "Invalid integer for environment variable %s; using default %d.",
            name,
            default,
        )
        return default
    if minimum is not None and value < minimum:
        logger.warning(
            "Environment variable %s is below minimum %d; clamping.",
            name,
            minimum,
        )
        value = minimum
    if maximum is not None and value > maximum:
        logger.warning(
            "Environment variable %s exceeds maximum %d; clamping.",
            name,
            maximum,
        )
        value = maximum
    return value


def _parse_float_env(
    name: str,
    default: float,
    *,
    minimum: Optional[float] = None,
    maximum: Optional[float] = None,
) -> float:
    """Safely parse a finite float env var without crashing module import."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        logger.warning(
            "Invalid float for environment variable %s; using default %g.",
            name,
            default,
        )
        return default
    if not math.isfinite(value):
        logger.warning(
            "Non-finite float for environment variable %s; using default %g.",
            name,
            default,
        )
        return default
    if minimum is not None and value < minimum:
        logger.warning(
            "Environment variable %s is below minimum %g; clamping.",
            name,
            minimum,
        )
        value = minimum
    if maximum is not None and value > maximum:
        logger.warning(
            "Environment variable %s exceeds maximum %g; clamping.",
            name,
            maximum,
        )
        value = maximum
    return value


MODEL_NAME = os.getenv("EMBEDDING_MODEL_NAME", "BAAI/bge-small-en-v1.5")

# Optional bundled model cache directory (read-only inside Vercel deployment bundle).
# When present and populated, FastEmbed loads offline with zero download latency.
BUNDLED_MODEL_DIR = os.getenv(
    "FASTEMBED_BUNDLED_DIR",
    str(Path(__file__).resolve().parent.parent / "model_cache"),
)

# Writable cache directory fallback (on Linux serverless platforms like Vercel,
# only /tmp is writable).
DEFAULT_CACHE_DIR = str(Path(tempfile.gettempdir()) / "fastembed_cache")
FASTEMBED_CACHE_DIR = os.getenv("FASTEMBED_CACHE_PATH", DEFAULT_CACHE_DIR)

# ChromaDB 1.5.x HNSW configuration (tuned in Phase 0.1 to fix recall drop on Q2).
HNSW_SPACE = os.getenv("CHROMA_HNSW_SPACE", "cosine")
HNSW_EF_CONSTRUCTION = _parse_int_env("CHROMA_EF_CONSTRUCTION", 200, minimum=1)
HNSW_MAX_NEIGHBORS = _parse_int_env("CHROMA_MAX_NEIGHBORS", 32, minimum=2)
HNSW_EF_SEARCH = _parse_int_env("CHROMA_EF_SEARCH", 200, minimum=1)

# ChromaDB 1.5.x collection lifecycle tuning (Phase 0.3).
# Atomic swap builds a fresh HNSW graph per workspace change (zero tombstones).
# Periodic EphemeralClient.reset() reclaims native RSS retained after delete_collection().
# Set to 0 to disable periodic reset.
CHROMA_RESET_EVERY_N_ROTATIONS = _parse_int_env("CHROMA_RESET_EVERY_N_ROTATIONS", 8, minimum=0)

MAX_TOP_K = _parse_int_env("MAX_TOP_K", 20, minimum=1, maximum=100)
DEFAULT_TOP_K = _parse_int_env("DEFAULT_TOP_K", 5, minimum=1, maximum=MAX_TOP_K)

# Comma-separated list of allowed browser origins for CORS.
_DEFAULT_CORS_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
CORS_ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", _DEFAULT_CORS_ORIGINS).split(",")
    if origin.strip()
]

# Phase 2 document ingestion settings.
# Default 4.0 MiB keeps multipart uploads safely below Vercel Hobby's 4.5 MB request-body limit.
MAX_UPLOAD_SIZE_MB = _parse_float_env("MAX_UPLOAD_SIZE_MB", 4.0, minimum=0.1, maximum=100.0)
MAX_UPLOAD_SIZE_BYTES = int(MAX_UPLOAD_SIZE_MB * 1024 * 1024)
MIN_CHUNK_SIZE_CHARS = 100
MAX_CHUNK_SIZE_CHARS = 4000
CHUNK_SIZE_CHARS = _parse_int_env(
    "CHUNK_SIZE_CHARS",
    1000,
    minimum=MIN_CHUNK_SIZE_CHARS,
    maximum=MAX_CHUNK_SIZE_CHARS,
)
CHUNK_OVERLAP_CHARS = _parse_int_env(
    "CHUNK_OVERLAP_CHARS",
    150,
    minimum=0,
    maximum=CHUNK_SIZE_CHARS - 1,
)
EXPECTED_EMBEDDING_DIM = _parse_int_env("EXPECTED_EMBEDDING_DIM", 384, minimum=1)
DEFAULT_INGEST_ENCODING = os.getenv("DEFAULT_INGEST_ENCODING", "base64_f16")

# Phase 5 Gemini RAG answer generation settings (backend only).
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
GEMINI_TIMEOUT_SECONDS = _parse_int_env("GEMINI_TIMEOUT_SECONDS", 30, minimum=1, maximum=300)
RAG_MAX_CONTEXT_CHUNKS = _parse_int_env("RAG_MAX_CONTEXT_CHUNKS", 5, minimum=1, maximum=MAX_TOP_K)
RAG_MAX_CONTEXT_CHARS = _parse_int_env("RAG_MAX_CONTEXT_CHARS", 12000, minimum=500)
GEMINI_MAX_OUTPUT_TOKENS = _parse_int_env("GEMINI_MAX_OUTPUT_TOKENS", 1024, minimum=64, maximum=8192)

# Phase 6 anonymous workspace isolation, resource limits, and security bounds.
WORKSPACE_TOKEN_TTL_SECONDS = _parse_int_env("WORKSPACE_TOKEN_TTL_SECONDS", 604800, minimum=60)
CHROMA_MAX_CACHED_WORKSPACES = _parse_int_env("CHROMA_MAX_CACHED_WORKSPACES", 4, minimum=1, maximum=64)
MAX_DOCUMENTS_PER_WORKSPACE = _parse_int_env("MAX_DOCUMENTS_PER_WORKSPACE", 25, minimum=1)
MAX_WORKSPACE_TOTAL_CHUNKS = _parse_int_env("MAX_WORKSPACE_TOTAL_CHUNKS", 1000, minimum=10)
MAX_CHUNKS_PER_DOC = _parse_int_env("MAX_CHUNKS_PER_DOC", 200, minimum=1)
MAX_EXTRACTED_CHARS_PER_DOC = _parse_int_env("MAX_EXTRACTED_CHARS_PER_DOC", 250000, minimum=1000)
MAX_PDF_PAGES = _parse_int_env("MAX_PDF_PAGES", 200, minimum=1)
MAX_DOCX_ARCHIVE_ENTRIES = _parse_int_env("MAX_DOCX_ARCHIVE_ENTRIES", 1000, minimum=10)
MAX_DOCX_UNCOMPRESSED_BYTES = _parse_int_env(
    "MAX_DOCX_UNCOMPRESSED_BYTES", 20 * 1024 * 1024, minimum=1_048_576
)
MAX_DOCX_SINGLE_ENTRY_BYTES = _parse_int_env(
    "MAX_DOCX_SINGLE_ENTRY_BYTES", 10 * 1024 * 1024, minimum=524_288
)
MAX_DOCX_COMPRESSION_RATIO = _parse_int_env("MAX_DOCX_COMPRESSION_RATIO", 100, minimum=10)
MAX_QUESTION_LENGTH = _parse_int_env("MAX_QUESTION_LENGTH", 1000, minimum=50)
MAX_EMBED_BATCH_TEXTS = _parse_int_env("MAX_EMBED_BATCH_TEXTS", 64, minimum=1)
MAX_EMBED_TEXT_CHARS = _parse_int_env("MAX_EMBED_TEXT_CHARS", 4000, minimum=100)
MAX_JSON_REQUEST_BYTES = _parse_int_env("MAX_JSON_REQUEST_BYTES", 4500000, minimum=65_536)
