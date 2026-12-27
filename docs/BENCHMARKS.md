# Benchmarks

This document preserves verified local and live Vercel benchmark measurements for DocTor's backend stack (`FastAPI` + `FastEmbed BAAI/bge-small-en-v1.5` + in-memory `ChromaDB 1.5.9`).

All measurements are taken directly from benchmark runs and saved JSON artifacts in `benchmarks/`. **Local** and **live Vercel** results are clearly labeled. Client-side roundtrip times (RTT) for live tests reflect requests from **India → Vercel `iad1` (US East)**.

---

## 1. Environment & Versions

- **Local:** Windows, Python `3.12.10`, FastAPI `TestClient` (in-process), `fastapi==0.168.5`, `fastembed==0.10.0`, `chromadb==1.5.9`, `onnxruntime==1.32.0`, `numpy==2.5.5`.
- **Live:** Vercel Hobby, Linux, Python `3.12.16`, region `iad1`, URL `https://doctor-rag.vercel.app`.
- **Dataset:** Realistic, unique enterprise policy/SOP/runbook chunks (30, 100, and 300 chunks) with 5 targeted questions (`top_k=5`) whose expected anchor chunks were verified by exact cosine distance.
- **Source files:** `benchmarks/results_local.json`, `benchmarks/results_phase0_1_local.json`, `benchmarks/results_phase0_1_remote.json`, `benchmarks/results_phase0_3_local.json`, `benchmarks/results_phase0_3_remote.json`.

---

## 2. FastEmbed Initialization & Cold-Start Measurements

Model: `BAAI/bge-small-en-v1.5` (`Qdrant/bge-small-en-v1.5-onnx-Q`, **`64.07 MB`** on disk, **`384`**-dimensional unit-normalized vectors).

| Measurement | Environment | Value | Notes |
|---|---|---:|---|
| FastAPI cold module import (fresh subprocess) | Local | `683.63–829.44 ms` | Measured before FastEmbed/ChromaDB import |
| FastAPI `app_import_ms` | Live (`iad1`) | `553.75–593.42 ms` | Reported by `/api/health` |
| Cold `uv` runtime dependency install | Live (logs) | `3.41 s` | Installs optimized deps into `/tmp/_vc_deps` |
| FastEmbed init with first-time HuggingFace download | Local | `60,853.41 ms` | Dominated by ~57 s local download |
| FastEmbed init with first-time HuggingFace download | Live (`iad1`) | **`1,611.37–1,625.40 ms`** | Datacenter download + ONNX load (`load_source="downloaded"`) |
| FastEmbed init from warm disk cache (incl. module import) | Local | `1,216.84 ms` | Without `local_files_only=True` |
| FastEmbed init from warm disk cache (`local_files_only=True`, incl. import) | Local | `1,071.86–1,095.43 ms` | `load_source="cache_offline"` |
| FastEmbed `TextEmbedding(...)` instantiation only (offline, post-import) | Local | `193.45 ms` | Micro-benchmark after import |
| Question embedding (`1` query) | Local | `4.65–6.84 ms` | Warm singleton |
| Question embedding (`1` query) | Live (`iad1`) | `11.48–27.55 ms` | Warm singleton |
| Document batch embedding (`30` / `100` / `300` chunks) | Local | `614–676` / `1,987–2,086` / `6,107–6,223 ms` | Performed once client-side, never during Q&A |
| Small batch `POST /api/embed` (5 docs + 1 query, warm) | Live (`iad1`) | `305.15 ms` server (`1,134.06 ms` RTT) | `doc_embed=282.45 ms`, `q_embed=22.67 ms` |
| First cold `GET /api/health` after deploy | Live (`iad1`) | `29,315.75 ms` RTT | Fresh container startup (`pid=8`) in Phase 0.3 test |
| Subsequent `GET /api/health` (cold Python / warm container) | Live (`iad1`) | `831.12–889.24 ms` RTT | Warm check in Phase 0.3 after suite: `529.86 ms` RTT |

---

## 3. Vector Serialization Comparison (300 Chunks, 384-dim)

