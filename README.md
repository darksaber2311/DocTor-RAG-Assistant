# DocTor — Enterprise RAG Knowledge Assistant

Your documents. One intelligent assistant.

DocTor is a lightweight enterprise Retrieval-Augmented Generation (RAG) workspace designed to run on zero-cost serverless infrastructure. By storing document chunks and precomputed embeddings in the browser and using an ephemeral serverless Python backend for query embedding and vector retrieval, DocTor aims to provide fast semantic search and grounded Q&A without paid vector databases or dedicated VMs.

> **Project status:** **Phases 0–6 implemented and locally verified** (including live `gemini-3.5-flash-lite` RAG E2E tests and Phase 6 anonymous auth/isolation hardening). Only the **Phase 0–0.3 FastAPI retrieval backend** is currently deployed on Vercel Hobby at `https://doctor-rag.vercel.app`; **Phases 2–6 backend updates and the React frontend are not yet deployed**. IndexedDB storage is **local to this browser only** (no cloud sync, user accounts, or cross-device sync).

---

## Key Features

### Implemented
- **Serverless retrieval backend (`FastAPI`):** Phase 0–0.3 endpoints (`/api/health`, `/api/embed`, `/api/retrieve`) deployed at `https://doctor-rag.vercel.app`.
- **Document ingestion pipeline (`POST /api/ingest`, local — not yet deployed):** Uploads PDF, DOCX, and TXT files (up to `4.0 MiB`), performs MIME/extension cross-checks, PDF page-cap (`MAX_PDF_PAGES=200`), DOCX ZIP-bomb/XXE checks, extracted-text (`250,000` chars) and chunk-count (`200`/doc) limits, text extraction (PDF page metadata, DOCX paragraph/table ordering, TXT encoding fallback), conservative cleaning, boundary-aware overlapping chunking, deterministic SHA-256 ID generation, 384-dim `BAAI/bge-small-en-v1.5` embeddings, and compact `base64_f16` serialization. Returns structured results without persisting them server-side.
- **FastEmbed query and batch embeddings:** Uses `BAAI/bge-small-en-v1.5` (384-dim) with instance-level caching and writable `/tmp` cache handling for Vercel.
- **In-memory ChromaDB retrieval:** Uses ChromaDB `1.5.9` with tuned HNSW parameters, atomic collection swaps, rollback on failed syncs, and periodic resets to maintain recall and bound memory.
- **Compact vector transfer:** Supports `json_float`, lossless `base64_f32`, and `base64_f16` payload encodings.
- **Warm-cache protocol with fallback:** Reuses loaded workspace collections when `(workspace_id, workspace_hash)` matches and returns HTTP `409 WORKSPACE_CACHE_MISS` on cold starts or mismatches.
- **Browser-local IndexedDB persistence (`doctor_workspace_db`, local — Phase 3):** Persists workspace metadata (stable `workspaceId`, `workspaceHash`, counts), document metadata/stats/warnings (plus the original uploaded `Blob`), and compact `base64_f16` chunks/embeddings across refreshes. Supports startup restoration, document listing, atomic document+chunk deletion, explicit storage error states, and sync-ready payload builders (`buildRetrieveProbePayload`, `buildRetrieveSyncPayload`). **Local to the current browser only** — not cloud-synced or cross-device.
- **Grounded RAG answer generation & citations (`POST /api/chat`, local — Phase 5):** Uses the official `google-genai` SDK (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `30s` timeout, default sampling / no explicit `temperature`, `GEMINI_MAX_OUTPUT_TOKENS=1024`) strictly on the backend with `GEMINI_API_KEY` kept server-side. Retrieves context from ChromaDB (reusing warm-cache probes and strict `409 WORKSPACE_CACHE_MISS` recovery), bounds context via `RAG_MAX_CONTEXT_CHUNKS` (default `5`, clamped `1–20`) and `RAG_MAX_CONTEXT_CHARS` (default `12000`, no mid-chunk truncation) prior to building citations, wraps retrieved passages in XML-delimited `<context>` / `<source>` blocks with untrusted-data prompt-injection rules and closing-tag neutralization (defense-in-depth; not a universal guarantee), returns an explicit insufficient-context response when retrieval is empty, maps upstream failures to safe HTTP codes (`503`/`429`/`504`/`502`), sanitizes generic HTTP `500` responses, and attaches validated `CitationRecord`s derived solely from actual retrieved chunks.
- **Browser-local conversation history (IndexedDB v2, local — Phase 5):** Stores conversations and ordered messages (with timestamps and citations) in separate `conversations` and `messages` stores via a safe additive v1 → v2 migration that preserves existing documents and chunks. Supports creating, reopening, and deleting conversations.
- **Responsive frontend chat, documents & history UI (`React + TypeScript`, local):** Primary **Ask your documents** chat workspace with expandable source citation excerpts, collapsible Phase 4 retrieval inspector, multi-file **Documents** upload queue with independent expandable **Details** panels, **Chat history** management page, and live backend health indicator.
- **Environment-driven configuration & CORS:** Separate `.env.example` templates for frontend and backend, with timeout handling and sanitized client errors.
- **Anonymous workspace isolation & public-access hardening (Phase 6, local — not yet deployed):** Zero-account HMAC-SHA256–signed capability tokens (`POST /api/workspace/token`, `X-Workspace-Token`, bound to server-issued CSPRNG 128-bit `ws_<32-hex>` IDs) enforced across `/api/ingest`, `/api/retrieve`, `/api/chat`, and `/api/embed` (`401` on missing/invalid/expired tokens, `403 WORKSPACE_ID_MISMATCH` on body ID spoofing). **Fail-closed production config:** when `VERCEL=1` (or `true`/`yes`), a missing or `< 32`-character trimmed `WORKSPACE_TOKEN_SECRET` fails closed with HTTP `503 WORKSPACE_AUTH_NOT_CONFIGURED`; ephemeral per-process secrets are used for local development only. Includes an isolated bounded multi-workspace LRU ChromaDB cache (`CHROMA_MAX_CACHED_WORKSPACES=4`), configurable document/chunk/query/context/output limits, best-effort per-instance sliding-window rate limiting & concurrency guards (`HTTP 429` + `Retry-After`), early `Content-Length` rejection (`413 REQUEST_TOO_LARGE`), MIME/DOCX ZIP-bomb/XXE/PDF-page validation, strict `extra="forbid"` Pydantic schemas, and HTTP security headers (`nosniff`, `DENY`, `no-referrer`, `no-store` on `/api/*`). *(No signup/login required; counters are instance-local and reset on cold starts — globally strict cross-instance rate limits would require shared external storage not used on the free Hobby plan.)*

