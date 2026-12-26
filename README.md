# DocTor — Enterprise RAG Knowledge Assistant

Your documents. One intelligent assistant.

DocTor is a lightweight enterprise Retrieval-Augmented Generation (RAG) workspace designed to run on zero-cost serverless infrastructure. By storing document chunks and precomputed embeddings in the browser and using an ephemeral serverless Python backend for query embedding and vector retrieval, DocTor aims to provide fast semantic search and grounded Q&A without paid vector databases or dedicated VMs.

> **Project status:** Early development (under active construction, not yet production-ready). The **Phase 0–0.3 FastAPI retrieval backend** is deployed and validated on Vercel Hobby at `https://doctor-rag.vercel.app`. **Phase 2 document ingestion** (`POST /api/ingest` and the browser upload UI) is implemented and verified **locally** and has **not yet been deployed to Vercel**. Browser-side IndexedDB persistence, Gemini answer generation, and interactive Q&A are planned for Phase 3 and beyond.

---

## Key Features

### Implemented
- **Serverless retrieval backend (`FastAPI`):** Phase 0–0.3 endpoints (`/api/health`, `/api/embed`, `/api/retrieve`) deployed at `https://doctor-rag.vercel.app`.
- **Document ingestion pipeline (`POST /api/ingest`, local — not yet deployed):** Uploads PDF, DOCX, and TXT files (up to `4.0 MiB`), performs text extraction (including PDF page metadata, DOCX paragraph/table ordering, and TXT encoding fallback), conservative cleaning, boundary-aware overlapping chunking, deterministic SHA-256 ID generation, 384-dim `BAAI/bge-small-en-v1.5` embeddings, and compact `base64_f16` serialization. Returns structured results without persisting them server-side.
- **FastEmbed query and batch embeddings:** Uses `BAAI/bge-small-en-v1.5` (384-dim) with instance-level caching and writable `/tmp` cache handling for Vercel.
- **In-memory ChromaDB retrieval:** Uses ChromaDB `1.5.9` with tuned HNSW parameters, atomic collection swaps, rollback on failed syncs, and periodic resets to maintain recall and bound memory.
- **Compact vector transfer:** Supports `json_float`, lossless `base64_f32`, and `base64_f16` payload encodings.
- **Warm-cache protocol with fallback:** Reuses loaded workspace collections when `(workspace_id, workspace_hash)` matches and returns HTTP `409 WORKSPACE_CACHE_MISS` on cold starts or mismatches.
- **Responsive frontend foundation & upload UI (`React + TypeScript`, local):** Clean enterprise SaaS shell with sidebar navigation, a functional **Documents** upload/preview flow (`PDF`, `DOCX`, `TXT`), disabled assistant chat input, and a live backend health indicator (`Connecting`, `Connected`, `Disconnected`) with manual retry.
- **Environment-driven configuration & CORS:** Separate `.env.example` templates for frontend and backend, with timeout handling and sanitized client errors.

### Planned
- Browser-side **IndexedDB** persistence for documents, chunks, and precomputed embeddings (Phase 3).
- Automatic client resynchronization on HTTP `409 WORKSPACE_CACHE_MISS`.
- OCR support for scanned/image-only PDFs (currently rejected with an explicit error).
- **Gemini** integration for grounded answers with source citations.
- Interactive chat, conversation history, and workspace settings.
- Public Vercel deployment of Phase 2 backend updates and the frontend.

---

## How It Works

The intended end-to-end RAG workflow minimizes server cost and data retention:

1. **Ingest once (implemented locally; persistence planned):** Documents (`PDF`, `DOCX`, `TXT`) are uploaded to `POST /api/ingest`, extracted, cleaned, split into overlapping chunks with metadata, and embedded once with `BAAI/bge-small-en-v1.5`. Results are currently previewed in the UI without persistence; saving them locally in **IndexedDB** is planned for Phase 3.
2. **Send a question (planned):** The user submits a query along with a lightweight workspace identifier and hash (without resending document vectors on warm hits).
3. **Sync only when needed (backend implemented):** If the serverless instance does not hold that workspace hash in memory, it responds with HTTP `409 WORKSPACE_CACHE_MISS`, and the client resends compact `base64_f16` (or `base64_f32`) embeddings from IndexedDB.
4. **Retrieve context (backend implemented):** FastAPI embeds only the incoming question via FastEmbed and performs HNSW similarity search in an in-memory ChromaDB collection.
5. **Generate answer (planned):** Retrieved passages are sent with the question to Gemini to produce a grounded answer with source citations.

