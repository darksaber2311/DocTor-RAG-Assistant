# DocTor — Enterprise RAG Knowledge Assistant

> **Your documents. One intelligent assistant.**

Current stage: **Phase 1 — Project Foundation** (completed locally, awaiting review before deployment or Phase 2).
- **Backend (Phase 0–0.3):** Deployed on Vercel Hobby at `https://doctor-rag.vercel.app` (`FastAPI` + `FastEmbed BAAI/bge-small-en-v1.5` + in-memory `ChromaDB 1.5.9`).
- **Frontend (Phase 1):** React + TypeScript + Vite + Tailwind CSS + React Router shell with responsive layout and live backend connection indicator.

---

## Project Structure

```text
DocTor/
├── main.py                         # FastAPI entrypoint (CORS + /api/health, /api/embed, /api/retrieve)
├── poc/
│   ├── __init__.py
│   ├── config.py                   # Env-driven model, cache, HNSW, lifecycle, and CORS settings
│   ├── embeddings.py               # Offline-first lazy singleton FastEmbed wrapper (/tmp HF/Xet redirects)
│   ├── encoding.py                 # Compact vector codecs: json_float, base64_f32, base64_f16
│   ├── metrics.py                  # Stdlib RSS / peak memory reporter
│   ├── schemas.py                  # Pydantic request/response schemas & validation
│   └── vector_store.py             # In-memory ChromaDB (atomic swap + periodic reset lifecycle)
├── benchmarks/
│   ├── sample_data.py              # Realistic enterprise chunks (30 / 100 / 300) + 5 queries
│   ├── run_benchmarks.py           # Phase 0.1/0.2 benchmark suite (local or `--url`)
│   └── run_lifecycle_tests.py      # Phase 0.3 HNSW lifecycle stress suite (78 requests)
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── tsconfig*.json
│   ├── vite.config.ts
│   ├── .env.example                # VITE_API_BASE_URL & VITE_API_TIMEOUT_MS template
│   └── src/
│       ├── assets/doctor-logo.svg
│       ├── components/             # Logo, ConnectionStatus, Sidebar, AssistantPanel, EmptyDocumentsState, PlaceholderNotice
│       ├── hooks/useBackendHealth.ts
│       ├── layouts/AppLayout.tsx   # Responsive 3-column desktop / drawer mobile shell
│       ├── pages/                  # WorkspacePage, DocumentsPage, HistoryPage, SettingsPage
│       ├── services/               # config.ts, apiClient.ts, healthService.ts
│       ├── types/api.ts            # Strict API response & error types
│       ├── App.tsx
│       ├── index.css
│       └── main.tsx
├── requirements.txt                # Production backend dependencies (no uvicorn/httpx)
├── requirements-dev.txt            # Local dev & benchmark dependencies
├── .env.example                    # Backend env template (no secrets)
├── .python-version                 # Python 3.12
├── .gitignore
├── .vercelignore                   # Excludes .venv, benchmarks, frontend, .env* from backend deploy
└── README.md
```

---

## Local Development

The frontend and backend run independently.

### 1. Backend (FastAPI)

```powershell
# Activate virtual environment (or create with: python -m venv .venv)
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt

# Optional: copy env template
Copy-Item .env.example .env

# Run FastAPI dev server on http://127.0.0.1:8000
uvicorn main:app --reload
```

Verify: `GET http://127.0.0.1:8000/api/health`

### 2. Frontend (React + Vite)

```powershell
cd frontend
npm install

# Optional: copy env template (defaults to http://127.0.0.1:8000 in dev)
Copy-Item .env.example .env.local

# Run Vite dev server on http://localhost:5173
npm run dev
```

Frontend typecheck & production build:

```powershell
cd frontend
npm run typecheck
npm run build
```

---

## Environment Variables

### Backend (root `.env.example`)
| Variable | Default | Purpose |
|---|---|---|
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| `EMBEDDING_MODEL_NAME` | `BAAI/bge-small-en-v1.5` | FastEmbed model |
| `FASTEMBED_CACHE_PATH` | OS temp + `/fastembed_cache` | Writable cache dir (`/tmp/fastembed_cache` on Vercel) |
| `CHROMA_HNSW_SPACE` / `EF_CONSTRUCTION` / `MAX_NEIGHBORS` / `EF_SEARCH` | `cosine` / `200` / `32` / `200` | Tuned ChromaDB 1.5.9 HNSW settings |
| `CHROMA_RESET_EVERY_N_ROTATIONS` | `8` | Periodic `EphemeralClient.reset()` interval |

### Frontend (`frontend/.env.example`)
| Variable | Default (dev) | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | Base URL for FastAPI backend (`https://doctor-rag.vercel.app` in prod) |
| `VITE_API_TIMEOUT_MS` | `8000` | Request timeout in milliseconds |

---

## Recommended Vercel Deployment Arrangement (Not Yet Deployed)

Keep the frontend and backend as **two separate Vercel projects** on the free Hobby plan (leaving `teleported` and `teleported-backend` completely untouched):

1. **Backend — existing project `doctor-rag`** (`prj_3G6T3nuxc0K4J9hnIjBC30rhS9ln`)
   - Root directory: repository root (`.`).
   - `.vercelignore` excludes `frontend/` so the backend bundle stays lean (`131.40 MB` optimized).
   - Once the frontend URL is known, add `CORS_ALLOWED_ORIGINS=https://<frontend-domain>` in `doctor-rag` environment variables and redeploy.
2. **Frontend — proposed new project `doctor-web`**
   - Root directory: `frontend`.
   - Framework preset: Vite (`npm run build`, output `dist`).
   - Environment variable: `VITE_API_BASE_URL=https://doctor-rag.vercel.app`.
   - Add a `vercel.json` SPA rewrite (`/* -> /index.html`) inside `frontend/` when ready to deploy so deep links like `/documents` resolve on reload.

---

## Phase 0 / 0.3 Summary (Preserved)

- **Bundle size on Vercel:** `382.13 MB` raw, auto-optimized to `131.40 MB` (`uv` install in `3.41 s`).
- **Cold model download (`iad1`):** `1.61 s` (`64.07 MB` weights redirected to `/tmp`).
- **Phase 0.3 live lifecycle validation (78 requests, `base64_f16`):**
  - `22/22` unchanged workspace hits (`0` reinserts, `20.39 ms` avg server time).
  - Rollback safety test passed (`400` on duplicate IDs preserved active workspace).
  - `52/52` (100%) top-1 across 16 rotations (`30 / 100 / 300` chunks).
  - Flat 300-chunk insert latency (`250.7 → 262.5 ms`) and `376.09 MB` RSS (~18% of 2 GB Hobby limit).
