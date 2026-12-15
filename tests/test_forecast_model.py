"""Tests for leak-free spatio-temporal panel forecast and walk-forward validation gate."""

from __future__ import annotations

import duckdb
import h3
import numpy as np
import pandas as pd
import pytest

from backend.services.spatial import SpatialService
from pipelines.train_eval_forecast import (
    build_panel_features,
    enforce_quantile_bounds,
    evaluate_walk_forward,
    main,
    project_post_entry_market_share,
    train_and_write_forecasts,
)


def _surakarta_h3_ring(n_cells: int) -> list[str]:
    center = h3.latlng_to_cell(-7.5675, 110.8180, 9)
    k = 1
    cells: list[str] = []
    while len(cells) < n_cells:
        cells = sorted(h3.grid_disk(center, k))
        k += 1
    return cells[:n_cells]


def make_synthetic_panel(
    n_cells: int = 30,
    n_periods: int = 8,
    trend_slope: float = 0.0,
    *,
    noisy: bool = False,
    constant: bool = False,
    category: str = "coffee_shop",
    seed: int = 42,
) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    h3_ids = _surakarta_h3_ring(n_cells)
    quarters = pd.date_range("2024-01-01", periods=n_periods, freq="QS")

    cell_base = {
        hid: {
            "base_count": 3.0 + float(idx % 5),
            "rdtr_comm_share": float((idx % 4) * 0.25),
            "rdtr_res_share": float(1.0 - (idx % 4) * 0.25),
            "major_roads": float((idx % 3) + 1),
            "residential_roads": float((idx % 5) + 2),
            "restricted_road_ratio": 0.1,
            "dist_campus_km": float(0.5 + (idx % 6) * 0.4),
            "est_population": float(1200 + idx * 35),
            "perwali_nsr_jt": float(2.2 + (idx % 3) * 0.6),
            "bst_stops_500m": float(idx % 3),
        }
        for idx, hid in enumerate(h3_ids)
    }

    rows: list[dict] = []
    for t, q_dt in enumerate(quarters):
        snap_date = q_dt.strftime("%Y-%m-%d")
        for idx, hid in enumerate(h3_ids):
            meta = cell_base[hid]
            if constant:
                target_count = 4.0
            elif noisy:
                target_count = float(rng.uniform(0.5, 18.0))
            else:
                cell_slope = trend_slope * (0.8 + 0.4 * meta["rdtr_comm_share"])
                jitter = float(rng.normal(0.0, 0.04)) if trend_slope != 0.0 else 0.0
                target_count = max(0.0, meta["base_count"] + cell_slope * t + jitter)

            non_target = int(12 + (idx % 7) + t)
            comp_1km = float(max(0.0, target_count * 2.0 + 1.0))
            post_share = round(100.0 / (1.0 + 0.25 * (target_count + 0.5 * comp_1km)), 2)

            rows.append(
                {
                    "snapshot_id": snap_date,
                    "snapshot_date": snap_date,
                    "h3_id": hid,
                    "category": category,
                    "target_count": target_count,
                    "comp_count_1km_lto": comp_1km,
                    "non_target_pois": non_target,
                    "kos_dorm_count": int(2 + (idx % 4)),
                    "demand_pull_2km": float(400.0 + idx * 12.0 + 15.0 * t),
                    "viirs_ntl": float(18.0 + (idx % 5) * 2.0),
                    "post_entry_market_share": post_share,
                    **{k: v for k, v in meta.items() if k != "base_count"},
                }
            )

    return pd.DataFrame(rows)


def test_insufficient_periods_triggers_unvalidated_gate():
    df = make_synthetic_panel(n_cells=20, n_periods=4)  # < 6 periods
    res = evaluate_walk_forward(df, min_periods=6, max_smape=20.0)
    assert res.is_validated is False
    assert "minimal 6 periode" in res.reason.lower()


