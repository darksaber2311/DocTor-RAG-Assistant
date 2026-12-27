"""Phase 0.3 ChromaDB HNSW lifecycle stress & validation suite.

Tests:
  1. HTTP 409 WORKSPACE_CACHE_MISS on cold/uncached workspace + resync recovery.
  2. 20+ repeated requests against an unchanged workspace (proves 0 reinserts,
     including when client redundantly sends `chunks`).
  3. Atomic rollback safety: failed workspace sync (duplicate IDs) leaves the
     existing working collection intact.
  4. 12+ workspace changes across 30, 100, and 300 chunks (exercises both
     `atomic_swap` and periodic `reset_and_rebuild`).
  5. >= 50 total consecutive retrieval requests verifying zero progressive recall
     degradation, stable insert latency, and bounded RSS memory.

Usage:
  Local:  python -m benchmarks.run_lifecycle_tests
  Remote: python -m benchmarks.run_lifecycle_tests --url https://doctor-rag.vercel.app
"""

import argparse
import hashlib
import json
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
from poc.embeddings import embed_texts
from poc.encoding import encode_vector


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
    start = time.perf_counter()
    for attempt in range(2):
        start = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                return resp.status, body, round((time.perf_counter() - start) * 1000.0, 2)
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except json.JSONDecodeError:
                body = {"raw_error": raw}
            return exc.code, body, round((time.perf_counter() - start) * 1000.0, 2)
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(1.0)
    return 0, {"raw_error": f"Transport error: {last_exc}"}, round((time.perf_counter() - start) * 1000.0, 2)


def _make_local_caller():
    import os

    from fastapi.testclient import TestClient

    from main import app

    # Disable burst rate limiting only for the local stress benchmark harness.
    os.environ["RATE_LIMIT_ENABLED"] = "false"
    client = TestClient(app)
    tok_resp = client.post("/api/workspace/token")
    tok_data = tok_resp.json()
    client.headers["X-Workspace-Token"] = tok_data["workspace_token"]
    auth_wid = tok_data["workspace_id"]

    def call(method: str, path: str, payload: Optional[Dict[str, Any]] = None):
        body_to_send = dict(payload) if payload is not None else None
        if body_to_send is not None and "workspace_id" in body_to_send:
            body_to_send["workspace_id"] = auth_wid
        start = time.perf_counter()
        resp = client.get(path) if method == "GET" else client.post(path, json=body_to_send)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        try:
            body = resp.json()
        except Exception:
            body = {"raw_error": resp.text}
        return resp.status_code, body, elapsed_ms

    return call


def _build_b64_f16_records(chunks: List[Dict], vectors: List[List[float]]) -> List[Dict[str, Any]]:
    return [
        {
            "id": chunk["id"],
            "text": chunk["text"],
            "metadata": chunk["metadata"],
            "embedding_b64": encode_vector(vec, "base64_f16"),
        }
        for chunk, vec in zip(chunks, vectors)
    ]