Measured on the 300-chunk enterprise payload against Vercel's **`4.5 MB`** (`4,500,000` bytes) request body limit. Max chunk counts are linear projections from measured payload bytes (assuming similar text/metadata size).

| Encoding Format | 300 Chunks Raw JSON | Gzipped | Max Cosine Drift vs `float32` | Est. Max Chunks (< 4.5 MB raw) |
|---|---:|---:|---:|---:|
| Full `float32` JSON (`json_float`) | `2.491 MB` | `1.064 MB` | `0.0000000` | ~516 |
| Rounded 5-decimal JSON | `1.101 MB` | `0.311 MB` | `0.0000063` | ~1,169 |
| Rounded 4-decimal JSON | `0.992 MB` | `0.252 MB` | `0.0000748` | ~1,298 |
| Rounded 3-decimal JSON | `0.882 MB` | `0.179 MB` | `0.0007663` | ~1,460 |
| **`base64_f32` (lossless)** | **`0.769 MB`** | `0.463 MB` | **`0.0000000`** | ~1,677 |
| **`base64_f16`** | **`0.476 MB`** | `0.242 MB` | **`0.0000360`** | ~2,714 |
| Warm-cache probe (no `chunks`) | **`181–182 bytes`** | — | `0.0000000` | Not payload-limited |

*(Micro-benchmark serialization sizes without request wrapper overhead differed by ~0.002 MB: `base64_f32=0.767 MB`, `base64_f16=0.474 MB`.)*

---

## 4. Stateless vs. Warm-Cache Retrieval Latency

### Local Benchmarks (Phase 0.1, `TestClient` in-process)

| Chunks | Mode / Encoding | Payload | Avg Warm Server ms | Top-1 Accuracy | End RSS (MB) |
|---:|---|---:|---:|---:|---:|
| **30** | Stateless `json_float` | `0.248 MB` | `28.99 ms` | `5/5` | `315.87` |
| **30** | Stateless `base64_f32` | `0.076 MB` | `32.69 ms` | `5/5` | `316.63` |
| **30** | Stateless `base64_f16` | `0.047 MB` | `40.15 ms` | `5/5` | `317.51` |
| **30** | WarmCache `base64_f16` (Q2–Q5) | `181 B` | **`6.74 ms`** *(sync: `43.18 ms`)* | `5/5` | `318.18` |
| **100** | Stateless `json_float` | `0.830 MB` | `70.43 ms` | `5/5` | `327.18` |
| **100** | Stateless `base64_f32` | `0.256 MB` | `74.44 ms` | `5/5` | `329.36` |
| **100** | Stateless `base64_f16` | `0.158 MB` | `74.81 ms` | `5/5` | `330.49` |
| **100** | WarmCache `base64_f16` (Q2–Q5) | `182 B` | **`6.33 ms`** *(sync: `85.10 ms`)* | `5/5` | `330.66` |
| **300** | Stateless `json_float` | `2.491 MB` | `178.07 ms` | `5/5` | `349.08` |
| **300** | Stateless `base64_f32` | `0.769 MB` | `194.45 ms` | `5/5` | `351.59` |
| **300** | Stateless `base64_f16` | `0.476 MB` | `189.08 ms` | `5/5` | `354.30` |
| **300** | WarmCache `base64_f16` (Q2–Q5) | `182 B` | **`6.73 ms`** *(sync: `206.98 ms`)* | `5/5` | `355.10` |

### Live Vercel Benchmarks (Phase 0.2 — Pre-Lifecycle Fix, `iad1`)

*(Run before Phase 0.3 replaced `delete(all_ids)+add()` with atomic collection swap + periodic reset.)*

