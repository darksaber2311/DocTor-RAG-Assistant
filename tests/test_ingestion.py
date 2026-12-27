"""Synthetic unit and API integration tests for Phase 2 document ingestion.

Uses only stdlib unittest and programmatically generated in-memory PDF/DOCX/TXT
documents (no private or copyrighted fixture files).

Run from project root:
    python -m unittest tests/test_ingestion.py -v
"""

import io
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import main
from poc import config
from poc.auth import issue_workspace_token
from poc.encoding import decode_vector
from poc.rate_limit import reset_rate_limiters
from poc.ingestion.chunker import (
    chunk_segments,
    generate_chunk_id,
    generate_document_id,
)
from poc.ingestion.cleaner import clean_text
from poc.ingestion.exceptions import (
    CorruptedDocumentError,
    EmbeddingValidationError,
    EmptyContentError,
    EmptyFileError,
    InvalidChunkConfigError,
    ScannedPdfError,
    UnsupportedFileTypeError,
)
from poc.ingestion.extractors import ExtractedSegment, extract_document
from poc.ingestion.pipeline import ingest_document


def _escape_pdf_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _build_pdf_bytes(page_texts: list[str], *, include_image_on_empty: bool = False) -> bytes:
    """Build a valid minimal PDF with Helvetica text pages and optional 1x1 image XObject."""
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog_id = add_obj(b"")  # placeholder 1
    pages_id = add_obj(b"")    # placeholder 2
    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    image_id = None
    if include_image_on_empty:
        img_stream = b"\xff\x00\x00"  # 1x1 RGB pixel
        image_id = add_obj(
            (
                f"<< /Type /XObject /Subtype /Image /Width 1 /Height 1 "
                f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Length {len(img_stream)} >>\n"
                f"stream\n"
            ).encode("ascii")
            + img_stream
            + b"\nendstream"
        )

    page_ids: list[int] = []
    for text in page_texts:
        if text.strip():
            escaped = _escape_pdf_text(text)
            stream = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1")
            res = f"<< /Font << /F1 {font_id} 0 R >> >>"
        elif image_id is not None:
            stream = b"q 100 0 0 100 72 620 cm /Im0 Do Q"
            res = f"<< /XObject << /Im0 {image_id} 0 R >> >>"
        else:
            stream = b""
            res = "<< >>"

        content_id = add_obj(
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream"
        )
        page_id = add_obj(
            (
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
                f"/Resources {res} /Contents {content_id} 0 R >>"
            ).encode("ascii")
        )
        page_ids.append(page_id)

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")
    objects[pages_id - 1] = (
        f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
    )

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{idx} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


def _build_docx_bytes(blocks: list[tuple[str, object]]) -> bytes:
    """Create a synthetic DOCX in memory preserving paragraph/table ordering."""
    from docx import Document

    doc = Document()
    for kind, value in blocks:
        if kind == "p":
            doc.add_paragraph(str(value))
        elif kind == "tbl":
            rows = value  # list[list[str]]
            table = doc.add_table(rows=len(rows), cols=len(rows[0]))
            for r_idx, row in enumerate(rows):
                for c_idx, cell_text in enumerate(row):
                    table.cell(r_idx, c_idx).text = cell_text

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _fake_embed_texts(texts: list[str], dim: int = 384):
    """Deterministic unit-like synthetic vectors for fast unit testing."""
    vectors = [[0.01] * dim for _ in texts]
    return vectors, False, 0.0, 1.5