### Planned (Future Phases)
- OCR support for scanned/image-only PDFs (currently rejected with an explicit error).
- Optional relevance threshold calibration for weakly relevant retrieval matches.
- Workspace settings page (`SettingsPage.tsx` is currently a placeholder) and production Vercel deployment of Phases 2–6 and the frontend.

---

## How It Works

The intended end-to-end RAG workflow minimizes server cost and data retention:

1. **Bootstrap anonymous workspace session (implemented locally — Phase 6):** On the first protected request (or near expiry), `workspaceAuth.ts` calls `POST /api/workspace/token`, receives a server-issued `workspace_id` (`ws_<32-hex>`) and HMAC-SHA256–signed token, persists them in IndexedDB `workspace` metadata, and attaches `X-Workspace-Token` to `/api/ingest`, `/api/retrieve`, `/api/chat`, and `/api/embed`. Expired/invalid tokens trigger a single transparent renewal.
2. **Ingest once & store locally (implemented locally — Phases 2–3):** Documents (`PDF`, `DOCX`, `TXT`) are uploaded to `POST /api/ingest`, validated against MIME/size/page/ZIP/XXE/chunk limits, extracted, cleaned, split into overlapping chunks with metadata, and embedded once with `BAAI/bge-small-en-v1.5`. The browser saves document metadata, original file `Blob`, and compact `base64_f16` chunks/embeddings locally in **IndexedDB** (no server persistence, no cloud sync).
3. **Send a question (implemented locally — Phases 4–5):** The user enters a question in the **Ask your documents** chat workspace (or the collapsible **Retrieval inspector**); the client sends `X-Workspace-Token` and a lightweight `(workspace_id, workspace_hash, question)` probe from IndexedDB to `POST /api/chat` or `POST /api/retrieve` (without resending document vectors on warm hits).
4. **Sync only when needed (implemented locally — Phases 4–5):** If the serverless instance does not hold that `(workspace_id, workspace_hash)` in its bounded LRU cache (cold start, restart, eviction, or after upload/delete), it responds with HTTP `409 WORKSPACE_CACHE_MISS`, and the client automatically retries once (preserving `X-Workspace-Token`) with compact `base64_f16` embeddings from IndexedDB.
5. **Retrieve context (backend implemented; isolated LRU cache local):** FastAPI embeds only the incoming question via FastEmbed and performs HNSW similarity search in that workspace's isolated in-memory ChromaDB collection (ephemeral cache only — IndexedDB remains the source of truth).
6. **Generate grounded answer (implemented locally — Phase 5):** `POST /api/chat` bounds retrieved ChromaDB chunks via `RAG_MAX_CONTEXT_CHUNKS` and `RAG_MAX_CONTEXT_CHARS`, passes them to Gemini (`google-genai`, `GEMINI_API_KEY` backend-only) inside XML-delimited `<context>` / `<source>` tags, returns a grounded answer with validated `CitationRecord`s derived solely from supplied chunks, and saves the exchange locally in IndexedDB v2 conversation history.