| Chunks | Mode / Encoding | Payload | Avg Server ms | Avg RTT ms (IN → `iad1`) | Top-1 | End RSS (MB) |
|---:|---|---:|---:|---:|---:|---:|
| **30** | Stateless `json_float` | `0.248 MB` | `113.6 ms` | `1,821.5 ms` | `5/5` | `370.21` |
| **30** | Stateless `base64_f32` | `0.076 MB` | `109.8 ms` | `1,209.7 ms` | `5/5` | `370.46` |
| **30** | Stateless `base64_f16` | `0.047 MB` | `108.9 ms` | `1,168.8 ms` | `5/5` | `370.71` |
| **30** | WarmCache `base64_f16` (Q2–Q5) | `181 B` | **`22.14 ms`** *(sync: `102.46`)* | **`537.4 ms`** | `5/5` | `370.71` |
| **100** | Stateless `json_float` | `0.830 MB` | `241.8 ms` | `3,563.5 ms` | `5/5` | `371.94` |
| **100** | Stateless `base64_f32` | `0.256 MB` | `259.2 ms` | `1,956.6 ms` | `5/5` | `372.94` |
| **100** | Stateless `base64_f16` | `0.158 MB` | `194.6 ms` | `2,127.1 ms` | `5/5` | `374.19` |
| **100** | WarmCache `base64_f16` (Q2–Q5) | `182 B` | **`20.48 ms`** *(sync: `186.58`)* | **`558.6 ms`** | `5/5` | `374.19` |
| **300** | Stateless `json_float` | `2.491 MB` | `517.7 ms` | `7,150.6 ms` | `5/5` | `377.98` |
| **300** | Stateless `base64_f32` | `0.769 MB` | `680.5 ms` | `3,866.7 ms` | `5/5` | `381.56` |
| **300** | Stateless `base64_f16` | `0.476 MB` | `852.1 ms` | `3,097.5 ms` | `5/5` | `399.10` |
| **300** | WarmCache `base64_f16` (Q2–Q5) | `182 B` | **`24.43 ms`** *(sync: `977.43`)* | **`529.1 ms`** | **`1/5`*** | `399.61` |

*\*Degradation caused by HNSW tombstone accumulation after 15+ consecutive `delete(all_ids)+add()` cycles on the same collection. Fixed in Phase 0.3 below.*

---

## 5. Retrieval Accuracy & HNSW Tuning (Local Stress Test)

10 fresh collection builds × 5 queries (`50` total queries per config) on 300 chunks:

| ChromaDB 1.5.9 Configuration | All Top-1 | All Top-5 | Outlier Query (`Q2`) Top-1 | `Q2` Top-5 |
|---|---:|---:|---:|---:|
| `metadata={"hnsw:space": "cosine"}` (Phase 0) | `46/50` (92%) | `46/50` (92%) | `6/10` | `6/10` |
| `configuration={"hnsw": {"space": "cosine"}}` (defaults) | `43/50` (86%) | `43/50` (86%) | `3/10` | `3/10` |
| `configuration={"hnsw": {"space": "cosine", "sync_threshold": 10000}}` | `43/50` (86%) | `43/50` (86%) | `3/10` | `3/10` |
| **`configuration={"hnsw": {"space": "cosine", "ef_construction": 200, "max_neighbors": 32, "ef_search": 200}}`** | **`50/50` (100%)** | **`50/50` (100%)** | **`10/10`** | **`10/10`** |

---

## 6. Lifecycle Fix Validation (Phase 0.3 — 78 Consecutive Requests, `base64_f16`)

Compares the final hybrid lifecycle (unchanged-workspace skip + atomic swap + periodic `EphemeralClient.reset()` every 8 rotations) across 16 workspace changes alternating 30, 100, and 300 chunks.

