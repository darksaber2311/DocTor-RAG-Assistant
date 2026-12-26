"""Compact vector encoding/decoding helpers for precomputed embeddings."""

import base64
from typing import List, Literal

import numpy as np

EmbeddingEncoding = Literal["json_float", "base64_f32", "base64_f16"]


def encode_vector(vector: List[float], encoding: EmbeddingEncoding = "json_float"):
    """Encode a float vector into JSON floats, base64 float32, or base64 float16."""
    if encoding == "json_float":
        return vector
    if encoding == "base64_f32":
        raw = np.asarray(vector, dtype="<f4").tobytes()
        return base64.b64encode(raw).decode("ascii")
    if encoding == "base64_f16":
        raw = np.asarray(vector, dtype="<f2").tobytes()
        return base64.b64encode(raw).decode("ascii")
    raise ValueError(f"Unsupported embedding encoding: {encoding}")


def decode_vector(value, encoding: EmbeddingEncoding = "json_float") -> List[float]:
    """Decode an incoming vector representation back into a float32 Python list."""
    if encoding == "json_float":
        if not isinstance(value, list) or not value:
            raise ValueError("Expected non-empty float list for 'json_float' encoding.")
        return value

    if not isinstance(value, str) or not value:
        raise ValueError(f"Expected non-empty base64 string for '{encoding}' encoding.")

    try:
        raw = base64.b64decode(value, validate=True)
    except Exception as exc:
        raise ValueError(f"Invalid base64 embedding payload: {exc}") from exc

    dtype = "<f4" if encoding == "base64_f32" else "<f2"
    item_bytes = 4 if encoding == "base64_f32" else 2
    if len(raw) == 0 or len(raw) % item_bytes != 0:
        raise ValueError(
            f"Decoded byte length ({len(raw)}) is not a valid multiple of {item_bytes} for '{encoding}'."
        )
    arr = np.frombuffer(raw, dtype=dtype).astype(np.float32)
    return arr.tolist()
