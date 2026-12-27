"""Stage 6.7 comprehensive security, isolation, limits, rate-limit, and concurrency tests.

Run from project root:
    python -m unittest tests/test_phase6_security.py -v
"""

import io
import os
import subprocess
import sys
import threading
import time
import unittest
import zipfile
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

import main
from poc import vector_store
from poc.auth import (
    WorkspaceAuthError,
    issue_workspace_token,
    uses_ephemeral_secret,
    verify_workspace_token,
)
from poc.encoding import encode_vector
from poc.ingestion.exceptions import CorruptedDocumentError, ResourceLimitExceededError
from poc.ingestion.extractors import extract_docx, extract_document, extract_pdf
from poc.rag import generate_rag_answer
from poc.rate_limit import reset_rate_limiters
from poc.schemas import RetrievedChunk


def _reset_state() -> None:
    if vector_store._chroma_client is not None:
        try:
            vector_store._chroma_client.reset()
        except Exception:
            pass
    vector_store._chroma_client = None
    vector_store._workspace_cache.clear()
    vector_store._chroma_collection = None
    vector_store._active_collection_name = None
    vector_store._cached_workspace_key = None
    vector_store._cached_chunk_count = 0
    vector_store._cached_embedding_dim = None
    vector_store._rotation_count = 0
    vector_store._rotations_since_reset = 0
    vector_store._reset_count = 0
    reset_rate_limiters()


def _make_chunk(cid: str, doc_id: str, text: str, vec: list[float], filename: str = "doc.txt"):
    return {
        "id": cid,
        "text": text,
        "embedding_b64": encode_vector(vec, "base64_f16"),
        "metadata": {
            "document_id": doc_id,
            "chunk_id": cid,
            "filename": filename,
            "file_type": "txt",
            "chunk_index": 0,
            "char_count": len(text),
        },
    }


