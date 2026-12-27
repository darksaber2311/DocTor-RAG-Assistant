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

- **Decision (original Phase 0–0.3 decision; IndexedDB client implemented in Phase 3):** Keep the browser's **IndexedDB** as the persistent source of truth for documents, chunks, and precomputed embeddings. Treat Vercel instance RAM strictly as a best-effort cache.
- **Rationale:**
  - Eliminates paid persistent database infrastructure and keeps user document data client-side by default.
  - Lightweight probes (`181–182 bytes`) deliver **`~20–24 ms`** server time (`~529–559 ms` RTT) on warm cache hits.
  - Returning explicit **`HTTP 409 WORKSPACE_CACHE_MISS`** on cold starts or instance switches guarantees deterministic recovery without assuming serverless state persistence.

---

## 8. Separate Vercel Projects for Backend and Frontend

- **Decision:** Keep the FastAPI backend in its existing Vercel project (`doctor-rag`) with `frontend/` excluded via `.vercelignore`, and deploy the React/Vite frontend as a separate Vercel project (`doctor-web`) when approved.
- **Rationale:** Isolates Python and Node.js build pipelines, prevents frontend assets from bloating the serverless Python bundle, and preserves the validated `131.40 MB` backend deployment.

---

## 9. Phase 2 Document Parsing & Upload Libraries

- **Decision:** Add `pypdf>=5.0.0`, `python-docx>=1.1.0`, and `python-multipart>=0.0.12` to `requirements.txt` for Phase 2 ingestion.
- **Rationale:**
  - `pypdf` extracts PDF text page by page without native C/Poppler system dependencies, fitting serverless Python packaging.
  - `python-docx` parses OOXML `.docx` archives and exposes body XML elements so paragraphs and tables can be extracted in exact document order while deduplicating merged cells.
  - `python-multipart` is required by FastAPI to parse `multipart/form-data` file uploads on `POST /api/ingest`.

---

## 10. Explicit OCR-Not-Supported Error for Scanned PDFs

- **Decision:** When a PDF yields zero extractable non-whitespace characters and at least one empty page contains an embedded image object (`/XObject` `/Image` or `page.images`), raise `ScannedPdfError` returning HTTP `422` with code `OCR_NOT_SUPPORTED` and an explicit message stating OCR is not supported yet.
- **Rationale:**
  - Fails clearly instead of silently returning empty chunks or misleadingly reporting a generic parse error.
  - Avoids adding heavy OCR binaries/models (such as Tesseract) or paid OCR APIs in Phase 2.
  - Blank PDFs with no images are distinguished separately as HTTP `422 EMPTY_EXTRACTED_TEXT`.

---

## 11. Conservative Text Cleaning

- **Decision:** Normalize line endings (`\r\n`/`\r` → `\n`), non-breaking spaces (`\u00a0` → space), ASCII control characters, inline whitespace runs, spaces around newlines, and 3+ consecutive blank lines—without lowercasing, stemming, or stripping punctuation, numbers, symbols, or paragraph structure.
- **Rationale:**
  - Preserves semantic cues, headings, section references (e.g., `§4.2`), version numbers, currency figures, and formatting needed by embedding models and downstream answer generation/citation display.

---

## 12. Boundary-Aware Chunking with Overlap

- **Decision:** Use a configurable sliding-window chunker (`poc/ingestion/chunker.py`, default `chunk_size=1000`, `chunk_overlap=150`, valid size `100–4000`) that searches backwards within the latter 50% of each chunk for: (1) paragraph break (`\n\n`), (2) line break (`\n`), (3) sentence boundary (`. `, `? `, `! `), (4) word boundary (` `), falling back to a hard cut only when no boundary exists. Overlap start snaps forward to a nearby word boundary while guaranteeing forward progress.
- **Rationale:**
  - Reduces mid-word and mid-sentence splits compared to fixed character slicing while keeping chunks well-sized.
  - Overlap preserves context across chunk boundaries without requiring semantic-model re-segmentation.

---

## 13. Preserving PDF Page Metadata

- **Decision:** Extract PDFs page by page using 1-based page indices, track exact `(start, end, page_number)` character spans across cleaned segments, and attach `page_start`, `page_end`, and `pages` to every PDF chunk's metadata. Empty pages are recorded in `extraction.empty_pages` with a warning when mixed with text pages.
- **Rationale:**
  - *(Phase 2 context)* Designed to enable accurate page-level UI previews and reliable source citations in later retrieval and generation phases (now implemented locally in Phases 4 and 5).