def test_panel_features_have_no_future_leakage_and_quantiles_monotonic():
    df = make_synthetic_panel(n_cells=30, n_periods=8, trend_slope=0.4)
    panel = build_panel_features(df, horizon_steps=1)

    assert len(panel) == 30 * 7
    assert (panel["feature_cutoff_idx"] < panel["target_period_idx"]).all()
    assert (panel["spatial_lag1_target_count_t"] > 0).any()
    assert (panel["spatial_lag2_target_count_t"] > 0).any()

    # Future mutation invariance: changing t >= 5 must never alter features at feature_cutoff_idx < 5
    mutated = df.copy()
    future_dates = sorted(mutated["snapshot_date"].unique())[5:]
    mask = mutated["snapshot_date"].isin(future_dates)
    mutated.loc[mask, "target_count"] = 999.0
    mutated.loc[mask, "non_target_pois"] = 9999
    mutated.loc[mask, "demand_pull_2km"] = 99999.0

    panel_mutated = build_panel_features(mutated, horizon_steps=1)
    early_orig = panel[panel["feature_cutoff_idx"] < 5].sort_values(["feature_cutoff_idx", "h3_id"]).reset_index(drop=True)
    early_mut = (
        panel_mutated[panel_mutated["feature_cutoff_idx"] < 5]
        .sort_values(["feature_cutoff_idx", "h3_id"])
        .reset_index(drop=True)
    )
    feature_cols = [c for c in early_orig.columns if c not in ("target_count_future", "target_delta_future")]
    pd.testing.assert_frame_equal(early_orig[feature_cols], early_mut[feature_cols])

    p10, p50, p90 = enforce_quantile_bounds(5.2, 4.8, 4.9)
    assert 0.0 <= p10 <= p50 <= p90
    p10_neg, p50_neg, p90_neg = enforce_quantile_bounds(-2.0, -0.5, 1.3)
    assert 0.0 == p10_neg <= p50_neg <= p90_neg


def test_validated_model_beats_naive_on_growing_synthetic_series():
    df = make_synthetic_panel(n_cells=40, n_periods=10, trend_slope=0.5)
    res = evaluate_walk_forward(df, min_periods=6, max_smape=20.0)
    assert res.is_validated is True
    assert res.model_smape <= 20.0
    assert res.model_smape < res.naive_smape
    assert 0.0 <= res.directional_accuracy <= 1.0
    assert "walk-forward" not in res.reason.lower()
    assert "backtest" not in res.reason.lower()
    assert "baseline naif" not in res.reason.lower()
    assert "patokan tetap" in res.reason.lower()
    assert "smape" in res.reason.lower()
    assert "—" not in res.reason

    # Also supports pre-built panel DataFrame for multi-quarter horizons
    panel_h2 = build_panel_features(df, horizon_steps=2)
    res_h2 = evaluate_walk_forward(panel_h2, min_periods=6, max_smape=20.0)
    assert res_h2.is_validated is True
    assert res_h2.model_smape <= 20.0
    assert res_h2.model_smape < res_h2.naive_smape


def test_failed_accuracy_triggers_unvalidated_gate():
    noisy_df = make_synthetic_panel(n_cells=35, n_periods=8, noisy=True, seed=123)
    res_noisy = evaluate_walk_forward(noisy_df, min_periods=6, max_smape=20.0)
    assert res_noisy.is_validated is False
    assert res_noisy.n_periods == 8
    assert res_noisy.model_smape > 20.0
    assert "smape" in res_noisy.reason.lower()
    assert "backtest" not in res_noisy.reason.lower()
    assert "baseline naif" not in res_noisy.reason.lower()
    assert "patokan tetap" in res_noisy.reason.lower()
    assert "—" not in res_noisy.reason

    flat_df = make_synthetic_panel(n_cells=25, n_periods=8, constant=True)
    res_flat = evaluate_walk_forward(flat_df, min_periods=6, max_smape=20.0)
    assert res_flat.is_validated is False
    assert res_flat.model_smape >= res_flat.naive_smape


def test_project_post_entry_market_share_clamping_and_monotonicity():
    assert 0.0 <= project_post_entry_market_share(-15.0, 2.0, 1.0, 2.0) <= 100.0
    assert project_post_entry_market_share(-15.0, 2.0, 1.0, 2.0) == 0.0
    assert 0.0 <= project_post_entry_market_share(140.0, 0.0, 0.0, 0.0) <= 100.0
    assert project_post_entry_market_share(140.0, 0.0, 0.0, 0.0) == 100.0

    # Zero-competitor baseline should drop monotonically as predicted entrants rise
    s0 = project_post_entry_market_share(100.0, 0.0, 0.0, 0.0)
    s1 = project_post_entry_market_share(100.0, 0.0, 0.0, 1.0)
    s3 = project_post_entry_market_share(100.0, 0.0, 0.0, 3.0)
    assert s0 > s1 > s3 >= 0.0

    # Conservative share P10 maps from competitor P90; optimistic share P90 maps from competitor P10
    share_p10 = project_post_entry_market_share(45.0, 3.0, 2.0, 5.0)
    share_p50 = project_post_entry_market_share(45.0, 3.0, 2.0, 2.5)
    share_p90 = project_post_entry_market_share(45.0, 3.0, 2.0, 1.0)
    assert 0.0 <= share_p10 <= share_p50 <= share_p90 <= 100.0


def _seed_duckdb_snapshots(db_path, n_periods: int, trend_slope: float) -> list[str]:
    h3_ids = _surakarta_h3_ring(40)
    categories = ["coffee_shop", "laundry", "minimarket"]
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

    v1_preds_df = pd.DataFrame([{"h3_id": h3_ids[0], "category": "coffee_shop", "suitability_score": 88.0}])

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


