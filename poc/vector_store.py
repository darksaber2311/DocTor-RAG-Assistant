"""In-memory ChromaDB retrieval helper with isolated multi-workspace LRU cache.

Phase 0.3 + Phase 6 design:
1. Each authenticated workspace ID owns an isolated collection entry inside a bounded
   LRU cache (default `CHROMA_MAX_CACHED_WORKSPACES=4`). Visitor A can never read,
   overwrite, or corrupt Visitor B's cached vectors.
2. Unchanged (workspace_id, workspace_hash) requests NEVER delete or reinsert vectors;
   they query the warm collection directly.
3. When a workspace's data changes, a brand-new collection is built with tuned HNSW
   parameters (zero soft-deletion tombstones) and swapped in atomically; failed builds
   roll back only the candidate collection so the prior working collection stays intact.
4. Periodic `EphemeralClient(allow_reset=True).reset()` (default every 8 rotations)
   reclaims native RSS retained by ChromaDB 1.5.9 after `delete_collection()`.
"""

from collections import OrderedDict
from dataclasses import dataclass
import os
import threading
import time
import uuid
from typing import Dict, List, Optional, Tuple

from poc.config import (
    CHROMA_MAX_CACHED_WORKSPACES,
    CHROMA_RESET_EVERY_N_ROTATIONS,
    HNSW_EF_CONSTRUCTION,
    HNSW_EF_SEARCH,
    HNSW_MAX_NEIGHBORS,
    HNSW_SPACE,
)
from poc.schemas import RetrievedChunk


@dataclass
class _WorkspaceEntry:
    workspace_id: str
    workspace_hash: str
    collection_name: str
    collection: object
    chunk_count: int
    embedding_dim: int


_chroma_lock = threading.Lock()
_chroma_client = None

# Bounded LRU cache keyed by authenticated workspace_id.
_workspace_cache: "OrderedDict[str, _WorkspaceEntry]" = OrderedDict()

# Legacy single-entry diagnostic mirror (tracks the most recently active workspace).
_chroma_collection = None
_active_collection_name: Optional[str] = None
_cached_workspace_key: Optional[Tuple[str, str]] = None
_cached_chunk_count: int = 0
_cached_embedding_dim: Optional[int] = None

# Lifecycle diagnostics.
_rotation_count: int = 0
_rotations_since_reset: int = 0
_reset_count: int = 0


class WorkspaceCacheMissError(Exception):
    """Raised when a client omits chunks and the instance lacks the requested workspace."""


def _max_cached_workspaces() -> int:
    raw = os.getenv("CHROMA_MAX_CACHED_WORKSPACES", "").strip()
    try:
        return max(1, int(raw)) if raw else CHROMA_MAX_CACHED_WORKSPACES
    except ValueError:
        return CHROMA_MAX_CACHED_WORKSPACES


def _sync_active_mirrors(entry: Optional[_WorkspaceEntry]) -> None:
    global _chroma_collection, _active_collection_name
    global _cached_workspace_key, _cached_chunk_count, _cached_embedding_dim
    if entry is None:
        _chroma_collection = None
        _active_collection_name = None
        _cached_workspace_key = None
        _cached_chunk_count = 0
        _cached_embedding_dim = None
    else:
        _chroma_collection = entry.collection
        _active_collection_name = entry.collection_name
        _cached_workspace_key = (entry.workspace_id, entry.workspace_hash)
        _cached_chunk_count = entry.chunk_count
        _cached_embedding_dim = entry.embedding_dim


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


def is_workspace_cached(workspace_id: Optional[str], workspace_hash: Optional[str]) -> bool:
    """Return True when the exact (workspace_id, workspace_hash) entry is warm in RAM."""
    if not workspace_id or not workspace_hash:
        return False
    with _chroma_lock:
        entry = _workspace_cache.get(workspace_id)
        return entry is not None and entry.workspace_hash == workspace_hash and entry.chunk_count > 0


