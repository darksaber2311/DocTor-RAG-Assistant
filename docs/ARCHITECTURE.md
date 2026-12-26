# Architecture

This document describes DocTor's **current implemented architecture** alongside its **intended target RAG architecture**. Components not yet implemented are explicitly labeled as **planned**.

---

## 1. System Overview

DocTor splits responsibilities between a browser-based workspace and a stateless serverless Python backend to avoid paid databases and dedicated GPU/VM infrastructure:

- **Implemented today:**
  - **Retrieval backend API (`main.py`, `poc/` — deployed on Vercel Hobby):** Phase 0–0.3 deployment at `https://doctor-rag.vercel.app` using FastAPI, FastEmbed (`BAAI/bge-small-en-v1.5`), and in-memory ChromaDB `1.5.9`. Exposes `/api/health`, `/api/embed`, and `/api/retrieve`.
  - **Document ingestion pipeline (`main.py`, `poc/ingestion/` — verified locally, not yet deployed):** `POST /api/ingest` extracts text from PDF, DOCX, and TXT uploads, cleans and chunks text with overlap and page metadata, generates 384-dim `BAAI/bge-small-en-v1.5` embeddings, and returns compact serialized chunks (`base64_f16` by default) **without persisting them server-side**.
  - **Frontend foundation & upload UI (`frontend/` — local only):** React + TypeScript + Vite + Tailwind CSS + React Router shell with responsive layouts, live backend health indicator, and a functional **Documents** upload/preview flow backed by `POST /api/ingest` (temporary preview; no browser storage yet).
- **Planned (not yet implemented):**
  - Browser-persistent storage using **IndexedDB** as the source of truth for documents, chunks, and precomputed embeddings (**Phase 3**).
  - Client-side orchestration for `409 WORKSPACE_CACHE_MISS` recovery and workspace hashing.
  - OCR support for scanned/image-only PDFs.
  - **Gemini** integration for grounded answer generation with source citations.
  - Interactive chat, chat history persistence, and workspace settings.
  - Deployment of Phase 2 backend changes and the frontend to Vercel.

---

## 2. Target RAG Architecture

```mermaid
flowchart TB
  subgraph Browser["Browser Client"]
    UI["React + TypeScript UI (Implemented: Shell + Upload UI, Local)"]
    IDB[("IndexedDB Source of Truth (Planned: Phase 3)")]
    Sync["Hash & Cache-Miss Sync Client (Planned)"]
  end

  subgraph Backend["FastAPI Serverless API (Phase 0–0.3 Deployed; Phase 2 Local)"]
    API["FastAPI Entrypoint (Implemented)"]
    Ingest["poc/ingestion Pipeline (Implemented, Local)"]
    FE["FastEmbed: BAAI/bge-small-en-v1.5 (Implemented)"]
    Chroma["In-Memory ChromaDB 1.5.9 (Implemented)"]
  end

  subgraph External["External Services"]
    HF["HuggingFace Hub Model Weights (Cold Download)"]
    Gemini["Gemini Answer Generation API (Planned)"]
  end

  UI -->|"POST /api/ingest (multipart)"| Ingest
  Ingest -->|"Embed chunks once"| FE
  Ingest -->|"IngestResponse (persisted=false)"| UI
  UI -.->|"Save chunks & embeddings (Phase 3)"| IDB
  IDB -.-> Sync
  Sync -.->|"Question + workspace hash (optional chunks)"| API
  API -->|"Embed query only"| FE
  FE -.->|"Cold cache miss -> /tmp"| HF
  API -->|"Atomic swap + HNSW query"| Chroma
  Chroma -->|"Top-k chunks"| API
  API -.->|"409 WORKSPACE_CACHE_MISS"| Sync
  API -.->|"Context + question (Planned)"| Gemini
  Gemini -.->|"Grounded answer + citations (Planned)"| UI
  API -->|"Health / retrieval response"| UI
```

---

## 3. Component Responsibilities

