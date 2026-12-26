"""End-to-end Phase 0.1 benchmark suite covering Tests A, B, C, D, E, and optimizations.

Usage:
  Local (uses FastAPI TestClient in-process):
      python -m benchmarks.run_benchmarks

  Remote (tests a deployed Vercel URL over HTTPS):
      python -m benchmarks.run_benchmarks --url https://your-project.vercel.app
"""

import argparse
import gzip
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from benchmarks.sample_data import BENCHMARK_QUESTIONS, generate_chunks
from poc.encoding import EmbeddingEncoding, encode_vector

DATASET_SIZES = [30, 100, 300]
ENCODINGS: List[EmbeddingEncoding] = ["json_float", "base64_f32", "base64_f16"]
VERCEL_BODY_LIMIT_BYTES = 4_500_000  # 4.5 MB decimal limit documented by Vercel


def _measure_cold_import_ms() -> float:
    code = (
        "import time; t0=time.perf_counter(); "
        "import main; "
        "print(round((time.perf_counter()-t0)*1000.0, 2))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", code],
        cwd=str(PROJECT_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    return float(proc.stdout.strip().splitlines()[-1])


def _http_json(
    base_url: str,
    method: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    timeout: int = 120,
) -> Tuple[int, Dict[str, Any], float]:
    url = base_url.rstrip("/") + path
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        start = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
                return resp.status, body, elapsed_ms
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
            try:
                body = json.loads(raw)
            except json.JSONDecodeError:
                body = {"raw_error": raw}
            return exc.code, body, elapsed_ms
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(1.0)
    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
    return 0, {"raw_error": f"Transport error after retry: {last_exc}"}, elapsed_ms


def _make_local_caller():
    from fastapi.testclient import TestClient

    from main import app

    client = TestClient(app)

    def call(
        method: str, path: str, payload: Optional[Dict[str, Any]] = None
    ) -> Tuple[int, Dict[str, Any], float]:
        start = time.perf_counter()
        if method == "GET":
            resp = client.get(path)
        else:
            resp = client.post(path, json=payload)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        try:
            body = resp.json()
        except Exception:
            body = {"raw_error": resp.text}
        return resp.status_code, body, elapsed_ms

    return call


def _precompute_embeddings_locally(chunks: List[Dict]) -> Tuple[List[List[float]], Dict[str, Any]]:
    from poc.embeddings import embed_texts, get_model_status
    from poc.metrics import get_memory_usage_mb

    texts = [c["text"] for c in chunks]
    vectors, init_now, init_ms, embed_ms = embed_texts(texts)
    meta = {
        "model_initialized_now": init_now,
        "model_init_ms": init_ms,
        "doc_embed_ms": embed_ms,
        "embedding_dim": len(vectors[0]),
        "model_status": get_model_status(),
        "memory_mb": get_memory_usage_mb(),
    }
    return vectors, meta


def _serialize_chunks(
    chunks: List[Dict], vectors: List[List[float]], encoding: EmbeddingEncoding
) -> List[Dict[str, Any]]:
    records = []
    for chunk, vec in zip(chunks, vectors):
        rec: Dict[str, Any] = {
            "id": chunk["id"],
            "text": chunk["text"],
            "metadata": chunk["metadata"],
        }
        encoded = encode_vector(vec, encoding)
        if encoding == "json_float":
            rec["embedding"] = encoded
        else:
            rec["embedding_b64"] = encoded
        records.append(rec)
    return records


def _payload_sizes(payload: Dict[str, Any]) -> Dict[str, Any]:
    compact = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(compact)
    return {
        "compact_json_bytes": len(compact),
        "compact_json_mb": round(len(compact) / (1024 * 1024), 3),
        "gzip_bytes": len(gz),
        "gzip_mb": round(len(gz) / (1024 * 1024), 3),
        "exceeds_vercel_4_5mb_limit": len(compact) > VERCEL_BODY_LIMIT_BYTES,
    }


def _workspace_hash(records: List[Dict[str, Any]]) -> str:
    raw = json.dumps(records, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def _check_directory_size_mb(path: Path) -> float:
    total = 0
    for root, _, files in os.walk(path):
        for fname in files:
            try:
                total += os.path.getsize(os.path.join(root, fname))
            except OSError:
                pass
    return round(total / (1024 * 1024), 2)


def run_suite(remote_url: Optional[str] = None) -> Dict[str, Any]:
    results: Dict[str, Any] = {
        "phase": "0.1",
        "mode": "remote" if remote_url else "local",
        "target": remote_url or "FastAPI TestClient (in-process)",
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }

    if remote_url:
        caller = lambda m, p, body=None: _http_json(remote_url, m, p, body)
        results["cold_import_subprocess_ms"] = None
    else:
        print("Measuring cold FastAPI app import in fresh subprocess...")
        results["cold_import_subprocess_ms"] = _measure_cold_import_ms()
        print(f"  -> cold_import_ms: {results['cold_import_subprocess_ms']} ms")
        caller = _make_local_caller()

    # Test A: /api/health
    print("\n[Test A] Calling GET /api/health ...")
    status, health_body, health_ms = caller("GET", "/api/health")
    print(f"  -> HTTP {status} in {health_ms} ms | body={health_body}")
    results["test_a_health"] = {
        "http_status": status,
        "latency_ms": health_ms,
        "response": health_body,
    }

    # Test B: /api/embed (offline-first load verification)
    print("\n[Test B] Calling POST /api/embed ...")
    sample_texts = [c["text"] for c in generate_chunks(30)[:5]]
    sample_q = BENCHMARK_QUESTIONS[0]["question"]
    status, embed_body, embed_ms = caller(
        "POST", "/api/embed", {"texts": sample_texts, "question": sample_q}
    )
    print(
        f"  -> HTTP {status} in {embed_ms} ms | dim={embed_body.get('embedding_dimension')} "
        f"| match={embed_body.get('dimensions_match')} "
        f"| load_source={embed_body.get('load_source')} "
        f"| timings={embed_body.get('timings_ms')} | mem={embed_body.get('memory_mb')}"
    )
    results["test_b_embed"] = {
        "http_status": status,
        "roundtrip_ms": embed_ms,
        "embedding_dimension": embed_body.get("embedding_dimension"),
        "dimensions_match": embed_body.get("dimensions_match"),
        "model_initialized_this_request": embed_body.get("model_initialized_this_request"),
        "load_source": embed_body.get("load_source"),
        "timings_ms": embed_body.get("timings_ms"),
        "memory_mb": embed_body.get("memory_mb"),
    }

    dataset_reports: List[Dict[str, Any]] = []
    for size in DATASET_SIZES:
        print(f"\n[Tests C/D/E] Dataset size = {size} chunks")
        chunks = generate_chunks(size)
        vectors, pre_meta = _precompute_embeddings_locally(chunks)
        print(
            f"  Precomputed {size} embeddings in {pre_meta['doc_embed_ms']} ms "
            f"(dim={pre_meta['embedding_dim']})"
        )

        # 1. Stateless full-rebuild comparison across all 3 encodings
        encoding_reports: Dict[str, Any] = {}
        for enc in ENCODINGS:
            records = _serialize_chunks(chunks, vectors, enc)
            base_payload = {
                "collection_name": f"poc_{size}_{enc}",
                "embedding_encoding": enc,
                "chunks": records,
                "question": BENCHMARK_QUESTIONS[0]["question"],
                "top_k": 5,
            }
            sizes = _payload_sizes(base_payload)

            query_runs: List[Dict[str, Any]] = []
            top1_hits = 0
            top5_hits = 0
            for idx, q_item in enumerate(BENCHMARK_QUESTIONS, start=1):
                payload = {
                    "collection_name": f"poc_{size}_{enc}",
                    "embedding_encoding": enc,
                    "chunks": records,
                    "question": q_item["question"],
                    "top_k": 5,
                }
                q_status, q_body, q_rtt = caller("POST", "/api/retrieve", payload)
                top_ids = [r["id"] for r in q_body.get("results", [])]
                rank = (
                    (top_ids.index(q_item["expected_id"]) + 1)
                    if q_item["expected_id"] in top_ids
                    else None
                )
                if rank == 1:
                    top1_hits += 1
                if rank is not None:
                    top5_hits += 1
                query_runs.append(
                    {
                        "question_index": idx,
                        "expected_id": q_item["expected_id"],
                        "retrieved_rank": rank,
                        "top_1_id": top_ids[0] if top_ids else None,
                        "top_1_distance": (
                            q_body["results"][0]["distance"]
                            if q_body.get("results")
                            else None
                        ),
                        "timings_ms": q_body.get("timings_ms"),
                        "roundtrip_ms": q_rtt,
                        "memory_mb": q_body.get("memory_mb"),
                        "http_status": q_status,
                    }
                )
            warm_srv = [
                q["timings_ms"]["total_endpoint_ms"]
                for q in query_runs
                if q.get("timings_ms") and q["timings_ms"].get("chromadb_init_ms") == 0.0
            ]
            avg_srv = round(sum(warm_srv) / len(warm_srv), 2) if warm_srv else None
            end_rss = (query_runs[-1].get("memory_mb") or {}).get("rss_mb")
            print(
                f"  [Stateless {enc:10s}] payload={sizes['compact_json_mb']:.3f} MB "
                f"(gz={sizes['gzip_mb']:.3f} MB) | top1={top1_hits}/5 top5={top5_hits}/5 "
                f"| avg_warm_srv={avg_srv} ms | end_rss={end_rss} MB"
            )
            encoding_reports[enc] = {
                "payload_size": sizes,
                "top1_hits": top1_hits,
                "top5_hits": top5_hits,
                "avg_warm_server_ms": avg_srv,
                "queries": query_runs,
            }

        # 2. Best-effort warm workspace cache flow (base64_f16 + 409 fallback)
        ws_records = _serialize_chunks(chunks, vectors, "base64_f16")
        ws_id = f"ws_{size}"
        ws_hash = _workspace_hash(ws_records)

        # Step 2a: Probe without chunks -> expect 409 WORKSPACE_CACHE_MISS
        probe_payload = {
            "workspace_id": ws_id,
            "workspace_hash": ws_hash,
            "embedding_encoding": "base64_f16",
            "question": BENCHMARK_QUESTIONS[0]["question"],
            "top_k": 5,
        }
        probe_size = _payload_sizes(probe_payload)
        miss_status, miss_body, miss_rtt = caller("POST", "/api/retrieve", probe_payload)

        # Step 2b: Retry Q1 with full base64_f16 chunks -> populates warm cache
        sync_payload = {**probe_payload, "chunks": ws_records}
        sync_status, sync_body, sync_rtt = caller("POST", "/api/retrieve", sync_payload)
        sync_ids = [r["id"] for r in sync_body.get("results", [])]
        sync_rank = (sync_ids.index(BENCHMARK_QUESTIONS[0]["expected_id"]) + 1) if BENCHMARK_QUESTIONS[0]["expected_id"] in sync_ids else None

        # Step 2c: Consecutive Q2-Q5 send ONLY probe_payload (no chunks!)
        warm_runs: List[Dict[str, Any]] = []
        for idx, q_item in enumerate(BENCHMARK_QUESTIONS[1:], start=2):
            qp = {
                "workspace_id": ws_id,
                "workspace_hash": ws_hash,
                "embedding_encoding": "base64_f16",
                "question": q_item["question"],
                "top_k": 5,
            }
            ws_status, ws_body, ws_rtt = caller("POST", "/api/retrieve", qp)
            top_ids = [r["id"] for r in ws_body.get("results", [])]
            rank = (top_ids.index(q_item["expected_id"]) + 1) if q_item["expected_id"] in top_ids else None
            warm_runs.append(
                {
                    "question_index": idx,
                    "http_status": ws_status,
                    "cache_hit": ws_body.get("workspace_cache_hit"),
                    "retrieved_rank": rank,
                    "timings_ms": ws_body.get("timings_ms"),
                    "roundtrip_ms": ws_rtt,
                    "memory_mb": ws_body.get("memory_mb"),
                }
            )
        warm_ok = [r["timings_ms"]["total_endpoint_ms"] for r in warm_runs if r.get("timings_ms")]
        warm_avg = round(sum(warm_ok) / len(warm_ok), 2) if warm_ok else None
        warm_hits = sum(1 for r in warm_runs if r["cache_hit"])
        warm_top1 = (1 if sync_rank == 1 else 0) + sum(1 for r in warm_runs if r["retrieved_rank"] == 1)
        sync_srv = (sync_body.get("timings_ms") or {}).get("total_endpoint_ms")
        print(
            f"  [WarmCache b64_f16   ] probe={probe_size['compact_json_bytes']} B | "
            f"miss_status={miss_status} ({miss_body.get('code')}) | "
            f"sync_srv={sync_srv} ms | "
            f"Q2-Q5 hits={warm_hits}/4 avg_srv={warm_avg} ms | top1={warm_top1}/5"
        )

        dataset_reports.append(
            {
                "chunk_count": size,
                "precompute": pre_meta,
                "stateless_encodings": encoding_reports,
                "warm_cache_flow": {
                    "probe_payload_bytes": probe_size["compact_json_bytes"],
                    "miss_http_status": miss_status,
                    "miss_code": miss_body.get("code"),
                    "miss_roundtrip_ms": miss_rtt,
                    "sync_q1": {
                        "http_status": sync_status,
                        "cache_hit": sync_body.get("workspace_cache_hit"),
                        "retrieved_rank": sync_rank,
                        "timings_ms": sync_body.get("timings_ms"),
                        "roundtrip_ms": sync_rtt,
                        "memory_mb": sync_body.get("memory_mb"),
                    },
                    "warm_q2_to_q5": warm_runs,
                    "warm_avg_server_ms": warm_avg,
                    "overall_top1_hits": warm_top1,
                },
            }
        )

    results["datasets"] = dataset_reports

    from poc.config import FASTEMBED_CACHE_DIR

    cache_path = Path(FASTEMBED_CACHE_DIR)
    if cache_path.exists():
        results["fastembed_cache_dir"] = str(cache_path)
        results["fastembed_cache_size_mb"] = _check_directory_size_mb(cache_path)
        print(f"\nFastEmbed cache size ({cache_path}): {results['fastembed_cache_size_mb']} MB")

    out_path = PROJECT_ROOT / "benchmarks" / f"results_phase0_1_{results['mode']}.json"
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"Saved Phase 0.1 benchmark report to {out_path}")
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Phase 0.1 RAG feasibility benchmarks.")
    parser.add_argument(
        "--url",
        default=None,
        help="Optional deployed Vercel base URL (e.g. https://your-app.vercel.app).",
    )
    args = parser.parse_args()
    run_suite(remote_url=args.url)


if __name__ == "__main__":
    main()
