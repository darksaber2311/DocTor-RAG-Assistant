"""In-memory ChromaDB retrieval helper with atomic HNSW collection lifecycle.

Phase 0.3 design (solving both Phase 0 and Phase 0.2 findings):
1. Unchanged (workspace_id, workspace_hash) requests NEVER delete or reinsert vectors;
   they query the warm collection directly.
2. When workspace data changes, a brand-new collection is built with tuned HNSW
   parameters (zero soft-deletion tombstones — eliminating the Phase 0.2 recall drop
   from 5/5 to 1/5 at 300 chunks).
3. Normal rotations use an atomic build -> validate -> swap -> delete_old flow so a
   failed build never destroys the currently working collection.
4. Periodic `EphemeralClient(allow_reset=True).reset()` (default every 8 rotations)
   reclaims native RSS retained by ChromaDB 1.5.9 after `delete_collection()`, keeping
   memory flat on long-lived warm serverless instances.
"""

import threading
import time
import uuid
from typing import Dict, List, Optional, Tuple

from poc.config import (
    CHROMA_RESET_EVERY_N_ROTATIONS,
    HNSW_EF_CONSTRUCTION,
    HNSW_EF_SEARCH,
    HNSW_MAX_NEIGHBORS,
    HNSW_SPACE,
)
from poc.schemas import RetrievedChunk

_chroma_lock = threading.Lock()
_chroma_client = None
_chroma_collection = None
_active_collection_name: Optional[str] = None

# Best-effort warm-instance cache metadata (NEVER assumed persistent across requests).
_cached_workspace_key: Optional[Tuple[str, str]] = None
_cached_chunk_count: int = 0
_cached_embedding_dim: Optional[int] = None

# Lifecycle diagnostics.
_rotation_count: int = 0
_rotations_since_reset: int = 0
_reset_count: int = 0


class WorkspaceCacheMissError(Exception):
    """Raised when a client omits chunks and the instance lacks the requested workspace."""


def _hnsw_configuration() -> Dict[str, Dict[str, object]]:
    return {
        "hnsw": {
            "space": HNSW_SPACE,
            "ef_construction": HNSW_EF_CONSTRUCTION,
            "max_neighbors": HNSW_MAX_NEIGHBORS,
            "ef_search": HNSW_EF_SEARCH,
        }
    }


def _get_client() -> Tuple[object, float]:
    global _chroma_client
    if _chroma_client is not None:
        return _chroma_client, 0.0

    import chromadb
    from chromadb.config import Settings

    t_init_start = time.perf_counter()
    _chroma_client = chromadb.EphemeralClient(settings=Settings(allow_reset=True))
    init_ms = round((time.perf_counter() - t_init_start) * 1000.0, 2)
    return _chroma_client, init_ms


def _validate_inputs(
    ids: List[str],
    documents: List[str],
    embeddings: List[List[float]],
    metadatas: List[Dict],
) -> int:
    if not (len(ids) == len(documents) == len(embeddings) == len(metadatas)):
        raise ValueError("ids, documents, embeddings, and metadatas must have equal length.")
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate chunk IDs detected in workspace payload.")
    dim = len(embeddings[0])
    if dim == 0:
        raise ValueError("Embedding vectors must be non-empty.")
    for idx, vec in enumerate(embeddings[1:], start=1):
        if len(vec) != dim:
            raise ValueError(
                f"Inconsistent embedding dimension at chunk index {idx}: "
                f"expected {dim}, got {len(vec)}."
            )
    return dim


def get_workspace_cache_status() -> Dict[str, object]:
    """Expose warm workspace cache and collection lifecycle diagnostics for /api/health."""
    return {
        "loaded": _cached_workspace_key is not None and _chroma_collection is not None,
        "workspace_id": _cached_workspace_key[0] if _cached_workspace_key else None,
        "workspace_hash": _cached_workspace_key[1] if _cached_workspace_key else None,
        "active_collection": _active_collection_name,
        "chunk_count": _cached_chunk_count,
        "embedding_dimension": _cached_embedding_dim,
        "rotation_count": _rotation_count,
        "rotations_since_reset": _rotations_since_reset,
        "reset_count": _reset_count,
        "reset_every_n_rotations": CHROMA_RESET_EVERY_N_ROTATIONS,
        "hnsw_config": _hnsw_configuration()["hnsw"],
    }