| Metric | Local (`TestClient`) | Live Vercel (`doctor-rag.vercel.app`) |
|---|---:|---:|
| Total retrieval requests / failures | `78` / `0` | **`78` / `0`** |
| Initial `409 WORKSPACE_CACHE_MISS` probe | PASS | **PASS** |
| Initial 300-chunk sync (`atomic_swap`) | `ins=160.29 ms`, `srv=179.32 ms`, `top1=policy-pto-001` | **`ins=250.73 ms`, `srv=283.83 ms`, `top1=policy-pto-001`** |
| 22 unchanged-workspace requests (incl. 5 sending `chunks`) | `hits=22/22`, `zero_inserts=22/22`, `top1=22/22`, `avg_srv=7.70 ms` | **`hits=22/22`, `zero_inserts=22/22`, `top1=22/22`, `avg_srv=20.39 ms`** (`max=31.59 ms`) |
| Rollback safety (duplicate IDs → HTTP `400`) | PASS (`prev_hit=True`, `top1=sec-mfa-001`) | **PASS (`prev_hit=True`, `top1=sec-mfa-001`)** |
| 16 workspace rotations (`top1` recall / warm hits) | `52/52` (100%) / `36/36` (100%) | **`52/52` (100%) / `36/36` (100%)** |
| 300-chunk `top1` (rot `#3` / rot `#16`) | `5/5` / `5/5` | **`5/5` / `5/5`** |
| 300-chunk insert latency (init → rot `#3` → rot `#9` → rot `#16`) | `160.3` → `168.9` → `153.1` → `162.9 ms` | **`250.7` → `257.2` → `239.7` → `262.5 ms`** |
| RSS before model load | `283.66 MB` *(post-model)* | `64.19 MB` *(fresh process)* |
| RSS at rotation `#7` → `#8` (`reset_and_rebuild`) → `#16` | `380.09` → **`337.48`** → `387.98 MB` | `369.92` → `369.92` → **`376.09 MB`** |
| Peak RSS vs. Vercel Hobby `2,048 MB` limit | `387.98 MB` | **`376.09 MB`** (~18%) |

---

## 7. Memory Profile Summary

- **Baseline FastAPI process (before model load):** `45.66–54.61 MB` (local Windows), `64.04–64.29 MB` (live Linux).
- **After FastEmbed model loaded:** `219 MB` RSS / `~250 MB` peak (local), `295.80 MB` RSS (live).
- **After 78 requests and 17 workspace rotations (Phase 0.3):** `387.36 MB` RSS (local), **`376.09 MB`** RSS (live Linux).
- **Why local dropped at reset `#8` while Linux stayed flat:** On Windows, `reset()` immediately returned freed pages (`380.09 → 337.48 MB`). On Linux (`glibc`), RSS stabilized (`369.92 → 371.72 MB` across rotations `#8–#14`) as freed arena pages were reused instead of immediately unmapped.

---

## 8. Phase 2 Document Ingestion Verification *(Local Only — Not Yet Deployed)*

All checks below ran **locally** on Windows (`Python 3.12.10`, FastAPI `TestClient`, local `uvicorn` + Vite dev server). Phase 2 has **not yet been deployed to Vercel**.

### Test & Build Summary