---

## Technology Stack

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 18, TypeScript, Vite 6, Tailwind CSS v4, React Router v7 | Implemented (chat, history, multi-file upload queue, Details, retrieval inspector, `workspaceAuth.ts` — local) |
| Frontend Tests | Vitest 4, `fake-indexeddb` | Implemented (`33/33` unit tests — local) |
| Icons | `lucide-react` | Implemented |
| Backend | Python 3.12, FastAPI, Pydantic | Implemented (Phase 0–0.3 deployed; Phases 2–6 local) |
| Document Parsing | `pypdf`, `python-docx`, `python-multipart` | Implemented (local, not yet deployed) |
| Embeddings | FastEmbed (`BAAI/bge-small-en-v1.5`, 384-dim ONNX) | Implemented (deployed) |
| Vector Database | ChromaDB `1.5.9` (`EphemeralClient`, in-memory HNSW; multi-workspace LRU local) | Implemented (Phase 0–0.3 deployed; LRU isolation local) |
| Hosting | Vercel Hobby (Phase 0–0.3 backend live; Phases 2–6 backend + frontend pending) | Partial |
| Client Persistence | Browser IndexedDB (`doctor_workspace_db` v2, local-only) | Implemented (local, no cloud sync) |
| LLM | Gemini API (`google-genai`, default `gemini-3.5-flash-lite`, `ThinkingLevel.LOW`) | Implemented & live-verified locally (backend-only key) |
| Security & Limits | HMAC-SHA256 tokens (`poc/auth.py`), in-memory rate/concurrency guards (`poc/rate_limit.py`) | Implemented & verified locally (not yet deployed) |

---

## System Architecture

```mermaid
flowchart TB
  subgraph Client["Browser Client (Local)"]
    UI["React + TypeScript UI (ChatWorkspace, Documents, History)"]
    AuthClient["workspaceAuth.ts (X-Workspace-Token + renewal)"]
    IDB[("IndexedDB: doctor_workspace_db v2 (Local-Only Source of Truth)")]
  end

  subgraph API["FastAPI Backend (Phase 0–0.3 on Vercel; Phases 2–6 Local)"]
    Middleware["Security Headers, Size Pre-check & CORS"]
    Auth["poc/auth.py (HMAC-SHA256 Tokens; Fail-Closed on VERCEL=1)"]
    RL["poc/rate_limit.py (Instance-Local Limits & Concurrency)"]
    FastAPI["FastAPI (/health, /workspace/token, /embed, /retrieve, /ingest, /chat)"]
    FastEmbed["FastEmbed: bge-small-en-v1.5 (384-dim)"]
    Chroma["ChromaDB 1.5.9 Multi-Workspace LRU Cache (max 4, ephemeral)"]
  end

  subgraph External["External Services"]
    HF["HuggingFace Hub Model Weights"]
    Gemini["Gemini API: gemini-3.5-flash-lite (Local Verified)"]
  end

  UI <-->|"Docs, chunks, token & chat history (local)"| IDB
  UI -->|"Request token if missing/expiring"| AuthClient
  AuthClient -->|"POST /api/workspace/token"| Middleware
  AuthClient <-->|"Persist/read ws_<32-hex> & token"| IDB
  UI -->|"X-Workspace-Token + ingest / probe / 409 full-sync"| Middleware
  Middleware --> FastAPI
  FastAPI --> Auth
  FastAPI --> RL
  FastAPI -->|"Embed chunks / question"| FastEmbed
  FastEmbed -.->|"Cold cache download to /tmp"| HF
  FastAPI -->|"Isolated workspace HNSW search"| Chroma
  Chroma -->|"Top-k chunks (capped by chunks & chars limits)"| FastAPI
  FastAPI -->|"XML-delimited context + question"| Gemini
  Gemini -->|"Grounded answer"| FastAPI
  FastAPI -->|"Answer + validated citations"| UI
```