def get_workspace_cache_status() -> Dict[str, object]:
    """Expose warm workspace cache and collection lifecycle diagnostics for /api/health."""
    return {
        "loaded": len(_workspace_cache) > 0,
        "cached_workspace_count": len(_workspace_cache),
        "max_cached_workspaces": _max_cached_workspaces(),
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


def _safe_delete_collection(client: object, name: str) -> None:
    try:
        client.delete_collection(name=name)  # type: ignore[attr-defined]
    except Exception:
        pass


def _swap_workspace_collection(
    client: object,
    ids: List[str],
    documents: List[str],
    embeddings: List[List[float]],
    metadatas: List[Dict],
    workspace_id: str,
    workspace_hash: str,
) -> Tuple[_WorkspaceEntry, float, float, str]:
    """Build a fresh tombstone-free collection scoped to `workspace_id`, swap atomically."""
    global _rotation_count, _rotations_since_reset, _reset_count

    active_dim = _validate_inputs(ids, documents, embeddings, metadatas)
    new_name = f"ws_{uuid.uuid4().hex[:12]}"
    cfg = _hnsw_configuration()

    should_reset = (
        CHROMA_RESET_EVERY_N_ROTATIONS > 0
        and _rotations_since_reset >= CHROMA_RESET_EVERY_N_ROTATIONS
    )

    if should_reset:
        # Reset clears native RSS accumulated by prior delete_collection() calls.
        t_clean_start = time.perf_counter()
        client.reset()  # type: ignore[attr-defined]
        cleanup_ms = round((time.perf_counter() - t_clean_start) * 1000.0, 2)
        _workspace_cache.clear()
        _sync_active_mirrors(None)
        _rotations_since_reset = 0
        _reset_count += 1

        try:
            t_insert_start = time.perf_counter()
            new_col = client.create_collection(name=new_name, configuration=cfg)  # type: ignore[attr-defined]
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
            _safe_delete_collection(client, new_name)
            raise

        entry = _WorkspaceEntry(
            workspace_id=workspace_id,
            workspace_hash=workspace_hash,
            collection_name=new_name,
            collection=new_col,
            chunk_count=len(ids),
            embedding_dim=active_dim,
        )
        _workspace_cache[workspace_id] = entry
        _workspace_cache.move_to_end(workspace_id)
        _sync_active_mirrors(entry)
        _rotation_count += 1
        return entry, cleanup_ms, insert_ms, "reset_and_rebuild"

    # Normal path: build and validate candidate BEFORE modifying any existing entry.
    existing = _workspace_cache.get(workspace_id)
    old_name = existing.collection_name if existing is not None else None

    t_insert_start = time.perf_counter()
    new_col = client.create_collection(name=new_name, configuration=cfg)  # type: ignore[attr-defined]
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
        _safe_delete_collection(client, new_name)
        raise

    entry = _WorkspaceEntry(
        workspace_id=workspace_id,
        workspace_hash=workspace_hash,
        collection_name=new_name,
        collection=new_col,
        chunk_count=len(ids),
        embedding_dim=active_dim,
    )
    _workspace_cache[workspace_id] = entry
    _workspace_cache.move_to_end(workspace_id)
    _sync_active_mirrors(entry)
    _rotation_count += 1
    _rotations_since_reset += 1

    # Delete prior version of THIS workspace only after successful swap.
    cleanup_ms = 0.0
    if old_name:
        t_clean_start = time.perf_counter()
        _safe_delete_collection(client, old_name)
        cleanup_ms = round((time.perf_counter() - t_clean_start) * 1000.0, 2)

    # Evict least-recently-used other workspaces when exceeding cache capacity.
    max_ws = _max_cached_workspaces()
    while len(_workspace_cache) > max_ws:
        evicted_wid, evicted_entry = _workspace_cache.popitem(last=False)
        if evicted_wid != workspace_id:
            _safe_delete_collection(client, evicted_entry.collection_name)

    return entry, cleanup_ms, insert_ms, "atomic_swap"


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
    """Populate (only when needed) and query an isolated workspace ChromaDB collection."""
    _ = collection_name

    # Anonymous/stateless callers without a workspace ID get an ephemeral key that is never cached cross-request.
    effective_wid = workspace_id or f"anon_{uuid.uuid4().hex[:12]}"
    effective_hash = workspace_hash or ""
    can_use_cache = bool(workspace_id and workspace_hash)

    with _chroma_lock:
        client, chromadb_init_ms = _get_client()

        existing = _workspace_cache.get(effective_wid) if can_use_cache else None
        cache_hit = (
            existing is not None
            and existing.workspace_hash == effective_hash
            and existing.chunk_count > 0
        )

        if cache_hit and existing is not None:
            if len(question_embedding) != existing.embedding_dim:
                raise ValueError(
                    f"Dimension mismatch: cached workspace has dim={existing.embedding_dim}, "
                    f"question embedding has dim={len(question_embedding)}."
                )
            _workspace_cache.move_to_end(effective_wid)
            _sync_active_mirrors(existing)
            entry = existing
            cleanup_ms = 0.0
            vector_insert_ms = 0.0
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

            entry, cleanup_ms, vector_insert_ms, lifecycle_action = _swap_workspace_collection(
                client=client,
                ids=ids,
                documents=documents,
                embeddings=embeddings,
                metadatas=metadatas,
                workspace_id=effective_wid,
                workspace_hash=effective_hash,
            )

        n_results = min(top_k, entry.chunk_count)
        t_query_start = time.perf_counter()
        query_result = entry.collection.query(  # type: ignore[attr-defined]
            query_embeddings=[question_embedding],
            n_results=n_results,
            include=["documents", "metadatas", "distances"],
        )
        retrieval_ms = round((time.perf_counter() - t_query_start) * 1000.0, 2)

        # Do not cache anonymous callers that lacked workspace_id/workspace_hash.
        if not can_use_cache:
            _workspace_cache.pop(effective_wid, None)
            _safe_delete_collection(client, entry.collection_name)
            _sync_active_mirrors(next(reversed(_workspace_cache.values()), None))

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
    return results, timings, cache_hit, entry.chunk_count, entry.embedding_dim, lifecycle_action
