"""DocTor FastAPI backend entrypoint (Phases 0–6).

Exposes:
  - GET  /api/health           -> Health check, runtime info, model/cache diagnostics, memory
  - POST /api/workspace/token  -> Issue signed anonymous workspace capability token
  - POST /api/embed            -> Embed texts and/or a question via FastEmbed
  - POST /api/retrieve         -> Retrieve via isolated in-memory ChromaDB workspace caches
  - POST /api/chat             -> Grounded RAG answer generation via Gemini + citations
  - POST /api/ingest           -> Extract, clean, chunk, embed, and compact-serialize upload
"""

import logging
import os
import sys
import time
from typing import Dict, List, Optional

_APP_IMPORT_START = time.perf_counter()

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from poc.auth import (
    WorkspaceAuthError,
    enforce_workspace_match,
    is_workspace_token_required,
    issue_workspace_token,
    uses_ephemeral_secret,
    verify_workspace_token,
)
from poc.config import (
    CORS_ALLOWED_ORIGINS,
    DEFAULT_INGEST_ENCODING,
    MAX_DOCUMENTS_PER_WORKSPACE,
    MAX_JSON_REQUEST_BYTES,
    MAX_UPLOAD_SIZE_BYTES,
    MAX_UPLOAD_SIZE_MB,
    MAX_WORKSPACE_TOTAL_CHUNKS,
    MODEL_NAME,
)
from poc.embeddings import embed_question, embed_texts, get_model_status
from poc.encoding import EmbeddingEncoding, decode_vector
from poc.ingestion.exceptions import FileTooLargeError, IngestionError
from poc.ingestion.pipeline import ingest_document
from poc.metrics import get_memory_usage_mb
from poc.rag import RagError, generate_rag_answer
from poc.rate_limit import (
    RateLimitExceededError,
    chat_concurrency_slot,
    check_endpoint_rate_limit,
    extract_client_ip,
    ingest_concurrency_slot,
)
from poc.schemas import (
    ChatRequest,
    ChatResponse,
    EmbedRequest,
    EmbedResponse,
    IngestResponse,
    RetrieveRequest,
    RetrieveResponse,
    WorkspaceTokenResponse,
)
from poc.vector_store import (
    WorkspaceCacheMissError,
    get_workspace_cache_status,
    is_workspace_cached,
    retrieve_with_ephemeral_chroma,
)

app = FastAPI(
    title="DocTor API",
    version="0.6.0",
    description=(
        "Enterprise RAG Knowledge Assistant backend (FastAPI + FastEmbed "
        "BAAI/bge-small-en-v1.5 + isolated in-memory ChromaDB + Gemini)."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "X-Workspace-Token"],
    expose_headers=["Retry-After"],
)

_PROCESS_START_EPOCH = time.time()
_REQUEST_COUNT = 0
_APP_IMPORT_MS = round((time.perf_counter() - _APP_IMPORT_START) * 1000.0, 2)
logger = logging.getLogger(__name__)
GENERIC_INTERNAL_ERROR_DETAIL = "An unexpected internal server error occurred."


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    try:
        return max(1, int(raw)) if raw else default
    except ValueError:
        return default


def _internal_server_error(endpoint: str, exc: Exception) -> HTTPException:
    """Log sanitized server-side error type and return a generic HTTP 500 error."""
    logger.error(
        "Unexpected endpoint error: endpoint=%s exc_type=%s",
        endpoint,
        type(exc).__name__,
    )
    return HTTPException(status_code=500, detail=GENERIC_INTERNAL_ERROR_DETAIL)


def _auth_error_response(exc: WorkspaceAuthError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": exc.code, "detail": exc.message},
    )


def _rate_limit_response(exc: RateLimitExceededError) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={
            "code": exc.code,
            "detail": exc.message,
            "retry_after_seconds": exc.retry_after_seconds,
        },
        headers={"Retry-After": str(exc.retry_after_seconds)},
    )


