"""Format-specific text extractors for PDF, DOCX, and TXT uploads."""

import io
import os
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional

from poc.config import (
    MAX_DOCX_ARCHIVE_ENTRIES,
    MAX_DOCX_COMPRESSION_RATIO,
    MAX_DOCX_SINGLE_ENTRY_BYTES,
    MAX_DOCX_UNCOMPRESSED_BYTES,
    MAX_EXTRACTED_CHARS_PER_DOC,
    MAX_PDF_PAGES,
)
from poc.ingestion.exceptions import (
    CorruptedDocumentError,
    EmptyContentError,
    EmptyFileError,
    ResourceLimitExceededError,
    ScannedPdfError,
    UnsupportedFileTypeError,
)

SUPPORTED_EXTENSIONS = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "txt",
}

_ALLOWED_MIME_TYPES = {
    "pdf": {"application/pdf", "application/x-pdf", "application/octet-stream", ""},
    "docx": {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/zip",
        "application/x-zip-compressed",
        "application/octet-stream",
        "",
    },
    "txt": {"text/plain", "text/markdown", "text/csv", "application/octet-stream", ""},
}

_XXE_PATTERN = re.compile(rb"<!\s*(DOCTYPE|ENTITY)\b", re.IGNORECASE)


def _env_int_bound(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    try:
        return max(1, int(raw)) if raw else default
    except ValueError:
        return default


def validate_content_type(file_type: str, content_type: Optional[str]) -> None:
    """Reject blatantly mismatched MIME types while allowing generic octet-stream."""
    if not content_type:
        return
    normalized = content_type.split(";", 1)[0].strip().lower()
    allowed = _ALLOWED_MIME_TYPES.get(file_type, {""})
    if normalized not in allowed:
        raise UnsupportedFileTypeError(
            f"Uploaded MIME type '{normalized}' does not match expected '.{file_type}' document type."
        )

_BINARY_SIGNATURES = (
    b"%PDF-",
    b"PK\x03\x04",
    b"\x89PNG\r\n\x1a\n",
    b"\xff\xd8\xff",
    b"GIF87a",
    b"GIF89a",
    b"MZ",
    b"\x7fELF",
    b"\xd0\xcf\x11\xe0",  # Legacy OLE2 (.doc/.xls)
)


@dataclass
class ExtractedSegment:
    """Extracted text unit (a single page for PDF, or the full document stream for DOCX/TXT)."""

    text: str
    page_number: Optional[int] = None


@dataclass
class ExtractedDocument:
    """Structured output returned by format-specific extractors."""

    file_type: str
    segments: List[ExtractedSegment]
    total_pages: Optional[int] = None
    pages_with_text: Optional[int] = None
    empty_pages: List[int] = field(default_factory=list)
    encoding_used: Optional[str] = None
    warnings: List[str] = field(default_factory=list)

    @property
    def raw_char_count(self) -> int:
        return sum(len(seg.text) for seg in self.segments)


def detect_file_type(filename: str) -> str:
    """Determine normalized file type from filename extension."""
    ext = Path(filename or "").suffix.lower()
    file_type = SUPPORTED_EXTENSIONS.get(ext)
    if not file_type:
        allowed = ", ".join(sorted(SUPPORTED_EXTENSIONS.keys()))
        raise UnsupportedFileTypeError(
            f"Unsupported file format '{ext or 'unknown'}'. Supported formats: {allowed}."
        )
    return file_type


def _has_pdf_images(page: object) -> bool:
    """Best-effort check for embedded image objects on a PDF page."""
    try:
        images = getattr(page, "images", None)
        if images is not None and len(images) > 0:
            return True
    except Exception:
        pass
    try:
        resources = page.get("/Resources")  # type: ignore[attr-defined]
        if resources:
            res_obj = resources.get_object()
            xobjects = res_obj.get("/XObject")
            if xobjects:
                xobj_dict = xobjects.get_object()
                for obj in xobj_dict.values():
                    resolved = obj.get_object()
                    if resolved.get("/Subtype") == "/Image":
                        return True
    except Exception:
        pass
    return False


def extract_pdf(content: bytes) -> ExtractedDocument:
    """Extract text page by page from a PDF byte stream using pypdf."""
    head = content[:1024].lstrip()
    if not head.startswith(b"%PDF-"):
        raise CorruptedDocumentError(
            "File has a .pdf extension but does not contain a valid PDF header."
        )

    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise CorruptedDocumentError(
            "PDF extraction library (pypdf) is not installed on the server."
        ) from exc

    try:
        reader = PdfReader(io.BytesIO(content))
    except Exception as exc:
        raise CorruptedDocumentError(f"Unable to read PDF document: {exc}") from exc

    if reader.is_encrypted:
        try:
            decrypt_result = reader.decrypt("")
        except Exception as exc:
            raise CorruptedDocumentError(
                "PDF document is password-protected and cannot be processed."
            ) from exc
        if decrypt_result == 0:
            raise CorruptedDocumentError(
                "PDF document is password-protected and cannot be processed."
            )

    try:
        total_pages = len(reader.pages)
    except Exception as exc:
        raise CorruptedDocumentError(f"PDF page structure appears corrupted: {exc}") from exc

    if total_pages == 0:
        raise EmptyContentError("PDF document contains no pages.")
    max_pages = _env_int_bound("MAX_PDF_PAGES", MAX_PDF_PAGES)
    if total_pages > max_pages:
        raise ResourceLimitExceededError(
            f"PDF exceeds the maximum allowed page count of {max_pages} pages (got {total_pages}).",
            code="PDF_PAGE_LIMIT_EXCEEDED",
        )

    segments: List[ExtractedSegment] = []
    empty_pages: List[int] = []
    warnings: List[str] = []
    has_images = False

    for page_idx, page in enumerate(reader.pages, start=1):
        try:
            text = page.extract_text() or ""
        except Exception:
            text = ""
            warnings.append(f"Failed to extract text from page {page_idx}.")

        if text.strip():
            segments.append(ExtractedSegment(text=text, page_number=page_idx))
        else:
            empty_pages.append(page_idx)
            if not has_images and _has_pdf_images(page):
                has_images = True

    total_non_ws = sum(len("".join(seg.text.split())) for seg in segments)
    if total_non_ws == 0:
        if has_images:
            raise ScannedPdfError(
                "This PDF appears to be scanned or image-only with no extractable text. "
                "OCR is not supported yet."
            )
        raise EmptyContentError("No extractable text was found in this PDF document.")

    # Warn if the PDF mixes text pages and blank/image-only pages.
    if empty_pages:
        warnings.append(
            f"{len(empty_pages)} of {total_pages} page(s) contained no extractable text."
        )

    return ExtractedDocument(
        file_type="pdf",
        segments=segments,
        total_pages=total_pages,
        pages_with_text=len(segments),
        empty_pages=empty_pages,
        warnings=warnings,
    )


def extract_docx(content: bytes) -> ExtractedDocument:
    """Extract paragraphs and tables from a DOCX byte stream in document order."""
    if not content.startswith(b"PK\x03\x04"):
        raise CorruptedDocumentError(
            "File has a .docx extension but does not appear to be a valid DOCX archive."
        )

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos = archive.infolist()
            max_entries = _env_int_bound("MAX_DOCX_ARCHIVE_ENTRIES", MAX_DOCX_ARCHIVE_ENTRIES)
            if len(infos) > max_entries:
                raise ResourceLimitExceededError(
                    f"DOCX archive exceeds maximum allowed entry count ({max_entries}).",
                    code="DOCX_ARCHIVE_LIMIT_EXCEEDED",
                )

            max_total = _env_int_bound("MAX_DOCX_UNCOMPRESSED_BYTES", MAX_DOCX_UNCOMPRESSED_BYTES)
            max_single = _env_int_bound("MAX_DOCX_SINGLE_ENTRY_BYTES", MAX_DOCX_SINGLE_ENTRY_BYTES)
            max_ratio = _env_int_bound("MAX_DOCX_COMPRESSION_RATIO", MAX_DOCX_COMPRESSION_RATIO)
            total_uncompressed = 0
            names = set()

            for info in infos:
                names.add(info.filename)
                if info.file_size > max_single:
                    raise ResourceLimitExceededError(
                        "DOCX archive contains an entry exceeding the maximum allowed uncompressed size.",
                        code="DOCX_DECOMPRESSION_LIMIT_EXCEEDED",
                    )
                total_uncompressed += info.file_size
                if total_uncompressed > max_total:
                    raise ResourceLimitExceededError(
                        "DOCX archive exceeds the maximum allowed total uncompressed size.",
                        code="DOCX_DECOMPRESSION_LIMIT_EXCEEDED",
                    )
                if info.compress_size > 0 and (info.file_size / info.compress_size) > max_ratio:
                    raise ResourceLimitExceededError(
                        "DOCX archive compression ratio exceeds safe limits.",
                        code="DOCX_DECOMPRESSION_LIMIT_EXCEEDED",
                    )

            if "word/document.xml" not in names:
                raise CorruptedDocumentError(
                    "Invalid DOCX file: missing required 'word/document.xml' content."
                )

            # Guard against XML entity expansion / XXE declarations before parsing.
            for info in infos:
                if info.filename.lower().endswith(".xml"):
                    raw_xml = archive.read(info.filename)
                    if _XXE_PATTERN.search(raw_xml[:16384]):
                        raise CorruptedDocumentError(
                            "DOCX XML contains disallowed DOCTYPE or ENTITY declarations."
                        )
    except zipfile.BadZipFile as exc:
        raise CorruptedDocumentError("Corrupted DOCX archive could not be opened.") from exc

    try:
        from docx import Document
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as exc:
        raise CorruptedDocumentError(
            "DOCX extraction library (python-docx) is not installed on the server."
        ) from exc

    try:
        document = Document(io.BytesIO(content))
    except Exception as exc:
        raise CorruptedDocumentError(f"Unable to parse DOCX document: {exc}") from exc

    blocks: List[str] = []
    # Iterate body children in XML order to preserve interleaving of paragraphs and tables.
    body = document.element.body
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = Paragraph(child, document)
            text = para.text.strip()
            if text:
                blocks.append(text)
        elif tag == "tbl":
            table = Table(child, document)
            for row in table.rows:
                row_cells: List[str] = []
                seen_tc = set()
                for cell in row.cells:
                    tc_id = id(cell._tc)
                    if tc_id in seen_tc:
                        continue
                    seen_tc.add(tc_id)
                    cell_text = " ".join(
                        p.text.strip() for p in cell.paragraphs if p.text.strip()
                    )
                    if cell_text:
                        row_cells.append(cell_text)
                if row_cells:
                    blocks.append(" | ".join(row_cells))

    if not blocks:
        raise EmptyContentError("No extractable text was found in this DOCX document.")

    return ExtractedDocument(
        file_type="docx",
        segments=[ExtractedSegment(text="\n\n".join(blocks), page_number=None)],
    )


def extract_txt(content: bytes) -> ExtractedDocument:
    """Extract text from a TXT byte stream using UTF-8 with safe fallback decoding."""
    if b"\x00" in content and not (content.startswith(b"\xff\xfe") or content.startswith(b"\xfe\xff")):
        raise CorruptedDocumentError(
            "File has a .txt extension but appears to contain binary data."
        )

    for sig in _BINARY_SIGNATURES:
        if content.startswith(sig):
            raise CorruptedDocumentError(
                "File has a .txt extension but its content matches a binary file format."
            )

    warnings: List[str] = []
    decoded_text: Optional[str] = None
    encoding_used: Optional[str] = None

    if content.startswith(b"\xff\xfe") or content.startswith(b"\xfe\xff"):
        candidate_encodings = ("utf-16", "utf-8-sig", "cp1252")
    else:
        candidate_encodings = ("utf-8-sig", "utf-8", "cp1252")

    for enc in candidate_encodings:
        try:
            decoded_text = content.decode(enc)
            encoding_used = enc
            break
        except UnicodeDecodeError:
            continue

    if decoded_text is None:
        decoded_text = content.decode("latin-1", errors="replace")
        encoding_used = "latin-1"
        warnings.append("File could not be decoded as UTF-8 or CP1252; fell back to Latin-1.")
    elif encoding_used == "cp1252":
        warnings.append("File was not valid UTF-8; decoded using Windows-1252 fallback.")

    if not decoded_text.strip():
        raise EmptyContentError("Text file contains no readable content.")

    return ExtractedDocument(
        file_type="txt",
        segments=[ExtractedSegment(text=decoded_text, page_number=None)],
        encoding_used=encoding_used,
        warnings=warnings,
    )


def extract_document(
    filename: str,
    content: bytes,
    *,
    content_type: Optional[str] = None,
) -> ExtractedDocument:
    """Validate file type/MIME/emptiness/size bounds and dispatch to the extractor."""
    file_type = detect_file_type(filename)
    validate_content_type(file_type, content_type)
    if not content:
        raise EmptyFileError("Uploaded file is empty.")

    if file_type == "pdf":
        extracted = extract_pdf(content)
    elif file_type == "docx":
        extracted = extract_docx(content)
    else:
        extracted = extract_txt(content)

    max_chars = _env_int_bound("MAX_EXTRACTED_CHARS_PER_DOC", MAX_EXTRACTED_CHARS_PER_DOC)
    if extracted.raw_char_count > max_chars:
        raise ResourceLimitExceededError(
            f"Extracted document text exceeds the maximum allowed limit of {max_chars:,} characters "
            f"(got {extracted.raw_char_count:,}).",
            code="EXTRACTED_TEXT_LIMIT_EXCEEDED",
        )
    return extracted