---

## Technology Stack

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 18, TypeScript, Vite 6, Tailwind CSS v4, React Router v7 | Implemented (shell + upload UI, local) |
| Icons | `lucide-react` | Implemented |
| Backend | Python 3.12, FastAPI, Pydantic | Implemented (Phase 0–0.3 deployed; Phase 2 local) |
| Document Parsing | `pypdf`, `python-docx`, `python-multipart` | Implemented (local, not yet deployed) |
| Embeddings | FastEmbed (`BAAI/bge-small-en-v1.5`, 384-dim ONNX) | Implemented (deployed) |
| Vector Database | ChromaDB `1.5.9` (`EphemeralClient`, in-memory HNSW) | Implemented (deployed) |
| Hosting | Vercel Hobby (Phase 0–0.3 backend live; Phase 2 & frontend pending) | Partial |
| Client Persistence | Browser IndexedDB | Planned (Phase 3) |
| LLM | Gemini API | Planned |

---

## System Architecture

```mermaid
flowchart TB
  subgraph Client["Browser Client"]
    UI["React + TypeScript UI (Implemented: Shell + Upload UI, Local)"]
    IDB[("IndexedDB Persistence (Planned: Phase 3)")]
  end

  subgraph API["FastAPI Backend (Phase 0–0.3 on Vercel; Phase 2 Local)"]
    FastAPI["FastAPI Backend (/health, /embed, /retrieve, /ingest)"]
    FastEmbed["FastEmbed: bge-small-en-v1.5 (Implemented)"]
    Chroma["In-Memory ChromaDB 1.5.9 (Implemented)"]
  end

  subgraph External["External Services"]
    HF["HuggingFace Hub Model Weights"]
    Gemini["Gemini API (Planned)"]
  end

  UI -->|"Health check & POST /api/ingest"| FastAPI
  UI -.->|"Save chunks & vectors (Phase 3)"| IDB
  IDB -.->|"Compact vectors on 409 miss"| FastAPI
  FastAPI -->|"Embed chunks / question"| FastEmbed
  FastEmbed -.->|"Cold cache download to /tmp"| HF
  FastAPI -->|"HNSW search"| Chroma
  Chroma -->|"Top-k chunks"| FastAPI
  FastAPI -.->|"Retrieved context"| Gemini
  Gemini -.->|"Grounded answer & citations"| UI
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

# Start FastAPI on http://127.0.0.1:8000
uvicorn main:app --reload
```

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

To typecheck and build the frontend:

```powershell
cd frontend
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

### Frontend (`frontend/.env.example`)

| Variable | Default (dev) | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | FastAPI backend base URL (use `https://doctor-rag.vercel.app` for deployed backend) |
| `VITE_API_TIMEOUT_MS` | `8000` | Request timeout in milliseconds |

---

## Project Roadmap

- [x] **Feasibility & Backend Validation (Phase 0–0.3):** FastAPI + FastEmbed + in-memory ChromaDB deployed and validated on Vercel Hobby, including compact `base64_f16`/`base64_f32` encodings, warm-cache `409` fallback, tuned HNSW recall, and atomic collection lifecycle management.
- [x] **Project Foundation (Phase 1):** React + TypeScript + Vite + Tailwind CSS + React Router UI shell, CORS configuration, environment-driven API layer, and live backend health status.
- [x] **Document Ingestion & Processing Pipeline (Phase 2 — verified locally, not yet deployed):** `POST /api/ingest` supporting PDF, DOCX, and TXT extraction, conservative cleaning, boundary-aware overlapping chunking, page metadata, deterministic SHA-256 chunk IDs, 384-dim `BAAI/bge-small-en-v1.5` embeddings, compact `base64_f16` output, and temporary upload/preview UI.
- [ ] **Client Persistence & Workspace Sync (Phase 3):** Store ingested documents, chunks, and precomputed embeddings in browser IndexedDB and connect workspaces to `/api/retrieve` with automatic `409` recovery.
- [ ] **Answer Generation & Chat Experience:** Integrate Gemini API for grounded responses, citations, and chat history.
- [ ] **Deployment & Polish:** Deploy Phase 2 backend updates and the frontend (separate Vercel project), configure production CORS, and run end-to-end verification.