def _swap_workspace_collection(
    client: object,
    ids: List[str],
    documents: List[str],
    embeddings: List[List[float]],
    metadatas: List[Dict],
    requested_key: Optional[Tuple[str, str]],
) -> Tuple[float, float, int, int, str]:
    """Build a fresh tombstone-free collection, swap atomically, and bound memory.

    Returns (cleanup_or_reset_ms, insert_ms, chunk_count, embedding_dim, lifecycle_action).
    """
    global _chroma_collection, _active_collection_name
    global _cached_workspace_key, _cached_chunk_count, _cached_embedding_dim
    global _rotation_count, _rotations_since_reset, _reset_count

    active_dim = _validate_inputs(ids, documents, embeddings, metadatas)
    new_name = f"ws_{uuid.uuid4().hex[:12]}"
    cfg = _hnsw_configuration()

    should_reset = (
        CHROMA_RESET_EVERY_N_ROTATIONS > 0
        and _rotations_since_reset >= CHROMA_RESET_EVERY_N_ROTATIONS
    )

    if should_reset:
        # Pre-validation passed. Reset clears native RSS accumulated by prior delete_collection() calls.
        t_clean_start = time.perf_counter()
        client.reset()
        cleanup_ms = round((time.perf_counter() - t_clean_start) * 1000.0, 2)
        _chroma_collection = None
        _active_collection_name = None
        _cached_workspace_key = None
        _cached_chunk_count = 0
        _cached_embedding_dim = None
        _rotations_since_reset = 0
        _reset_count += 1

        try:
            t_insert_start = time.perf_counter()
            new_col = client.create_collection(name=new_name, configuration=cfg)
            new_col.add(
                ids=ids,
                documents=documents,
                embeddings=embeddings,
                metadatas=metadatas,
            )
            if new_col.count() != len(ids):
                raise RuntimeError(
                    f"Collection validation failed after reset: expected {len(ids)}, got {new_col.count()}."
                )
            insert_ms = round((time.perf_counter() - t_insert_start) * 1000.0, 2)
        except Exception:
            try:
                client.delete_collection(name=new_name)
            except Exception:
                pass
            raise

        _chroma_collection = new_col
        _active_collection_name = new_name
        _cached_workspace_key = requested_key
        _cached_chunk_count = len(ids)
        _cached_embedding_dim = active_dim
        _rotation_count += 1
        return cleanup_ms, insert_ms, len(ids), active_dim, "reset_and_rebuild"

    # Normal path: build and validate the new collection BEFORE touching the active one.
    old_name = _active_collection_name
    t_insert_start = time.perf_counter()
    new_col = client.create_collection(name=new_name, configuration=cfg)
    try:
        new_col.add(
            ids=ids,
            documents=documents,
            embeddings=embeddings,
            metadatas=metadatas,
        )
        if new_col.count() != len(ids):
            raise RuntimeError(
                f"Collection validation failed: expected {len(ids)}, got {new_col.count()}."
            )
        insert_ms = round((time.perf_counter() - t_insert_start) * 1000.0, 2)
    except Exception:
        # Roll back failed candidate collection; active collection stays intact.
        try:
            client.delete_collection(name=new_name)
        except Exception:
            pass
        raise

    # Atomic pointer swap.
    _chroma_collection = new_col
    _active_collection_name = new_name
    _cached_workspace_key = requested_key
    _cached_chunk_count = len(ids)
    _cached_embedding_dim = active_dim
    _rotation_count += 1
    _rotations_since_reset += 1

    # Delete old collection only after the new one is active and validated.
    cleanup_ms = 0.0
    if old_name:
        t_clean_start = time.perf_counter()
        try:
            client.delete_collection(name=old_name)
        except Exception:
            pass
        cleanup_ms = round((time.perf_counter() - t_clean_start) * 1000.0, 2)

    return cleanup_ms, insert_ms, len(ids), active_dim, "atomic_swap"


