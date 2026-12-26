"""Lazy, instance-level cached wrapper around FastEmbed with offline-first loading."""

import os
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from poc.config import BUNDLED_MODEL_DIR, FASTEMBED_CACHE_DIR, MODEL_NAME

_model_lock = threading.Lock()
_model_instance = None
_model_load_count = 0
_last_init_time_ms: Optional[float] = None
_init_pid: Optional[int] = None
_load_source: Optional[str] = None
_active_cache_dir: Optional[str] = None


def _ensure_dir(path_str: str) -> str:
    path = Path(path_str)
    path.mkdir(parents=True, exist_ok=True)
    return str(path)


def _has_cached_files(path_str: str) -> bool:
    p = Path(path_str)
    return p.exists() and p.is_dir() and any(p.iterdir())


def _configure_writable_hf_env(cache_dir: str) -> None:
    """Redirect HuggingFace / Xet / XDG caches to writable storage on serverless Linux.

    On Vercel, $HOME is read-only; without redirecting these paths (or disabling
    hf_xet staging), huggingface_hub fails with `Read-only file system (os error 30)`.
    """
    parent = Path(cache_dir).parent
    hf_home = parent / "hf_home"
    xdg_home = parent / "xdg_cache"
    hf_home.mkdir(parents=True, exist_ok=True)
    xdg_home.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("HF_HOME", str(hf_home))
    os.environ.setdefault("HF_HUB_CACHE", str(hf_home / "hub"))
    os.environ.setdefault("XDG_CACHE_HOME", str(xdg_home))
    os.environ.setdefault("HF_XET_CACHE", str(hf_home / "xet"))
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")


def _load_model_with_fallback() -> Tuple[object, str, str]:
    """Attempt offline-first load (bundled -> local cache), then download fallback.

    Using local_files_only=True avoids HuggingFace Hub network round-trips when
    weights already exist on disk, cutting warm-disk init from ~1.2s to ~0.2s locally.
    """
    cache_dir = _ensure_dir(FASTEMBED_CACHE_DIR)
    _configure_writable_hf_env(cache_dir)
    from fastembed import TextEmbedding

    # 1. Check read-only bundled model directory inside deployment artifact (if present).
    if BUNDLED_MODEL_DIR and _has_cached_files(BUNDLED_MODEL_DIR):
        try:
            model = TextEmbedding(
                model_name=MODEL_NAME,
                cache_dir=BUNDLED_MODEL_DIR,
                local_files_only=True,
            )
            return model, "bundled_offline", BUNDLED_MODEL_DIR
        except Exception:
            pass

    # 2. Check writable cache dir (e.g. /tmp/fastembed_cache) strictly offline.
    if _has_cached_files(cache_dir):
        try:
            model = TextEmbedding(
                model_name=MODEL_NAME,
                cache_dir=cache_dir,
                local_files_only=True,
            )
            return model, "cache_offline", cache_dir
        except Exception:
            pass

    # 3. Cold miss: download into writable cache dir.
    model = TextEmbedding(model_name=MODEL_NAME, cache_dir=cache_dir)
    return model, "downloaded", cache_dir


def get_embedding_model() -> Tuple[object, bool, float]:
    """Return (model, initialized_now, init_time_ms).

    Reuses a single TextEmbedding instance per Python process (warm container reuse
    in serverless environments such as Vercel).
    """
    global _model_instance, _model_load_count, _last_init_time_ms
    global _init_pid, _load_source, _active_cache_dir

    if _model_instance is not None:
        return _model_instance, False, 0.0

    with _model_lock:
        if _model_instance is not None:
            return _model_instance, False, 0.0

        start = time.perf_counter()
        model, source, active_dir = _load_model_with_fallback()
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        _model_instance = model
        _model_load_count += 1
        _last_init_time_ms = elapsed_ms
        _init_pid = os.getpid()
        _load_source = source
        _active_cache_dir = active_dir
        return _model_instance, True, elapsed_ms


def embed_texts(texts: List[str]) -> Tuple[List[List[float]], bool, float, float]:
    """Embed a batch of texts using the cached FastEmbed model."""
    if not texts:
        return [], False, 0.0, 0.0

    model, initialized_now, model_init_ms = get_embedding_model()
    start = time.perf_counter()
    vectors = [vec.tolist() for vec in model.embed(texts)]
    embed_ms = round((time.perf_counter() - start) * 1000.0, 2)
    return vectors, initialized_now, model_init_ms, embed_ms


def embed_question(question: str) -> Tuple[List[float], bool, float, float]:
    """Embed a single query/question string using the cached FastEmbed model."""
    vectors, initialized_now, model_init_ms, embed_ms = embed_texts([question])
    return vectors[0], initialized_now, model_init_ms, embed_ms


def get_model_status() -> Dict[str, object]:
    """Expose cache state for diagnostics and warm-reuse verification."""
    return {
        "model_name": MODEL_NAME,
        "cache_dir": _active_cache_dir or FASTEMBED_CACHE_DIR,
        "bundled_dir_present": _has_cached_files(BUNDLED_MODEL_DIR),
        "load_source": _load_source,
        "model_loaded": _model_instance is not None,
        "model_load_count": _model_load_count,
        "last_init_time_ms": _last_init_time_ms,
        "init_pid": _init_pid,
        "current_pid": os.getpid(),
    }
