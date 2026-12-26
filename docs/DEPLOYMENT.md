# Deployment

This document covers DocTor's actual backend deployment on Vercel's free Hobby plan, platform constraints verified during live testing, and the planned deployment layout for the frontend.

---

## 1. Current Deployment Status

| Component | Status | Platform | URL / Identifier |
|---|---|---|---|
| **Backend API — Phase 0–0.3** (`main.py`, `poc/`) | Deployed & validated | Vercel Hobby (`iad1`, Python `3.12.16`) | `https://doctor-rag.vercel.app` (project `doctor-rag`, ID `prj_3G6T3nuxc0K4J9hnIjBC30rhS9ln`) |
| **Backend API — Phase 2 ingestion** (`POST /api/ingest`, `poc/ingestion/`) | Verified locally (not yet deployed) | Planned update to `doctor-rag` | Local `http://127.0.0.1:8000` |
| **Frontend App** (`frontend/`) | Local only (not yet deployed) | Planned separate Vercel Hobby project | Proposed name: `doctor-web` |

No paid features, billing upgrades, or Vercel Large Functions opt-ins are enabled.

---

## 2. Backend Deployment Configuration

- **Zero-config detection:** No `vercel.json` is used at the repository root. Vercel detects FastAPI automatically via `main.py` (exposing `app`) and `requirements.txt`, targeting Python `3.12` via `.python-version`.
- **Production vs. dev dependencies:** `requirements.txt` contains `fastapi`, `fastembed`, `chromadb`, and (added locally in Phase 2, not yet deployed) `pypdf`, `python-docx`, and `python-multipart`. Local-only tools (`uvicorn`, `httpx`) live in `requirements-dev.txt`.
- **Upload exclusions (`.vercelignore`):** Excludes `.venv/`, `__pycache__/`, `*.py[cod]`, `.git/`, `.gitignore`, `benchmarks/`, `tests/`, `frontend/`, `fastembed_cache/`, `model_cache/`, `README.md`, `.env*`, and `requirements-dev.txt`.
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
| Standard bundle limit | `500 MB` uncompressed (up to `5 GB` with Large Functions beta) | Raw tree is `382.13 MB`; Vercel auto-optimizes the deployed function to `131.40 MB` without enabling Large Functions. |
| Function memory | `2,048 MB` (`2 GB`) | Peak observed live RSS after 78 requests and 17 workspace rotations was **`376.09 MB`** (~18% of limit). |
| Execution duration | `300 s` default/max | Cold model download + init took **`1.61–1.63 s`** in `iad1`; warm retrieval requests take **`~20–350 ms`** server time. |
| Request body size | `4.5 MB` (`4,500,000` bytes) | Full `float32` JSON hits 4.5 MB at ~516 chunks (estimated). `base64_f32` increases capacity to ~1,677 chunks and `base64_f16` to ~2,714 chunks. Warm-cache probes are `181–182 bytes`. |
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

- **Best-effort warm cache:** Each container tracks the `(workspace_id, workspace_hash)` currently loaded in its in-memory ChromaDB collection.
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
- **Client recovery (planned in frontend):** Browser IndexedDB holds the authoritative copy of chunks and embeddings and retries transparently with compact `base64_f16` (or `base64_f32`) payloads.

---

## 6. Dependency Footprint Notes

Local Windows `site-packages` measured **`~398.4 MB`** (excluding `pip`). The largest contributor is `kubernetes` (**`111.03 MB`** uncompressed from a `7.16 MB` compressed pure-Python wheel), declared unconditionally by `chromadb==1.5.9` even though `EphemeralClient()` never imports it (verified via import blocker). It is only referenced in `chromadb/segment/impl/distributed/segment_directory.py` and internal distributed tests.

By contrast, `pillow` (`15.41 MB` uncompressed on Windows) **is** imported at module load time by `fastembed` (`common/types.py`) and cannot be omitted.

Because Vercel automatically optimizes the raw `382.13 MB` Linux bundle down to `131.40 MB`, no brittle post-install uninstall hack is currently used.

---

## 7. Planned Frontend Deployment Arrangement

When approved for deployment, deploy the frontend as a **separate Vercel project** (e.g., `doctor-web`) so frontend builds and backend Python builds remain completely isolated:

1. **Frontend project (`doctor-web`):**
   - Root Directory: `frontend`
   - Framework preset: Vite (`npm run build`, output directory `dist`)
   - Environment variable: `VITE_API_BASE_URL=https://doctor-rag.vercel.app`
   - Add `frontend/vercel.json` with an SPA rewrite (`/*` → `/index.html`) so client-side routes such as `/documents`, `/history`, and `/settings` resolve on page reload.
2. **Backend project (`doctor-rag`):**
   - Set `CORS_ALLOWED_ORIGINS` to include the deployed frontend origin (for example `https://doctor-web.vercel.app`) and redeploy `doctor-rag`.

---

## 8. Observed Deployment Considerations

- **First cold-start RTT:** On a completely fresh container (after a deploy), the first `/api/health` call in the lifecycle test experienced **`29,315.75 ms`** RTT (while `app_import_ms` inside Python was `576.28 ms`). Subsequent cold/warm starts were significantly faster (`831–889 ms` RTT for `/api/health`, `2,821 ms` RTT for cold `/api/embed` including the `1.61 s` model download).
- **Large JSON uploads over public internet:** One 300-chunk `json_float` (`2.491 MB`) upload hit a transient `RemoteDisconnected` error from India to `iad1` before passing on retry. Prefer `base64_f32` / `base64_f16` encoding with client-side retry logic.
- **Single-instance observation:** Rapid sequential live tests were routed by Vercel Hobby to a single warm container (`iad1`). True multi-instance routing relies on the `409 WORKSPACE_CACHE_MISS` recovery contract.
