"""Configurable, boundary-aware text chunker with page-range metadata and stable IDs.

Strategy:
  - Cleans each extracted segment and concatenates segments with a paragraph break
    (`\\n\\n`) while tracking exact `(start, end, page_number)` spans.
  - Advances a sliding window of `chunk_size` characters with `overlap` characters.
  - To avoid splitting mid-sentence or mid-paragraph unnecessarily, the window end
    prefers snapping back to:
      1. Paragraph boundary (`\\n\\n`)
      2. Line boundary (`\\n`)
      3. Sentence boundary (`. `, `? `, `! `)
      4. Word boundary (` `)
    Only falls back to a hard character cut when no suitable boundary exists in the
    second half of the window.
  - Overlap start snaps forward to a clean word boundary when feasible.
  - Deterministic IDs:
      - document_id = `doc_<sha256(file_bytes)[:16]>`
      - chunk_id    = `<document_id>_chunk_<index:04d>_<sha256(chunk_text)[:8]>`
"""

import hashlib
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from poc.config import (
    CHUNK_OVERLAP_CHARS,
    CHUNK_SIZE_CHARS,
    MAX_CHUNK_SIZE_CHARS,
    MIN_CHUNK_SIZE_CHARS,
)
from poc.ingestion.cleaner import clean_text
from poc.ingestion.exceptions import EmptyContentError, InvalidChunkConfigError
from poc.ingestion.extractors import ExtractedSegment


@dataclass
class TextChunk:
    """Single chunk with stable ID, cleaned text, and structured metadata."""

    chunk_id: str
    document_id: str
    text: str
    chunk_index: int
    metadata: Dict[str, object]


def generate_document_id(content: bytes) -> str:
    """Compute a stable content-addressed document identifier."""
    digest = hashlib.sha256(content).hexdigest()[:16]
    return f"doc_{digest}"


def generate_chunk_id(document_id: str, chunk_index: int, chunk_text: str) -> str:
    """Compute a deterministic, unique chunk identifier."""
    text_hash = hashlib.sha256(chunk_text.encode("utf-8")).hexdigest()[:8]
    return f"{document_id}_chunk_{chunk_index:04d}_{text_hash}"


def validate_chunk_config(chunk_size: int, chunk_overlap: int) -> Tuple[int, int]:
    """Validate chunk_size and chunk_overlap bounds."""
    if chunk_size < MIN_CHUNK_SIZE_CHARS or chunk_size > MAX_CHUNK_SIZE_CHARS:
        raise InvalidChunkConfigError(
            f"chunk_size must be between {MIN_CHUNK_SIZE_CHARS} and {MAX_CHUNK_SIZE_CHARS} characters."
        )
    if chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise InvalidChunkConfigError(
            "chunk_overlap must be >= 0 and strictly less than chunk_size."
        )
    return chunk_size, chunk_overlap


