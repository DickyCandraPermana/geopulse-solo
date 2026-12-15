"""Tests for DuckDB historical snapshot persistence and SpatialService snapshot readers."""

from __future__ import annotations

import duckdb
import h3
import pandas as pd
import pytest

from backend.services.spatial import SpatialService
from pipelines import build_duckdb_store
from pipelines.build_duckdb_store import SUITABILITY_FEATURES, parse_args, write_snapshot_history_tables


def _sample_cells_df(h3_id: str, *, suit: float = 72.5, target_count: int = 2, use_viirs_2025: bool = True) -> pd.DataFrame:
    row = {
        "h3_id": h3_id,
        "category": "coffee_shop",
        "suitability_score": suit,
        "cannibalization_risk": 38.0,
        "post_entry_market_share": 62.0,
        "net_feasibility": 68.3,
        "target_count": target_count,
        "comp_count_1km_lto": 4,
        "demand_pull_2km": 1250.5,
        "non_target_pois": 18,
        "kos_dorm_count": 3,
    }
    if use_viirs_2025:
        row["viirs_ntl_2025"] = 24.5
    else:
        row["viirs_ntl"] = 24.5
    return pd.DataFrame([row])


def _sample_pois_df(lat: float, lon: float, *, include_new_competitor: bool = False) -> pd.DataFrame:
    h3_center = h3.latlng_to_cell(lat, lon, 9)
    # ~1.8 km north of center (outside 1000m radius)
    far_lat = lat + 0.016
    far_h3 = h3.latlng_to_cell(far_lat, lon, 9)

    rows = [
        {
            "poi_id": "poi-comp-1",
            "h3_id": h3_center,
            "name": "Kopi Lama",
            "basic_category": "coffee_shop",
            "taxonomy_primary": "coffee_shop",
            "category_tags": "coffee_shop",
            "demand_group": "food_drink",
            "confidence": 0.92,
            "lat": lat + 0.001,
            "lon": lon + 0.001,
            "source": "overture",
        },
        {
            "poi_id": "poi-dem-1",
            "h3_id": h3_center,
            "name": "Kampus Solo",
            "basic_category": "university",
            "taxonomy_primary": "university",
            "category_tags": "",
            "demand_group": "edu",
            "confidence": 0.95,
            "lat": lat - 0.001,
            "lon": lon - 0.001,
            "source": "osm_overpass",
        },
        {
            "poi_id": "poi-far-1",
            "h3_id": far_h3,
            "name": "Kopi Jauh",
            "basic_category": "coffee_shop",
            "taxonomy_primary": "coffee_shop",
            "category_tags": "coffee_shop",
            "demand_group": "food_drink",
            "confidence": 0.88,
            "lat": far_lat,
            "lon": lon,
            "source": "foursquare_os",
        },
    ]
    if include_new_competitor:
        rows.append(
            {
                "poi_id": "poi-comp-2",
                "h3_id": h3_center,
                "name": "Kopi Baru",
                "basic_category": "coffee_shop",
                "taxonomy_primary": "coffee_shop",
                "category_tags": "coffee_shop,laundry",
                "demand_group": "food_drink",
                "confidence": 0.9,
                "lat": lat + 0.0005,
                "lon": lon,
                "source": "osm_overpass",
            }
        )
    return pd.DataFrame(rows)


def test_append_snapshot_preserves_previous_snapshots(tmp_path):
    db_path = tmp_path / "snap.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    con = duckdb.connect(str(db_path))
    try:
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-11-18",
            snapshot_date="2026-11-18",
            cells_df=_sample_cells_df(h3_id, suit=70.0, target_count=1, use_viirs_2025=True),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
            overture_release="2026-11-18.0",
            fsq_release="2026-11-17",
            osm_cutoff_date="2026-11-18",
        )
        # Also verify `id` column alias + `viirs_ntl` column alias work
        pois_with_id = _sample_pois_df(lat, lon, include_new_competitor=True).rename(columns={"poi_id": "id"})
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=_sample_cells_df(h3_id, suit=75.0, target_count=2, use_viirs_2025=False),
            pois_df=pois_with_id,
            overture_release="2026-12-15.0",
            fsq_release="2026-12-10",
            osm_cutoff_date="2026-12-15",
        )

        snaps = [r[0] for r in con.execute("SELECT snapshot_id FROM snapshots ORDER BY snapshot_date").fetchall()]
        assert snaps == ["2026-11-18", "2026-12-15"]
        cell_snap_count = con.execute("SELECT COUNT(DISTINCT snapshot_id) FROM cell_snapshots").fetchone()[0]
        poi_snap_count = con.execute("SELECT COUNT(DISTINCT snapshot_id) FROM poi_snapshots").fetchone()[0]
        assert cell_snap_count == 2
        assert poi_snap_count == 2
        assert con.execute("SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2026-11-18'").fetchone()[0] == 3
        assert con.execute("SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2026-12-15'").fetchone()[0] == 4
    finally:
        con.close()