### Backend (`main.py` & `poc/`)

| Module | Status | Responsibility |
|---|---|---|
| `main.py` | Implemented | FastAPI app with env-driven `CORSMiddleware`, bounded streaming upload reader (`_read_upload_bounded`), and routes `/api/health`, `/api/embed`, `/api/retrieve`, and `/api/ingest`. |
| `poc/config.py` | Implemented | Reads environment variables for model name, cache directories, ChromaDB HNSW settings, collection reset interval, `CORS_ALLOWED_ORIGINS`, and Phase 2 ingestion limits/defaults (`MAX_UPLOAD_SIZE_MB`, `CHUNK_SIZE_CHARS`, `CHUNK_OVERLAP_CHARS`, `EXPECTED_EMBEDDING_DIM`, `DEFAULT_INGEST_ENCODING`). |
| `poc/embeddings.py` | Implemented | Thread-safe lazy singleton around `fastembed.TextEmbedding`. Redirects HuggingFace/Xet/XDG caches to writable storage, loads offline-first (`local_files_only=True`), and falls back to downloading into `/tmp/fastembed_cache`. |
| `poc/encoding.py` | Implemented | Encodes and decodes embedding vectors in `json_float`, lossless `base64_f32`, and compact `base64_f16` formats with strict validation. |
| `poc/vector_store.py` | Implemented | Manages an in-memory `chromadb.EphemeralClient(settings=Settings(allow_reset=True))` with tuned HNSW parameters, warm `(workspace_id, workspace_hash)` caching, atomic collection swap with rollback, and periodic `client.reset()`. |
| `poc/schemas.py` | Implemented | Pydantic request/response contracts for `/api/embed`, `/api/retrieve`, and `/api/ingest` (`IngestedChunk` aliases `ChunkRecord`, `DocumentMetadata`, `ExtractionStats`, `IngestResponse`). |
| `poc/metrics.py` | Implemented | Stdlib-only process RSS and peak memory reporting across Linux (`/proc/self/status`), Windows (`GetProcessMemoryInfo`), and other POSIX platforms (`resource`). |
| `poc/ingestion/extractors.py` | Implemented (local) | Validates file type/emptiness and extracts text from PDF (`pypdf`), DOCX (`python-docx`), and TXT byte streams with page tracking, scanned-PDF detection, and binary-content checks. |
| `poc/ingestion/cleaner.py` | Implemented (local) | Conservative whitespace, line-ending, NBSP, and control-character normalization preserving headings, paragraphs, numbers, symbols, and punctuation. |
| `poc/ingestion/chunker.py` | Implemented (local) | Boundary-aware sliding-window chunker with overlap, PDF page-range metadata, and deterministic SHA-256 document/chunk IDs. |
| `poc/ingestion/pipeline.py` | Implemented (local) | Orchestrates extract → clean & chunk → embed → dimension validation → compact serialization → `content_hash` calculation without persisting data. |
| `poc/ingestion/exceptions.py` | Implemented (local) | Typed `IngestionError` subclasses carrying HTTP status codes and machine-readable error codes. |

### Frontend (`frontend/src/`)

