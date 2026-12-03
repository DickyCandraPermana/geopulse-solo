"""Automated FastAPI contract & latency tests for GeoPulse Surakarta."""

from __future__ import annotations

import time

from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)


def test_health_and_all_three_categories():
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    cats = {c["category"] for c in data["categories"]}
    assert cats == {"coffee_shop", "laundry", "minimarket"}
    for c in data["categories"]:
        assert c["n_cells"] >= 500
        assert c["n_positive"] >= 20
        assert 0.5 <= c["roc_auc"] <= 1.0


def test_hexgrid_all_categories_and_latency():
    for cat in ("coffee_shop", "laundry", "minimarket"):
        t0 = time.perf_counter()
        resp = client.get(f"/api/v1/hexgrid?category={cat}")
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["category"] == cat
        assert payload["count"] >= 500
        assert elapsed_ms < 250.0
        sample = payload["cells"][0]
        assert 0.0 <= sample["suitability_score"] <= 100.0
        assert 0.0 <= sample["cannibalization_risk"] <= 100.0


def test_inspect_and_counterfactual_reduces_risk():
    grid_resp = client.get("/api/v1/hexgrid?category=coffee_shop")
    assert grid_resp.status_code == 200
    cells = grid_resp.json()["cells"]
    highest_risk = max(cells, key=lambda c: c["cannibalization_risk"])

    insp = client.get(f"/api/v1/inspect/{highest_risk['h3_id']}?category=coffee_shop")
    assert insp.status_code == 200
    insp_data = insp.json()
    assert len(insp_data["shap_contributions"]) >= 5
    assert len(insp_data["nearby_pois"]) >= 1

    cf = client.post(
        "/api/v1/counterfactual",
        json={
            "h3_id": highest_risk["h3_id"],
            "category": "coffee_shop",
            "max_shift_meters": 1000,
        },
    )
    assert cf.status_code == 200
    cf_data = cf.json()
    assert cf_data["recommended_shift"]["h3_id"] != highest_risk["h3_id"]
    assert cf_data["shift_distance_m"] <= 1000.0
    assert cf_data["risk_reduction"] > 0.0
    assert len(cf_data["top_shap_deltas"]) == 3