def test_append_snapshot_idempotent_overwrite_same_id(tmp_path):
    db_path = tmp_path / "snap_idempotent.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    con = duckdb.connect(str(db_path))
    try:
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-11-18",
            snapshot_date="2026-11-18",
            cells_df=_sample_cells_df(h3_id, suit=65.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
        )
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=_sample_cells_df(h3_id, suit=71.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
        )
        # Re-run 2026-12-15 with updated suitability and extra POI
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=_sample_cells_df(h3_id, suit=81.5, target_count=2),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=True),
        )

        total_snaps = con.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0]
        assert total_snaps == 2

        nov_suit = con.execute(
            "SELECT suitability_score, target_count FROM cell_snapshots WHERE snapshot_id = '2026-11-18' AND h3_id = ?",
            [h3_id],
        ).fetchone()
        dec_suit = con.execute(
            "SELECT suitability_score, target_count FROM cell_snapshots WHERE snapshot_id = '2026-12-15' AND h3_id = ?",
            [h3_id],
        ).fetchone()
        assert nov_suit == (65.0, 1)
        assert dec_suit == (81.5, 2)
        assert con.execute("SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2026-12-15'").fetchone()[0] == 4
    finally:
        con.close()


def test_spatial_service_snapshot_readers(tmp_path):
    db_path = tmp_path / "spatial_snap.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    con = duckdb.connect(str(db_path))
    write_snapshot_history_tables(
        con,
        snapshot_id="2026-11-18",
        snapshot_date="2026-11-18",
        cells_df=_sample_cells_df(h3_id, suit=68.0, target_count=1),
        pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
        overture_release="2026-11-18.0",
    )
    write_snapshot_history_tables(
        con,
        snapshot_id="2026-12-15",
        snapshot_date="2026-12-15",
        cells_df=_sample_cells_df(h3_id, suit=77.0, target_count=2),
        pois_df=_sample_pois_df(lat, lon, include_new_competitor=True),
        overture_release="2026-12-15.0",
    )
    con.close()

    svc = SpatialService(db_path)
    try:
        snaps = svc.list_snapshots()
        assert [s["snapshot_id"] for s in snaps] == ["2026-11-18", "2026-12-15"]
        assert snaps[0]["overture_release"] == "2026-11-18.0"
        assert svc.get_latest_snapshot_id() == "2026-12-15"

        pois_nov = svc.get_snapshot_pois("2026-11-18", "coffee_shop", lat, lon, radius_m=1000.0)
        pois_dec = svc.get_snapshot_pois("2026-12-15", "coffee_shop", lat, lon, radius_m=1000.0)
        assert {p["poi_id"] for p in pois_nov} == {"poi-comp-1", "poi-dem-1"}
        assert {p["poi_id"] for p in pois_dec} == {"poi-comp-1", "poi-comp-2", "poi-dem-1"}

        by_id = {p["poi_id"]: p for p in pois_dec}
        assert by_id["poi-comp-1"]["role"] == "COMPETITOR"
        assert by_id["poi-comp-2"]["role"] == "COMPETITOR"
        assert by_id["poi-dem-1"]["role"] == "DEMAND"
        assert by_id["poi-dem-1"]["sub_category"] == "university"
        assert by_id["poi-comp-1"]["distance_m"] <= 1000.0

        cell_nov = svc.get_snapshot_cell_metrics("2026-11-18", h3_id, "coffee_shop")
        cell_dec = svc.get_snapshot_cell_metrics("2026-12-15", h3_id, "coffee_shop")
        assert cell_nov is not None and cell_nov["suitability_score"] == 68.0
        assert cell_dec is not None and cell_dec["suitability_score"] == 77.0
        assert cell_dec["viirs_ntl"] == 24.5
        assert svc.get_snapshot_cell_metrics("2026-12-15", "nonexistent_h3", "coffee_shop") is None

        # Unknown snapshot_id on snapshot-table DB returns [] / None
        assert svc.get_snapshot_pois("2099-01-01", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc.get_snapshot_cell_metrics("2099-01-01", h3_id, "coffee_shop") is None

        # Multi-category category_tags="coffee_shop,laundry" toggles COMPETITOR vs DEMAND by query category
        pois_laundry = svc.get_snapshot_pois("2026-12-15", "laundry", lat, lon, radius_m=1000.0)
        laundry_roles = {p["poi_id"]: p["role"] for p in pois_laundry}
        assert laundry_roles == {
            "poi-comp-1": "DEMAND",
            "poi-comp-2": "COMPETITOR",
            "poi-dem-1": "DEMAND",
        }
        pois_mini = svc.get_snapshot_pois("2026-12-15", "minimarket", lat, lon, radius_m=1000.0)
        assert {p["poi_id"]: p["role"] for p in pois_mini} == {
            "poi-comp-1": "DEMAND",
            "poi-comp-2": "DEMAND",
            "poi-dem-1": "DEMAND",
        }
    finally:
        svc.close()


def test_spatial_service_v1_fallback_without_snapshot_tables(tmp_path):
    db_path = tmp_path / "v1_only.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    con = duckdb.connect(str(db_path))
    con.execute(
        """
        CREATE TABLE model_metrics (
            category VARCHAR, overture_release VARCHAR, updated_at VARCHAR
        )
        """
    )
    con.execute(
        "INSERT INTO model_metrics VALUES ('coffee_shop', '2026-11-18.0', '2026-12-13T12:45:32+00:00')"
    )
    con.execute(
        """
        CREATE TABLE h3_cells (
            h3_id VARCHAR, viirs_ntl_2025 DOUBLE
        )
        """
    )
    con.execute("INSERT INTO h3_cells VALUES (?, 19.2)", [h3_id])
    con.execute(
        """
        CREATE TABLE cell_predictions (
            h3_id VARCHAR, category VARCHAR, suitability_score DOUBLE,
            cannibalization_risk DOUBLE, post_entry_market_share DOUBLE,
            net_feasibility DOUBLE, target_count INTEGER,
            comp_count_1km_lto INTEGER, demand_pull_2km DOUBLE,
            non_target_pois INTEGER, kos_dorm_count INTEGER
        )
        """
    )
    con.execute(
        "INSERT INTO cell_predictions VALUES (?, 'coffee_shop', 74.2, 31.0, 69.0, 72.1, 2, 3, 980.0, 14, 2)",
        [h3_id],
    )
    con.execute(
        """
        CREATE TABLE poi_entities (
            poi_id VARCHAR, h3_id VARCHAR, name VARCHAR, basic_category VARCHAR,
            taxonomy_primary VARCHAR, category_tags VARCHAR, demand_group VARCHAR,
            confidence DOUBLE, lat DOUBLE, lon DOUBLE, source VARCHAR
        )
        """
    )
    con.execute(
        """
        INSERT INTO poi_entities VALUES
            ('v1-comp', ?, 'Kopi V1', 'coffee_shop', 'coffee_shop', 'coffee_shop', 'food_drink', 0.9, ?, ?, 'overture'),
            ('v1-dem', ?, 'Pasar V1', 'market', 'market', '', 'retail', 0.85, ?, ?, 'osm_overpass')
        """,
        [h3_id, lat + 0.0008, lon, h3_id, lat - 0.0008, lon],
    )
    con.close()

    svc = SpatialService(db_path)
    try:
        snaps = svc.list_snapshots()
        assert len(snaps) == 1
        assert snaps[0]["snapshot_id"] == "2026-12-13"
        assert snaps[0]["overture_release"] == "2026-11-18.0"
        assert svc.get_latest_snapshot_id() == "2026-12-13"

        pois = svc.get_snapshot_pois("2026-12-13", "coffee_shop", lat, lon, radius_m=1000.0)
        assert {p["poi_id"] for p in pois} == {"v1-comp", "v1-dem"}
        roles = {p["poi_id"]: p["role"] for p in pois}
        assert roles == {"v1-comp": "COMPETITOR", "v1-dem": "DEMAND"}

        metrics = svc.get_snapshot_cell_metrics("2026-12-13", h3_id, "coffee_shop")
        assert metrics is not None
        assert metrics["suitability_score"] == 74.2
        assert metrics["viirs_ntl"] == 19.2

        # Unknown snapshot_id on v1-fallback DB (no snapshot tables) must NOT leak v1 data
        assert svc.get_snapshot_pois("2099-01-01", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc.get_snapshot_cell_metrics("2099-01-01", h3_id, "coffee_shop") is None
    finally:
        svc.close()

    # Also verify unknown snapshot_id returns [] / None when snapshot tables exist but snapshots is empty
    con2 = duckdb.connect(str(db_path))
    try:
        con2.execute("CREATE TABLE snapshots (snapshot_id VARCHAR, snapshot_date VARCHAR, overture_release VARCHAR, fsq_release VARCHAR, osm_cutoff_date VARCHAR, created_at VARCHAR)")
        con2.execute("CREATE TABLE poi_snapshots (snapshot_id VARCHAR, poi_id VARCHAR, h3_id VARCHAR, name VARCHAR, basic_category VARCHAR, taxonomy_primary VARCHAR, category_tags VARCHAR, demand_group VARCHAR, confidence DOUBLE, lat DOUBLE, lon DOUBLE, source VARCHAR)")
        con2.execute("CREATE TABLE cell_snapshots (snapshot_id VARCHAR, h3_id VARCHAR, category VARCHAR, suitability_score DOUBLE, cannibalization_risk DOUBLE, post_entry_market_share DOUBLE, net_feasibility DOUBLE, target_count INTEGER, comp_count_1km_lto INTEGER, demand_pull_2km DOUBLE, non_target_pois INTEGER, kos_dorm_count INTEGER, viirs_ntl DOUBLE)")
    finally:
        con2.close()

    svc2 = SpatialService(db_path)
    try:
        assert svc2.get_latest_snapshot_id() == "2026-12-13"
        assert svc2.get_snapshot_pois("2026-12-13", "coffee_shop", lat, lon, radius_m=1000.0)
        assert svc2.get_snapshot_cell_metrics("2026-12-13", h3_id, "coffee_shop") is not None
        assert svc2.get_snapshot_pois("2099-01-01", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc2.get_snapshot_cell_metrics("2099-01-01", h3_id, "coffee_shop") is None
    finally:
        svc2.close()


def test_parse_args_and_append_snapshot_cli_mode(tmp_path, monkeypatch):
    default_args = parse_args([])
    assert default_args.append_snapshot is False
    assert default_args.snapshot_id is None

    append_args = parse_args(["--append-snapshot", "--snapshot-id", "2026-12-15"])
    assert append_args.append_snapshot is True
    assert append_args.snapshot_id == "2026-12-15"

    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)
    raw_dir = tmp_path / "raw"
    proc_dir = tmp_path / "processed"
    raw_dir.mkdir(parents=True, exist_ok=True)
    db_path = proc_dir / "geopulse_solo.duckdb"

    monkeypatch.setattr(build_duckdb_store, "RAW_DIR", raw_dir)
    monkeypatch.setattr(build_duckdb_store, "PROCESSED_DIR", proc_dir)
    monkeypatch.setattr(build_duckdb_store, "DB_PATH", db_path)

    state = {"suit": 61.0, "poi_count": 1}

    def fake_fetch():
        boundary_fc = {
            "type": "FeatureCollection",
            "features": [{"type": "Feature", "properties": {"name": "Kota Surakarta", "area_km2": 46.5}, "geometry": None}],
        }
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), boundary_fc

    def fake_base_cells(_p, _r, _b, _bnd):
        cell_row = {
            "h3_id": h3_id,
            "is_core": True,
            "zone_name": "Koridor Slamet Riyadi",
            "kelurahan_name": "SRIWEJARI",
            "kecamatan_name": "LAWEYAN",
            "commercial_zone_tier": "Zona A",
            "commercial_zone_source": "perwali_direct",
            "perwali_nsr_jt": 4.4,
            "rdtr_comm_share": 0.5,
            "rdtr_res_share": 0.3,
            "dist_ppk_km": 0.4,
            "bst_stops_500m": 3,
            "lat": lat,
            "lon": lon,
            "est_population": 1200,
            "wp_pop_2025": 1150.0,
            "wp_youth_15_34": 420.0,
            "wp_youth_share": 0.36,
            "viirs_ntl_2025": 21.0,
            "kos_dorm_count": 2,
            "dist_campus_km": 1.2,
            "road_segments": 15,
            "major_roads": 4,
            "residential_roads": 9,
            "restricted_road_ratio": 0.1,
            "building_count": 40,
            "building_area_m2": 3200.0,
            "res_buildings": 25,
            "comm_buildings": 15,
            "building_coverage": 0.25,
            "total_pois": 10,
        }
        pois = [
            {
                "id": "poi-1",
                "h3_id": h3_id,
                "name": "Kopi Satu",
                "basic_category": "coffee_shop",
                "taxonomy_primary": "coffee_shop",
                "category_tags": "coffee_shop",
                "demand_group": "food_drink",
                "confidence": 0.9,
                "lat": lat,
                "lon": lon,
                "source": "overture",
                "address": "",
                "phone": "",
                "website": "",
                "social": "",
                "updated_at": "2026-11-18",
            }
        ]
        if state["poi_count"] > 1:
            pois.append(
                {
                    **pois[0],
                    "id": "poi-2",
                    "name": "Kopi Dua",
                    "source": "osm_overpass",
                }
            )
        return pd.DataFrame([cell_row]), pd.DataFrame(pois)

    def fake_compute_preds(_cells, cat):
        row = {
            "h3_id": h3_id,
            "category": cat,
            "target_count": state["poi_count"],
            "suitability_score": state["suit"],
            "cannibalization_risk": 30.0,
            "post_entry_market_share": 70.0,
            "captured_demand_post_entry": 100.0,
            "net_feasibility": 64.0,
            "huff_comp_index_lto": 1.2,
            "comp_count_1km_lto": 2,
            "supply_demand_ratio": 0.05,
            "shap_base_value": 0.0,
            "shap_json": "{}",
            "viirs_ntl_2025": 21.0,
        }
        for feat in SUITABILITY_FEATURES:
            row.setdefault(feat, 1.0)
        met = {
            "category": cat,
            "champion_model": "XGBoost",
            "roc_auc": 0.8,
            "pr_auc": 0.6,
            "ndcg_at_10": 0.7,
            "morans_i": 0.01,
            "morans_p_value": 0.4,
            "n_cells": 1,
            "n_positive": 1,
            "overture_release": "2026-11-18.0",
            "updated_at": "2026-11-18T00:00:00+00:00",
        }
        bm = {
            "category": cat,
            "model_name": "XGBoost",
            "feature_set": "full",
            "roc_auc": 0.8,
            "pr_auc": 0.6,
            "ndcg_at_10": 0.7,
            "brier_score": 0.15,
            "morans_i": 0.01,
        }
        return pd.DataFrame([row]), met, [bm]

    monkeypatch.setattr(build_duckdb_store, "fetch_or_load_raw", fake_fetch)
    monkeypatch.setattr(build_duckdb_store, "build_base_cells", fake_base_cells)
    monkeypatch.setattr(build_duckdb_store, "compute_category_predictions", fake_compute_preds)

    # Fresh build starts with 1 snapshot
    build_duckdb_store.main(["--snapshot-id", "2026-11-18"])

    # Append second snapshot preserves first and updates active v1 tables
    state["suit"] = 78.0
    state["poi_count"] = 2
    build_duckdb_store.main(["--append-snapshot", "--snapshot-id", "2026-12-15"])

    svc = SpatialService(db_path)
    try:
        snaps = svc.list_snapshots()
        assert [s["snapshot_id"] for s in snaps] == ["2026-11-18", "2026-12-15"]
        assert svc.get_snapshot_cell_metrics("2026-11-18", h3_id, "coffee_shop")["suitability_score"] == 61.0
        assert svc.get_snapshot_cell_metrics("2026-12-15", h3_id, "coffee_shop")["suitability_score"] == 78.0
        assert len(svc.get_snapshot_pois("2026-11-18", "coffee_shop", lat, lon)) == 1
        assert len(svc.get_snapshot_pois("2026-12-15", "coffee_shop", lat, lon)) == 2
    finally:
        svc.close()

    with duckdb.connect(str(db_path), read_only=True) as con:
        active_suit = con.execute(
            "SELECT suitability_score FROM cell_predictions WHERE h3_id = ? AND category = 'coffee_shop'",
            [h3_id],
        ).fetchone()[0]
        assert active_suit == 78.0


def test_write_snapshot_history_tables_rolls_back_on_midflight_error(tmp_path):
    db_path = tmp_path / "snap_rollback.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    class FailingPoiInsertProxy:
        def __init__(self, real_con):
            self._con = real_con

        def execute(self, query, *args, **kwargs):
            if "INSERT INTO poi_snapshots" in query:
                raise RuntimeError("simulated mid-flight I/O error")
            return self._con.execute(query, *args, **kwargs)

        def __getattr__(self, name):
            return getattr(self._con, name)

    con = duckdb.connect(str(db_path))
    try:
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-11-18",
            snapshot_date="2026-11-18",
            cells_df=_sample_cells_df(h3_id, suit=65.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
            overture_release="2026-11-18.0",
        )
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=_sample_cells_df(h3_id, suit=72.0, target_count=2),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=True),
            overture_release="2026-12-15.0",
        )

        # Re-run 2026-12-15 with modified values, failing mid-flight during poi_snapshots insert
        with pytest.raises(RuntimeError, match="simulated mid-flight I/O error"):
            write_snapshot_history_tables(
                FailingPoiInsertProxy(con),
                snapshot_id="2026-12-15",
                snapshot_date="2026-12-15",
                cells_df=_sample_cells_df(h3_id, suit=99.0, target_count=9),
                pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
                overture_release="2026-12-15-broken",
            )

        # Prior 2026-12-15 snapshot and 2026-11-18 snapshot must both remain completely intact
        snap_rows = con.execute(
            "SELECT snapshot_id, overture_release FROM snapshots ORDER BY snapshot_id"
        ).fetchall()
        assert snap_rows == [
            ("2026-11-18", "2026-11-18.0"),
            ("2026-12-15", "2026-12-15.0"),
        ]
        dec_cell = con.execute(
            "SELECT suitability_score, target_count FROM cell_snapshots WHERE snapshot_id = '2026-12-15' AND h3_id = ?",
            [h3_id],
        ).fetchone()
        assert dec_cell == (72.0, 2)
        dec_poi_count = con.execute(
            "SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2026-12-15'"
        ).fetchone()[0]
        assert dec_poi_count == 4
    finally:
        con.close()