def _client_ip(request: Request) -> str:
    host = request.client.host if request.client else None
    return extract_client_ip(dict(request.headers), host)


def _authenticate_workspace(
    request: Request,
    body_workspace_id: Optional[str] = None,
) -> Optional[str]:
    """Validate X-Workspace-Token and reject cross-workspace ID mismatches."""
    token = request.headers.get("x-workspace-token")
    if not token and not is_workspace_token_required():
        return body_workspace_id
    verified = verify_workspace_token(token)
    return enforce_workspace_match(verified.workspace_id, body_workspace_id)


def _validate_sync_workspace_limits(payload: RetrieveRequest) -> None:
    """Enforce workspace-level chunk and document count limits on sync payloads."""
    if not payload.chunks:
        return
    max_chunks = _env_int("MAX_WORKSPACE_TOTAL_CHUNKS", MAX_WORKSPACE_TOTAL_CHUNKS)
    if len(payload.chunks) > max_chunks:
        raise ValueError(
            f"Workspace contains {len(payload.chunks)} chunks, exceeding the maximum limit of {max_chunks}."
        )
    max_docs = _env_int("MAX_DOCUMENTS_PER_WORKSPACE", MAX_DOCUMENTS_PER_WORKSPACE)
    doc_ids = {
        str(chunk.metadata.get("document_id"))
        for chunk in payload.chunks
        if chunk.metadata and chunk.metadata.get("document_id")
    }
    if len(doc_ids) > max_docs:
        raise ValueError(
            f"Workspace contains {len(doc_ids)} documents, exceeding the maximum limit of {max_docs}."
        )


@app.middleware("http")
async def security_and_size_middleware(request: Request, call_next):
    # Pre-check Content-Length to reject obviously oversized JSON/multipart payloads early.
    content_length_raw = request.headers.get("content-length")
    if content_length_raw:
        try:
            content_length = int(content_length_raw)
        except ValueError:
            return JSONResponse(status_code=400, content={"code": "INVALID_CONTENT_LENGTH", "detail": "Invalid Content-Length header."})

        path = request.url.path
        if path == "/api/ingest":
            # Allow small multipart framing overhead beyond MAX_UPLOAD_SIZE_BYTES.
            max_body = MAX_UPLOAD_SIZE_BYTES + 262_144
        else:
            max_body = _env_int("MAX_JSON_REQUEST_BYTES", MAX_JSON_REQUEST_BYTES)

        if content_length > max_body:
            return JSONResponse(
                status_code=413,
                content={"code": "REQUEST_TOO_LARGE", "detail": "Request payload exceeds the maximum allowed size."},
            )

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/api/health")
def health() -> dict:
    """Health endpoint with model, isolated workspace cache, and memory diagnostics."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1
    return {
        "status": "ok",
        "python_version": sys.version.split()[0],
        "platform": sys.platform,
        "pid": os.getpid(),
        "is_vercel": bool(os.getenv("VERCEL")),
        "vercel_region": os.getenv("VERCEL_REGION"),
        "app_import_ms": _APP_IMPORT_MS,
        "uptime_seconds": round(time.time() - _PROCESS_START_EPOCH, 2),
        "request_count_in_instance": _REQUEST_COUNT,
        "auth": {
            "workspace_token_required": is_workspace_token_required(),
            "ephemeral_signing_secret": uses_ephemeral_secret(),
        },
        "embedding_model": get_model_status(),
        "workspace_cache": get_workspace_cache_status(),
        "memory_mb": get_memory_usage_mb(),
    }


@app.post("/api/workspace/token", response_model=WorkspaceTokenResponse)
def issue_workspace_token_endpoint(request: Request):
    """Issue a signed anonymous workspace capability token (zero login required)."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1
    try:
        check_endpoint_rate_limit("/api/workspace/token", client_ip=_client_ip(request))
        token, verified = issue_workspace_token()
        return WorkspaceTokenResponse(
            workspace_id=verified.workspace_id,
            workspace_token=token,
            issued_at=verified.issued_at,
            expires_at=verified.expires_at,
            ephemeral_secret=uses_ephemeral_secret(),
        )
    except WorkspaceAuthError as exc:
        return _auth_error_response(exc)
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)
    except Exception as exc:
        raise _internal_server_error("/api/workspace/token", exc) from exc