def test_train_and_write_forecasts_persists_to_duckdb_atomically(tmp_path, capsys):
    # 1. Insufficient periods -> writes unvalidated rows with NULL quantiles cleanly (also test CLI main)
    short_db = tmp_path / "short.duckdb"
    _seed_duckdb_snapshots(short_db, n_periods=4, trend_slope=0.5)
    rc = main(["--db-path", str(short_db), "--min-periods", "6", "--max-smape", "20.0"])
    assert rc == 0
    captured = capsys.readouterr().out
    assert '"rows_written": 720' in captured

    with duckdb.connect(str(short_db), read_only=True) as con:
        rows = con.execute(
            """
            SELECT is_validated, p10_value, p50_value, p90_value, reason, n_periods
            FROM cell_forecasts
            """
        ).fetchall()
        assert len(rows) == 40 * 3 * 3 * 2
        assert all(bool(r[0]) is False for r in rows)
        assert all(r[1] is None and r[2] is None and r[3] is None for r in rows)
        assert all("minimal 6 periode" in str(r[4]).lower() and int(r[5]) == 4 for r in rows)

    # 2. Sufficient growing periods -> writes validated forecasts for 3, 6, 12 months & preserves v1 tables
    long_db = tmp_path / "long.duckdb"
    h3_ids = _seed_duckdb_snapshots(long_db, n_periods=10, trend_slope=0.5)
    summary = train_and_write_forecasts(long_db, min_periods=6, max_smape=20.0)
    assert summary["rows_written"] == 40 * 3 * 3 * 2

    # Re-running is idempotent (no duplicate rows)
    train_and_write_forecasts(long_db, min_periods=6, max_smape=20.0)

    with duckdb.connect(str(long_db), read_only=True) as con:
        total_rows = con.execute("SELECT count(*) FROM cell_forecasts").fetchone()[0]
        assert total_rows == 40 * 3 * 3 * 2

        horizons = sorted(r[0] for r in con.execute("SELECT DISTINCT horizon_months FROM cell_forecasts").fetchall())
        assert horizons == [3, 6, 12]

        metrics = sorted(r[0] for r in con.execute("SELECT DISTINCT metric_name FROM cell_forecasts").fetchall())
        assert metrics == ["post_entry_market_share", "target_count"]

        validated_rows = con.execute(
            """
            SELECT metric_name, p10_value, p50_value, p90_value, backtest_smape, naive_smape, directional_accuracy
            FROM cell_forecasts
            WHERE is_validated = TRUE
            """
        ).fetchall()
        assert len(validated_rows) == 40 * 3 * 3 * 2
        for metric_name, p10, p50, p90, smape, naive_smape, da in validated_rows:
            assert 0.0 <= p10 <= p50 <= p90
            if metric_name == "post_entry_market_share":
                assert p90 <= 100.0
            assert smape <= 20.0
            assert smape < naive_smape
            assert 0.0 <= da <= 1.0

        # v1 tables untouched
        v1_val = con.execute(
            "SELECT suitability_score FROM cell_predictions WHERE h3_id = ?",
            [h3_ids[0]],
        ).fetchone()
        assert v1_val is not None and float(v1_val[0]) == 88.0


