"""Automated FastAPI contract tests for the honest cell forecast endpoint."""

from __future__ import annotations

import math

import duckdb
from fastapi.testclient import TestClient
import pandas as pd

import backend.main as main_module
from backend.services.spatial import SpatialService
from pipelines.train_eval_forecast import train_and_write_forecasts
from tests.test_forecast_model import _surakarta_h3_ring, make_synthetic_panel


def _build_temp_forecast_db(
    db_path,
    *,
    n_periods: int = 10,
    trend_slope: float = 0.5,
    categories: tuple[str, ...] = ("coffee_shop",),
) -> list[str]:
    h3_ids = _surakarta_h3_ring(40)
    frames = [
        make_synthetic_panel(
            n_cells=40,
            n_periods=n_periods,
            trend_slope=trend_slope,
            category=cat,
            seed=42 + idx,
        )
        for idx, cat in enumerate(categories)
    ]
    panel_all = pd.concat(frames, ignore_index=True)

    h3_cells_df = (
        panel_all[
            [
                "h3_id",
                "rdtr_comm_share",
                "rdtr_res_share",
                "perwali_nsr_jt",
                "major_roads",
                "residential_roads",
                "restricted_road_ratio",
                "dist_campus_km",
                "est_population",
                "bst_stops_500m",
            ]
        ]
        .drop_duplicates(subset=["h3_id"])
        .reset_index(drop=True)
    )
    snapshots_df = (
        panel_all[["snapshot_id", "snapshot_date"]]
        .drop_duplicates()
        .assign(overture_release="", fsq_release="", osm_cutoff_date=lambda d: d["snapshot_date"])
        .reset_index(drop=True)
    )
    cell_snapshots_df = panel_all[
        [
            "snapshot_id",
            "h3_id",
            "category",
            "post_entry_market_share",
            "target_count",
            "comp_count_1km_lto",
            "demand_pull_2km",
            "non_target_pois",
            "kos_dorm_count",
            "viirs_ntl",
        ]
    ].copy()
    cell_snapshots_df["suitability_score"] = 60.0
    cell_snapshots_df["cannibalization_risk"] = 100.0 - cell_snapshots_df["post_entry_market_share"]
    cell_snapshots_df["net_feasibility"] = 55.0

    latest_snap = sorted(snapshots_df["snapshot_id"].unique())[-1]
    latest_rows = cell_snapshots_df[cell_snapshots_df["snapshot_id"] == latest_snap]
    v1_preds_df = latest_rows[
        [
            "h3_id",
            "category",
            "target_count",
            "post_entry_market_share",
            "suitability_score",
            "net_feasibility",
        ]
    ].reset_index(drop=True)

    with duckdb.connect(str(db_path)) as con:
        con.register("hc_df", h3_cells_df)
        con.register("snaps_df", snapshots_df)
        con.register("cs_df", cell_snapshots_df)
        con.register("v1_df", v1_preds_df)
        con.execute("CREATE TABLE h3_cells AS SELECT * FROM hc_df")
        con.execute("CREATE TABLE snapshots AS SELECT * FROM snaps_df")
        con.execute("CREATE TABLE cell_snapshots AS SELECT * FROM cs_df")
        con.execute("CREATE TABLE cell_predictions AS SELECT * FROM v1_df")
    return h3_ids


def test_forecast_endpoint_returns_honest_unavailable_when_not_validated():
    with TestClient(main_module.app) as client:
        h3_id = client.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
        resp = client.get(f"/api/v1/forecast/{h3_id}?category=coffee_shop")
        assert resp.status_code == 200
        body = resp.json()
        assert body["h3_id"] == h3_id
        assert body["category"] == "coffee_shop"
        assert isinstance(body["forecast_available"], bool)
        assert body["forecast_available"] is False
        assert body["horizons"] == []
        assert body["validation"] is None
        assert len(body["reason"]) > 0
        assert "—" not in body["reason"]
        assert len(body["history"]) >= 1
        first_hist = body["history"][0]
        for key in (
            "snapshot_id",
            "snapshot_date",
            "target_count",
            "post_entry_market_share",
            "suitability_score",
            "net_feasibility",
        ):
            assert key in first_hist