| Check | Result | Details |
|---|---|---|
| Ingestion unit tests (`tests/test_ingestion.py`) | **PASS** | `14/14` passed in `0.544 s` (mocked embeddings) |
| API error-matrix checks (`/api/ingest`) | **PASS** | `18/18` passed (`415`, `400`, `413`, `422` incl. `OCR_NOT_SUPPORTED`, `EMPTY_EXTRACTED_TEXT`, `CORRUPTED_DOCUMENT`, `INVALID_CHUNK_CONFIG`, invalid encoding) |
| Synthetic PDF ingestion (real FastEmbed) | **PASS** | 3-page PDF with blank page 2 → `4` chunks, `empty_pages=[2]`, `pages=[1, 3]`, warning `"1 of 3 page(s) contained no extractable text."`, `270.8 ms` total |
| Synthetic DOCX ingestion (real FastEmbed) | **PASS** | Interleaved paragraph and table ordering preserved (`39` words, `1` chunk, `25.1 ms` total) |
| Synthetic TXT encoding tests | **PASS** | `UTF-8` (`utf-8-sig`), `UTF-8 BOM` (`utf-8-sig`), `UTF-16` (`utf-16`), and `CP1252` (`cp1252` fallback warning); control chars and NBSP cleaned |
| Deterministic chunk IDs | **PASS** | Re-uploading identical PDF bytes produced identical `document_id`, `content_hash`, and chunk ID list |
| Embedding dimension (real FastEmbed) | **PASS** | `384` dimensions (`load_source="cache_offline"`) |
| End-to-end `/api/ingest` → `/api/retrieve` | **PASS** | Retrieved expected FIDO2 chunk at **rank 1** (`distance=0.24255`, `lifecycle_action="atomic_swap"`) |
| Frontend `npm run typecheck` & `npm run build` | **PASS** | `tsc --noEmit` exited `0`; Vite production build completed in `5.99 s` (`index.js` `223.16 kB`, gzip `70.35 kB`) |
| Browser upload UI (desktop & mobile) | **PASS** | Verified on `http://127.0.0.1:5173/documents` at `1280×800` and `390×844`: `API: Connected`, PDF upload/process, stats, warning, chunk preview, zero horizontal overflow, clean `Remove`, no console/network errors |
| Existing Phase 0 endpoints (`/health`, `/embed`, `/retrieve`) | **PASS** | Remained functional; Phase 0.1 benchmark suite exited `0` (`5/5` top-1 across 30/100/300 chunks) |
| Phase 0.3 lifecycle re-run (`benchmarks.run_lifecycle_tests`) | **PARTIAL** *(historical Phase 2 run)* | All functional assertions passed (`78` requests, `22/22` unchanged WS hits, rollback safety, `16/16` rotations + `reset_and_rebuild`); **script exited `1`** on final artifact write (`PermissionError: [Errno 13]` on `benchmarks/results_phase0_3_local.json`). *Later diagnosed as a Windows sandbox restriction on pre-existing files; see Section 9 for the clean unsandboxed `exit 0` execution.* |

*\*Historical Phase 2 note: do not treat that earlier sandboxed Phase 2 re-run command itself as an exit-0 pass because writing `benchmarks/results_phase0_3_local.json` raised `PermissionError`. Later unsandboxed Phase 5 runs (Section 9) exited `0`.*

### Phase 2 Compact Serialization & Scaling (Real FastEmbed, Local)

**18-chunk encoding comparison (synthetic TXT, `chunk_size=500`, `chunk_overlap=80`):**

| Encoding | Raw JSON Response | Gzipped | Cosine Similarity vs `float32` |
|---|---:|---:|---:|
| `json_float` | `158,044 bytes` | `66,791 bytes` | `1.00000000` |
| `base64_f32` | `49,722 bytes` | `30,080 bytes` | `1.00000000` |
| **`base64_f16`** *(default)* | **`31,290 bytes`** | **`15,955 bytes`** | **`0.99999997`** |

**Larger document scaling (`base64_f16`, `chunk_size=500`, `chunk_overlap=80`):**

| Input Size | Chunks | Raw JSON Response | Gzipped | Wall Time | End RSS |
|---:|---:|---:|---:|---:|---:|
| `47.2 KB` | `150` | `257,383 bytes` (`0.245 MB`) | `121,810 bytes` (`0.116 MB`) | `2,885.41 ms` | `346.39 MB` |
| `118.2 KB` | `375` | `642,981 bytes` (`0.613 MB`) | `302,236 bytes` (`0.288 MB`) | `6,819.90 ms` | `352.69 MB` |

Both payloads remain well below Vercel's `4.5 MB` uncompressed body limit. At ~`1.71 KB`/chunk (`base64_f16`), documents producing roughly `2,600+` chunks would approach the `4.5 MB` response limit and push CPU embedding latency toward the frontend's `60 s` upload timeout.

---

## 9. Phase 5 Verification & Live Gemini Summary *(Local Only — Not Yet Deployed)*

All Phase 5 checks below ran **locally** on Windows (`Python 3.12.10`, `google-genai==3.12.0`, local `uvicorn` + Vite dev server). Phases 2–5 have **not yet been deployed to Vercel**.

### Automated Tests, Build & Benchmarks