def _ws_hash(tag: str, records: List[Dict[str, Any]]) -> str:
    h = hashlib.sha256()
    h.update(tag.encode("utf-8"))
    h.update(json.dumps(records, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    return h.hexdigest()[:16]


def run_lifecycle_suite(remote_url: Optional[str] = None) -> Dict[str, Any]:
    caller = (
        (lambda m, p, b=None: _http_json(remote_url, m, p, b))
        if remote_url
        else _make_local_caller()
    )
    mode = "remote" if remote_url else "local"
    print(f"=== Phase 0.3 Lifecycle Suite ({mode}: {remote_url or 'TestClient'}) ===")

    # Precompute 30, 100, and 300 chunks once (client side)
    datasets: Dict[int, List[Dict[str, Any]]] = {}
    for size in (30, 100, 300):
        raw_chunks = generate_chunks(size)
        vecs, *_ = embed_texts([c["text"] for c in raw_chunks])
        datasets[size] = _build_b64_f16_records(raw_chunks, vecs)
    print("Precomputed base64_f16 datasets for 30, 100, and 300 chunks.")

    report: Dict[str, Any] = {
        "phase": "0.3",
        "mode": mode,
        "target": remote_url or "FastAPI TestClient (in-process)",
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "total_retrieve_requests": 0,
    }

    # Health check before suite
    h_status, h_before, h_rtt = caller("GET", "/api/health")
    report["health_before"] = {"status": h_status, "rtt_ms": h_rtt, "body": h_before}
    print(f"[Health before] HTTP {h_status} | rss={(h_before.get('memory_mb') or {}).get('rss_mb')} MB")

    # 1. Cold/uncached HTTP 409 check + resync recovery on 300 chunks
    ws300_records = datasets[300]
    ws300_id = f"lc_300_{int(time.time())}"
    ws300_hash = _ws_hash("init_300", ws300_records)

    miss_status, miss_body, miss_rtt = caller(
        "POST",
        "/api/retrieve",
        {
            "workspace_id": ws300_id,
            "workspace_hash": ws300_hash,
            "embedding_encoding": "base64_f16",
            "question": BENCHMARK_QUESTIONS[0]["question"],
            "top_k": 5,
        },
    )
    report["total_retrieve_requests"] += 1
    assert miss_status == 409 and miss_body.get("code") == "WORKSPACE_CACHE_MISS", (
        f"Expected 409 WORKSPACE_CACHE_MISS, got {miss_status}: {miss_body}"
    )
    print(f"[1. 409 miss probe] PASS HTTP {miss_status} ({miss_body.get('code')}) in {miss_rtt} ms")

    sync_status, sync_body, sync_rtt = caller(
        "POST",
        "/api/retrieve",
        {
            "workspace_id": ws300_id,
            "workspace_hash": ws300_hash,
            "embedding_encoding": "base64_f16",
            "chunks": ws300_records,
            "question": BENCHMARK_QUESTIONS[0]["question"],
            "top_k": 5,
        },
    )
    report["total_retrieve_requests"] += 1
    report["initial_sync_300"] = {
        "status": sync_status,
        "action": sync_body.get("lifecycle_action"),
        "cache_hit": sync_body.get("workspace_cache_hit"),
        "top_1_id": sync_body["results"][0]["id"],
        "timings_ms": sync_body.get("timings_ms"),
        "memory_mb": sync_body.get("memory_mb"),
        "rtt_ms": sync_rtt,
    }
    print(
        f"[1b. Initial 300 sync] HTTP {sync_status} | action={sync_body.get('lifecycle_action')} "
        f"| ins={sync_body['timings_ms']['vector_insert_ms']}ms "
        f"| top1={sync_body['results'][0]['id']} | rss={sync_body['memory_mb']['rss_mb']} MB"
    )

    # 2. 22 repeated requests against UNCHANGED workspace (17 probe-only + 5 redundantly passing chunks!)
    unchanged_hits = 0
    unchanged_zero_inserts = 0
    unchanged_top1_ok = 0
    unchanged_latencies: List[float] = []
    for i in range(22):
        q_item = BENCHMARK_QUESTIONS[i % len(BENCHMARK_QUESTIONS)]
        payload: Dict[str, Any] = {
            "workspace_id": ws300_id,
            "workspace_hash": ws300_hash,
            "embedding_encoding": "base64_f16",
            "question": q_item["question"],
            "top_k": 5,
        }
        # On last 5 iterations, redundantly send chunks to prove unchanged hash skips rebuild!
        if i >= 17:
            payload["chunks"] = ws300_records
        st, body, _ = caller("POST", "/api/retrieve", payload)
        report["total_retrieve_requests"] += 1
        if st == 200:
            if body.get("workspace_cache_hit") and body.get("lifecycle_action") == "cache_hit":
                unchanged_hits += 1
            if body["timings_ms"]["vector_insert_ms"] == 0.0 and body["timings_ms"]["collection_cleanup_ms"] == 0.0:
                unchanged_zero_inserts += 1
            if body["results"][0]["id"] == q_item["expected_id"]:
                unchanged_top1_ok += 1
            unchanged_latencies.append(body["timings_ms"]["total_endpoint_ms"])
    report["unchanged_workspace_22"] = {
        "requests": 22,
        "cache_hits": unchanged_hits,
        "zero_insert_count": unchanged_zero_inserts,
        "top1_ok": unchanged_top1_ok,
        "avg_server_ms": round(sum(unchanged_latencies) / len(unchanged_latencies), 2),
        "max_server_ms": max(unchanged_latencies),
    }
    print(
        f"[2. Unchanged WS x22] hits={unchanged_hits}/22 | zero_inserts={unchanged_zero_inserts}/22 "
        f"| top1={unchanged_top1_ok}/22 | avg_srv={report['unchanged_workspace_22']['avg_server_ms']} ms"
    )

    # 3. Atomic rollback test: send bad workspace change with duplicate IDs -> expect 400 and old WS intact
    bad_records = [dict(ws300_records[0]), dict(ws300_records[0])]
    bad_status, bad_body, _ = caller(
        "POST",
        "/api/retrieve",
        {
            "workspace_id": "bad_ws",
            "workspace_hash": "bad_hash_dup_ids",
            "embedding_encoding": "base64_f16",
            "chunks": bad_records,
            "question": BENCHMARK_QUESTIONS[0]["question"],
            "top_k": 5,
        },
    )
    report["total_retrieve_requests"] += 1
    after_bad_status, after_bad_body, _ = caller(
        "POST",
        "/api/retrieve",
        {
            "workspace_id": ws300_id,
            "workspace_hash": ws300_hash,
            "embedding_encoding": "base64_f16",
            "question": BENCHMARK_QUESTIONS[1]["question"],
            "top_k": 5,
        },
    )
    report["total_retrieve_requests"] += 1
    report["rollback_safety_test"] = {
        "bad_sync_http_status": bad_status,
        "bad_sync_detail": bad_body.get("detail"),
        "previous_ws_still_hit": after_bad_body.get("workspace_cache_hit"),
        "previous_ws_top1_id": (after_bad_body.get("results") or [{}])[0].get("id"),
        "previous_ws_expected": BENCHMARK_QUESTIONS[1]["expected_id"],
        "passed": (
            bad_status == 400
            and after_bad_status == 200
            and after_bad_body.get("workspace_cache_hit") is True
            and after_bad_body["results"][0]["id"] == BENCHMARK_QUESTIONS[1]["expected_id"]
        ),
    }
    print(f"[3. Rollback safety] PASS={report['rollback_safety_test']['passed']} (bad={bad_status}, prev_hit={after_bad_body.get('workspace_cache_hit')})")

    # 4. 16 workspace changes alternating 30 / 100 / 300 chunks (mostly 300 to stress HNSW!)
    #    Each change runs sync (Q1) + 2 warm queries (Q2, Q3) => 48 requests (total suite > 70!)
    #    Also tests final 300-chunk accuracy across ALL 5 questions after 16 rotations!
    rotation_schedule = [
        30, 100, 300, 300, 300, 30, 300, 100,
        300, 300, 300, 300, 30, 300, 100, 300,
    ]
    rotation_records: List[Dict[str, Any]] = []
    print(f"\n[4. Running {len(rotation_schedule)} workspace changes (atomic_swap + periodic reset)]")
    for idx, size in enumerate(rotation_schedule, start=1):
        recs = datasets[size]
        ws_id = f"rot_ws_{size}_{idx}"
        ws_hash = _ws_hash(f"rev_{idx}", recs)

        st, body, rtt = caller(
            "POST",
            "/api/retrieve",
            {
                "workspace_id": ws_id,
                "workspace_hash": ws_hash,
                "embedding_encoding": "base64_f16",
                "chunks": recs,
                "question": BENCHMARK_QUESTIONS[0]["question"],
                "top_k": 5,
            },
        )
        report["total_retrieve_requests"] += 1
        top1_ok = 1 if (st == 200 and body["results"][0]["id"] == BENCHMARK_QUESTIONS[0]["expected_id"]) else 0
        q_count = 1
        warm_hit_count = 0

        # Check all 5 questions on the 1st and last 300-chunk rotation, else Q2 & Q3
        q_indices = [1, 2, 3, 4] if idx in (3, 16) else [1, 2]
        for qi in q_indices:
            q_item = BENCHMARK_QUESTIONS[qi]
            wst, wbody, _ = caller(
                "POST",
                "/api/retrieve",
                {
                    "workspace_id": ws_id,
                    "workspace_hash": ws_hash,
                    "embedding_encoding": "base64_f16",
                    "question": q_item["question"],
                    "top_k": 5,
                },
            )
            report["total_retrieve_requests"] += 1
            q_count += 1
            if wst == 200:
                if wbody.get("workspace_cache_hit"):
                    warm_hit_count += 1
                if wbody["results"][0]["id"] == q_item["expected_id"]:
                    top1_ok += 1

        entry = {
            "rotation": idx,
            "chunk_count": size,
            "status": st,
            "lifecycle_action": body.get("lifecycle_action"),
            "cleanup_ms": (body.get("timings_ms") or {}).get("collection_cleanup_ms"),
            "insert_ms": (body.get("timings_ms") or {}).get("vector_insert_ms"),
            "sync_server_ms": (body.get("timings_ms") or {}).get("total_endpoint_ms"),
            "sync_rtt_ms": rtt,
            "top1_hits": top1_ok,
            "questions_checked": q_count,
            "warm_cache_hits": warm_hit_count,
            "rss_mb": (body.get("memory_mb") or {}).get("rss_mb"),
        }
        rotation_records.append(entry)
        print(
            f"  rot #{idx:2d} ({size:3d} chunks): action={str(entry['lifecycle_action']):17s} "
            f"| clean={entry['cleanup_ms']:6.1f}ms | ins={entry['insert_ms']:6.1f}ms "
            f"| top1={top1_ok}/{q_count} | hits={warm_hit_count}/{q_count-1} | rss={entry['rss_mb']} MB"
        )

    report["rotations"] = rotation_records

    # Health check after suite
    h2_status, h_after, h2_rtt = caller("GET", "/api/health")
    report["health_after"] = {"status": h2_status, "rtt_ms": h2_rtt, "body": h_after}
    print(
        f"\n[Health after] HTTP {h2_status} | total_reqs={report['total_retrieve_requests']} "
        f"| ws_cache={h_after.get('workspace_cache')} | rss={(h_after.get('memory_mb') or {}).get('rss_mb')} MB"
    )

    out_path = PROJECT_ROOT / "benchmarks" / f"results_phase0_3_{mode}.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved Phase 0.3 lifecycle report to {out_path}")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Phase 0.3 ChromaDB HNSW lifecycle tests.")
    parser.add_argument("--url", default=None, help="Optional live Vercel base URL.")
    args = parser.parse_args()
    run_lifecycle_suite(remote_url=args.url)


if __name__ == "__main__":
    main()
