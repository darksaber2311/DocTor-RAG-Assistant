# Deployment

This document covers DocTor's actual backend deployment on Vercel's free Hobby plan, platform constraints verified during live testing, and the planned deployment layout for the frontend.

---

## 1. Current Deployment Status

| Component | Status | Platform | URL / Identifier |
|---|---|---|---|
| **Backend API — Phase 0–0.3** (`main.py`, `poc/`) | Deployed & validated | Vercel Hobby (`iad1`, Python `3.12.16`) | `https://doctor-rag.vercel.app` (project `doctor-rag`, ID `prj_3G6T3nuxc0K4J9hnIjBC30rhS9ln`) |
| **Backend API — Phases 2–6** (`POST /api/ingest`, `POST /api/chat`, `POST /api/workspace/token`, `poc/ingestion/`, `poc/rag.py`, `poc/auth.py`, `poc/rate_limit.py`, multi-workspace LRU cache) | Verified locally incl. live Gemini & Phase 6 security tests (not yet deployed) | Planned update to `doctor-rag` | Local `http://127.0.0.1:8000` |
| **Frontend App** (`frontend/`) | Local only (not yet deployed) | Planned separate Vercel Hobby project | Proposed name: `doctor-web` |

No paid features, billing upgrades, or Vercel Large Functions opt-ins are enabled.

---

## 2. Backend Deployment Configuration