def test_forecast_endpoint_returns_validated_horizons_from_trained_duckdb(tmp_path, monkeypatch):
    tmp_db = tmp_path / "validated_forecast.duckdb"
    h3_ids = _build_temp_forecast_db(tmp_db, n_periods=10, trend_slope=0.5, categories=("coffee_shop",))
    summary = train_and_write_forecasts(tmp_db, min_periods=6, max_smape=20.0)
    assert summary["rows_written"] > 0

    tmp_service = SpatialService(tmp_db)
    monkeypatch.setattr(main_module, "service", tmp_service)
    try:
        with TestClient(main_module.app) as client:
            resp = client.get(f"/api/v1/forecast/{h3_ids[0]}?category=coffee_shop")
            assert resp.status_code == 200
            body = resp.json()
            assert body["h3_id"] == h3_ids[0]
            assert body["category"] == "coffee_shop"
            assert body["forecast_available"] is True
            assert "—" not in body["reason"]

            assert len(body["history"]) == 10
            dates = [pt["snapshot_date"] for pt in body["history"]]
            assert dates == sorted(dates)

            horizons = body["horizons"]
            assert [h["horizon_months"] for h in horizons] == [3, 6, 12]
            for h in horizons:
                assert 0.0 <= h["target_count_p10"] <= h["target_count_p50"] <= h["target_count_p90"]
                assert 0.0 <= h["share_p10"] <= h["share_p50"] <= h["share_p90"] <= 100.0

            val = body["validation"]
            assert val is not None
            assert val["is_validated"] is True
            assert val["n_periods"] == 10
            assert val["backtest_smape"] <= 20.0
            assert val["backtest_smape"] < val["naive_smape"]
            assert 0.0 <= val["directional_accuracy"] <= 1.0
    finally:
        tmp_service.close()