---

## 14. Deterministic SHA-256 Document and Chunk IDs

- **Decision:** Compute `document_id = doc_<sha256(file_bytes)[:16]>`, `chunk_id = <document_id>_chunk_<index:04d>_<sha256(chunk_text)[:8]>`, and `content_hash = sha256(canonical_json(chunks))[:16]`.
- **Rationale:**
  - Produces stable, repeatable identifiers across re-uploads of identical files without requiring server-side databases or random UUID coordination.
  - Aligns directly with the `(workspace_id, workspace_hash)` warm-cache key semantics already used by `/api/retrieve`.

---

## 15. Reuse Existing FastEmbed Model and Validate Dimensions

- **Decision:** Reuse the cached `BAAI/bge-small-en-v1.5` FastEmbed singleton (`poc/embeddings.py`) during ingestion and enforce strict count and dimension validation (`EXPECTED_EMBEDDING_DIM = 384`) via `_validate_embeddings` in `poc/ingestion/pipeline.py`.
- **Rationale:**
  - Guarantees document chunk embeddings and query embeddings share the exact same model and vector space without loading a second model into memory.
  - Fails fast with HTTP `500 EMBEDDING_VALIDATION_ERROR` if an unexpected model output shape occurs.

---

## 16. Default to `base64_f16` Compact Serialization and Reuse `ChunkRecord`

- **Decision:** Default `POST /api/ingest` responses to `embedding_encoding="base64_f16"` (while still supporting `base64_f32` and `json_float`), and alias `IngestedChunk = ChunkRecord` in `poc/schemas.py`.
- **Rationale:**
  - Verified on 18 synthetic chunks: `base64_f16` reduced raw JSON response size from `158,044 bytes` (`json_float`) and `49,722 bytes` (`base64_f32`) down to `31,290 bytes` (**5.05× smaller** than JSON floats) with cosine similarity `0.99999997` against `float32`.
  - *(Phase 2 context)* Matched Phase 0.1–0.3 `/api/retrieve` contracts verbatim so ingested chunks could pass directly into retrieval and the then-planned Phase 3 IndexedDB storage with zero schema transformation (now implemented locally).

---

## 17. Phase 3 Native IndexedDB Wrapper (Zero Runtime Dependencies)

- **Decision:** Implement a small, typed wrapper over native browser `indexedDB` (`frontend/src/services/storage/indexedDb.ts`) rather than adding a runtime wrapper package such as `idb`. Add `vitest` and `fake-indexeddb` strictly as `devDependencies` for automated testing.
- **Rationale:**
  - Keeps runtime bundle overhead minimal and avoids unnecessary dependencies.
  - Provides direct control over `onupgradeneeded`, `onblocked`, `onversionchange`, `tx.oncomplete`, `tx.onabort`, and error classification (`unavailable`, `quota`, `corrupted`, `transaction`).
  - Works identically against both browser `indexedDB` and `fake-indexeddb` in unit tests.

---

## 18. Three-Store IndexedDB Schema & Atomic Cursor Deletion

