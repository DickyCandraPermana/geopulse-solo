"""Unit and latency threshold tests for pipelines/benchmark_api_latency.py (Task 7)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from pipelines.benchmark_api_latency import benchmark_endpoints, summarize_latencies_ms


def test_summarize_latencies_ms_percentiles() -> None:
    stats = summarize_latencies_ms([10.0, 20.0, 30.0, 40.0, 50.0])
    assert stats["min_ms"] == pytest.approx(10.0)
    assert stats["p50_ms"] == pytest.approx(30.0)
    assert stats["max_ms"] == pytest.approx(50.0)
    assert stats["mean_ms"] == pytest.approx(30.0)
    assert stats["p95_ms"] >= 40.0


def test_summarize_latencies_ms_rejects_empty() -> None:
    with pytest.raises(ValueError):
        summarize_latencies_ms([])


def test_benchmark_endpoints_in_process_under_100ms() -> None:
    with TestClient(app) as client:
        grid_resp = client.get("/api/v1/hexgrid", params={"category": "coffee_shop"})
        assert grid_resp.status_code == 200
        h3_id = grid_resp.json()["cells"][0]["h3_id"]

        results = benchmark_endpoints(
            client,
            h3_id=h3_id,
            category="coffee_shop",
            iterations=10,
            warmup=2,
        )

    assert set(results.keys()) == {
        "/api/v1/hexgrid",
        "/api/v1/inspect",
        "/api/v1/counterfactual",
    }
    for ep, metrics in results.items():
        for k in ("min_ms", "p50_ms", "p95_ms", "max_ms", "mean_ms"):
            assert k in metrics, f"Missing {k} for {ep}"
            assert metrics[k] >= 0.0

    assert results["/api/v1/hexgrid"]["p95_ms"] < 100.0
    assert results["/api/v1/inspect"]["p95_ms"] < 100.0