def test_forecast_endpoint_filters_mixed_and_nan_horizons_safely(tmp_path, monkeypatch):
    tmp_db = tmp_path / "mixed_forecast.duckdb"
    h3_ids = _build_temp_forecast_db(tmp_db, n_periods=2, trend_slope=0.2, categories=("coffee_shop",))
    cell_ok = h3_ids[0]
    cell_nan = h3_ids[1]

    with duckdb.connect(str(tmp_db)) as con:
        con.execute(
            """
            CREATE TABLE cell_forecasts (
                forecast_run_id VARCHAR,
                base_snapshot_id VARCHAR,
                h3_id VARCHAR,
                category VARCHAR,
                horizon_months INTEGER,
                metric_name VARCHAR,
                p10_value DOUBLE,
                p50_value DOUBLE,
                p90_value DOUBLE,
                model_name VARCHAR,
                backtest_smape DOUBLE,
                naive_smape DOUBLE,
                directional_accuracy DOUBLE,
                n_periods INTEGER,
                is_validated BOOLEAN,
                reason VARCHAR
            )
            """
        )
        rows = [
            # cell_ok: horizon=1 validated & finite, horizon=4 unvalidated with NULL/NaN
            ("fc_mix", "2024-04-01", cell_ok, "coffee_shop", 1, "target_count", 3.0, 4.0, 5.0, "HistGBR-Panel-Quantile", 8.5, 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
            ("fc_mix", "2024-04-01", cell_ok, "coffee_shop", 1, "post_entry_market_share", 22.0, 26.0, 31.0, "HistGBR-Panel-Quantile", 8.5, 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
            ("fc_mix", "2024-04-01", cell_ok, "coffee_shop", 4, "target_count", None, float("nan"), None, "HistGBR-Panel-Quantile", float("nan"), float("nan"), float("nan"), 2, False, "Data historis belum cukup."),
            ("fc_mix", "2024-04-01", cell_ok, "coffee_shop", 4, "post_entry_market_share", float("nan"), None, float("nan"), "HistGBR-Panel-Quantile", float("nan"), float("nan"), float("nan"), 2, False, "Data historis belum cukup."),
            # cell_nan: flagged is_validated=True but contains NaN quantile -> must be gated out honestly
            ("fc_mix", "2024-04-01", cell_nan, "coffee_shop", 1, "target_count", 2.0, float("nan"), 4.0, "HistGBR-Panel-Quantile", 9.0, 12.0, 0.7, 8, True, "Proyeksi tidak lengkap."),
            ("fc_mix", "2024-04-01", cell_nan, "coffee_shop", 1, "post_entry_market_share", 15.0, 20.0, 25.0, "HistGBR-Panel-Quantile", 9.0, 12.0, 0.7, 8, True, "Proyeksi tidak lengkap."),
        ]
        con.executemany(
            "INSERT INTO cell_forecasts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            rows,
        )

    tmp_service = SpatialService(tmp_db)
    monkeypatch.setattr(main_module, "service", tmp_service)
    try:
        with TestClient(main_module.app) as client:
            resp_ok = client.get(f"/api/v1/forecast/{cell_ok}?category=coffee_shop")
            assert resp_ok.status_code == 200
            body_ok = resp_ok.json()
            assert body_ok["forecast_available"] is True
            assert [h["horizon_months"] for h in body_ok["horizons"]] == [1]
            assert body_ok["horizons"][0]["target_count_p50"] == 4.0
            assert body_ok["horizons"][0]["share_p50"] == 26.0
            assert body_ok["validation"]["is_validated"] is True

            resp_nan = client.get(f"/api/v1/forecast/{cell_nan}?category=coffee_shop")
            assert resp_nan.status_code == 200
            body_nan = resp_nan.json()
            assert body_nan["forecast_available"] is False
            assert body_nan["horizons"] == []
            assert body_nan["validation"] is None
            assert len(body_nan["reason"]) > 0
            assert "—" not in body_nan["reason"]
    finally:
        tmp_service.close()


def test_forecast_endpoint_enforces_validation_thresholds_and_honest_reason(tmp_path, monkeypatch):
    tmp_db = tmp_path / "threshold_gate.duckdb"
    h3_ids = _build_temp_forecast_db(tmp_db, n_periods=4, trend_slope=0.3, categories=("coffee_shop",))
    cell_short_periods = h3_ids[0]
    cell_high_smape = h3_ids[1]
    cell_worse_than_naive = h3_ids[2]
    cell_nan_with_validated_reason = h3_ids[3]
    cell_sh_nan_metric = h3_ids[4]

    with duckdb.connect(str(tmp_db)) as con:
        con.execute(
            """
            CREATE TABLE cell_forecasts (
                forecast_run_id VARCHAR,
                base_snapshot_id VARCHAR,
                h3_id VARCHAR,
                category VARCHAR,
                horizon_months INTEGER,
                metric_name VARCHAR,
                p10_value DOUBLE,
                p50_value DOUBLE,
                p90_value DOUBLE,
                model_name VARCHAR,
                backtest_smape DOUBLE,
                naive_smape DOUBLE,
                directional_accuracy DOUBLE,
                n_periods INTEGER,
                is_validated BOOLEAN,
                reason VARCHAR
            )
            """
        )
        rows = [
            # 1. is_validated=True but n_periods=4 (< 6)
            ("fc_gate", "2024-10-01", cell_short_periods, "coffee_shop", 3, "target_count", 3.0, 4.0, 5.0, "HistGBR-Panel-Quantile", 8.0, 14.0, 0.8, 4, True, "Tervalidasi walk-forward."),
            ("fc_gate", "2024-10-01", cell_short_periods, "coffee_shop", 3, "post_entry_market_share", 20.0, 25.0, 30.0, "HistGBR-Panel-Quantile", 8.0, 14.0, 0.8, 4, True, "Tervalidasi walk-forward."),
            # 2. is_validated=True but backtest_smape=25.0 (> 20.0)
            ("fc_gate", "2024-10-01", cell_high_smape, "coffee_shop", 3, "target_count", 3.0, 4.0, 5.0, "HistGBR-Panel-Quantile", 25.0, 30.0, 0.7, 8, True, "Tervalidasi walk-forward."),
            ("fc_gate", "2024-10-01", cell_high_smape, "coffee_shop", 3, "post_entry_market_share", 20.0, 25.0, 30.0, "HistGBR-Panel-Quantile", 25.0, 30.0, 0.7, 8, True, "Tervalidasi walk-forward."),
            # 3. is_validated=True but backtest_smape >= naive_smape
            ("fc_gate", "2024-10-01", cell_worse_than_naive, "coffee_shop", 3, "target_count", 3.0, 4.0, 5.0, "HistGBR-Panel-Quantile", 15.0, 12.0, 0.6, 8, True, "Tervalidasi walk-forward."),
            ("fc_gate", "2024-10-01", cell_worse_than_naive, "coffee_shop", 3, "post_entry_market_share", 20.0, 25.0, 30.0, "HistGBR-Panel-Quantile", 15.0, 12.0, 0.6, 8, True, "Tervalidasi walk-forward."),
            # 4. is_validated=True with NaN quantile and "Tervalidasi..." reason
            ("fc_gate", "2024-10-01", cell_nan_with_validated_reason, "coffee_shop", 3, "target_count", 3.0, float("nan"), 5.0, "HistGBR-Panel-Quantile", 9.0, 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
            ("fc_gate", "2024-10-01", cell_nan_with_validated_reason, "coffee_shop", 3, "post_entry_market_share", 20.0, 25.0, 30.0, "HistGBR-Panel-Quantile", 9.0, 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
            # 5. is_validated=True with NaN validation metric on post_entry_market_share row
            ("fc_gate", "2024-10-01", cell_sh_nan_metric, "coffee_shop", 3, "target_count", 3.0, 4.0, 5.0, "HistGBR-Panel-Quantile", 9.0, 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
            ("fc_gate", "2024-10-01", cell_sh_nan_metric, "coffee_shop", 3, "post_entry_market_share", 20.0, 25.0, 30.0, "HistGBR-Panel-Quantile", float("nan"), 14.0, 0.8, 8, True, "Tervalidasi walk-forward."),
        ]
        con.executemany(
            "INSERT INTO cell_forecasts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            rows,
        )

    tmp_service = SpatialService(tmp_db)
    monkeypatch.setattr(main_module, "service", tmp_service)
    try:
        with TestClient(main_module.app) as client:
            for cell_id in (
                cell_short_periods,
                cell_high_smape,
                cell_worse_than_naive,
                cell_nan_with_validated_reason,
                cell_sh_nan_metric,
            ):
                resp = client.get(f"/api/v1/forecast/{cell_id}?category=coffee_shop")
                assert resp.status_code == 200
                body = resp.json()
                assert body["forecast_available"] is False
                assert body["horizons"] == []
                assert body["validation"] is None
                assert len(body["reason"]) > 0
                assert "tervalidasi" not in body["reason"].lower()
                assert "—" not in body["reason"]
    finally:
        tmp_service.close()


def test_forecast_unknown_cell_returns_404():
    with TestClient(main_module.app) as client:
        assert client.get("/api/v1/forecast/89invalid?category=coffee_shop").status_code == 404


def test_forecast_handles_nan_history_and_six_plus_untrained_copy(tmp_path, monkeypatch):
    tmp_db = tmp_path / "nan_and_six_plus.duckdb"
    h3_ids = _build_temp_forecast_db(tmp_db, n_periods=7, trend_slope=0.3, categories=("coffee_shop",))
    cell_hist = h3_ids[0]
    cell_v1_nan = h3_ids[1]

    with duckdb.connect(str(tmp_db)) as con:
        con.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_completeness VARCHAR")
        con.execute("UPDATE snapshots SET source_completeness = 'osm_only_partial'")
        # Inject DOUBLE NaN into cell_snapshots history and into cell_predictions fallback cell
        con.execute(
            """
            UPDATE cell_snapshots
            SET post_entry_market_share = CAST('NaN' AS DOUBLE),
                suitability_score = CAST('NaN' AS DOUBLE),
                net_feasibility = CAST('NaN' AS DOUBLE)
            WHERE h3_id = ? AND snapshot_id = (SELECT MIN(snapshot_id) FROM snapshots)
            """,
            [cell_hist],
        )
        con.execute("DELETE FROM cell_snapshots WHERE h3_id = ?", [cell_v1_nan])
        con.execute(
            """
            UPDATE cell_predictions
            SET post_entry_market_share = CAST('NaN' AS DOUBLE),
                suitability_score = CAST('NaN' AS DOUBLE),
                net_feasibility = CAST('NaN' AS DOUBLE)
            WHERE h3_id = ?
            """,
            [cell_v1_nan],
        )

    tmp_service = SpatialService(tmp_db)
    monkeypatch.setattr(main_module, "service", tmp_service)
    try:
        with TestClient(main_module.app) as client:
            resp = client.get(f"/api/v1/forecast/{cell_hist}?category=coffee_shop")
            assert resp.status_code == 200
            body = resp.json()
            assert body["forecast_available"] is False
            assert len(body["history"]) == 7
            assert "belum dilatih atau divalidasi" in body["reason"].lower()
            assert "belum cukup" not in body["reason"].lower()
            assert "—" not in body["reason"]
            for pt in body["history"]:
                assert math.isfinite(pt["post_entry_market_share"])
                assert math.isfinite(pt["suitability_score"])
                assert math.isfinite(pt["net_feasibility"])

            resp_v1 = client.get(f"/api/v1/forecast/{cell_v1_nan}?category=coffee_shop")
            assert resp_v1.status_code == 200
            body_v1 = resp_v1.json()
            assert body_v1["forecast_available"] is False
            assert len(body_v1["history"]) == 1
            assert "minimal 6 periode" in body_v1["reason"].lower()
            assert math.isfinite(body_v1["history"][0]["post_entry_market_share"])
            assert body_v1["history"][0]["post_entry_market_share"] == 0.0
    finally:
        tmp_service.close()