| Area | Status | Responsibility |
|---|---|---|
| `layouts/AppLayout.tsx` | Implemented | Responsive 3-column desktop shell (sidebar, main workspace, assistant panel) collapsing into slide-over drawers on smaller viewports. |
| `components/` | Implemented | `Logo`, `ConnectionStatus`, `Sidebar`, `AssistantPanel` (disabled chat input), `EmptyDocumentsState`, `PlaceholderNotice`, and `DocumentUploader` (Phase 2 drag-and-drop/select upload, client validation, summary stats, warnings, and chunk preview). |
| `pages/` | Implemented | `DocumentsPage` renders `DocumentUploader` (local Phase 2 flow); `WorkspacePage`, `HistoryPage`, and `SettingsPage` remain placeholder views routed via React Router v7. |
| `services/config.ts` | Implemented | Centralizes `VITE_API_BASE_URL` and `VITE_API_TIMEOUT_MS` resolution. Falls back to `http://127.0.0.1:8000` only during local Vite development. |
| `services/apiClient.ts` | Implemented | Typed `fetch` wrapper with `AbortController` timeouts, JSON content-type checks, and sanitized error messages (`ApiClientError`). |
| `services/ingestService.ts` | Implemented (local) | Validates selected files (`.pdf`/`.docx`/`.txt`, non-empty, ≤ `4 MiB`) and posts `multipart/form-data` to `POST /api/ingest` with a `60 s` `AbortController` timeout and sanitized error extraction. |
| `services/healthService.ts` | Implemented | Validates `GET /api/health` responses and measures client-side roundtrip latency. |
| `hooks/useBackendHealth.ts` | Implemented | Runs one health check on startup and exposes a manual `retry()` callback without continuous background polling. |
| `types/api.ts` | Implemented | TypeScript contracts mirroring `/api/health` and `/api/ingest` payloads. |

---

## 4. API Endpoints (Implemented)

### `GET /api/health`
Returns service readiness, Python/platform metadata, `is_vercel`, `vercel_region`, `app_import_ms`, `uptime_seconds`, `request_count_in_instance`, `embedding_model` cache state, `workspace_cache` and HNSW lifecycle state, and process memory (`rss_mb`, `peak_mb`).

### `POST /api/embed`
Generates embeddings via FastEmbed for `texts` and/or a `question`. Used to compute embeddings once and verify dimension compatibility (`384` dimensions for `BAAI/bge-small-en-v1.5`).

### `POST /api/retrieve`
Performs vector similarity retrieval using ChromaDB with precomputed document embeddings:

1. **Warm-cache probe mode:** Client sends `workspace_id`, `workspace_hash`, `embedding_encoding`, `question`, and `top_k` without `chunks`.
   - If the warm instance holds the matching `(workspace_id, workspace_hash)`, it skips decoding, clearing, and vector insertion, embeds **only** `question`, queries ChromaDB, and returns HTTP `200` with `workspace_cache_hit: true` and `lifecycle_action: "cache_hit"`.
   - If the instance is cold or holds a different workspace hash, it returns HTTP `409 Conflict` with `code: "WORKSPACE_CACHE_MISS"`.
2. **Sync / stateless mode:** Client sends `chunks` encoded as `json_float`, `base64_f32`, or `base64_f16`.
   - If `workspace_id` and `workspace_hash` already match the active in-memory collection, chunk decoding and reinsertion are skipped (`lifecycle_action: "cache_hit"`).
   - Otherwise, inputs are validated, a fresh HNSW collection is built, validated by count, swapped in atomically, and the previous collection is cleaned up (`atomic_swap` or periodic `reset_and_rebuild`).
   - Only `question` is embedded server-side; `document_embeddings_regenerated` is always `false`.

### `POST /api/ingest` *(Phase 2 — implemented and verified locally, not yet deployed)*
Extracts, cleans, chunks, embeds, and compact-serializes a single uploaded document **in memory without persisting it** (`persisted: false`).

- **Request format:** `multipart/form-data`
  - `file` *(required)*: `.pdf`, `.docx`, or `.txt` file up to `MAX_UPLOAD_SIZE_MB` (default `4.0` MiB / `4,194,304` bytes).
  - `embedding_encoding` *(optional)*: `base64_f16` (default), `base64_f32`, or `json_float`.
  - `chunk_size` *(optional)*: integer in `[100, 4000]` (default `1000`).
  - `chunk_overlap` *(optional)*: integer `>= 0` and strictly `< chunk_size` (default `150`).
