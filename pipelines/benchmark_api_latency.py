"""Reproducible HTTP/ASGI P95 latency benchmark for LokaPas spatial API (Task 7)."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import httpx  # noqa: E402
import numpy as np  # noqa: E402


def summarize_latencies_ms(samples: list[float]) -> dict[str, float]:
    """Summarize latency samples in milliseconds into min, p50, p95, max, and mean."""
    if not samples:
        raise ValueError("Latency sample list must not be empty.")
    arr = np.asarray(samples, dtype=float)
    return {
        "min_ms": round(float(np.min(arr)), 3),
        "p50_ms": round(float(np.percentile(arr, 50)), 3),
        "p95_ms": round(float(np.percentile(arr, 95)), 3),
        "max_ms": round(float(np.max(arr)), 3),
        "mean_ms": round(float(np.mean(arr)), 3),
    }


def benchmark_endpoints(
    client: Any,
    h3_id: str,
    category: str = "coffee_shop",
    iterations: int = 30,
    warmup: int = 3,
) -> dict[str, dict[str, float]]:
    """Benchmark /hexgrid, /inspect, and /counterfactual latency across repeated calls."""
    if iterations < 1:
        raise ValueError("iterations must be >= 1")
    if warmup < 0:
        raise ValueError("warmup must be >= 0")

    targets = [
        (
            "/api/v1/hexgrid",
            lambda: client.get("/api/v1/hexgrid", params={"category": category}),
        ),
        (
            "/api/v1/inspect",
            lambda: client.get(f"/api/v1/inspect/{h3_id}", params={"category": category}),
        ),
        (
            "/api/v1/counterfactual",
            lambda: client.post(
                "/api/v1/counterfactual",
                json={"h3_id": h3_id, "category": category, "max_shift_meters": 1000},
            ),
        ),
    ]

    results: dict[str, dict[str, float]] = {}
    for name, fn in targets:
        for _ in range(warmup):
            resp = fn()
            if resp.status_code != 200:
                raise RuntimeError(f"Warmup failed for {name}: HTTP {resp.status_code} {resp.text[:200]}")

        samples_ms: list[float] = []
        for _ in range(iterations):
            t0 = time.perf_counter()
            resp = fn()
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            if resp.status_code != 200:
                raise RuntimeError(f"Request failed for {name}: HTTP {resp.status_code} {resp.text[:200]}")
            samples_ms.append(elapsed_ms)

        results[name] = summarize_latencies_ms(samples_ms)

    return results


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Benchmark LokaPas spatial API P95 latency.")
    parser.add_argument("--base-url", type=str, default=None, help="Live HTTP base URL (omit for in-process ASGI).")
    parser.add_argument("--category", type=str, default="coffee_shop", help="Category parameter.")
    parser.add_argument("--h3-id", type=str, default=None, help="Target H3 cell id (auto-picked if omitted).")
    parser.add_argument("--iterations", type=int, default=50, help="Measured requests per endpoint.")
    parser.add_argument("--warmup", type=int, default=3, help="Warmup requests per endpoint.")
    parser.add_argument(
        "--fail-above-ms",
        type=float,
        default=100.0,
        help="Exit with code 1 if /hexgrid or /inspect P95 exceeds this threshold (ms).",
    )
    parser.add_argument("--output-json", type=Path, default=None, help="Optional JSON output path.")
    return parser.parse_args(argv)


def _run_with_client(client: Any, args: argparse.Namespace) -> dict[str, dict[str, float]]:
    h3_id = args.h3_id
    if not h3_id:
        resp = client.get("/api/v1/hexgrid", params={"category": args.category})
        if resp.status_code != 200:
            raise RuntimeError(f"Failed to fetch hexgrid: HTTP {resp.status_code}")
        cells = resp.json()["cells"]
        if not cells:
            raise RuntimeError(f"No hexgrid cells returned for category='{args.category}'")
        h3_id = str(cells[0]["h3_id"])

    return benchmark_endpoints(
        client,
        h3_id=h3_id,
        category=args.category,
        iterations=args.iterations,
        warmup=args.warmup,
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.base_url:
        with httpx.Client(base_url=args.base_url.rstrip("/"), timeout=30.0) as client:
            results = _run_with_client(client, args)
        mode = f"http:{args.base_url}"
    else:
        from fastapi.testclient import TestClient

        from backend.main import app

        with TestClient(app) as client:
            results = _run_with_client(client, args)
        mode = "in-process-asgi"

    payload = {
        "mode": mode,
        "category": args.category,
        "iterations": args.iterations,
        "warmup": args.warmup,
        "fail_above_ms": args.fail_above_ms,
        "endpoints": results,
    }
    print(json.dumps(payload, indent=2))

    if args.output_json is not None:
        args.output_json.parent.mkdir(parents=True, exist_ok=True)
        args.output_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    exceeded = [
        ep
        for ep in ("/api/v1/hexgrid", "/api/v1/inspect")
        if results[ep]["p95_ms"] > args.fail_above_ms
    ]
    if exceeded:
        print(
            f"[FAIL] Endpoints exceeded {args.fail_above_ms:.1f} ms P95: {', '.join(exceeded)}",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