def test_write_snapshot_history_tables_deduplicates_primary_keys(tmp_path):
    db_path = tmp_path / "snap_dedup.duckdb"
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    cells_dup = pd.concat(
        [
            _sample_cells_df(h3_id, suit=70.0, target_count=1),
            _sample_cells_df(h3_id, suit=75.0, target_count=2),
        ],
        ignore_index=True,
    )
    pois_base = _sample_pois_df(lat, lon, include_new_competitor=False)
    pois_dup = pd.concat([pois_base, pois_base.iloc[[0]]], ignore_index=True)

    con = duckdb.connect(str(db_path))
    try:
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=cells_dup,
            pois_df=pois_dup,
        )
        assert con.execute("SELECT COUNT(*) FROM cell_snapshots WHERE snapshot_id = '2026-12-15'").fetchone()[0] == 1
        assert con.execute("SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2026-12-15'").fetchone()[0] == 3
    finally:
        con.close()


def test_spatial_service_excludes_osm_only_partial_from_radar_and_falls_back_to_v1(tmp_path):
    lat, lon = -7.5675, 110.8180
    h3_id = h3.latlng_to_cell(lat, lon, 9)

    # Case A: Mixed full + osm_only_partial snapshots (even if partial has a later date)
    mixed_db = tmp_path / "mixed_completeness.duckdb"
    con = duckdb.connect(str(mixed_db))
    try:
        write_snapshot_history_tables(
            con,
            snapshot_id="2024-01-01",
            snapshot_date="2024-01-01",
            cells_df=_sample_cells_df(h3_id, suit=0.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
            overture_release="",
            fsq_release="",
            osm_cutoff_date="2024-01-01",
        )
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-11-18",
            snapshot_date="2026-11-18",
            cells_df=_sample_cells_df(h3_id, suit=76.0, target_count=2),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=True),
            overture_release="2026-11-18.0",
        )
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-31",
            snapshot_date="2026-12-31",
            cells_df=_sample_cells_df(h3_id, suit=0.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
            overture_release="",
            fsq_release="",
            osm_cutoff_date="2026-12-31",
        )
        con.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_completeness VARCHAR")
        con.execute(
            "UPDATE snapshots SET source_completeness = 'osm_only_partial' WHERE snapshot_id IN ('2024-01-01', '2026-12-31')"
        )
        con.execute(
            "UPDATE snapshots SET source_completeness = 'full' WHERE snapshot_id = '2026-11-18'"
        )
    finally:
        con.close()

    svc = SpatialService(mixed_db)
    try:
        snaps = svc.list_snapshots()
        assert [s["snapshot_id"] for s in snaps] == ["2026-11-18"]
        assert svc.get_latest_snapshot_id() == "2026-11-18"
        assert svc.get_snapshot_pois("2024-01-01", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc.get_snapshot_pois("2026-12-31", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc.get_snapshot_cell_metrics("2024-01-01", h3_id, "coffee_shop") is None
        assert svc.get_snapshot_cell_metrics("2026-11-18", h3_id, "coffee_shop") is not None
        assert len(svc.get_snapshot_pois("2026-11-18", "coffee_shop", lat, lon, radius_m=1000.0)) == 3
    finally:
        svc.close()

    # Case B: Only osm_only_partial snapshots + v1 tables -> Radar falls back cleanly to v1
    partial_only_db = tmp_path / "partial_only_v1.duckdb"
    con2 = duckdb.connect(str(partial_only_db))
    try:
        con2.execute("CREATE TABLE model_metrics (category VARCHAR, overture_release VARCHAR, updated_at VARCHAR)")
        con2.execute("INSERT INTO model_metrics VALUES ('coffee_shop', '2026-11-18.0', '2026-12-13T12:45:32+00:00')")
        con2.execute("CREATE TABLE h3_cells (h3_id VARCHAR, viirs_ntl_2025 DOUBLE)")
        con2.execute("INSERT INTO h3_cells VALUES (?, 20.0)", [h3_id])
        con2.execute(
            """
            CREATE TABLE cell_predictions (
                h3_id VARCHAR, category VARCHAR, suitability_score DOUBLE,
                cannibalization_risk DOUBLE, post_entry_market_share DOUBLE,
                net_feasibility DOUBLE, target_count INTEGER,
                comp_count_1km_lto INTEGER, demand_pull_2km DOUBLE,
                non_target_pois INTEGER, kos_dorm_count INTEGER
            )
            """
        )
        con2.execute(
            "INSERT INTO cell_predictions VALUES (?, 'coffee_shop', 78.0, 29.0, 71.0, 75.0, 2, 3, 990.0, 12, 2)",
            [h3_id],
        )
        con2.execute(
            """
            CREATE TABLE poi_entities (
                poi_id VARCHAR, h3_id VARCHAR, name VARCHAR, basic_category VARCHAR,
                taxonomy_primary VARCHAR, category_tags VARCHAR, demand_group VARCHAR,
                confidence DOUBLE, lat DOUBLE, lon DOUBLE, source VARCHAR
            )
            """
        )
        con2.execute(
            "INSERT INTO poi_entities VALUES ('v1-poi', ?, 'Kopi V1', 'coffee_shop', 'coffee_shop', 'coffee_shop', 'food_drink', 0.9, ?, ?, 'overture')",
            [h3_id, lat + 0.0005, lon],
        )
        write_snapshot_history_tables(
            con2,
            snapshot_id="2024-01-01",
            snapshot_date="2024-01-01",
            cells_df=_sample_cells_df(h3_id, suit=0.0, target_count=1),
            pois_df=_sample_pois_df(lat, lon, include_new_competitor=False),
            overture_release="",
            fsq_release="",
            osm_cutoff_date="2024-01-01",
        )
        con2.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_completeness VARCHAR")
        con2.execute("UPDATE snapshots SET source_completeness = 'osm_only_partial'")
    finally:
        con2.close()

    svc2 = SpatialService(partial_only_db)
    try:
        snaps2 = svc2.list_snapshots()
        assert [s["snapshot_id"] for s in snaps2] == ["2026-12-13"]
        assert svc2.get_latest_snapshot_id() == "2026-12-13"
        v1_pois = svc2.get_snapshot_pois("2026-12-13", "coffee_shop", lat, lon, radius_m=1000.0)
        assert [p["poi_id"] for p in v1_pois] == ["v1-poi"]
        v1_metrics = svc2.get_snapshot_cell_metrics("2026-12-13", h3_id, "coffee_shop")
        assert v1_metrics is not None and v1_metrics["suitability_score"] == 78.0
        assert svc2.get_snapshot_pois("2024-01-01", "coffee_shop", lat, lon, radius_m=1000.0) == []
        assert svc2.get_snapshot_cell_metrics("2024-01-01", h3_id, "coffee_shop") is None
    finally:
        svc2.close()