- **Response (`IngestResponse`, HTTP `200`):**
  - `document`: `{ document_id, filename, file_type, file_size_bytes, content_hash }`
  - `extraction`: `{ raw_char_count, cleaned_char_count, word_count, total_pages, pages_with_text, empty_pages, encoding_used, warnings }`
  - `chunk_count`, `avg_chunk_chars`
  - `embedding_model` (`BAAI/bge-small-en-v1.5`), `embedding_dimension` (`384`), `embedding_encoding`
  - `model_initialized_this_request`, `load_source`, `persisted` (always `false`)
  - `chunks`: list of `IngestedChunk` (reuses `ChunkRecord` verbatim: `{ id, text, embedding | embedding_b64, metadata }` so output passes directly to `/api/retrieve` and future IndexedDB storage)
  - `timings_ms`: `{ extract_ms, clean_and_chunk_ms, model_init_ms, embed_ms, serialize_ms, total_endpoint_ms }`
  - `memory_mb`: `{ rss_mb, peak_mb }`
- **Error responses:** Domain errors return `{ "code": "...", "detail": "..." }`:

| HTTP Status | Error Code | Condition |
|---|---|---|
| `400` | `EMPTY_FILE` | Uploaded file has 0 bytes |
| `400` | `CORRUPTED_DOCUMENT` | Bad header/archive, missing `word/document.xml`, password-protected PDF, binary NUL or binary signature in `.txt` |
| `400` | `INVALID_CHUNK_CONFIG` | `chunk_size` outside `100–4000`, or `chunk_overlap < 0` / `>= chunk_size` |
| `413` | `FILE_TOO_LARGE` | Streamed upload exceeds `MAX_UPLOAD_SIZE_BYTES` (`4.0 MiB`) |
| `415` | `UNSUPPORTED_FILE_TYPE` | Extension is not `.pdf`, `.docx`, or `.txt` |
| `422` | `OCR_NOT_SUPPORTED` | PDF has no extractable text and contains embedded image XObjects |
| `422` | `EMPTY_EXTRACTED_TEXT` | Blank PDF (no images), empty DOCX, or whitespace-only TXT |
| `422` | *(FastAPI validation)* | Missing `file` or invalid `embedding_encoding` literal |
| `500` | `EMBEDDING_VALIDATION_ERROR` | Embedding count mismatch, empty vectors, or dimension != `384` |

---

## 5. Phase 2 Document Ingestion Architecture

> **No persistence yet:** `POST /api/ingest` returns chunks and embeddings directly to the browser and does **not** store documents, text, or vectors on the server or in IndexedDB (`persisted: false`). Persistent browser-side storage in **IndexedDB** is planned for **Phase 3**.

### Ingestion Configuration (`poc/config.py`)
| Setting | Default | Purpose |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `4.0` | Keeps multipart uploads safely below Vercel Hobby's `4.5 MB` request body limit |
| `CHUNK_SIZE_CHARS` | `1000` | Default target chunk size in characters (`MIN_CHUNK_SIZE_CHARS=100`, `MAX_CHUNK_SIZE_CHARS=4000`) |
| `CHUNK_OVERLAP_CHARS` | `150` | Default overlap between consecutive chunks |
| `EXPECTED_EMBEDDING_DIM` | `384` | Validated output dimension for `BAAI/bge-small-en-v1.5` |
| `DEFAULT_INGEST_ENCODING` | `base64_f16` | Default compact binary serialization format |

### Format-Specific Extraction (`poc/ingestion/extractors.py`)
- **PDF (`pypdf`):** Checks for `%PDF-` header within the first 1,024 bytes, decrypts empty-password PDFs (rejects password-protected PDFs), extracts text page by page keeping 1-based `page_number`, records `empty_pages`, and warns when a subset of pages contain no text. If zero non-whitespace characters are extracted and any empty page contains an image object, raises `ScannedPdfError` (`422 OCR_NOT_SUPPORTED`).
- **DOCX (`python-docx`):** Validates `PK\x03\x04` signature and presence of `word/document.xml`. Iterates XML body children in order so interleaved paragraphs and tables retain document sequence. Formats table rows as `"cell | cell"` while deduplicating merged cells by `id(cell._tc)`.
- **TXT:** Rejects files containing NUL bytes (unless UTF-16 BOM) or matching known binary headers (`%PDF-`, `PK\x03\x04`, PNG, JPEG, GIF, `MZ`, `\x7fELF`, legacy OLE2). Decodes using `utf-16` when a UTF-16 BOM is present, otherwise tries `utf-8-sig` → `utf-8` → `cp1252`, falling back to `latin-1` (`errors="replace"`) with a warning.