For full technical details, see:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Current vs. target architecture and API contracts.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Vercel Hobby deployment details, limits, and caching strategy.
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md) — Verified local and live performance and accuracy measurements.
- [docs/ENGINEERING-DECISIONS.md](docs/ENGINEERING-DECISIONS.md) — Design rationale, ChromaDB lifecycle fix, and trade-offs.

---

## Screenshots

Screenshots will be added once visual assets are captured.

| Desktop Workspace | Mobile Workspace |
|---|---|
| *Placeholder: Desktop layout screenshot (sidebar, workspace, assistant panel)* | *Placeholder: Mobile layout screenshot (header, drawers, compact status badge)* |

---

## Getting Started

The backend and frontend run independently during local development.

### Prerequisites
- Python `3.12`
- Node.js `18+` and `npm`

### 1. Backend (FastAPI)

```powershell
# Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install backend + local development dependencies
pip install -r requirements-dev.txt

# Optional: copy environment template
Copy-Item .env.example .env

# Start FastAPI on http://127.0.0.1:8000 (loads .env for GEMINI_API_KEY & settings)
uvicorn main:app --reload --env-file .env
```

> **Local vs. production auth:** Outside Vercel production, `WORKSPACE_TOKEN_SECRET` is optional — the backend falls back to a per-process ephemeral CSPRNG secret for local development only (tokens reset if you restart the server). When `VERCEL=1` is set in production, `WORKSPACE_TOKEN_SECRET` (`>= 32` trimmed characters) is **mandatory**; missing or shorter values fail closed with HTTP `503 WORKSPACE_AUTH_NOT_CONFIGURED`.

Verify the backend is running by opening `http://127.0.0.1:8000/api/health`.

### 2. Frontend (React + Vite)

In a separate terminal:

```powershell
cd frontend
npm install

# Optional: copy environment template (dev defaults to http://127.0.0.1:8000)
Copy-Item .env.example .env.local

# Start Vite on http://localhost:5173
npm run dev
```

To run tests, typecheck, and build the frontend:

```powershell
# Backend unit, ingestion & security tests (from repo root)
python -m unittest tests/test_chat.py tests/test_ingestion.py tests/test_phase6_security.py -v

# Frontend unit tests, typecheck & production build
cd frontend
npm test
npm run typecheck
npm run build
```

---

## Environment Variables

Copy the templates without committing local `.env` files or secrets.

