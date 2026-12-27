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