@app.post("/api/embed", response_model=EmbedResponse)
def embed_endpoint(payload: EmbedRequest, request: Request):
    """Generate embeddings for text chunks and/or a question."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1

    if not payload.texts and not payload.question:
        raise HTTPException(
            status_code=400,
            detail="Provide at least one item in 'texts' or a non-empty 'question'.",
        )

    try:
        auth_wid = _authenticate_workspace(request)
        check_endpoint_rate_limit("/api/embed", client_ip=_client_ip(request), workspace_id=auth_wid)
    except WorkspaceAuthError as exc:
        return _auth_error_response(exc)
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)

    total_start = time.perf_counter()
    try:
        doc_vectors, init_now_doc, init_ms_doc, doc_embed_ms = embed_texts(payload.texts)
        q_vector = None
        init_now_q = False
        init_ms_q = 0.0
        q_embed_ms = 0.0

        if payload.question:
            q_vector, init_now_q, init_ms_q, q_embed_ms = embed_question(payload.question)

        dim = len(doc_vectors[0]) if doc_vectors else len(q_vector)  # type: ignore[arg-type]
        dimensions_match = None
        if doc_vectors and q_vector is not None:
            dimensions_match = len(doc_vectors[0]) == len(q_vector)

        total_ms = round((time.perf_counter() - total_start) * 1000.0, 2)
        status = get_model_status()
        return EmbedResponse(
            model_name=MODEL_NAME,
            embedding_dimension=dim,
            model_initialized_this_request=init_now_doc or init_now_q,
            load_source=str(status["load_source"]) if status["load_source"] else None,
            document_embeddings=doc_vectors,
            question_embedding=q_vector,
            dimensions_match=dimensions_match,
            timings_ms={
                "model_init_ms": round(init_ms_doc + init_ms_q, 2),
                "doc_embed_ms": doc_embed_ms,
                "question_embed_ms": q_embed_ms,
                "total_endpoint_ms": total_ms,
            },
            memory_mb=get_memory_usage_mb(),
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise _internal_server_error("/api/embed", exc) from exc


def _decode_chunks(payload: RetrieveRequest) -> tuple[
    Optional[List[str]],
    Optional[List[str]],
    Optional[List[List[float]]],
    Optional[List[Dict]],
    float,
]:
    if not payload.chunks:
        return None, None, None, None, 0.0

    t_start = time.perf_counter()
    ids: List[str] = []
    documents: List[str] = []
    embeddings: List[List[float]] = []
    metadatas: List[Dict] = []
    expected_dim: Optional[int] = None

    for idx, chunk in enumerate(payload.chunks):
        raw_val = (
            chunk.embedding
            if payload.embedding_encoding == "json_float"
            else chunk.embedding_b64
        )
        vec = decode_vector(raw_val, payload.embedding_encoding)
        if expected_dim is None:
            expected_dim = len(vec)
        elif len(vec) != expected_dim:
            raise ValueError(
                f"Inconsistent embedding dimension at chunk index {idx}: "
                f"expected {expected_dim}, got {len(vec)}."
            )
        ids.append(chunk.id)
        documents.append(chunk.text)
        embeddings.append(vec)
        metadatas.append(chunk.metadata if chunk.metadata else {"source": "unknown"})

    decode_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
    return ids, documents, embeddings, metadatas, decode_ms


def _execute_retrieval(payload: RetrieveRequest, authenticated_wid: Optional[str]):
    """Shared retrieval flow reused by /api/retrieve and /api/chat."""
    effective_wid = authenticated_wid or payload.workspace_id
    _validate_sync_workspace_limits(payload)

    decode_ms = 0.0
    ids = documents = embeddings = metadatas = None
    has_matching_warm_cache = is_workspace_cached(effective_wid, payload.workspace_hash)
    if not has_matching_warm_cache and payload.chunks:
        ids, documents, embeddings, metadatas, decode_ms = _decode_chunks(payload)

    q_vector, model_init_now, model_init_ms, q_embed_ms = embed_question(
        payload.question
    )

    results, chroma_timings, cache_hit, chunk_count, chunk_dim, lifecycle_action = (
        retrieve_with_ephemeral_chroma(
            collection_name=payload.collection_name,
            ids=ids,
            documents=documents,
            embeddings=embeddings,
            metadatas=metadatas,
            question_embedding=q_vector,
            top_k=payload.top_k,
            workspace_id=effective_wid,
            workspace_hash=payload.workspace_hash,
        )
    )
    return (
        results,
        decode_ms,
        model_init_now,
        model_init_ms,
        q_embed_ms,
        chroma_timings,
        cache_hit,
        chunk_count,
        chunk_dim,
        lifecycle_action,
        effective_wid,
    )


def _workspace_cache_miss_response(
    workspace_id: Optional[str],
    workspace_hash: Optional[str],
    exc: WorkspaceCacheMissError,
) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={
            "code": "WORKSPACE_CACHE_MISS",
            "message": str(exc),
            "workspace_id": workspace_id,
            "workspace_hash": workspace_hash,
        },
    )


@app.post("/api/retrieve", response_model=RetrieveResponse)
def retrieve_endpoint(payload: RetrieveRequest, request: Request):
    """Retrieve via isolated in-memory ChromaDB workspace cache."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1

    try:
        auth_wid = _authenticate_workspace(request, payload.workspace_id)
        check_endpoint_rate_limit("/api/retrieve", client_ip=_client_ip(request), workspace_id=auth_wid)
    except WorkspaceAuthError as exc:
        return _auth_error_response(exc)
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)

    total_start = time.perf_counter()
    try:
        (
            results,
            decode_ms,
            model_init_now,
            model_init_ms,
            q_embed_ms,
            chroma_timings,
            cache_hit,
            chunk_count,
            chunk_dim,
            lifecycle_action,
            effective_wid,
        ) = _execute_retrieval(payload, auth_wid)

        total_ms = round((time.perf_counter() - total_start) * 1000.0, 2)
        status = get_model_status()
        return RetrieveResponse(
            model_name=MODEL_NAME,
            collection_name=payload.collection_name,
            workspace_id=effective_wid,
            workspace_hash=payload.workspace_hash,
            workspace_cache_hit=cache_hit,
            lifecycle_action=lifecycle_action,
            embedding_encoding=payload.embedding_encoding,
            chunk_count=chunk_count,
            embedding_dimension=chunk_dim,
            document_embeddings_regenerated=False,
            model_initialized_this_request=model_init_now,
            model_load_count=int(status["model_load_count"]),  # type: ignore[arg-type]
            load_source=str(status["load_source"]) if status["load_source"] else None,
            results=results,
            timings_ms={
                "vector_decode_ms": decode_ms,
                "model_init_ms": model_init_ms,
                "question_embed_ms": q_embed_ms,
                **chroma_timings,
                "total_endpoint_ms": total_ms,
            },
            memory_mb=get_memory_usage_mb(),
        )
    except WorkspaceCacheMissError as exc:
        return _workspace_cache_miss_response(auth_wid or payload.workspace_id, payload.workspace_hash, exc)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise _internal_server_error("/api/retrieve", exc) from exc