### Backend (`.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| `EMBEDDING_MODEL_NAME` | `BAAI/bge-small-en-v1.5` | FastEmbed model identifier |
| `FASTEMBED_CACHE_PATH` | OS temp dir + `/fastembed_cache` | Writable model cache path (`/tmp/fastembed_cache` on Vercel) |
| `FASTEMBED_BUNDLED_DIR` | `./model_cache` | Optional read-only bundled model directory |
| `CHROMA_HNSW_SPACE` | `cosine` | Distance metric for ChromaDB HNSW index |
| `CHROMA_EF_CONSTRUCTION` | `200` | HNSW index construction parameter |
| `CHROMA_MAX_NEIGHBORS` | `32` | HNSW max neighbors (`M`) parameter |
| `CHROMA_EF_SEARCH` | `200` | HNSW query search parameter |
| `CHROMA_RESET_EVERY_N_ROTATIONS` | `8` | Interval for periodic in-memory client reset |
| `MAX_UPLOAD_SIZE_MB` | `4.0` | Maximum upload size in MiB for `POST /api/ingest` |
| `CHUNK_SIZE_CHARS` | `1000` | Default target chunk size in characters (`100–4000`) |
| `CHUNK_OVERLAP_CHARS` | `150` | Default character overlap between consecutive chunks |
| `DEFAULT_INGEST_ENCODING` | `base64_f16` | Default embedding encoding returned by `/api/ingest` |
| `GEMINI_API_KEY` | *(required for `/api/chat`)* | Backend-only Gemini API key (never expose to frontend) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Configurable Gemini model used for RAG generation |
| `GEMINI_TIMEOUT_SECONDS` | `30` | Timeout for Gemini API requests |
| `RAG_MAX_CONTEXT_CHUNKS` | `5` | Max retrieved chunks supplied to Gemini (clamped `1–20`) |
| `RAG_MAX_CONTEXT_CHARS` | `12000` | Max total character budget for context chunks supplied to Gemini (no mid-chunk truncation) |
| `GEMINI_MAX_OUTPUT_TOKENS` | `1024` | Max output tokens requested from Gemini (clamped `64–8192`) |
| `WORKSPACE_TOKEN_SECRET` | *(required on Vercel; ephemeral locally)* | HMAC-SHA256 signing secret (`>= 32` trimmed chars). Fails closed with `503 WORKSPACE_AUTH_NOT_CONFIGURED` when `VERCEL=1` and unset/too short |
| `WORKSPACE_TOKEN_REQUIRED` | `true` | Enforce `X-Workspace-Token` on `/api/ingest`, `/api/retrieve`, `/api/chat`, and `/api/embed` |
| `WORKSPACE_TOKEN_TTL_SECONDS` | `604800` | Anonymous workspace token lifetime in seconds (`7` days; minimum `60`) |
| `CHROMA_MAX_CACHED_WORKSPACES` | `4` | Max isolated workspace collections retained in the LRU ChromaDB cache |
| `MAX_DOCUMENTS_PER_WORKSPACE` | `25` | Max documents accepted per workspace sync payload |
| `MAX_WORKSPACE_TOTAL_CHUNKS` | `1000` | Max total chunks accepted per workspace sync payload |
| `MAX_CHUNKS_PER_DOC` | `200` | Max chunks permitted from a single ingested document |
| `MAX_EXTRACTED_CHARS_PER_DOC` | `250000` | Max raw extracted characters per document |
| `MAX_PDF_PAGES` | `200` | Max pages allowed in an uploaded PDF |
| `MAX_QUESTION_LENGTH` | `1000` | Max character length for query/question fields |
| `MAX_EMBED_BATCH_TEXTS` | `64` | Max items in `POST /api/embed` `texts` list |
| `MAX_EMBED_TEXT_CHARS` | `4000` | Max character length per item in `POST /api/embed` `texts` |
| `MAX_JSON_REQUEST_BYTES` | `4500000` | `Content-Length` pre-check cap for non-upload JSON requests |
| `RATE_LIMIT_ENABLED` | `true` | Enable best-effort per-instance sliding-window rate limiting |
| `RATE_LIMIT_TOKEN_PER_MIN` | `20` | Per-IP limit/min for `POST /api/workspace/token` |
| `RATE_LIMIT_INGEST_PER_MIN` | `10` | Per-IP and per-workspace limit/min for `POST /api/ingest` |
| `RATE_LIMIT_CHAT_PER_MIN` | `10` | Per-IP and per-workspace limit/min for `POST /api/chat` |
| `RATE_LIMIT_CHAT_PER_DAY` | `60` | Per-IP daily limit for `POST /api/chat` (instance-local) |
| `RATE_LIMIT_RETRIEVE_PER_MIN` | `30` | Per-IP and per-workspace limit/min for `POST /api/retrieve` |
| `RATE_LIMIT_EMBED_PER_MIN` | `15` | Per-IP and per-workspace limit/min for `POST /api/embed` |
| `MAX_CONCURRENT_INGEST` | `2` | Max concurrent `/api/ingest` calls per instance |
| `MAX_CONCURRENT_CHAT` | `3` | Max concurrent `/api/chat` calls per instance |