def _make_docx_bytes(xml_body: bytes, extra_entries: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", xml_body)
        zf.writestr("[Content_Types].xml", b"<Types></Types>")
        if extra_entries:
            for name, payload in extra_entries.items():
                zf.writestr(name, payload)
    return buf.getvalue()


class WorkspaceIsolationTests(unittest.TestCase):
    def setUp(self) -> None:
        _reset_state()
        self.client = TestClient(main.app)

    def tearDown(self) -> None:
        _reset_state()

    def test_token_issuance_expiry_tamper_and_renewal(self) -> None:
        with patch.dict(os.environ, {"WORKSPACE_TOKEN_SECRET": "a" * 32}, clear=False):
            r = self.client.post("/api/workspace/token")
            self.assertEqual(r.status_code, 200, r.text)
            body = r.json()
            self.assertTrue(body["workspace_id"].startswith("ws_"))
            self.assertFalse(body["ephemeral_secret"])

            # Valid now
            v = verify_workspace_token(body["workspace_token"])
            self.assertEqual(v.workspace_id, body["workspace_id"])

            # Tampered signature rejected
            tampered = body["workspace_token"][:-2] + ("AA" if body["workspace_token"][-2:] != "AA" else "BB")
            with self.assertRaises(WorkspaceAuthError) as ctx:
                verify_workspace_token(tampered)
            self.assertEqual(ctx.exception.code, "WORKSPACE_TOKEN_INVALID")

            # Expired token rejected
            with self.assertRaises(WorkspaceAuthError) as ctx_exp:
                verify_workspace_token(body["workspace_token"], now_epoch=body["expires_at"] + 1)
            self.assertEqual(ctx_exp.exception.code, "WORKSPACE_TOKEN_EXPIRED")

            # Renewal returns a fresh valid token
            r2 = self.client.post("/api/workspace/token")
            self.assertEqual(r2.status_code, 200)
            self.assertNotEqual(r2.json()["workspace_id"], body["workspace_id"])

    def test_production_requires_valid_32_char_secret_and_fails_closed(self) -> None:
        base_env = {
            k: v for k, v in os.environ.items()
            if k not in ("VERCEL", "WORKSPACE_TOKEN_SECRET")
        }

        # Missing, 8-char, 31-char, and whitespace-padded 31-char secrets must fail closed (503).
        invalid_cases = [
            ("missing", {}),
            ("whitespace_only", {"WORKSPACE_TOKEN_SECRET": " " * 40}),
            ("8_chars", {"WORKSPACE_TOKEN_SECRET": "short123"}),
            ("31_chars", {"WORKSPACE_TOKEN_SECRET": "x" * 31}),
            ("31_chars_padded", {"WORKSPACE_TOKEN_SECRET": "  " + ("x" * 31) + "  "}),
        ]
        for label, extra in invalid_cases:
            with self.subTest(case=label):
                env = {**base_env, "VERCEL": "1", **extra}
                with patch.dict(os.environ, env, clear=True):
                    self.assertTrue(uses_ephemeral_secret())

                    with self.assertRaises(WorkspaceAuthError) as issue_ctx:
                        issue_workspace_token()
                    self.assertEqual(issue_ctx.exception.status_code, 503)
                    self.assertEqual(issue_ctx.exception.code, "WORKSPACE_AUTH_NOT_CONFIGURED")

                    with self.assertRaises(WorkspaceAuthError) as verify_ctx:
                        verify_workspace_token("any.token")
                    self.assertEqual(verify_ctx.exception.status_code, 503)
                    self.assertEqual(verify_ctx.exception.code, "WORKSPACE_AUTH_NOT_CONFIGURED")

                    r_tok = self.client.post("/api/workspace/token")
                    self.assertEqual(r_tok.status_code, 503)
                    self.assertEqual(r_tok.json()["code"], "WORKSPACE_AUTH_NOT_CONFIGURED")

                    r_ret = self.client.post(
                        "/api/retrieve",
                        headers={"X-Workspace-Token": "any.token"},
                        json={
                            "workspace_id": "ws_test12345678",
                            "workspace_hash": "h",
                            "question": "q",
                        },
                    )
                    self.assertEqual(r_ret.status_code, 503)
                    self.assertEqual(r_ret.json()["code"], "WORKSPACE_AUTH_NOT_CONFIGURED")

        # Production with valid 32-char secret succeeds without ephemeral fallback.
        valid_secret = "s" * 32
        with patch.dict(os.environ, {**base_env, "VERCEL": "1", "WORKSPACE_TOKEN_SECRET": valid_secret}, clear=True):
            self.assertFalse(uses_ephemeral_secret())
            r_ok = self.client.post("/api/workspace/token")
            self.assertEqual(r_ok.status_code, 200, r_ok.text)
            body = r_ok.json()
            self.assertFalse(body["ephemeral_secret"])
            verified = verify_workspace_token(body["workspace_token"])
            self.assertEqual(verified.workspace_id, body["workspace_id"])

        # Local development without configured secret still works with ephemeral secret.
        with patch.dict(os.environ, base_env, clear=True):
            self.assertTrue(uses_ephemeral_secret())
            r_dev = self.client.post("/api/workspace/token")
            self.assertEqual(r_dev.status_code, 200, r_dev.text)
            dev_body = r_dev.json()
            self.assertTrue(dev_body["ephemeral_secret"])
            verified_dev = verify_workspace_token(dev_body["workspace_token"])
            self.assertEqual(verified_dev.workspace_id, dev_body["workspace_id"])

    def test_cross_instance_secret_matching_and_mismatch_rejection(self) -> None:
        base_env = {
            k: v for k, v in os.environ.items()
            if k not in ("VERCEL", "WORKSPACE_TOKEN_SECRET")
        }
        secret_a = "A" * 32
        secret_b = "B" * 32

        mint_proc = subprocess.run(
            [
                sys.executable,
                "-c",
                "from poc.auth import issue_workspace_token; t, w = issue_workspace_token(); print(f'{t}|{w.workspace_id}')",
            ],
            env={**base_env, "VERCEL": "1", "WORKSPACE_TOKEN_SECRET": secret_a},
            capture_output=True,
            text=True,
            check=True,
        )
        token, wid = mint_proc.stdout.strip().split("|")

        # Separate instance with identical secret accepts the token.
        verify_same = subprocess.run(
            [
                sys.executable,
                "-c",
                f"from poc.auth import verify_workspace_token; v = verify_workspace_token({token!r}); print(v.workspace_id)",
            ],
            env={**base_env, "VERCEL": "1", "WORKSPACE_TOKEN_SECRET": secret_a},
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(verify_same.stdout.strip(), wid)

        # Separate instance with different secret rejects the token with 401 WORKSPACE_TOKEN_INVALID.
        verify_diff = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "from poc.auth import WorkspaceAuthError, verify_workspace_token\n"
                    "try:\n"
                    f"    verify_workspace_token({token!r})\n"
                    "except WorkspaceAuthError as exc:\n"
                    "    print(f'{exc.status_code}|{exc.code}')\n"
                ),
            ],
            env={**base_env, "VERCEL": "1", "WORKSPACE_TOKEN_SECRET": secret_b},
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(verify_diff.stdout.strip(), "401|WORKSPACE_TOKEN_INVALID")

    def test_missing_or_invalid_token_rejected_with_401(self) -> None:
        r_missing = self.client.post("/api/retrieve", json={
            "workspace_id": "ws_spoof",
            "workspace_hash": "hash1",
            "embedding_encoding": "base64_f16",
            "question": "hello",
        })
        self.assertEqual(r_missing.status_code, 401)
        self.assertEqual(r_missing.json()["code"], "WORKSPACE_TOKEN_MISSING")

        r_bad = self.client.post(
            "/api/ingest",
            headers={"X-Workspace-Token": "invalid.token"},
            files={"file": ("a.txt", b"hello world", "text/plain")},
        )
        self.assertEqual(r_bad.status_code, 401)
        self.assertEqual(r_bad.json()["code"], "WORKSPACE_TOKEN_INVALID")

    def test_two_anonymous_workspaces_are_strictly_isolated(self) -> None:
        tok_a, ws_a = issue_workspace_token()
        tok_b, ws_b = issue_workspace_token()
        vec = [1.0] + [0.0] * 383
        chunk_a = _make_chunk("cid_a", "doc_a", "ALPHA SECRET SALARY", vec, "alpha.txt")
        chunk_b = _make_chunk("cid_b", "doc_b", "BETA PUBLIC HANDBOOK", vec, "beta.txt")

        with patch("main.embed_question", return_value=(vec, False, 0.0, 1.0)):
            # Sync Workspace A
            ra = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": tok_a.workspace_token if hasattr(tok_a, "workspace_token") else tok_a},
                json={
                    "workspace_id": ws_a.workspace_id,
                    "workspace_hash": "shared_hash",
                    "embedding_encoding": "base64_f16",
                    "chunks": [chunk_a],
                    "question": "info",
                    "top_k": 5,
                },
            )
            self.assertEqual(ra.status_code, 200, ra.text)
            self.assertEqual(ra.json()["results"][0]["text"], "ALPHA SECRET SALARY")

            # B tries to impersonate A's workspace_id -> 403
            r_spoof = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": tok_b},
                json={
                    "workspace_id": ws_a.workspace_id,
                    "workspace_hash": "shared_hash",
                    "embedding_encoding": "base64_f16",
                    "question": "info",
                    "top_k": 5,
                },
            )
            self.assertEqual(r_spoof.status_code, 403)
            self.assertEqual(r_spoof.json()["code"], "WORKSPACE_ID_MISMATCH")

            # B probes with SAME workspace_hash (no chunks) -> 409 miss (isolated!)
            r_b_miss = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": tok_b},
                json={
                    "workspace_id": ws_b.workspace_id,
                    "workspace_hash": "shared_hash",
                    "embedding_encoding": "base64_f16",
                    "question": "info",
                    "top_k": 5,
                },
            )
            self.assertEqual(r_b_miss.status_code, 409)
            self.assertEqual(r_b_miss.json()["code"], "WORKSPACE_CACHE_MISS")

            # B syncs its own data; A's warm cache MUST stay intact and separate!
            r_b_sync = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": tok_b},
                json={
                    "workspace_id": ws_b.workspace_id,
                    "workspace_hash": "shared_hash",
                    "embedding_encoding": "base64_f16",
                    "chunks": [chunk_b],
                    "question": "info",
                    "top_k": 5,
                },
            )
            self.assertEqual(r_b_sync.status_code, 200)
            self.assertEqual(r_b_sync.json()["results"][0]["text"], "BETA PUBLIC HANDBOOK")

            # A's warm cache still returns ALPHA only!
            r_a_warm = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": tok_a},
                json={
                    "workspace_id": ws_a.workspace_id,
                    "workspace_hash": "shared_hash",
                    "embedding_encoding": "base64_f16",
                    "question": "info",
                    "top_k": 5,
                },
            )
            self.assertEqual(r_a_warm.status_code, 200)
            self.assertTrue(r_a_warm.json()["workspace_cache_hit"])
            self.assertEqual(r_a_warm.json()["results"][0]["text"], "ALPHA SECRET SALARY")

    def test_lru_eviction_and_concurrent_workspace_requests(self) -> None:
        vec = [1.0] + [0.0] * 383
        with patch.dict(os.environ, {"CHROMA_MAX_CACHED_WORKSPACES": "2", "RATE_LIMIT_ENABLED": "false"}), \
             patch("main.embed_question", return_value=(vec, False, 0.0, 1.0)):
            toks = [issue_workspace_token() for _ in range(3)]
            for idx, (tok, ws) in enumerate(toks):
                r = self.client.post(
                    "/api/retrieve",
                    headers={"X-Workspace-Token": tok},
                    json={
                        "workspace_id": ws.workspace_id,
                        "workspace_hash": f"h{idx}",
                        "embedding_encoding": "base64_f16",
                        "chunks": [_make_chunk(f"c{idx}", f"d{idx}", f"WS_{idx}", vec)],
                        "question": "info",
                        "top_k": 1,
                    },
                )
                self.assertEqual(r.status_code, 200)
            self.assertEqual(vector_store.get_workspace_cache_status()["cached_workspace_count"], 2)

            # Oldest (0) was evicted -> 409 miss; 1 and 2 remain warm.
            r0 = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": toks[0][0]},
                json={
                    "workspace_id": toks[0][1].workspace_id,
                    "workspace_hash": "h0",
                    "embedding_encoding": "base64_f16",
                    "question": "info",
                    "top_k": 1,
                },
            )
            self.assertEqual(r0.status_code, 409)

            # Concurrent queries against ws1 and ws2 never leak across workspaces.
            errors: list[str] = []

            def worker(tok: str, wid: str, h: str, expected: str):
                for _ in range(5):
                    resp = self.client.post(
                        "/api/retrieve",
                        headers={"X-Workspace-Token": tok},
                        json={
                            "workspace_id": wid,
                            "workspace_hash": h,
                            "embedding_encoding": "base64_f16",
                            "question": "info",
                            "top_k": 1,
                        },
                    )
                    if resp.status_code != 200 or resp.json()["results"][0]["text"] != expected:
                        errors.append(f"{wid}: {resp.status_code} {resp.text}")

            t1 = threading.Thread(target=worker, args=(toks[1][0], toks[1][1].workspace_id, "h1", "WS_1"))
            t2 = threading.Thread(target=worker, args=(toks[2][0], toks[2][1].workspace_id, "h2", "WS_2"))
            t1.start(); t2.start(); t1.join(); t2.join()
            self.assertEqual(errors, [])


