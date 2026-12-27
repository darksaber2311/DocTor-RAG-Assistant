"""Environment-driven configuration for the Phase 0.1 POC."""

import os
import tempfile
from pathlib import Path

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
HNSW_EF_CONSTRUCTION = int(os.getenv("CHROMA_EF_CONSTRUCTION", "200"))
HNSW_MAX_NEIGHBORS = int(os.getenv("CHROMA_MAX_NEIGHBORS", "32"))
HNSW_EF_SEARCH = int(os.getenv("CHROMA_EF_SEARCH", "200"))

# ChromaDB 1.5.x collection lifecycle tuning (Phase 0.3).
# Atomic swap builds a fresh HNSW graph per workspace change (zero tombstones).
# Periodic EphemeralClient.reset() reclaims native RSS retained after delete_collection().
CHROMA_RESET_EVERY_N_ROTATIONS = int(os.getenv("CHROMA_RESET_EVERY_N_ROTATIONS", "8"))

DEFAULT_TOP_K = int(os.getenv("DEFAULT_TOP_K", "5"))
MAX_TOP_K = int(os.getenv("MAX_TOP_K", "20"))

# Comma-separated list of allowed browser origins for CORS.
_DEFAULT_CORS_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
CORS_ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", _DEFAULT_CORS_ORIGINS).split(",")
    if origin.strip()
]

# Phase 2 document ingestion settings.
# Default 4.0 MiB keeps multipart uploads safely below Vercel Hobby's 4.5 MB request-body limit.
MAX_UPLOAD_SIZE_MB = float(os.getenv("MAX_UPLOAD_SIZE_MB", "4.0"))
MAX_UPLOAD_SIZE_BYTES = int(MAX_UPLOAD_SIZE_MB * 1024 * 1024)
CHUNK_SIZE_CHARS = int(os.getenv("CHUNK_SIZE_CHARS", "1000"))
CHUNK_OVERLAP_CHARS = int(os.getenv("CHUNK_OVERLAP_CHARS", "150"))
MIN_CHUNK_SIZE_CHARS = 100
MAX_CHUNK_SIZE_CHARS = 4000
EXPECTED_EMBEDDING_DIM = int(os.getenv("EXPECTED_EMBEDDING_DIM", "384"))
DEFAULT_INGEST_ENCODING = os.getenv("DEFAULT_INGEST_ENCODING", "base64_f16")

# Phase 5 Gemini RAG answer generation settings (backend only).
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
GEMINI_TIMEOUT_SECONDS = max(1, int(os.getenv("GEMINI_TIMEOUT_SECONDS", "30")))
RAG_MAX_CONTEXT_CHUNKS = max(1, min(MAX_TOP_K, int(os.getenv("RAG_MAX_CONTEXT_CHUNKS", "5"))))
RAG_MAX_CONTEXT_CHARS = max(500, int(os.getenv("RAG_MAX_CONTEXT_CHARS", "12000")))
GEMINI_MAX_OUTPUT_TOKENS = max(64, min(8192, int(os.getenv("GEMINI_MAX_OUTPUT_TOKENS", "1024"))))

# Phase 6 anonymous workspace isolation, resource limits, and security bounds.
WORKSPACE_TOKEN_TTL_SECONDS = max(60, int(os.getenv("WORKSPACE_TOKEN_TTL_SECONDS", "604800")))
CHROMA_MAX_CACHED_WORKSPACES = max(1, int(os.getenv("CHROMA_MAX_CACHED_WORKSPACES", "4")))
MAX_DOCUMENTS_PER_WORKSPACE = max(1, int(os.getenv("MAX_DOCUMENTS_PER_WORKSPACE", "25")))
MAX_WORKSPACE_TOTAL_CHUNKS = max(10, int(os.getenv("MAX_WORKSPACE_TOTAL_CHUNKS", "1000")))
MAX_CHUNKS_PER_DOC = max(1, int(os.getenv("MAX_CHUNKS_PER_DOC", "200")))
MAX_EXTRACTED_CHARS_PER_DOC = max(1000, int(os.getenv("MAX_EXTRACTED_CHARS_PER_DOC", "250000")))
MAX_PDF_PAGES = max(1, int(os.getenv("MAX_PDF_PAGES", "200")))
MAX_DOCX_ARCHIVE_ENTRIES = max(10, int(os.getenv("MAX_DOCX_ARCHIVE_ENTRIES", "1000")))
MAX_DOCX_UNCOMPRESSED_BYTES = max(1_048_576, int(os.getenv("MAX_DOCX_UNCOMPRESSED_BYTES", str(20 * 1024 * 1024))))
MAX_DOCX_SINGLE_ENTRY_BYTES = max(524_288, int(os.getenv("MAX_DOCX_SINGLE_ENTRY_BYTES", str(10 * 1024 * 1024))))
MAX_DOCX_COMPRESSION_RATIO = max(10, int(os.getenv("MAX_DOCX_COMPRESSION_RATIO", "100")))
MAX_QUESTION_LENGTH = max(50, int(os.getenv("MAX_QUESTION_LENGTH", "1000")))
MAX_EMBED_BATCH_TEXTS = max(1, int(os.getenv("MAX_EMBED_BATCH_TEXTS", "64")))
MAX_EMBED_TEXT_CHARS = max(100, int(os.getenv("MAX_EMBED_TEXT_CHARS", "4000")))
MAX_JSON_REQUEST_BYTES = max(65_536, int(os.getenv("MAX_JSON_REQUEST_BYTES", "4500000")))