@app.post("/api/chat", response_model=ChatResponse)
def chat_endpoint(payload: ChatRequest, request: Request):
    """Retrieve via isolated ChromaDB cache and generate a grounded answer with Gemini."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1

    try:
        auth_wid = _authenticate_workspace(request, payload.workspace_id)
        check_endpoint_rate_limit("/api/chat", client_ip=_client_ip(request), workspace_id=auth_wid)
    except WorkspaceAuthError as exc:
        return _auth_error_response(exc)
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)

    total_start = time.perf_counter()
    try:
        with chat_concurrency_slot():
            (
                results,
                decode_ms,
                _model_init_now,
                model_init_ms,
                q_embed_ms,
                chroma_timings,
                cache_hit,
                chunk_count,
                chunk_dim,
                lifecycle_action,
                effective_wid,
            ) = _execute_retrieval(payload, auth_wid)

            answer, insufficient_context, citations, gemini_model, gen_ms = (
                generate_rag_answer(
                    question=payload.question,
                    retrieved_chunks=results,
                )
            )

        total_ms = round((time.perf_counter() - total_start) * 1000.0, 2)
        return ChatResponse(
            answer=answer,
            insufficient_context=insufficient_context,
            model_name=gemini_model,
            embedding_model=MODEL_NAME,
            workspace_id=effective_wid,
            workspace_hash=payload.workspace_hash,
            workspace_cache_hit=cache_hit,
            lifecycle_action=lifecycle_action,
            chunk_count=chunk_count,
            embedding_dimension=chunk_dim,
            citations=citations,
            timings_ms={
                "vector_decode_ms": decode_ms,
                "model_init_ms": model_init_ms,
                "question_embed_ms": q_embed_ms,
                **chroma_timings,
                "gemini_generate_ms": gen_ms,
                "total_endpoint_ms": total_ms,
            },
            memory_mb=get_memory_usage_mb(),
        )
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)
    except WorkspaceCacheMissError as exc:
        return _workspace_cache_miss_response(auth_wid or payload.workspace_id, payload.workspace_hash, exc)
    except RagError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "detail": exc.message},
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise _internal_server_error("/api/chat", exc) from exc


_READ_CHUNK_BYTES = 64 * 1024


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    """Read an uploaded file incrementally and abort if it exceeds max_bytes."""
    buffer = bytearray()
    try:
        while True:
            piece = await upload.read(_READ_CHUNK_BYTES)
            if not piece:
                break
            buffer.extend(piece)
            if len(buffer) > max_bytes:
                raise FileTooLargeError(
                    f"File exceeds the maximum allowed upload size of {MAX_UPLOAD_SIZE_MB:g} MB."
                )
        return bytes(buffer)
    finally:
        await upload.close()


@app.post("/api/ingest", response_model=IngestResponse)
async def ingest_endpoint(
    request: Request,
    file: UploadFile = File(...),
    embedding_encoding: Optional[EmbeddingEncoding] = Form(default=None),
    chunk_size: Optional[int] = Form(default=None),
    chunk_overlap: Optional[int] = Form(default=None),
):
    """Extract, clean, chunk, embed, and compact-serialize a single document."""
    global _REQUEST_COUNT
    _REQUEST_COUNT += 1

    try:
        auth_wid = _authenticate_workspace(request)
        check_endpoint_rate_limit("/api/ingest", client_ip=_client_ip(request), workspace_id=auth_wid)
    except WorkspaceAuthError as exc:
        return _auth_error_response(exc)
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)

    try:
        with ingest_concurrency_slot():
            content = await _read_upload_bounded(file, MAX_UPLOAD_SIZE_BYTES)
            chosen_encoding: EmbeddingEncoding = (
                DEFAULT_INGEST_ENCODING  # type: ignore[assignment]
                if embedding_encoding is None
                else embedding_encoding
            )
            return ingest_document(
                filename=file.filename or "",
                content=content,
                content_type=file.content_type,
                embedding_encoding=chosen_encoding,
                chunk_size=chunk_size,
                chunk_overlap=chunk_overlap,
            )
    except RateLimitExceededError as exc:
        return _rate_limit_response(exc)
    except IngestionError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "detail": exc.message},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise _internal_server_error("/api/ingest", exc) from exc