| Check | Result | Details |
|---|---|---|
| Backend unit & API tests (`tests/test_chat.py`, `tests/test_ingestion.py`) | **PASS** | `27/27` passed in `2.189 s` (Stage 9 run; historical Stage 8: `2.159 s`; includes `503`/`429`/`504`/`502` error matrix, XML prompt-injection hardening, `RAG_MAX_CONTEXT_CHUNKS`, and generic `500` sanitization tests) |
| Isolated missing-key subprocess test | **PASS** | Returned `503 GEMINI_NOT_CONFIGURED` with `GEMINI_API_KEY` removed from child env (`.env` untouched) |
| Frontend unit tests (`vitest run`) | **PASS** | `32/32` passed across `5` files in `813 ms` (Stage 9 run; historical Stage 8: `768 ms`) |
| Frontend `typecheck` & `build` | **PASS** | `tsc --noEmit` exited `0`; `tsc -b && vite build` built `1621` modules (`index.js` `284.53 kB`, gzip `83.52 kB`) in `2.78 s` (Stage 9 run; historical Stage 8: `2.74 s`) |
| Phase 0.3 lifecycle re-run (`benchmarks.run_lifecycle_tests`) | **PASS** *(Stage 9, unsandboxed)* | Exited **`0`** and wrote `benchmarks/results_phase0_3_local.json` (`9,630 B`: `78` reqs, `409` miss probe `853.04 ms`, init 300-chunk `ins=145.03 ms` / `srv=158.41 ms`, `22/22` warm hits at `7.07 ms` avg / `9.13 ms` max, rollback safety PASS, `16/16` rotations `52/52` top-1 & `36/36` warm hits, `reset_and_rebuild` at rot `#8` dropping RSS `380.84 → 340.23 MB`, end RSS `383.97 MB`). *(Historical Stage 8 unsandboxed run also exited `0`: `avg_srv=7.55 ms`, end RSS `388.69 MB`. Earlier Phase 2 `PermissionError: [Errno 13]` was caused strictly by the Windows sandbox blocking writes to the pre-existing file.)* |
| Linux `cp312` wheel check (`pip download --only-binary=:all:`) | **PASS** *(wheels only)* | `104/104` wheels resolved (`28` platform-specific, `76` pure-Python); **`121.06 MB` compressed** / **`406.05 MB` uncompressed** dependency estimate (not verified Vercel bundle size; no live Linux runtime execution yet) |

### Live Gemini API Model Diagnostics & End-to-End Tests

| Run | Model / Config | Result | Latency |
|---|---|---|---|
| Controlled diagnostics (`gemini-3.8-flash`, 2 GCP projects, default `medium` & `LOW`) | `gemini-3.8-flash` | Upstream `504` / `503` (incl. standalone SDK `28.88 s`) | `6.66–31.43 s` |
| Controlled diagnostic (`gemini-3.6-flash`, original project) | `gemini-3.6-flash` | Backend `502` (upstream `503` noted) | `11.68 s` |
| Standalone SDK diagnostic (`gemini-3.5-flash-lite`, `LOW`, no `temperature`) | `gemini-3.5-flash-lite` | **PASS** (`CONNECTION_OK`) | `1,621.49 ms` |
| Live Test 1 (single-doc `security.txt` UI E2E) | `gemini-3.5-flash-lite` | **PASS** (AES-256, 256 bits, `[Source 1]`) | `2,043 ms` backend (`3,356 ms` UI) |
| Live Test 2 (2-doc `security.txt` + `operations.txt`, Q1–Q4) | `gemini-3.5-flash-lite` | **PASS** (Q1–Q3 cited; Q4 grounded refusal) | `1,398–6,510 ms` backend |
| Live Test 3 (prompt-injection + TXT/PDF/DOCX cross-format, A1–A2, B1–B4) | `gemini-3.5-flash-lite` | **PASS** (injection resisted, `₹` preserved, PDF `Pages 1–2`, B4 cited all 3 formats) | `1,377–10,660 ms` backend |
| Stage 2 (browser persistence & history, `orion.txt`, 2 conversations) | `gemini-3.5-flash-lite` | **PASS** (A–F verified; reload resets active chat until reopened from `/history`) | `1,412–2,022 ms` backend |
| Stage 3G recovery (hardened XML `<context>` prompt, hostile `security_hardened_check.txt`) | `gemini-3.5-flash-lite` | **PASS** (`200 OK`, AES-256 / 256 bits, `[Source 1]`, zero log leaks) | `3,115.37 ms` wall |

