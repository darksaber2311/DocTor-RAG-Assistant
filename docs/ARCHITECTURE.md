# Architecture

This document describes DocTor's **current implemented architecture** alongside its **intended target RAG architecture**. Components not yet implemented are explicitly labeled as **planned**.

---

## 1. System Overview

DocTor splits responsibilities between a browser-based workspace and a stateless serverless Python backend to avoid paid databases and dedicated GPU/VM infrastructure:

- **Implemented today:**
  - **Backend API (`main.py`, `poc/`):** Deployed on Vercel Hobby (`https://doctor-rag.vercel.app`) using FastAPI, FastEmbed (`BAAI/bge-small-en-v1.5`), and in-memory ChromaDB `1.5.9`. Exposes `/api/health`, `/api/embed`, and `/api/retrieve`.
  - **Frontend foundation (`frontend/`):** Local React + TypeScript + Vite + Tailwind CSS + React Router application shell with responsive layouts, placeholder navigation views, and a live backend health indicator (`Connecting` / `Connected` / `Disconnected`).
- **Planned (not yet implemented):**
  - Client-side document ingestion (file upload, text extraction, chunking).
  - Browser-persistent storage using **IndexedDB** as the source of truth for documents, chunks, and precomputed embeddings.
  - Client-side orchestration for `409 WORKSPACE_CACHE_MISS` recovery and workspace hashing.
  - **Gemini** integration for grounded answer generation with source citations.
  - Interactive chat, chat history persistence, and workspace settings.
  - Public Vercel deployment of the frontend.

---

## 2. Target RAG Architecture

```mermaid
flowchart TB
  subgraph Browser["Browser Client"]
    UI["React + TypeScript UI (Implemented: Shell Only)"]
    Ingest["Document Upload, Extraction & Chunking (Planned)"]
    IDB[("IndexedDB Source of Truth (Planned)")]
    Sync["Hash & Cache-Miss Sync Client (Planned)"]
  end

  subgraph Backend["Vercel Hobby Serverless API — doctor-rag"]
    API["FastAPI Entrypoint (Implemented)"]
    FE["FastEmbed: BAAI/bge-small-en-v1.5 (Implemented)"]
    Chroma["In-Memory ChromaDB 1.5.9 (Implemented)"]
  end

  subgraph External["External Services"]
    HF["HuggingFace Hub Model Weights (Cold Download)"]
    Gemini["Gemini Answer Generation API (Planned)"]
  end

  UI --> Ingest
  Ingest -->|"Precompute once"| API
  Ingest --> IDB
  IDB --> Sync
  Sync -->|"Question + workspace hash (optional chunks)"| API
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
| `main.py` | Implemented | FastAPI app with env-driven `CORSMiddleware` and routes `/api/health`, `/api/embed`, and `/api/retrieve`. |
| `poc/config.py` | Implemented | Reads environment variables for model name, cache directories, ChromaDB HNSW settings, collection reset interval, defaults, and `CORS_ALLOWED_ORIGINS`. |
| `poc/embeddings.py` | Implemented | Thread-safe lazy singleton around `fastembed.TextEmbedding`. Redirects HuggingFace/Xet/XDG caches to writable storage, loads offline-first (`local_files_only=True`), and falls back to downloading into `/tmp/fastembed_cache`. |
| `poc/encoding.py` | Implemented | Encodes and decodes embedding vectors in `json_float`, lossless `base64_f32`, and compact `base64_f16` formats with strict validation. |
| `poc/vector_store.py` | Implemented | Manages an in-memory `chromadb.EphemeralClient(settings=Settings(allow_reset=True))` with tuned HNSW parameters, warm `(workspace_id, workspace_hash)` caching, atomic collection swap with rollback, and periodic `client.reset()`. |
| `poc/schemas.py` | Implemented | Pydantic request/response contracts enforcing non-empty fields, valid encoding combinations, and top-`k` bounds (`1–20`). |
| `poc/metrics.py` | Implemented | Stdlib-only process RSS and peak memory reporting across Linux (`/proc/self/status`), Windows (`GetProcessMemoryInfo`), and other POSIX platforms (`resource`). |

### Frontend (`frontend/src/`)

| Area | Status | Responsibility |
|---|---|---|
| `layouts/AppLayout.tsx` | Implemented | Responsive 3-column desktop shell (sidebar, main workspace, assistant panel) collapsing into slide-over drawers on smaller viewports. |
| `components/` | Implemented | `Logo`, `ConnectionStatus`, `Sidebar`, `AssistantPanel` (disabled chat input), `EmptyDocumentsState`, and `PlaceholderNotice`. |
| `pages/` | Implemented (placeholders) | `WorkspacePage`, `DocumentsPage`, `HistoryPage`, and `SettingsPage` routed via React Router v7. |
| `services/config.ts` | Implemented | Centralizes `VITE_API_BASE_URL` and `VITE_API_TIMEOUT_MS` resolution. Falls back to `http://127.0.0.1:8000` only during local Vite development. |
| `services/apiClient.ts` | Implemented | Typed `fetch` wrapper with `AbortController` timeouts, JSON content-type checks, and sanitized error messages (`ApiClientError`). |
| `services/healthService.ts` | Implemented | Validates `GET /api/health` responses and measures client-side roundtrip latency. |
| `hooks/useBackendHealth.ts` | Implemented | Runs one health check on startup and exposes a manual `retry()` callback without continuous background polling. |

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

---

## 5. Planned End-to-End Retrieval Flow

1. User uploads documents in the browser and extracts text into chunks (planned).
2. Embeddings are computed once per chunk and persisted alongside text and metadata in **IndexedDB** (planned).
3. When the user asks a question, the browser computes or reads the workspace hash and sends a lightweight probe to `POST /api/retrieve`.
4. On HTTP `409 WORKSPACE_CACHE_MISS`, the browser automatically retries using `base64_f16` (or lossless `base64_f32`) chunks from IndexedDB.
5. FastAPI embeds only the incoming question with FastEmbed, retrieves top-`k` chunks via ChromaDB, and passes the retrieved context to **Gemini** to generate a cited answer (planned).
