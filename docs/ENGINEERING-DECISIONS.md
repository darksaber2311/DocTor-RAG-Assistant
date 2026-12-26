# Engineering Decisions

This document records the core architectural decisions behind DocTor, the technical trade-offs evaluated, and the validated rationale for each choice.

---

## 1. Retain ChromaDB as the Vector Database

- **Decision:** Use `chromadb==1.5.9` (`EphemeralClient`) for all vector indexing and similarity search. Do not replace it with manual cosine similarity or a paid managed vector database.
- **Rationale:**
  - Keeps retrieval semantics grounded in a real HNSW vector database with metadata filtering support.
  - Preserves compatibility with the planned architecture without introducing paid database infrastructure or external network hops.
  - Live Vercel testing confirmed that ChromaDB runs reliably inside the `2,048 MB` Hobby memory budget (`376.09 MB` RSS after 78 requests).

---

## 2. Use FastEmbed with `BAAI/bge-small-en-v1.5`

- **Decision:** Use `fastembed` with `BAAI/bge-small-en-v1.5` (`Qdrant/bge-small-en-v1.5-onnx-Q`, 384-dimensional unit-normalized vectors).
- **Rationale:**
  - Lightweight quantized ONNX model (`64.07 MB` on disk) requiring no GPU and no PyTorch dependency.
  - Generates L2 unit-normalized vectors (`norm = 1.000000`) suitable for cosine similarity search.
  - Shares `onnxruntime` with ChromaDB, avoiding duplicate runtime binaries.
  - Cold download inside Vercel `iad1` completes in **`1.61–1.63 s`**, and warm query embedding takes **`~5–7 ms` (local)** / **`~11–28 ms` (live)**.
  - Cached at module scope per container instance (`model_load_count == 1`) with offline-first `local_files_only=True` loading.

---

## 3. Ephemeral In-Memory ChromaDB on Vercel

- **Decision:** Run ChromaDB strictly in memory via `EphemeralClient(settings=Settings(allow_reset=True))`. Never use Vercel's `/tmp` directory as persistent vector storage.
- **Rationale:**
  - Vercel serverless filesystems are read-only outside ephemeral `/tmp` and are never synchronized across containers or retained across cold starts.
  - Running SQLite/HNSW persistence on ephemeral storage risks silent data loss, corruption, or stale state.
  - Reconstructing an in-memory collection from precomputed embeddings avoids persistent server storage while staying fast (`250–263 ms` for 300 chunks live).

---

## 4. Tuned HNSW Parameters for ChromaDB 1.5.9

- **Problem:** Using legacy `metadata={"hnsw:space": "cosine"}` or default `configuration={"hnsw": {"space": "cosine"}}` produced intermittent recall misses on 300 chunks (`46/50` and `43/50` top-1 across 10 trials; `6/10` and `3/10` on the outlier query `Q2`, even though exact cosine ranked the expected chunk `#1` at distance `0.2934` vs `#2` at `0.3490`).
- **Decision:** Configure collections with ChromaDB 1.5.9's typed `configuration` API:
  ```python
  configuration={
      "hnsw": {
          "space": "cosine",
          "ef_construction": 200,
          "max_neighbors": 32,
          "ef_search": 200,
      }
  }
  ```
- **Validated outcome:** Recall improved to **`50/50` (100% top-1, `Q2: 10/10`)** in the 10-trial stress test and **`100%` top-1** across all 78 requests in both local and live Phase 0.3 runs.

---

## 5. ChromaDB HNSW Collection Lifecycle Strategy

- **Problems observed:**
  1. **Deleting and re-adding in the same collection** accumulates HNSW soft-deletion tombstones. On live Vercel at 300 chunks, insert latency degraded from `388.3 ms` to `829.4 ms` and top-1 recall collapsed from **`5/5` to `1/5`**.
  2. **Creating and deleting a new collection on every change alone** leaks native RSS inside ChromaDB 1.5.9 (`+140.5 MB` over 25 changes locally).
- **Decision:** Implement a four-part hybrid lifecycle in `poc/vector_store.py`:
  1. **Skip unchanged workspaces:** If `(workspace_id, workspace_hash)` matches the active warm collection, skip decoding, clearing, and inserting—even if the client redundantly sends `chunks` (`22/22` live hits, `0` reinserts, `20.39 ms` avg server time).
  2. **Atomic swap on normal changes:** Pre-validate inputs (equal lengths, no duplicate IDs, uniform dimensions), create a new tombstone-free collection, insert and verify `count() == len(ids)`, atomically swap the active pointer, and only then delete the old collection. If building fails, roll back only the candidate collection so the working collection remains intact.
  3. **Periodic `client.reset()`:** Every `CHROMA_RESET_EVERY_N_ROTATIONS` (default `8`) rotations, pre-validate inputs and call `EphemeralClient.reset()` before rebuilding, reclaiming retained native memory.
  4. **Serialized access:** A process-level lock protects collection swaps and queries from concurrent requests on the same Fluid Compute instance.
- **Validated outcome:** `52/52` top-1 recall across 16 workspace rotations, flat 300-chunk insert latency (`250.7 → 262.5 ms` live), rollback test passed (`400` on duplicate IDs kept prior workspace active), and RSS bounded at **`376.09 MB`** live.
- **Known trade-off:** On every 8th rotation (`reset_and_rebuild`), `client.reset()` runs before inserting the new collection. Pre-validation prevents malformed payload failures, and any unexpected post-reset error clears cache state so the next probe recovers via `409 WORKSPACE_CACHE_MISS`.

---

## 6. Compact Binary Vector Transfer (`base64_f32` / `base64_f16`)

- **Problem:** Sending 300 full-precision `float32` vectors as plain JSON consumes `2.491 MB` per request, hitting Vercel's `4.5 MB` limit around ~516 chunks and incurring high upload latency (`7.15 s` RTT live at 300 chunks).
- **Decision:** Support `json_float` (backward compatibility), lossless `base64_f32` (`0.769 MB`, ~1,677 chunks before 4.5 MB), and compact `base64_f16` (`0.476 MB`, ~2,714 chunks before 4.5 MB, max cosine drift `3.6e-5`).
- **Validated outcome:** At 300 chunks live, `base64_f16` reduced RTT from `7.15 s` to `3.10 s` with only `~4–9 ms` decoding overhead and identical `5/5` top-1 retrieval accuracy.

---

## 7. IndexedDB as Source of Truth & `409` Cache-Miss Recovery

- **Decision (backend implemented; IndexedDB client planned):** Keep the browser's **IndexedDB** as the persistent source of truth for documents, chunks, and precomputed embeddings. Treat Vercel instance RAM strictly as a best-effort cache.
- **Rationale:**
  - Eliminates paid persistent database infrastructure and keeps user document data client-side by default.
  - Lightweight probes (`181–182 bytes`) deliver **`~20–24 ms`** server time (`~529–559 ms` RTT) on warm cache hits.
  - Returning explicit **`HTTP 409 WORKSPACE_CACHE_MISS`** on cold starts or instance switches guarantees deterministic recovery without assuming serverless state persistence.

---

## 8. Separate Vercel Projects for Backend and Frontend

- **Decision:** Keep the FastAPI backend in its existing Vercel project (`doctor-rag`) with `frontend/` excluded via `.vercelignore`, and deploy the React/Vite frontend as a separate Vercel project (`doctor-web`) when approved.
- **Rationale:** Isolates Python and Node.js build pipelines, prevents frontend assets from bloating the serverless Python bundle, and preserves the validated `131.40 MB` backend deployment.