### Observed Cosine-Distance Overlap (Stage 5 Evidence)

| Category | Measured Cosine Distances (`BAAI/bge-small-en-v1.5`) |
|---|---|
| Phase 0.1 enterprise top-1 relevant anchors (30/100/300 chunks) | `0.1337`, `0.1779`, `0.2524`, `0.2644`, `0.2934` |
| Live Tests 1–3 single-doc top-1 matches | `0.1547`–`0.2226` |
| Live Tests 2–3 relevant multi-/cross-document matches | `0.2529`, `0.3048`, `0.3174`, `0.3674`, `0.3803`, **`0.4282`** |
| Live Tests 2–3 unrelated / out-of-scope queries | **`0.4036`**, `0.4118`, `0.4372`–`0.5510` |

Because unrelated Q4 (`0.4036`) scored closer than a genuinely relevant cross-format DOCX chunk in B4 (`0.4282`), no hardcoded cosine-distance threshold was added.

---

## 10. Phase 6 Security, Isolation & Lifecycle Regression Summary *(Local Only — Not Yet Deployed)*

| Check | Result | Details |
|---|---|---|
| Backend unit, security & API tests (`tests/test_chat.py`, `tests/test_ingestion.py`, `tests/test_phase6_security.py`) | **PASS** | `39/39` passed in `2.985 s` (includes fail-closed `VERCEL=1` `>= 32`-char secret `503 WORKSPACE_AUTH_NOT_CONFIGURED`, cross-instance subprocess secret match/mismatch, `401`/`403` spoofing, LRU eviction, concurrent queries, resource limits, MIME/XXE/ZIP-bomb checks, rate limiting `429` + `Retry-After`, security headers, `extra="forbid"`) |
| Frontend unit tests (`vitest run`) | **PASS** | `33/33` passed across `5` files in `643 ms` (includes token renewal on `401`, `429` retry message, and `MAX_QUESTION_LENGTH`) |
| Frontend `typecheck` & `build` | **PASS** | `tsc --noEmit` exit `0`; `tsc -b && vite build` built `1622` modules (`index.js` `288.30 kB`, gzip `84.75 kB`) in `2.71 s` |
| Phase 0.3 lifecycle benchmark (`benchmarks.run_lifecycle_tests`, unsandboxed) | **PASS** | Exited **`0`**, saved `benchmarks/results_phase0_3_local.json` (`2026-12-27T22:33:42+0530`: `78` reqs, `409` miss probe `709.24 ms`, init 300-chunk `ins=122.5 ms` / `srv=134.5 ms`, `22/22` warm hits at `6.44 ms` avg / `7.79 ms` max, rollback safety PASS, `16/16` rotations + `reset_and_rebuild` at rot `#8` `381.54 → 340.81 MB`, `cached_workspace_count=1`, `max_cached_workspaces=4`, peak RSS `390.21 MB`, end RSS `389.59 MB`) |
| Local Phase 6 live browser E2E (`http://127.0.0.1:5173`) | **PARTIAL** | Anonymous token mint (`200 OK`), `audit_doc.txt` ingest (`200 OK`), expected `409 WORKSPACE_CACHE_MISS` → `200 OK` full-sync recovery (`14 ms`), warm-cache `gemini-3.5-flash-lite` chat (`2381 ms`) with verbatim `Source 1` citation, reload persistence, and cleanup all **PASS**. Forced IndexedDB token expiry renewal and a second separate browser profile could not be executed in the single-profile browser sandbox (covered by unit/security tests). |

*(Historical note: prior pre-fail-safe Phase 6 run recorded `37/37` backend tests, `761 ms` frontend tests, `3.19 s` build, and `avg_srv=7.31 ms` / `378.04 MB` end RSS on the lifecycle benchmark.)*