class ExtractionTests(unittest.TestCase):
    def test_pdf_extraction_preserves_pages_and_tracks_blank_page(self) -> None:
        pdf_bytes = _build_pdf_bytes([
            "Page one policy overview about PTO carryover.",
            "   ",
            "Page three security standard about FIDO2 MFA.",
        ])
        extracted = extract_document("policy.pdf", pdf_bytes)
        self.assertEqual(extracted.file_type, "pdf")
        self.assertEqual(extracted.total_pages, 3)
        self.assertEqual(extracted.pages_with_text, 2)
        self.assertEqual(extracted.empty_pages, [2])
        self.assertEqual([seg.page_number for seg in extracted.segments], [1, 3])
        self.assertTrue(any("1 of 3 page(s)" in w for w in extracted.warnings))

    def test_scanned_pdf_raises_ocr_not_supported(self) -> None:
        scanned_pdf = _build_pdf_bytes(["", ""], include_image_on_empty=True)
        with self.assertRaises(ScannedPdfError) as ctx:
            extract_document("scan.pdf", scanned_pdf)
        self.assertIn("OCR is not supported yet", str(ctx.exception))

    def test_blank_pdf_raises_empty_content(self) -> None:
        blank_pdf = _build_pdf_bytes(["", "   "])
        with self.assertRaises(EmptyContentError):
            extract_document("blank.pdf", blank_pdf)

    def test_docx_extraction_paragraphs_and_tables_in_order(self) -> None:
        docx_bytes = _build_docx_bytes([
            ("p", "Introductory Paragraph"),
            ("tbl", [["Role", "SLA"], ["SRE", "15 minutes"]]),
            ("p", "Closing Paragraph"),
        ])
        extracted = extract_document("runbook.docx", docx_bytes)
        self.assertEqual(extracted.file_type, "docx")
        text = extracted.segments[0].text
        intro_pos = text.index("Introductory Paragraph")
        table_pos = text.index("SRE | 15 minutes")
        close_pos = text.index("Closing Paragraph")
        self.assertLess(intro_pos, table_pos)
        self.assertLess(table_pos, close_pos)

    def test_txt_extraction_utf8_and_cp1252_fallback(self) -> None:
        utf8 = extract_document("notes.txt", "Enterprise café — v2.1".encode("utf-8"))
        self.assertEqual(utf8.encoding_used, "utf-8-sig")
        self.assertIn("café", utf8.segments[0].text)

        cp1252 = extract_document("legacy.txt", "Quarterly report \u2014 Q4".encode("cp1252"))
        self.assertEqual(cp1252.encoding_used, "cp1252")
        self.assertTrue(len(cp1252.warnings) > 0)

    def test_empty_and_corrupted_and_unsupported_files(self) -> None:
        with self.assertRaises(UnsupportedFileTypeError):
            extract_document("archive.zip", b"PK\x03\x04")
        with self.assertRaises(EmptyFileError):
            extract_document("empty.txt", b"")
        with self.assertRaises(CorruptedDocumentError):
            extract_document("fake.pdf", b"not really a pdf")
        with self.assertRaises(CorruptedDocumentError):
            extract_document("fake.docx", b"not really a docx")
        with self.assertRaises(CorruptedDocumentError):
            extract_document("binary.txt", b"%PDF-1.4\nfake binary")
        with self.assertRaises(EmptyContentError):
            extract_document("whitespace.txt", b"   \n\t\r\n  ")


class CleaningAndChunkingTests(unittest.TestCase):
    def test_cleaning_preserves_paragraphs_and_technical_content(self) -> None:
        raw = "  Heading   v2.1  \r\n\r\n\r\nLine\t\twith   tabs.\n\nSection §4.2: $1,250.00!  "
        cleaned = clean_text(raw)
        self.assertEqual(cleaned, "Heading v2.1\n\nLine with tabs.\n\nSection §4.2: $1,250.00!")

    def test_chunk_overlap_and_multipage_metadata(self) -> None:
        p1 = "Sentence one from page one explains corporate policy clearly. " * 6
        p2 = "Sentence two from page two continues the operational checklist carefully. " * 6
        doc_id = generate_document_id(b"synthetic-pdf")
        chunks, _ = chunk_segments(
            document_id=doc_id,
            filename="guide.pdf",
            file_type="pdf",
            segments=[
                ExtractedSegment(text=p1, page_number=1),
                ExtractedSegment(text=p2, page_number=2),
            ],
            chunk_size=300,
            chunk_overlap=60,
        )
        self.assertGreater(len(chunks), 2)
        # Verify overlap exists between consecutive chunks
        overlap_found = any(
            len(set(chunks[i].text.split()) & set(chunks[i + 1].text.split())) > 0
            for i in range(len(chunks) - 1)
        )
        self.assertTrue(overlap_found)
        # Verify page metadata covers pages 1 and 2 and at least one chunk spans both
        all_pages = sorted({p for c in chunks for p in c.metadata["pages"]})
        self.assertEqual(all_pages, [1, 2])
        self.assertTrue(any(len(c.metadata["pages"]) >= 2 for c in chunks))

    def test_stable_deterministic_chunk_ids(self) -> None:
        doc_id = generate_document_id(b"identical-content")
        c1 = generate_chunk_id(doc_id, 0, "hello world")
        c2 = generate_chunk_id(doc_id, 0, "hello world")
        c3 = generate_chunk_id(doc_id, 1, "hello world")
        self.assertEqual(c1, c2)
        self.assertNotEqual(c1, c3)

    def test_invalid_chunk_config_raises(self) -> None:
        with self.assertRaises(InvalidChunkConfigError):
            chunk_segments(
                document_id="doc_test",
                filename="a.txt",
                file_type="txt",
                segments=[ExtractedSegment(text="Some text.")],
                chunk_size=200,
                chunk_overlap=200,
            )


class PipelineAndApiTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_rate_limiters()
        self.client = TestClient(main.app)
        token, verified = issue_workspace_token()
        self.client.headers["X-Workspace-Token"] = token
        self.workspace_id = verified.workspace_id

    def test_embedding_dimension_validation_rejects_mismatch(self) -> None:
        with patch("poc.ingestion.pipeline.embed_texts", return_value=([[0.1] * 128], False, 0.0, 1.0)):
            with self.assertRaises(EmbeddingValidationError):
                ingest_document(filename="a.txt", content=b"Valid sample document text.")

    def test_api_ingest_errors(self) -> None:
        # Unsupported extension -> 415
        r = self.client.post("/api/ingest", files={"file": ("notes.csv", b"a,b\n1,2", "text/csv")})
        self.assertEqual(r.status_code, 415)

        # Empty file -> 400
        r = self.client.post("/api/ingest", files={"file": ("empty.txt", b"", "text/plain")})
        self.assertEqual(r.status_code, 400)

        # Oversized file -> 413
        oversized = b"a" * (config.MAX_UPLOAD_SIZE_BYTES + 10)
        r = self.client.post("/api/ingest", files={"file": ("big.txt", oversized, "text/plain")})
        self.assertEqual(r.status_code, 413)

        # Scanned PDF -> 422
        scanned = _build_pdf_bytes([""], include_image_on_empty=True)
        r = self.client.post("/api/ingest", files={"file": ("scan.pdf", scanned, "application/pdf")})
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json().get("code"), "OCR_NOT_SUPPORTED")

    def test_api_ingest_end_to_end_pdf_compact_encoding(self) -> None:
        pdf_bytes = _build_pdf_bytes([
            "DocTor onboarding handbook page one. " * 4,
            "Security controls require FIDO2 passkeys on page two. " * 4,
        ])
        with patch("poc.ingestion.pipeline.embed_texts", side_effect=_fake_embed_texts):
            r = self.client.post(
                "/api/ingest",
                files={"file": ("handbook.pdf", pdf_bytes, "application/pdf")},
                data={"embedding_encoding": "base64_f16", "chunk_size": "250", "chunk_overlap": "50"},
            )
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertFalse(body["persisted"])
        self.assertEqual(body["document"]["filename"], "handbook.pdf")
        self.assertEqual(body["document"]["file_type"], "pdf")
        self.assertEqual(body["embedding_model"], config.MODEL_NAME)
        self.assertEqual(body["embedding_dimension"], 384)
        self.assertEqual(body["embedding_encoding"], "base64_f16")
        self.assertEqual(body["chunk_count"], len(body["chunks"]))
        self.assertGreater(body["chunk_count"], 0)
        first = body["chunks"][0]
        self.assertIn("embedding_b64", first)
        self.assertIsNone(first["embedding"])
        decoded = decode_vector(first["embedding_b64"], "base64_f16")
        self.assertEqual(len(decoded), 384)
        self.assertEqual(first["metadata"]["page_start"], 1)

    def test_existing_health_endpoint_unchanged(self) -> None:
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")


if __name__ == "__main__":
    unittest.main()