- **Zero-config detection:** No `vercel.json` is used at the repository root. Vercel detects FastAPI automatically via `main.py` (exposing `app`) and `requirements.txt`, targeting Python `3.12` via `.python-version`.
- **Production vs. dev dependencies:** `requirements.txt` contains `fastapi`, `fastembed`, `chromadb`, and (added locally in Phases 2 & 5, not yet deployed) `pypdf`, `python-docx`, `python-multipart`, and `google-genai`. Local-only tools (`uvicorn`, `httpx`) live in `requirements-dev.txt`.
- **Upload exclusions (`.vercelignore`):** Excludes `.venv/`, `__pycache__/`, `*.py[cod]`, `.git/`, `.gitignore`, `benchmarks/`, `tests/`, `frontend/`, `fastembed_cache/`, `model_cache/`, `README.md`, `.env*`, and `requirements-dev.txt`. *(Note: `docs/` is not currently excluded in `.vercelignore`.)*
- **Actual live bundle size (Phase 0–0.3, from Vercel build logs; pre-Phase 2 deps):**
  - Raw Python dependency bundle: **`382.13 MB`** (triggers Vercel's automatic optimization: *"Bundle size (382.13 MB) exceeds the standard size; optimizing dependencies."*).
  - Final deployed `/fastapi` function size: **`131.40 MB`** (with `_vc_pycache/tmp/_vc_deps: 89.45 MB` and `_uv/uv: 36.63 MB`).
  - Cold runtime dependency installation via `uv` (`0.13.9`): **`3.41 s`** (observed in live logs).
  - Build cache uploaded: `119.84 MB`.

---

## 3. Vercel Hobby Constraints

| Constraint | Hobby Limit | DocTor Impact & Mitigation |
|---|---|---|
| Python runtime | Python `3.12` (default, Fluid Compute) | Matches `.python-version` (`3.12`). |
| Standard bundle limit | `500 MB` uncompressed (up to `5 GB` with Large Functions beta) | Phase 0–0.3 raw tree was `382.13 MB` (auto-optimized to `131.40 MB` live). Phase 2 + 5 Linux `cp312` wheel contents estimate is **`406.05 MB` uncompressed** (`121.06 MB` compressed) — *not* the verified Vercel deployed bundle size (remote optimization unverified). |
| Function memory | `2,048 MB` (`2 GB`) | Peak observed live RSS after 78 requests and 17 workspace rotations was **`376.09 MB`** (~18% of limit). |
| Execution duration | `300 s` default/max | Cold model download + init took **`1.61–1.63 s`** in `iad1`; warm retrieval requests take **`~20–350 ms`** server time. |
| Request body size | `4.5 MB` (`4,500,000` bytes) | Full `float32` JSON hits 4.5 MB at ~516 chunks (estimated). `base64_f32` increases capacity to ~1,677 chunks and `base64_f16` to ~2,714 chunks theoretically. In Phase 6, `MAX_WORKSPACE_TOTAL_CHUNKS=1000` caps sync payloads earlier for RAM/latency safety. Warm-cache probes are `181–182 bytes`. |
| Filesystem | Read-only except ephemeral `/tmp` | All model caches and HuggingFace/Xet/XDG temp dirs are redirected to `/tmp`. No vectors are persisted on disk. |

---

## 4. Ephemeral Execution & Model Caching Strategy

On Vercel, `$HOME` is read-only. In initial live testing, `fastembed` / `huggingface_hub` / `hf_xet` failed with:

```text
Could not download model from HuggingFace: I/O error: Read-only file system (os error 30)
```

`poc/embeddings.py` solves this before importing `fastembed`:

- Redirects `HF_HOME`, `HF_HUB_CACHE`, `XDG_CACHE_HOME`, and `HF_XET_CACHE` to writable directories alongside `FASTEMBED_CACHE_PATH` (under `/tmp` on Linux).
- Sets `HF_HUB_DISABLE_XET=1` and `HF_HUB_DISABLE_SYMLINKS_WARNING=1`.
- Uses an offline-first load order under a thread lock:
  1. Optional read-only `FASTEMBED_BUNDLED_DIR` (`./model_cache`) with `local_files_only=True`.
  2. Writable `FASTEMBED_CACHE_PATH` (`/tmp/fastembed_cache`) with `local_files_only=True`.
  3. Cold download from HuggingFace Hub into `FASTEMBED_CACHE_PATH`.
- Caches the loaded `TextEmbedding` object at module scope so warm container instances reuse it (`model_load_count == 1`).

Model weights (`Qdrant/bge-small-en-v1.5-onnx-Q`) occupy **`64.07 MB`** on disk. Because live cold download inside Vercel's `iad1` region took only **`1.61–1.63 s`**, weights are **not** bundled into the deployment artifact, keeping the backend bundle lean.

---

## 5. Workspace Resynchronization Strategy

Vercel instances are ephemeral and cannot be assumed to preserve memory between requests or across concurrent containers.

- **Best-effort warm cache:** Phase 0–0.3 tracks a single `(workspace_id, workspace_hash)` collection in RAM; Phase 6 (local, not yet deployed) upgrades this to a bounded multi-workspace LRU `OrderedDict` cache (`CHROMA_MAX_CACHED_WORKSPACES=4`) keyed by authenticated `workspace_id`. In both cases, ChromaDB is ephemeral RAM cache only — IndexedDB remains the persistent browser-side source of truth.
- **Cache hit:** Matching requests skip decoding, clearing, and reinsertion and run only query embedding + ChromaDB HNSW search.
- **Cache miss (`HTTP 409`):** If a client omits `chunks` and the container lacks that workspace hash (cold start, eviction, or routed to a different instance), FastAPI returns:
  ```json
  {
    "code": "WORKSPACE_CACHE_MISS",
    "message": "Requested workspace is not cached on this serverless instance; retry with precomputed 'chunks' from IndexedDB.",
    "workspace_id": "...",
    "workspace_hash": "..."
  }
  ```
- **Client recovery (implemented locally in Phases 4 & 5):** Both `frontend/src/services/retrievalService.ts` and `frontend/src/services/chatService.ts` treat browser IndexedDB as the authoritative source of chunks and embeddings, retrying **once** with compact `base64_f16` payloads strictly when HTTP `409` carries `code: "WORKSPACE_CACHE_MISS"`.

---

## 6. Dependency Footprint Notes

Local Windows `site-packages` measured **`455.77 MB`** total in Phase 5 (`444.84 MB` excluding `pip`, up from `~398.4 MB` pre-Phase 2). Top Windows contributors include `kubernetes` (**`111.05 MB`**), `chromadb_rust_bindings` (`60.46 MB`), `onnxruntime` (`52.15 MB`), `numpy` + `numpy.libs` (`51.28 MB`), `google` (`19.22 MB`), `PIL` (`15.41 MB`), `grpc` (`13.10 MB`), and `cryptography` (`10.81 MB`).

**Linux x86_64 (`cp312`) wheel resolution check (measured via `pip download --only-binary=:all:` across `manylinux2014_x86_64` / `2_17` / `2_28` / `2_31`):**
- All **`104` wheels** (`28` platform-specific binary wheels + `76` pure-Python wheels) resolved cleanly with zero source builds and zero Windows-only incompatibilities (`exit 0`).
- Total wheel archive size: **`121.06 MB` compressed** / **`406.05 MB` uncompressed** dependency contents estimate (without `.pyc` files or Vercel runtime/bundler overhead; compare to Phase 0–0.3 raw Linux bundle `382.13 MB`). This is **not** a verified Vercel function bundle size.
- Largest Linux additions: `cryptography-51.0.1` (`14.65 MB` uncomp / `4.66 MB` whl), `lxml-6.2.1` (`10.96 MB` / `4.88 MB`), `google_genai-3.12.0` (`6.98 MB` / `1.51 MB`), `pypdf-7.4.2` (`1.81 MB` / `0.42 MB`), `python_docx-1.2.0` (`1.48 MB` / `0.24 MB`), `google_auth-2.63.7` (`0.97 MB` / `0.27 MB`), `websockets-17.4` (`0.80 MB` / `0.22 MB`), `cffi-2.1.1` (`0.70 MB` / `0.21 MB`), `python_multipart-0.0.37` (`0.12 MB` / `0.03 MB`).
- **Not yet verified remotely:** Local WSL/Docker are unavailable on this host, so actual Linux `glibc` `.so` import compatibility, Vercel's post-optimization `/fastapi` function size, and live cold-start RSS/latency with Phase 2 + Phase 5 deps remain to be verified during deployment.

By contrast, `pillow` (`15.41 MB` uncompressed on Windows) **is** imported at module load time by `fastembed` (`common/types.py`) and cannot be omitted.

Because Vercel automatically optimized the Phase 0–0.3 raw `382.13 MB` Linux bundle down to `131.40 MB`, no brittle post-install uninstall hack is currently used. Phase 2 and Phase 5 remote Linux packaging, optimization, and runtime compatibility remain **unverified** until deployed.

---

## 7. Planned Frontend Deployment Arrangement

When approved for deployment, deploy the frontend as a **separate Vercel project** (e.g., `doctor-web`) so frontend builds and backend Python builds remain completely isolated:

1. **Frontend project (`doctor-web`):**
   - Root Directory: `frontend`
   - Framework preset: Vite (`npm run build`, output directory `dist`)
   - Environment variable: `VITE_API_BASE_URL=https://doctor-rag.vercel.app`
   - `frontend/vercel.json` is configured with an SPA rewrite (`/((?!assets/|.*\\..*).*)` → `/index.html`) so client-side routes (`/`, `/documents`, `/history`, `/settings`) resolve on page reload without interfering with static assets.
2. **Backend project (`doctor-rag`):**
   - Set `CORS_ALLOWED_ORIGINS` to include the deployed frontend origin (for example `https://doctor-web.vercel.app`) and redeploy `doctor-rag`.
   - Set `GEMINI_API_KEY` (required for `POST /api/chat`), **`WORKSPACE_TOKEN_SECRET`** (`>= 32` random characters after trimming — **mandatory when `VERCEL=1`**, failing closed with HTTP `503 WORKSPACE_AUTH_NOT_CONFIGURED` on token issuance and verification if missing or shorter than 32 trimmed characters; ephemeral per-process fallback is **local development only**), and optionally `WORKSPACE_TOKEN_REQUIRED` (default `true`), `WORKSPACE_TOKEN_TTL_SECONDS` (default `604800`), `CHROMA_MAX_CACHED_WORKSPACES` (default `4`), `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `GEMINI_TIMEOUT_SECONDS` (default `30`), `RAG_MAX_CONTEXT_CHUNKS` (default `5`), `RAG_MAX_CONTEXT_CHARS` (default `12000`), `GEMINI_MAX_OUTPUT_TOKENS` (default `1024`), and `RATE_LIMIT_*` / `MAX_*` variables in Vercel backend environment variables only — **never** expose secrets to `frontend/`.

### Phase 6 Deployment Readiness Assessment (Analysis Only — Not Deployed)
- **Backend (`doctor-rag`):** **Ready for deployment configuration with caveats** — Signed anonymous workspace tokens with fail-closed `VERCEL=1` `>= 32`-char `WORKSPACE_TOKEN_SECRET` validation (`503 WORKSPACE_AUTH_NOT_CONFIGURED`), `403 WORKSPACE_ID_MISMATCH` checks, isolated multi-workspace LRU ChromaDB cache (`CHROMA_MAX_CACHED_WORKSPACES=4`), file/ZIP/XXE/MIME/API limits, strict `extra="forbid"` schemas, security headers, sanitized generic HTTP `500` responses, and best-effort per-instance rate limiting/concurrency guards are all implemented and verified locally. **Limitations requiring future paid/shared infrastructure:** globally strict cross-instance rate limiting and global daily Gemini quota enforcement require shared persistent storage (e.g., Redis/KV), which is **not** used on the free Hobby plan. Actual Linux `glibc` `.so` execution and post-optimization remote function size remain unverified until deployed.
- **Frontend (`doctor-web`):** **Ready for deployment configuration** — `frontend/vercel.json` SPA rewrite and automatic `X-Workspace-Token` session persistence/renewal are in place. Pending deployment env vars: `VITE_API_BASE_URL` (frontend) and `CORS_ALLOWED_ORIGINS` (backend).

---

## 8. Observed Deployment Considerations

- **First cold-start RTT:** On a completely fresh container (after a deploy), the first `/api/health` call in the lifecycle test experienced **`29,315.75 ms`** RTT (while `app_import_ms` inside Python was `576.28 ms`). Subsequent cold/warm starts were significantly faster (`831–889 ms` RTT for `/api/health`, `2,821 ms` RTT for cold `/api/embed` including the `1.61 s` model download).
- **Large JSON uploads over public internet:** One 300-chunk `json_float` (`2.491 MB`) upload hit a transient `RemoteDisconnected` error from India to `iad1` before passing on retry. Prefer `base64_f32` / `base64_f16` encoding with client-side retry logic.
- **Single-instance observation:** Rapid sequential live tests were routed by Vercel Hobby to a single warm container (`iad1`). True multi-instance routing relies on the `409 WORKSPACE_CACHE_MISS` recovery contract.
