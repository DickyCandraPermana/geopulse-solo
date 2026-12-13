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
        assert 350 <= c["n_cells"] <= 520
        assert c["n_positive"] >= 20
        assert 0.5 <= c["roc_auc"] <= 1.0
        assert 0.0 <= c["morans_p_value"] <= 1.0


def test_hexgrid_all_categories_latency_and_exact_risk_partition():
    for cat in ("coffee_shop", "laundry", "minimarket"):
        t0 = time.perf_counter()
        resp = client.get(f"/api/v1/hexgrid?category={cat}")
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["category"] == cat
        assert 350 <= payload["count"] <= 520
        assert elapsed_ms < 250.0
        sample = payload["cells"][0]
        assert 0.0 <= sample["suitability_score"] <= 100.0
        assert 0.0 <= sample["cannibalization_risk"] <= 100.0
        assert 0.0 <= sample["post_entry_market_share"] <= 100.0
        assert 0.0 <= sample["road_access_score"] <= 100.0
        assert "major_roads" in sample
        assert "bst_stops_500m" in sample
        road_scores = [c["road_access_score"] for c in payload["cells"]]
        assert max(road_scores) - min(road_scores) >= 40.0

        low = client.get(f"/api/v1/hexgrid?category={cat}&risk_filter=low").json()["count"]
        mod = client.get(f"/api/v1/hexgrid?category={cat}&risk_filter=moderate").json()["count"]
        high = client.get(f"/api/v1/hexgrid?category={cat}&risk_filter=high").json()["count"]
        assert low + mod + high == payload["count"]


def test_inspect_has_nonzero_spatial_lags_and_buildings():
    grid_resp = client.get("/api/v1/hexgrid?category=coffee_shop")
    assert grid_resp.status_code == 200
    cells = grid_resp.json()["cells"]
    target = max(cells, key=lambda c: c["total_pois"])

    insp = client.get(f"/api/v1/inspect/{target['h3_id']}?category=coffee_shop")
    assert insp.status_code == 200
    data = insp.json()
    assert data["building_count"] > 0
    assert 0.0 < data["building_coverage"] <= 1.0
    assert data["commercial_zone_tier"] in {"Zona A", "Zona B", "Zona C", "Zona D"}
    assert 1.0 <= data["perwali_nsr_jt"] <= 5.0
    assert 0.0 <= data["rdtr_comm_share"] <= 1.0
    assert data["bst_stops_500m"] >= 0
    assert data["wp_pop_2025"] > 0
    assert data["wp_youth_15_34"] > 0
    assert 0.0 < data["wp_youth_share"] < 1.0
    assert data["viirs_ntl_2025"] > 0

    # Regression lock: spatial lag features in SHAP must carry real non-zero values
    by_feat = {s["feature"]: s["value"] for s in data["shap_contributions"]}
    lag_vals = [val for feat, val in by_feat.items() if feat.startswith("lag")]
    if lag_vals:
        assert any(v > 0.0 for v in lag_vals)

    assert len(data["nearby_pois"]) > 0
    for poi in data["nearby_pois"]:
        assert poi["source"] in {"overture", "foursquare_os", "osm_overpass", "pemkot_wfs"}
        for key in ("address", "phone", "website", "social", "updated_at"):
            assert key in poi


def test_counterfactual_reduces_risk_and_improves_market_share():
    grid_resp = client.get("/api/v1/hexgrid?category=coffee_shop")
    cells = grid_resp.json()["cells"]
    highest_risk = max(cells, key=lambda c: c["cannibalization_risk"])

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
    assert cf_data["market_share_gain"] > 0.0
    assert len(cf_data["top_shap_deltas"]) == 3


def test_counterfactual_optimal_low_risk_cell_stops_loop():
    grid_resp = client.get("/api/v1/hexgrid?category=coffee_shop&risk_filter=low")
    assert grid_resp.status_code == 200
    low_cells = grid_resp.json()["cells"]
    assert len(low_cells) > 0
    best_low = max(low_cells, key=lambda c: c["net_feasibility"])

    cf = client.post(
        "/api/v1/counterfactual",
        json={
            "h3_id": best_low["h3_id"],
            "category": "coffee_shop",
            "max_shift_meters": 1000,
        },
    )
    assert cf.status_code == 200
    assert cf.json()["is_already_optimal"] is True


def test_benchmarks_boundary_and_404_contracts():
    bm = client.get("/api/v1/benchmarks?category=laundry")
    assert bm.status_code == 200
    assert len(bm.json()) == 7

    bnd = client.get("/api/v1/boundary")
    assert bnd.status_code == 200
    bnd_data = bnd.json()
    assert "surakarta" in bnd_data["name"].lower()
    assert bnd_data["geojson"]["type"] == "FeatureCollection"

    roads = client.get("/api/v1/roads?tier=major")
    assert roads.status_code == 200
    roads_data = roads.json()
    assert roads_data["count"] >= 250
    assert roads_data["geojson"]["type"] == "FeatureCollection"
    first_road = roads_data["geojson"]["features"][0]
    assert first_road["geometry"]["type"] == "LineString"
    for key in ("name", "road_class", "tier"):
        assert key in first_road["properties"]

    assert client.get("/api/v1/inspect/invalid_h3_cell?category=coffee_shop").status_code == 404
    assert (
        client.post(
            "/api/v1/counterfactual",
            json={"h3_id": "invalid_h3_cell", "category": "coffee_shop", "max_shift_meters": 1000},
        ).status_code
        == 404
    )


def test_search_zones_and_pois():
    default_zones = client.get("/api/v1/search")
    assert default_zones.status_code == 200
    zones = default_zones.json()
    assert len(zones) >= 5
    assert all(z["kind"] == "zone" for z in zones)

    q_resp = client.get("/api/v1/search?q=slamet")
    assert q_resp.status_code == 200
    hits = q_resp.json()
    assert len(hits) >= 1
    first = hits[0]
    insp = client.get(f"/api/v1/inspect/{first['h3_id']}?category=coffee_shop")
    assert insp.status_code == 200