### Cleaning, Chunking, Metadata & Deterministic IDs
- **Text cleaning (`poc/ingestion/cleaner.py`):** Converts `\r\n`/`\r` to `\n`, replaces non-breaking spaces (`\u00a0`) with standard spaces, removes ASCII control chars (`[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]`), collapses inline spaces/tabs, trims spaces around newlines, and collapses 3+ consecutive newlines to `\n\n`. Headings, paragraphs, punctuation, symbols, and numbers are preserved.
- **Boundary-aware chunking (`poc/ingestion/chunker.py`):** Concatenates cleaned segments separated by `\n\n` while tracking `(start, end, page_number)` spans. For each window of `chunk_size` characters, searches backwards within the latter 50% of the window for: (1) `\n\n`, (2) `\n`, (3) sentence end (`. `, `? `, `! `), (4) space, falling back to a hard cut only if no boundary exists. Overlap start snaps forward to the next word boundary within 40 characters while guaranteeing forward progress.
- **Chunk metadata:** Each chunk carries `document_id`, `chunk_id`, `filename`, `file_type`, `chunk_index`, and `char_count`. For PDFs, chunks overlapping page spans also include `page_start`, `page_end`, and `pages` (sorted unique page numbers).
- **Deterministic SHA-256 IDs:**
  - `document_id = doc_<sha256(file_bytes)[:16]>`
  - `chunk_id = <document_id>_chunk_<index:04d>_<sha256(chunk_text)[:8]>`
  - `content_hash = sha256(canonical_json(chunks))[:16]`

### Complete Ingestion Flow
1. Browser validates file extension, non-empty size, and `≤ 4 MiB` limit (`ingestService.ts`), then posts `multipart/form-data` with a `60 s` `AbortController` timeout.
2. FastAPI reads the upload incrementally in `64 KiB` pieces (`_read_upload_bounded`), aborting immediately with HTTP `413` if size exceeds `MAX_UPLOAD_SIZE_BYTES`.
3. Filename is sanitized with `Path(...).name`, format is validated, and text is extracted (`extract_document`).
4. Segments are cleaned and split into overlapping chunks with metadata and deterministic IDs (`chunk_segments`).
5. Chunk texts are embedded via the existing cached `BAAI/bge-small-en-v1.5` FastEmbed singleton (`embed_texts`).
6. `_validate_embeddings` confirms vector count matches chunk count and every vector has dimension `384`.
7. Vectors are encoded using `poc/encoding.py` (`base64_f16` by default, or `base64_f32` / `json_float`) into `IngestedChunk` (`ChunkRecord`) records.
8. `content_hash` is calculated and `IngestResponse` is returned with `persisted: false`, timings, and process memory metrics.

---

## 6. Planned End-to-End Retrieval Flow

1. User uploads documents in the browser and processes them via `POST /api/ingest` (implemented locally).
2. Returned chunks, metadata, and precomputed embeddings are persisted locally in **IndexedDB** (planned — **Phase 3**).
3. When the user asks a question, the browser computes or reads the workspace hash and sends a lightweight probe to `POST /api/retrieve`.
4. On HTTP `409 WORKSPACE_CACHE_MISS`, the browser automatically retries using `base64_f16` (or lossless `base64_f32`) chunks from IndexedDB.
5. FastAPI embeds only the incoming question with FastEmbed, retrieves top-`k` chunks via ChromaDB, and passes the retrieved context to **Gemini** to generate a cited answer (planned).