def _find_split_end(text: str, start: int, target_end: int) -> int:
    """Pick a clean break position near target_end without cutting sentences/words."""
    if target_end >= len(text):
        return len(text)

    # Search backwards only within the latter 50% of the chunk to keep chunks well-sized.
    min_break = start + max(1, (target_end - start) // 2)
    window = text[min_break:target_end]

    # 1. Paragraph break
    idx = window.rfind("\n\n")
    if idx != -1:
        return min_break + idx

    # 2. Line break
    idx = window.rfind("\n")
    if idx != -1:
        return min_break + idx

    # 3. Sentence boundary
    best_sent = -1
    for sep in (". ", "? ", "! "):
        pos = window.rfind(sep)
        if pos > best_sent:
            best_sent = pos + 1  # include punctuation
    if best_sent != -1:
        return min_break + best_sent

    # 4. Word boundary
    idx = window.rfind(" ")
    if idx != -1:
        return min_break + idx

    # 5. Hard cut fallback for unbroken long tokens
    return target_end


def _snap_overlap_start(text: str, raw_next_start: int, prev_start: int) -> int:
    """Advance overlap start to the next word boundary while guaranteeing forward progress."""
    if raw_next_start <= prev_start:
        return prev_start + 1
    if raw_next_start >= len(text):
        return len(text)

    # If already at whitespace or start of text, move past leading whitespace.
    if text[raw_next_start].isspace():
        pos = raw_next_start
        while pos < len(text) and text[pos].isspace():
            pos += 1
        return pos

    # If landing inside a word, move to the start of the next word if nearby.
    space_pos = text.find(" ", raw_next_start, min(len(text), raw_next_start + 40))
    if space_pos != -1:
        return space_pos + 1
    return raw_next_start


def _pages_for_span(
    span_start: int,
    span_end: int,
    page_spans: List[Tuple[int, int, int]],
) -> List[int]:
    pages = [
        page_num
        for p_start, p_end, page_num in page_spans
        if p_end > span_start and p_start < span_end
    ]
    # Deduplicate preserving order
    return sorted(set(pages))


def chunk_segments(
    *,
    document_id: str,
    filename: str,
    file_type: str,
    segments: List[ExtractedSegment],
    chunk_size: Optional[int] = None,
    chunk_overlap: Optional[int] = None,
) -> Tuple[List[TextChunk], str]:
    """Clean segments, build overlapping chunks with page metadata, and return (chunks, full_cleaned_text)."""
    size, overlap = validate_chunk_config(
        CHUNK_SIZE_CHARS if chunk_size is None else chunk_size,
        CHUNK_OVERLAP_CHARS if chunk_overlap is None else chunk_overlap,
    )

    parts: List[str] = []
    page_spans: List[Tuple[int, int, int]] = []
    cursor = 0

    for seg in segments:
        cleaned = clean_text(seg.text)
        if not cleaned:
            continue
        if parts:
            parts.append("\n\n")
            cursor += 2
        seg_start = cursor
        parts.append(cleaned)
        cursor += len(cleaned)
        if seg.page_number is not None:
            page_spans.append((seg_start, cursor, seg.page_number))

    full_text = "".join(parts).strip()
    if not full_text:
        raise EmptyContentError("Document contains no readable text after cleaning.")

    chunks: List[TextChunk] = []
    pos = 0
    chunk_index = 0
    text_len = len(full_text)

    while pos < text_len:
        # Skip leading whitespace at the beginning of a new chunk.
        while pos < text_len and full_text[pos].isspace():
            pos += 1
        if pos >= text_len:
            break

        target_end = min(pos + size, text_len)
        end = _find_split_end(full_text, pos, target_end)
        chunk_body = full_text[pos:end].strip()

        if chunk_body:
            # Measure exact trimmed span inside full_text for accurate page references.
            trim_start = full_text.find(chunk_body, pos, end)
            trim_start = pos if trim_start == -1 else trim_start
            trim_end = trim_start + len(chunk_body)

            chunk_id = generate_chunk_id(document_id, chunk_index, chunk_body)
            metadata: Dict[str, object] = {
                "document_id": document_id,
                "chunk_id": chunk_id,
                "filename": filename,
                "file_type": file_type,
                "chunk_index": chunk_index,
                "char_count": len(chunk_body),
            }

            if page_spans:
                pages = _pages_for_span(trim_start, trim_end, page_spans)
                if pages:
                    metadata["page_start"] = pages[0]
                    metadata["page_end"] = pages[-1]
                    metadata["pages"] = pages

            chunks.append(
                TextChunk(
                    chunk_id=chunk_id,
                    document_id=document_id,
                    text=chunk_body,
                    chunk_index=chunk_index,
                    metadata=metadata,
                )
            )
            chunk_index += 1

        if end >= text_len:
            break

        raw_next = max(pos + 1, end - overlap)
        next_pos = _snap_overlap_start(full_text, raw_next, pos)
        if next_pos >= end:
            next_pos = end
        pos = next_pos

    if not chunks:
        raise EmptyContentError("Document could not be divided into any non-empty chunks.")

    return chunks, full_text