- **Decision (Phase 3 v1 schema; extended to v2 in Decision #25):** Initially use three object stores in `doctor_workspace_db` (schema version `1`): `documents` (keyed by `documentId`), `chunks` (keyed by `id` with `by_document_id` and `['documentId', 'chunkIndex']` indexes), and `workspace` (single metadata record keyed by `"default"`). *See Decision #25 for the additive v1 → v2 migration adding `conversations` and `messages` (5 stores total).*
- **Rationale:**
  - Separating `documents` from `chunks` allows fast startup listing and dashboard counts without deserializing all chunk text and embedding strings.
  - Deleting a document uses a single `readwrite` transaction across all three stores with an `IDBKeyRange.only(documentId)` cursor on `by_document_id`, guaranteeing no orphaned chunks and leaving all other documents untouched.

---

## 19. Browser-Local Persistence, Original `Blob`, and Compact Vectors

- **Decision:** Store the original uploaded file as a `Blob` (`originalFile`) alongside metadata (bounded by the existing `4.0 MiB` upload cap), and store embeddings verbatim in their compact `base64_f16` representation (never expanding to JSON float arrays). IndexedDB is strictly **browser-local** (no cloud sync or accounts).
- **Rationale:**
  - Keeps storage footprint small (~`5×` smaller than JSON floats for embeddings) and allows `buildRetrieveSyncPayload()` to resend stored vectors verbatim to `/api/retrieve`.
  - Explicitly avoids reporting success until the IndexedDB transaction commits; quota or storage failures abort cleanly and display an actionable error instead of silently losing data.

---

## 20. Out-of-Transaction SHA-256 `workspaceHash` & Zero Backend Changes

- **Decision:** Compute the deterministic 16-hex SHA-256 `workspaceHash` via Web Crypto (`crypto.subtle.digest`) **before** opening the `readwrite` IndexedDB transaction, serialized by an in-module mutation queue, and keep the backend `/api/retrieve` and ChromaDB lifecycle protocol completely unchanged.
- **Rationale:**
  - IndexedDB transactions auto-commit when yielded across asynchronous `await` calls; computing the hash outside the transaction prevents premature commits.
  - Canonical key-sorted JSON matches `poc/ingestion/pipeline.py::_compute_workspace_hash`, and reusing `ChunkRecord` preserves full compatibility with the existing `(workspace_id, workspace_hash)` and `409 WORKSPACE_CACHE_MISS` protocol without modifying backend code.

---

## 21. Phase 4 Direct `POST /api/retrieve` Query Embedding (No Separate `/api/embed` Call)

- **Decision:** Have `retrievalService.ts` send the user's `question` directly to `POST /api/retrieve` without calling `POST /api/embed` first.
- **Rationale:**
  - Actual inspection of `main.py` and `poc/schemas.py` confirmed that `RetrieveRequest` accepts `question: str` (not a precomputed query vector) and `POST /api/retrieve` already embeds `question` once server-side via the cached `BAAI/bge-small-en-v1.5` FastEmbed singleton.
  - Calling `/api/embed` separately would double-embed every query and add an unnecessary serverless roundtrip with no way to pass the resulting vector into `/api/retrieve`.

---

## 22. Strict `WORKSPACE_CACHE_MISS` Retry Guard & Fresh IndexedDB Read

- **Decision:** Trigger full-sync recovery **only** when `response.status === 409` **and** the parsed JSON body contains `code === "WORKSPACE_CACHE_MISS"`, retry at most once, and read `buildRetrieveSyncPayload()` *after* receiving the `409` response.
- **Rationale:**
  - Prevents masking unrelated HTTP `409` conflicts or looping infinitely if the backend repeatedly reports a cache miss.
  - Reading IndexedDB at retry time ensures the synchronized snapshot reflects any document upload or deletion that completed right before the retry.
  - Keeps existing `apiClient.ts` and backend contracts completely untouched while preserving sanitized error reporting and a `30 s` request timeout.

---

## 23. Phase 5 Direct `google-genai` SDK & `gemini-3.5-flash-lite` Selection

- **Decision:** Integrate Gemini directly via the official `google-genai` Python SDK (`poc/rag.py`, default model `gemini-3.5-flash-lite` via `GEMINI_MODEL`, `ThinkingLevel.LOW`, default sampling with no explicit `temperature`, `30 s` timeout) instead of adding LangChain.
- **Rationale:**
  - Keeps the serverless Python bundle leaner on Vercel Hobby (avoiding extra abstraction packages when FastAPI + FastEmbed + ChromaDB already handle orchestration cleanly).
  - Reads `GEMINI_API_KEY` dynamically on the backend only and passes an explicit millisecond timeout via `types.HttpOptions(timeout=timeout_ms)` (also propagated as `X-Server-Timeout: 30` with zero silent SDK retries).
  - Controlled live testing on two separate Google Cloud projects showed persistent upstream `503`/`504` failures on `gemini-3.8-flash` (both default `medium` and `LOW` thinking, including standalone SDK calls) and `gemini-3.6-flash`, whereas `gemini-3.5-flash-lite` with `ThinkingLevel.LOW` and omitted `temperature` returned `200 OK` in `1.62 s` standalone and passed all Phase 5 Live Tests 1–3 (`~1.4–2.7 s` warm backend latency).

---

## 24. Server-Built Validated Citations & Insufficient-Context Guard

- **Decision:** Construct `CitationRecord` objects exclusively from actual ChromaDB `RetrievedChunk` metadata (`document_id`, `filename`, `chunk_id`, `page_start`, `page_end`, `pages`, `distance`, `text`) in `poc/rag.py::build_citations()`, and return `insufficient_context=True` immediately without calling Gemini when retrieval returns zero chunks.
- **Rationale:**
  - Prevents the LLM from fabricating filenames, page numbers, chunk IDs, or quotations.
  - Saves Gemini free-tier quota and avoids unsupported general-knowledge answers on empty retrieval.
  - Preserves existing ChromaDB retrieval behavior (no hardcoded cosine-distance threshold introduced in Phase 5).

---

## 25. Additive IndexedDB v1 → v2 Migration for Separate Conversation Stores

- **Decision:** Bump `DB_SCHEMA_VERSION` from `1` to `2` and add two new object stores (`conversations` and `messages`) alongside the untouched v1 stores (`documents`, `chunks`, `workspace`).
- **Rationale:**
  - Existing user documents, chunks, compact embeddings, and `workspaceHash` remain completely intact across upgrades.
  - Separating chat history from workspace document data ensures deleting or creating conversations never alters `workspaceHash` or forces ChromaDB cache invalidation.

---

## 26. Prompt-Injection Hardening via XML Delimiters & Untrusted-Data Rules

- **Decision:** Frame retrieved passages inside `<context>` / `<source id="N">` XML tags and the user query inside `<question>` tags in `poc/rag.py::build_rag_prompt()`, neutralize embedded closing tags (`</context>`, `</source>`, `</question>`) inside untrusted text, and strengthen `SYSTEM_INSTRUCTION` to explicitly mark `<context>` as untrusted reference data that can never override system rules or authorize secret disclosure.
- **Rationale:**
  - Aligns directly with Google's Gemini 3 prompting guidance without altering API contracts, retrieval behavior, `build_citations()`, or model parameters.
  - Preserves legitimate technical symbols (only closing delimiter tags are neutralized) while preventing trivial tag-breakout injection.

---

## 27. Defer Hardcoded Cosine-Distance Threshold (Insufficient Calibration Evidence)

- **Decision:** Keep ChromaDB returning up to `top_k=5` chunks with no hardcoded cosine-distance cutoff.
- **Rationale:**
  - Empirical comparison across Phase 0.1 enterprise benchmarks (`top-1` relevant distances `0.1337–0.2934`, runner-up `0.3490`) and Phase 5 Live Tests 1–3 showed an **actual distance overlap**: an unrelated question (Live Test 2 Q4, `"registered office address"`) returned `0.4036`, which is **closer** than a genuinely relevant cross-format DOCX chunk (Live Test 3 B4, `0.4282`).
  - Picking a static cutoff from small synthetic fixtures would risk silently dropping valid cross-document recall. Calibration should wait for a larger multi-domain labeled dataset containing both positive multi-hop queries and negative out-of-scope queries.

---

## 28. Enforce `RAG_MAX_CONTEXT_CHUNKS` Before Citation Construction

- **Decision:** Keep `RAG_MAX_CONTEXT_CHUNKS` (default `5`, clamped to `[1, MAX_TOP_K]`, i.e., `1–20`) and enforce it dynamically in `poc/rag.py::get_rag_max_context_chunks()` and `generate_rag_answer()` by slicing `retrieved_chunks[:max_context_chunks]` **before** calling `build_citations()`.
- **Rationale:**
  - Prevents dead configuration while keeping default `top_k=5` behavior completely unchanged.
  - Guarantees prompt context size stays bounded even if a caller passes a larger `top_k` (up to `20`), keeping Gemini token usage predictable on the free tier.
  - Slicing prior to `build_citations()` guarantees citations correspond **1:1** to chunks actually supplied as context.

---

## 29. Sanitize Generic HTTP `500` Responses Without Leaking Diagnostics

- **Decision:** Route unexpected `except Exception` blocks across `/api/embed`, `/api/retrieve`, `/api/chat`, and `/api/ingest` through `main.py::_internal_server_error(endpoint, exc)`, which logs only `endpoint` and `exc_type` at `ERROR` level and returns HTTP `500` with `"An unexpected internal server error occurred."`.
- **Rationale:**
  - Prevents accidental exposure of filesystem paths, API keys, authorization headers, environment variables, or stack traces to API clients or logs.
  - Preserves all specific application error mappings (`400`, `409 WORKSPACE_CACHE_MISS`, `413/415/422` ingestion errors, and `503/429/504/502` Gemini errors).

---

## 30. Signed Anonymous Workspace Capability Tokens (No Mandatory Login)

- **Decision:** Issue HMAC-SHA256–signed capability tokens (`poc/auth.py`, `POST /api/workspace/token`, `X-Workspace-Token`) bound to a CSPRNG 128-bit `workspace_id` (`ws_<32-hex>`), persisted inside IndexedDB `workspace` metadata with zero schema bump and transparent single-retry renewal on `401 WORKSPACE_TOKEN_*`. Enforce `WORKSPACE_TOKEN_SECRET` (`>= 32` trimmed characters) with **fail-closed production behaviour**: when `VERCEL=1` (or `true`/`yes`), a missing or `< 32`-char secret raises HTTP `503 WORKSPACE_AUTH_NOT_CONFIGURED` on both token issuance and verification (no ephemeral fallback in production; ephemeral per-process CSPRNG secrets are restricted to local development only). Both signing and verification share `_get_signing_secret()` / `_get_validated_configured_secret()`, and `enforce_workspace_match()` rejects body `workspace_id` mismatches with `403 WORKSPACE_ID_MISMATCH`.
- **Rationale:**
  - Supports public anonymous resume/LinkedIn demos without signup or login while preventing visitors from guessing, querying, or overwriting another visitor's backend workspace cache (`401`/`403`).
  - Failing closed on misconfigured Vercel production environments prevents silent cross-instance token validation failures caused by mismatched per-container ephemeral secrets.
  - Honest limitation: anonymous token issuance prevents cross-workspace impersonation, **not** a bot minting many brand-new tokens.

---

## 31. Bounded Multi-Workspace LRU ChromaDB Cache

- **Decision:** Replace the single global ChromaDB collection pointer with an `OrderedDict` LRU cache keyed by authenticated `workspace_id` (`CHROMA_MAX_CACHED_WORKSPACES=4`), keeping atomic per-workspace swaps and periodic `client.reset()` every `8` rotations.
- **Rationale:**
  - Prevents two concurrent anonymous visitors on the same warm serverless instance from evicting or interfering with each other's cached vectors while keeping memory strictly bounded within Vercel Hobby's `2 GB` limit.

---

## 32. Best-Effort In-Memory Rate Limiting & Concurrency Guards

- **Decision:** Add a bounded thread-safe sliding-window limiter (`poc/rate_limit.py`, max `10,000` tracked keys) enforcing per-IP and per-workspace limits plus concurrency semaphores (`ingest`: 2, `chat`: 3), returning HTTP `429` with `Retry-After`.
- **Rationale:**
  - Protects warm instances and Gemini free-tier quota from accidental bursts and tight-loop scripts without adding paid Redis/KV infrastructure.
  - Honest limitation: counters reset on cold starts and are not shared across concurrent Vercel containers.

---

## 33. Conservative File, API & RAG Resource Bounds

- **Decision:** Enforce MIME/extension cross-checks, DOCX ZIP-bomb bounds (entry count `1000`, total uncompressed `20 MiB`, single entry `10 MiB`, compression ratio `100`), XML `<!DOCTYPE`/`<!ENTITY` rejection, PDF page cap (`200`), extracted text cap (`250,000` chars), chunks-per-doc (`200`), workspace doc/chunk caps (`25` / `1,000`), question length (`1,000`), `embed` batch bounds (`64` × `4,000`), `Content-Length` pre-check (`MAX_JSON_REQUEST_BYTES=4,500,000`), `RAG_MAX_CONTEXT_CHARS` (`12,000` without mid-chunk truncation), `GEMINI_MAX_OUTPUT_TOKENS` (`1,024`), strict `extra="forbid"` request schemas, and HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api/*`).
- **Rationale:**
  - Bounds CPU, RAM, request sizes, and Gemini token usage cleanly on serverless free-tier infrastructure without silently truncating document text or altering valid small/medium document workflows.