*(Additional DOCX archive safety defaults in `poc/config.py`: `MAX_DOCX_ARCHIVE_ENTRIES=1000`, `MAX_DOCX_UNCOMPRESSED_BYTES=20971520`, `MAX_DOCX_SINGLE_ENTRY_BYTES=10485760`, `MAX_DOCX_COMPRESSION_RATIO=100`.)*

### Frontend (`frontend/.env.example`)

| Variable | Default (dev) | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | FastAPI backend base URL (use `https://doctor-rag.vercel.app` for deployed backend) |
| `VITE_API_TIMEOUT_MS` | `8000` | Request timeout in milliseconds |

---

## Project Roadmap

- [x] **Feasibility & Backend Validation (Phase 0–0.3):** FastAPI + FastEmbed + in-memory ChromaDB deployed and validated on Vercel Hobby, including compact `base64_f16`/`base64_f32` encodings, warm-cache `409` fallback, tuned HNSW recall, and atomic collection lifecycle management.
- [x] **Project Foundation (Phase 1):** React + TypeScript + Vite + Tailwind CSS + React Router UI shell, CORS configuration, environment-driven API layer, and live backend health status.
- [x] **Document Ingestion & Processing Pipeline (Phase 2 — verified locally, not yet deployed):** `POST /api/ingest` supporting PDF, DOCX, and TXT extraction, conservative cleaning, boundary-aware overlapping chunking, page metadata, deterministic SHA-256 chunk IDs, 384-dim `BAAI/bge-small-en-v1.5` embeddings, compact `base64_f16` output, and upload/preview UI.
- [x] **Browser-Local IndexedDB Persistence (Phase 3 — verified locally, no cloud sync):** Persistent `documents`, `chunks`, and `workspace` stores (`doctor_workspace_db`), atomic save/delete transactions, startup restoration, saved document management, deterministic `workspaceHash`, and `/api/retrieve` probe/sync payload builders.
- [x] **ChromaDB Retrieval Integration (Phase 4 — verified locally, not yet deployed):** `retrievalService.ts` connecting IndexedDB to `POST /api/retrieve` with warm-cache probes, explicit `409 WORKSPACE_CACHE_MISS` recovery, and a responsive retrieval test UI showing ranked chunks, source filenames, page badges, and distance scores.
- [x] **Gemini Integration, RAG Generation & Conversation History (Phase 5 — implemented & live-verified locally, not yet deployed):** `POST /api/chat` via `google-genai` (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`), XML-delimited prompt-injection hardening, `RAG_MAX_CONTEXT_CHUNKS` enforcement, sanitized HTTP `500` responses, validated source citations, safe IndexedDB v1 → v2 migration adding `conversations` and `messages`, primary `ChatWorkspace` UI with expandable source excerpts, and persistent `HistoryPage`. Verified locally via automated tests and live Gemini E2E tests (Live Tests 1–3, Stage 2 persistence, Stage 3G recovery).
- [x] **Public Application Security, Usage Limits & Reliability (Phase 6 — implemented & verified locally, not yet deployed):** Signed anonymous workspace capability tokens (`POST /api/workspace/token`, `X-Workspace-Token`) with fail-closed `VERCEL=1` `>= 32`-char secret validation (`503 WORKSPACE_AUTH_NOT_CONFIGURED`) and `403 WORKSPACE_ID_MISMATCH` checks, isolated multi-workspace ChromaDB LRU cache (`CHROMA_MAX_CACHED_WORKSPACES=4`), resource/upload/context/output limits, best-effort per-instance rate limiting & concurrency guards (`HTTP 429` + `Retry-After`), DOCX ZIP-bomb/XXE/MIME/PDF-page hardening, strict `extra="forbid"` request schemas, and HTTP security headers.
- [ ] **Deployment & Polish (Pending):** Configure Vercel env vars (`GEMINI_API_KEY`, `WORKSPACE_TOKEN_SECRET`, `VITE_API_BASE_URL`, `CORS_ALLOWED_ORIGINS`), deploy Phase 2–6 backend updates and the separate frontend project, verify live Linux runtime/bundle size, and run live deployed end-to-end checks.
