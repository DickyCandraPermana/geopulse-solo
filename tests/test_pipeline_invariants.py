"""Pipeline & domain invariant tests locking leak-free ML, OOF SHAP, and Huff simulation."""

from __future__ import annotations

import json
import math
from pathlib import Path

import duckdb

from pipelines.build_duckdb_store import SUITABILITY_FEATURES

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "processed" / "geopulse_solo.duckdb"


def test_no_target_leakage_in_suitability_features():
    forbidden = ("target_count", "huff_comp", "comp_count", "supply_demand")
    for feat in SUITABILITY_FEATURES:
        for bad in forbidden:
            assert bad not in feat, f"Target-derived leakage feature '{feat}' found in SUITABILITY_FEATURES!"


def test_official_surakarta_cell_count_and_buildings():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        counts = con.execute("SELECT category, count(*) FROM cell_predictions GROUP BY category").fetchall()
        assert len(counts) == 3
        for cat, cnt in counts:
            assert 350 <= cnt <= 520, f"Unexpected cell count for {cat}: {cnt}"

        boundary = con.execute("SELECT name, area_km2 FROM admin_boundary").fetchone()
        assert boundary is not None
        assert "surakarta" in boundary[0].lower()
        assert 35.0 <= float(boundary[1]) <= 60.0

        bld_stats = con.execute(
            "SELECT count(*), sum(CASE WHEN building_count > 0 THEN 1 ELSE 0 END) FROM h3_cells"
        ).fetchone()
        total, with_bld = int(bld_stats[0]), int(bld_stats[1])
        assert with_bld / total > 0.95


def test_oof_shap_faithfulness_all_cells():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        rows = con.execute(
            "SELECT h3_id, category, suitability_score, shap_base_value, shap_json FROM cell_predictions"
        ).fetchall()

    assert len(rows) > 0
    for h3_id, cat, suit, base_val, shap_raw in rows:
        shap_dict = json.loads(shap_raw)
        assert set(shap_dict.keys()) == set(SUITABILITY_FEATURES)
        margin = float(base_val) + sum(float(v) for v in shap_dict.values())
        prob_pct = 100.0 / (1.0 + math.exp(-margin))
        assert abs(prob_pct - float(suit)) <= 0.15, (
            f"OOF SHAP mismatch on {cat}:{h3_id}: prob={prob_pct:.2f} vs suit={suit:.2f}"
        )


def test_true_huff_post_entry_invariants():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        rows = con.execute(
            """
            SELECT category, post_entry_market_share, cannibalization_risk, comp_count_1km_lto
            FROM cell_predictions
            """
        ).fetchall()

    by_cat: dict[str, list[float]] = {}
    for cat, share, risk, comp1km in rows:
        assert 0.0 <= float(risk) <= 100.0
        assert 0.0 <= float(share) <= 100.0
        assert abs((float(share) + float(risk)) - 100.0) <= 0.05
        by_cat.setdefault(cat, []).append(float(risk))

    mean_laundry = sum(by_cat["laundry"]) / len(by_cat["laundry"])
    mean_coffee = sum(by_cat["coffee_shop"]) / len(by_cat["coffee_shop"])
    assert mean_laundry < mean_coffee, (
        f"Sparse laundry mean risk ({mean_laundry:.2f}) should be lower than saturated coffee ({mean_coffee:.2f})"
    )


def test_benchmarks_table_complete():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        rows = con.execute(
            "SELECT category, count(*), min(roc_auc), max(roc_auc) FROM model_benchmarks GROUP BY category"
        ).fetchall()
    assert len(rows) == 3
    for cat, cnt, min_auc, max_auc in rows:
        assert cnt == 7, f"Expected 7 benchmark models for {cat}, got {cnt}"
        assert 0.50 <= float(min_auc) <= float(max_auc) <= 1.0


def test_kontur_population_populated():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        stats = con.execute(
            "SELECT count(*), sum(est_population), sum(CASE WHEN est_population > 0 THEN 1 ELSE 0 END) FROM h3_cells"
        ).fetchone()
    n_cells, total_pop, pos_pop = int(stats[0]), int(stats[1]), int(stats[2])
    assert 300_000 <= total_pop <= 750_000, f"Unexpected core population sum: {total_pop}"
    assert pos_pop / n_cells > 0.95