def test_mixed_source_completeness_cohorts_never_mix_and_enforce_h3_grid(tmp_path):
    # Case 1: 8 osm_only_partial periods + 2 full periods with a huge jump (50.0)
    # Must strictly isolate osm_only_partial cohort and never compute partial->full deltas.
    db_mixed = tmp_path / "mixed_cohorts.duckdb"
    h3_ids = _seed_duckdb_snapshots(db_mixed, n_periods=8, trend_slope=0.45)

    # Extra non-Surakarta cell outside h3_cells must be excluded by INNER JOIN h3_cells
    orphan_h3 = h3.latlng_to_cell(-7.2500, 112.7500, 9)
    with duckdb.connect(str(db_mixed)) as con:
        con.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_completeness VARCHAR")
        con.execute("UPDATE snapshots SET source_completeness = 'osm_only_partial'")

        # Add 2 later 'full' snapshots with extreme step jump in target_count
        for full_snap in ("2026-11-18", "2026-12-15"):
            con.execute(
                "INSERT INTO snapshots VALUES (?, ?, '2026-11-18.0', '2026-11-17', ?, 'full')",
                [full_snap, full_snap, full_snap],
            )
            for hid in h3_ids:
                for cat in ("coffee_shop", "laundry", "minimarket"):
                    con.execute(
                        """
                        INSERT INTO cell_snapshots (
                            snapshot_id, h3_id, category, post_entry_market_share,
                            target_count, comp_count_1km_lto, demand_pull_2km,
                            non_target_pois, kos_dorm_count, viirs_ntl,
                            suitability_score, cannibalization_risk, net_feasibility
                        ) VALUES (?, ?, ?, 15.0, 50.0, 90.0, 2000.0, 80, 10, 30.0, 75.0, 85.0, 70.0)
                        """,
                        [full_snap, hid, cat],
                    )
        # Orphan cell in cell_snapshots not present in h3_cells
        con.execute(
            """
            INSERT INTO cell_snapshots (
                snapshot_id, h3_id, category, post_entry_market_share,
                target_count, comp_count_1km_lto, demand_pull_2km,
                non_target_pois, kos_dorm_count, viirs_ntl,
                suitability_score, cannibalization_risk, net_feasibility
            ) VALUES ('2024-01-01', ?, 'coffee_shop', 50.0, 5.0, 2.0, 500.0, 10, 1, 20.0, 60.0, 50.0, 55.0)
            """,
            [orphan_h3],
        )

    summary = train_and_write_forecasts(db_mixed, min_periods=6, max_smape=20.0)
    # Latest partial snapshot from 8 quarters starting 2024-01-01 is 2025-10-01 (not 2026-12-15!)
    assert summary["base_snapshot_id"] == "2025-10-01"

    with duckdb.connect(str(db_mixed), read_only=True) as con:
        assert con.execute("SELECT COUNT(*) FROM cell_forecasts WHERE h3_id = ?", [orphan_h3]).fetchone()[0] == 0
        h1_rows = con.execute(
            """
            SELECT base_snapshot_id, n_periods, p50_value, is_validated
            FROM cell_forecasts
            WHERE category = 'coffee_shop' AND horizon_months = 3 AND metric_name = 'target_count'
            """
        ).fetchall()
        assert len(h1_rows) == 40
        assert all(r[0] == "2025-10-01" for r in h1_rows)
        assert all(int(r[1]) == 8 for r in h1_rows)
        assert all(bool(r[3]) is True for r in h1_rows)
        # Predictions reflect the partial cohort (~3..12), never pulled to 50.0
        assert max(float(r[2]) for r in h1_rows) < 20.0

    # Case 2: Direct evaluate_walk_forward prefers 'full' when n_full >= min_periods
    df_partial = make_synthetic_panel(n_cells=35, n_periods=8, trend_slope=0.4)
    df_partial["source_completeness"] = "osm_only_partial"
    df_full = make_synthetic_panel(n_cells=35, n_periods=6, trend_slope=0.5, seed=99)
    df_full["source_completeness"] = "full"
    df_combined = pd.concat([df_partial, df_full], ignore_index=True)

    res_prefer_full = evaluate_walk_forward(df_combined, min_periods=6, max_smape=20.0)
    assert res_prefer_full.n_periods == 6
    assert res_prefer_full.is_validated is True


def test_n_periods_6_mixed_horizons_and_spatial_service_integration(tmp_path):
    db_path = tmp_path / "six_periods.duckdb"
    h3_ids = _seed_duckdb_snapshots(db_path, n_periods=6, trend_slope=0.5)

    summary = train_and_write_forecasts(db_path, min_periods=6, max_smape=20.0)
    assert summary["rows_written"] == 40 * 3 * 3 * 2

    with duckdb.connect(str(db_path), read_only=True) as con:
        h3m_rows = con.execute(
            """
            SELECT is_validated, p10_value, p50_value, p90_value, n_periods
            FROM cell_forecasts
            WHERE category = 'coffee_shop' AND horizon_months = 3
            """
        ).fetchall()
        assert len(h3m_rows) == 80
        assert all(bool(r[0]) is True and r[1] is not None and r[2] is not None and r[3] is not None for r in h3m_rows)
        assert all(int(r[4]) == 6 for r in h3m_rows)

        h12m_rows = con.execute(
            """
            SELECT is_validated, p10_value, p50_value, p90_value, n_periods
            FROM cell_forecasts
            WHERE category = 'coffee_shop' AND horizon_months = 12
            """
        ).fetchall()
        assert len(h12m_rows) == 80
        assert all(bool(r[0]) is False for r in h12m_rows)
        assert all(r[1] is None and r[2] is None and r[3] is None for r in h12m_rows)
        assert all(int(r[4]) == 6 for r in h12m_rows)

    svc = SpatialService(db_path)
    try:
        resp = svc.get_cell_forecast(h3_ids[0], "coffee_shop")
        assert resp is not None
        assert resp.forecast_available is True
        assert len(resp.history) == 6
        horizon_months = [h.horizon_months for h in resp.horizons]
        assert 3 in horizon_months
        assert 12 not in horizon_months
        assert resp.validation is not None
        assert resp.validation.n_periods == 6
        assert "—" not in resp.reason
    finally:
        svc.close()