def retrieve_with_ephemeral_chroma(
    collection_name: str,
    ids: Optional[List[str]],
    documents: Optional[List[str]],
    embeddings: Optional[List[List[float]]],
    metadatas: Optional[List[Dict]],
    question_embedding: List[float],
    top_k: int,
    workspace_id: Optional[str] = None,
    workspace_hash: Optional[str] = None,
) -> Tuple[List[RetrievedChunk], Dict[str, float], bool, int, int, str]:
    """Populate (only when needed) and query the in-memory ChromaDB collection.

    Returns (results, timings_ms, cache_hit, chunk_count, embedding_dim, lifecycle_action).
    Raises WorkspaceCacheMissError when chunks are omitted and no matching workspace
    is currently warm in memory.
    """
    _ = collection_name

    requested_key: Optional[Tuple[str, str]] = (
        (workspace_id, workspace_hash) if (workspace_id and workspace_hash) else None
    )

    with _chroma_lock:
        client, chromadb_init_ms = _get_client()

        cache_hit = (
            requested_key is not None
            and _cached_workspace_key == requested_key
            and _chroma_collection is not None
            and _cached_chunk_count > 0
        )

        if cache_hit:
            if _cached_embedding_dim is not None and len(question_embedding) != _cached_embedding_dim:
                raise ValueError(
                    f"Dimension mismatch: cached workspace has dim={_cached_embedding_dim}, "
                    f"question embedding has dim={len(question_embedding)}."
                )
            cleanup_ms = 0.0
            vector_insert_ms = 0.0
            active_count = _cached_chunk_count
            active_dim = _cached_embedding_dim or len(question_embedding)
            lifecycle_action = "cache_hit"
        else:
            if not ids or not documents or not embeddings or not metadatas:
                raise WorkspaceCacheMissError(
                    "Requested workspace is not cached on this serverless instance; "
                    "retry with precomputed 'chunks' from IndexedDB."
                )
            if len(question_embedding) != len(embeddings[0]):
                raise ValueError(
                    f"Dimension mismatch: chunks have dim={len(embeddings[0])}, "
                    f"question embedding has dim={len(question_embedding)}."
                )

            cleanup_ms, vector_insert_ms, active_count, active_dim, lifecycle_action = (
                _swap_workspace_collection(
                    client=client,
                    ids=ids,
                    documents=documents,
                    embeddings=embeddings,
                    metadatas=metadatas,
                    requested_key=requested_key,
                )
            )

        n_results = min(top_k, active_count)
        t_query_start = time.perf_counter()
        query_result = _chroma_collection.query(  # type: ignore[union-attr]
            query_embeddings=[question_embedding],
            n_results=n_results,
            include=["documents", "metadatas", "distances"],
        )
        retrieval_ms = round((time.perf_counter() - t_query_start) * 1000.0, 2)

    retrieved_ids = query_result.get("ids", [[]])[0]
    retrieved_docs = query_result.get("documents", [[]])[0]
    retrieved_metas = query_result.get("metadatas", [[]])[0]
    retrieved_dists = query_result.get("distances", [[]])[0]

    results = [
        RetrievedChunk(
            id=chunk_id,
            text=doc,
            metadata=meta or {},
            distance=round(float(dist), 6),
        )
        for chunk_id, doc, meta, dist in zip(
            retrieved_ids, retrieved_docs, retrieved_metas, retrieved_dists
        )
    ]

    timings = {
        "chromadb_init_ms": chromadb_init_ms,
        "collection_cleanup_ms": cleanup_ms,
        "vector_insert_ms": vector_insert_ms,
        "retrieval_ms": retrieval_ms,
    }
    return results, timings, cache_hit, active_count, active_dim, lifecycle_action
