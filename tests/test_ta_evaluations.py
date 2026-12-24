"""Unit and invariant tests for pipelines/run_ta_evaluations.py (Task 6)."""

from __future__ import annotations

import shutil
from pathlib import Path

import pandas as pd
import pytest

from pipelines.run_ta_evaluations import (
    run_buffered_spatial_cv,
    run_composite_weight_sensitivity,
    run_huff_sensitivity,
    run_population_macro_consistency,
    run_rent_calibration_spearman,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
LIVE_DB_PATH = ROOT_DIR / "data" / "processed" / "geopulse_solo.duckdb"


@pytest.fixture(scope="module")
def eval_db_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Copy the DuckDB store into a temp directory for isolated read-only testing."""
    if not LIVE_DB_PATH.exists():
        pytest.skip("geopulse_solo.duckdb not available")
    dst = tmp_path_factory.mktemp("ta_eval_db") / "geopulse_solo.duckdb"
    shutil.copy2(LIVE_DB_PATH, dst)
    return dst


def test_buffered_spatial_cv_drops_neighbor_cells_and_returns_valid_metrics(eval_db_path: Path) -> None:
    df = run_buffered_spatial_cv(eval_db_path, category="coffee_shop", buffer_rings=(0, 1, 2))
    assert set(df["buffer_ring"]) == {0, 1, 2}
    assert {"Logistic Regression (L2)", "XGBoost (Full + Spatial Lag)"}.issubset(set(df["model_name"]))

    expected_cols = {
        "buffer_ring",
        "model_name",
        "mean_train_dropped",
        "roc_auc",
        "pr_auc",
        "ndcg_at_10",
        "brier_score",
    }
    assert expected_cols.issubset(set(df.columns))

    ring0 = df[df["buffer_ring"] == 0]
    ring1 = df[df["buffer_ring"] == 1]
    ring2 = df[df["buffer_ring"] == 2]
    assert (ring0["mean_train_dropped"] == 0.0).all()
    assert (ring1["mean_train_dropped"] > 0.0).all()
    assert (ring2["mean_train_dropped"] > ring1["mean_train_dropped"].min()).all()
    assert ((df["roc_auc"] >= 0.5) & (df["roc_auc"] <= 1.0)).all()
    assert ((df["pr_auc"] >= 0.0) & (df["pr_auc"] <= 1.0)).all()
    assert ((df["ndcg_at_10"] >= 0.0) & (df["ndcg_at_10"] <= 1.0)).all()
    assert ((df["brier_score"] >= 0.0) & (df["brier_score"] <= 1.0)).all()


def test_huff_sensitivity_baseline_beta_2_5_has_perfect_spearman(eval_db_path: Path) -> None:
    df = run_huff_sensitivity(eval_db_path, category="coffee_shop", betas=(1.5, 2.0, 2.5, 3.0))
    assert set(df["beta"]) == {1.5, 2.0, 2.5, 3.0}
    expected_cols = {"beta", "mean_share", "std_share", "spearman_vs_2_5", "top10_overlap_vs_2_5"}
    assert expected_cols.issubset(set(df.columns))

    base = df[df["beta"] == 2.5].iloc[0]
    assert base["spearman_vs_2_5"] == pytest.approx(1.0, abs=1e-9)
    assert base["top10_overlap_vs_2_5"] == pytest.approx(1.0, abs=1e-9)
    assert ((df["mean_share"] >= 0.0) & (df["mean_share"] <= 100.0)).all()
    assert (df["std_share"] >= 0.0).all()
    assert ((df["top10_overlap_vs_2_5"] >= 0.0) & (df["top10_overlap_vs_2_5"] <= 1.0)).all()


def test_composite_weight_sensitivity_baseline_60_40(eval_db_path: Path) -> None:
    df = run_composite_weight_sensitivity(
        eval_db_path,
        category="coffee_shop",
        weights=((0.50, 0.50), (0.60, 0.40), (0.70, 0.30), (0.80, 0.20)),
    )
    assert len(df) == 4
    base = df[(df["w_suitability"] == 0.60) & (df["w_market_share"] == 0.40)].iloc[0]
    assert base["spearman"] == pytest.approx(1.0, abs=1e-9)
    assert base["top10_overlap"] == pytest.approx(1.0, abs=1e-9)
    assert ((df["spearman"] >= -1.0) & (df["spearman"] <= 1.0)).all()


def test_population_macro_consistency_matches_bps_structure(eval_db_path: Path) -> None:
    result = run_population_macro_consistency(
        eval_db_path,
        bps_total_2025=529079,
        bps_youth_2025=157290,
    )
    for key in (
        "kontur_total",
        "worldpop_total",
        "worldpop_youth_15_34",
        "worldpop_rel_error_pct",
    ):
        assert key in result
    assert result["kontur_total"] > 0
    assert result["worldpop_total"] > 0
    assert result["worldpop_youth_15_34"] > 0
    assert abs(result["worldpop_rel_error_pct"]) < 5.0


def test_rent_calibration_spearman_computes_monotonic_correlation(tmp_path: Path) -> None:
    csv_path = tmp_path / "mini_rent.csv"
    rows = [
        ("S1", "ruko", "Zona A", 200, 350.0, "juta_per_tahun", "terverifikasi"),
        ("S2", "ruko", "Zona A", 180, 280.0, "juta_per_tahun", "terverifikasi"),
        ("S3", "ruko", "Zona B", 150, 140.0, "juta_per_tahun", "terverifikasi"),
        ("S4", "ruko", "Zona B", 140, 110.0, "juta_per_tahun", "terverifikasi"),
        ("S5", "ruko", "Zona C", 120, 70.0, "juta_per_tahun", "terverifikasi"),
        ("S6", "ruko", "Zona C", 100, 55.0, "juta_per_tahun", "terverifikasi"),
        ("S7", "ruko", "Zona D", 90, 32.0, "juta_per_tahun", "terverifikasi"),
        ("S8", "ruko", "Zona D", 80, 24.0, "juta_per_tahun", "terverifikasi"),
    ]
    pd.DataFrame(
        rows,
        columns=[
            "sample_id",
            "tipe_aset",
            "perwali_zona",
            "luas_bangunan_m2",
            "harga_juta",
            "satuan",
            "status_verifikasi",
        ],
    ).to_csv(csv_path, index=False)

    res = run_rent_calibration_spearman(csv_path, verified_only=False)
    assert res["n_samples"] == 8
    assert res["spearman_rho"] > 0.8
    assert 0.0 <= res["p_value"] <= 0.05
    assert res["normalized_n_samples"] == 8
    assert res["normalized_spearman_rho"] > 0.8