class ResourceLimitsAndFileSecurityTests(unittest.TestCase):
    def setUp(self) -> None:
        _reset_state()
        self.client = TestClient(main.app)
        self.token, self.ws = issue_workspace_token()
        self.client.headers["X-Workspace-Token"] = self.token

    def tearDown(self) -> None:
        _reset_state()

    def test_schema_question_length_top_k_extra_fields_and_embed_limits(self) -> None:
        # Question too long -> 422
        r_q = self.client.post("/api/retrieve", json={
            "workspace_id": self.ws.workspace_id,
            "workspace_hash": "h",
            "question": "x" * 1001,
        })
        self.assertEqual(r_q.status_code, 422)

        # top_k > 20 -> 422
        r_k = self.client.post("/api/retrieve", json={
            "workspace_id": self.ws.workspace_id,
            "workspace_hash": "h",
            "question": "ok",
            "top_k": 21,
        })
        self.assertEqual(r_k.status_code, 422)

        # Extra unexpected field rejected -> 422
        r_extra = self.client.post("/api/retrieve", json={
            "workspace_id": self.ws.workspace_id,
            "workspace_hash": "h",
            "question": "ok",
            "unexpected_admin_flag": True,
        })
        self.assertEqual(r_extra.status_code, 422)

        # Embed batch limit -> 422
        r_emb = self.client.post("/api/embed", json={"texts": ["a"] * 65})
        self.assertEqual(r_emb.status_code, 422)

    def test_workspace_doc_and_chunk_limits_on_sync(self) -> None:
        vec = [1.0] + [0.0] * 383
        chunks = [_make_chunk(f"c{i}", f"doc_{i}", "txt", vec) for i in range(4)]
        with patch.dict(os.environ, {"MAX_DOCUMENTS_PER_WORKSPACE": "2"}), \
             patch("main.embed_question", return_value=(vec, False, 0.0, 1.0)):
            r = self.client.post("/api/retrieve", json={
                "workspace_id": self.ws.workspace_id,
                "workspace_hash": "h_docs",
                "embedding_encoding": "base64_f16",
                "chunks": chunks,
                "question": "q",
            })
        self.assertEqual(r.status_code, 400)
        self.assertIn("documents", r.json()["detail"].lower())

        with patch.dict(os.environ, {"MAX_WORKSPACE_TOTAL_CHUNKS": "2"}), \
             patch("main.embed_question", return_value=(vec, False, 0.0, 1.0)):
            r2 = self.client.post("/api/retrieve", json={
                "workspace_id": self.ws.workspace_id,
                "workspace_hash": "h_chunks",
                "embedding_encoding": "base64_f16",
                "chunks": chunks,
                "question": "q",
            })
        self.assertEqual(r2.status_code, 400)
        self.assertIn("chunks", r2.json()["detail"].lower())

    def test_rag_max_context_chars_and_max_output_tokens(self) -> None:
        chunks = [
            RetrievedChunk(id=f"c{i}", text="A" * 80, metadata={"filename": f"f{i}.txt"}, distance=0.1)
            for i in range(4)
        ]
        mock_c = MagicMock()
        mock_c.models.generate_content.return_value = SimpleNamespace(text="Bounded [Source 1].")
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake", "RAG_MAX_CONTEXT_CHARS": "170", "GEMINI_MAX_OUTPUT_TOKENS": "512"}), \
             patch("poc.rag._create_genai_client", return_value=mock_c):
            _, _, citations, _, _ = generate_rag_answer(question="q", retrieved_chunks=chunks)
        # 80 + 80 = 160 <= 170; 3rd chunk (240) excluded -> 2 verbatim citations
        self.assertEqual(len(citations), 2)
        cfg = mock_c.models.generate_content.call_args.kwargs["config"]
        self.assertEqual(cfg.max_output_tokens, 512)

    def test_file_security_mime_xxe_zip_bomb_and_extracted_limits(self) -> None:
        # Mismatched MIME type -> 415
        r_mime = self.client.post(
            "/api/ingest",
            files={"file": ("fake.pdf", b"%PDF-1.4\n", "image/png")},
        )
        self.assertEqual(r_mime.status_code, 415)

        # DOCX with XXE DOCTYPE/ENTITY -> CorruptedDocumentError
        xxe_docx = _make_docx_bytes(b'<!DOCTYPE foo [<!ENTITY xxe "boom">]><document/>')
        with self.assertRaises(CorruptedDocumentError):
            extract_docx(xxe_docx)

        # DOCX decompression ratio bomb -> ResourceLimitExceededError
        bomb_docx = _make_docx_bytes(b"<w:document/>", {"word/big.xml": b"A" * 200_000})
        with patch.dict(os.environ, {"MAX_DOCX_COMPRESSION_RATIO": "20"}):
            with self.assertRaises(ResourceLimitExceededError):
                extract_docx(bomb_docx)

        # Excessive extracted chars -> ResourceLimitExceededError
        with patch.dict(os.environ, {"MAX_EXTRACTED_CHARS_PER_DOC": "1000"}):
            with self.assertRaises(ResourceLimitExceededError):
                extract_document("big.txt", b"x" * 1500, content_type="text/plain")

        # Security headers present on /api/health
        rh = self.client.get("/api/health")
        self.assertEqual(rh.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(rh.headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(rh.headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(rh.headers.get("Cache-Control"), "no-store")


class RateLimitingAndHeadersTests(unittest.TestCase):
    def setUp(self) -> None:
        _reset_state()
        self.client = TestClient(main.app)
        self.token, self.ws = issue_workspace_token()

    def tearDown(self) -> None:
        _reset_state()

    def test_rate_limiting_returns_429_with_retry_after_and_resets_on_new_instance(self) -> None:
        vec = [1.0] + [0.0] * 383
        with patch.dict(os.environ, {"RATE_LIMIT_RETRIEVE_PER_MIN": "2"}), \
             patch("main.embed_question", return_value=(vec, False, 0.0, 1.0)):
            for idx in range(2):
                r = self.client.post(
                    "/api/retrieve",
                    headers={"X-Workspace-Token": self.token, "X-Forwarded-For": "203.0.113.5"},
                    json={
                        "workspace_id": self.ws.workspace_id,
                        "workspace_hash": "h1",
                        "embedding_encoding": "base64_f16",
                        "chunks": [_make_chunk("c1", "d1", "text", vec)],
                        "question": "q",
                        "top_k": 1,
                    },
                )
                self.assertEqual(r.status_code, 200, f"call {idx} failed: {r.text}")

            # 3rd call hits 429 with Retry-After header
            r_lim = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": self.token, "X-Forwarded-For": "203.0.113.5"},
                json={
                    "workspace_id": self.ws.workspace_id,
                    "workspace_hash": "h1",
                    "embedding_encoding": "base64_f16",
                    "question": "q",
                    "top_k": 1,
                },
            )
            self.assertEqual(r_lim.status_code, 429)
            self.assertEqual(r_lim.json()["code"], "RATE_LIMIT_EXCEEDED")
            self.assertIn("Retry-After", r_lim.headers)

            # Simulated serverless cold start / new instance resets in-memory counters
            reset_rate_limiters()
            r_after = self.client.post(
                "/api/retrieve",
                headers={"X-Workspace-Token": self.token, "X-Forwarded-For": "203.0.113.5"},
                json={
                    "workspace_id": self.ws.workspace_id,
                    "workspace_hash": "h1",
                    "embedding_encoding": "base64_f16",
                    "question": "q",
                    "top_k": 1,
                },
            )
            self.assertEqual(r_after.status_code, 200)

    def test_oversized_json_content_length_rejected_with_413(self) -> None:
        r = self.client.post(
            "/api/retrieve",
            headers={
                "X-Workspace-Token": self.token,
                "Content-Length": "5000000",
                "Content-Type": "application/json",
            },
            content=b"{}",
        )
        self.assertEqual(r.status_code, 413)
        self.assertEqual(r.json()["code"], "REQUEST_TOO_LARGE")


class ConfigParsingTests(unittest.TestCase):
    def test_safe_numeric_env_parsing_missing_blank_malformed_clamped_and_valid(self) -> None:
        from poc.config import _parse_float_env, _parse_int_env

        # Missing & blank -> default
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(_parse_int_env("TEST_INT_ENV", 42, minimum=1, maximum=100), 42)
            self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=10.0), 4.0)

        with patch.dict(os.environ, {"TEST_INT_ENV": "   ", "TEST_FLT_ENV": ""}, clear=True):
            self.assertEqual(_parse_int_env("TEST_INT_ENV", 42, minimum=1, maximum=100), 42)
            self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=10.0), 4.0)

        # Malformed & non-finite -> safe fallback to default (and raw secret-like value not logged)
        with patch.dict(
            os.environ,
            {"TEST_INT_ENV": "30s_typo", "TEST_FLT_ENV": "not-a-float"},
            clear=True,
        ), self.assertLogs("poc.config", level="WARNING") as cm:
            self.assertEqual(_parse_int_env("TEST_INT_ENV", 30, minimum=1, maximum=300), 30)
            self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=100.0), 4.0)
        joined_logs = "\n".join(cm.output)
        self.assertNotIn("30s_typo", joined_logs)
        self.assertNotIn("not-a-float", joined_logs)

        for non_finite in ("nan", "inf", "-inf"):
            with self.subTest(non_finite=non_finite):
                with patch.dict(os.environ, {"TEST_FLT_ENV": non_finite}, clear=True):
                    self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=100.0), 4.0)

        # Out-of-range -> clamped
        with patch.dict(os.environ, {"TEST_INT_ENV": "-5", "TEST_FLT_ENV": "999.0"}, clear=True):
            self.assertEqual(_parse_int_env("TEST_INT_ENV", 30, minimum=1, maximum=300), 1)
            self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=100.0), 100.0)

        # Valid values (including whitespace trimming and 0 when minimum=0)
        with patch.dict(os.environ, {"TEST_INT_ENV": " 0 ", "TEST_FLT_ENV": " 2.5 "}, clear=True):
            self.assertEqual(_parse_int_env("TEST_INT_ENV", 8, minimum=0), 0)
            self.assertEqual(_parse_float_env("TEST_FLT_ENV", 4.0, minimum=0.1, maximum=10.0), 2.5)


if __name__ == "__main__":
    unittest.main()
