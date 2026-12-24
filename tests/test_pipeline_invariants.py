"""Pipeline & domain invariant tests locking leak-free ML, OOF SHAP, and Huff simulation."""

from __future__ import annotations

import json
import math
from pathlib import Path

import duckdb

import pandas as pd

from pipelines.build_duckdb_store import (
    SUITABILITY_FEATURES,
    build_wp_viirs_ablation_frame,
    classify_poi,
    fill_missing_admin_from_nearest,
)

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

    # Regression lock: calibrated micro-catchment must produce non-empty Low/Moderate/High risk strata per category
    for cat, vals in by_cat.items():
        n_low = sum(1 for v in vals if v < 35.0)
        n_mod = sum(1 for v in vals if 35.0 <= v < 65.0)
        n_high = sum(1 for v in vals if v >= 65.0)
        assert n_low > 0 and n_mod > 0 and n_high > 0, (
            f"Category {cat} collapsed color strata: low={n_low}, mod={n_mod}, high={n_high}"
        )


def test_benchmarks_table_complete():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        rows = con.execute(
            "SELECT category, count(*), min(roc_auc), max(roc_auc) FROM model_benchmarks GROUP BY category"
        ).fetchall()
    assert len(rows) == 3
    for cat, cnt, min_auc, max_auc in rows:
        assert cnt == 8, f"Expected 8 benchmark models for {cat}, got {cnt}"
        assert 0.50 <= float(min_auc) <= float(max_auc) <= 1.0


def test_kontur_population_populated():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        stats = con.execute(
            "SELECT count(*), sum(est_population), sum(CASE WHEN est_population > 0 THEN 1 ELSE 0 END) FROM h3_cells"
        ).fetchone()
    n_cells, total_pop, pos_pop = int(stats[0]), int(stats[1]), int(stats[2])
    assert 300_000 <= total_pop <= 750_000, f"Unexpected core population sum: {total_pop}"
    assert pos_pop / n_cells > 0.95


def test_pemkot_surakarta_rdtr_and_perwali_populated():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        stats = con.execute(
            """
            SELECT
                count(*),
                sum(CASE WHEN rdtr_comm_share > 0 THEN 1 ELSE 0 END),
                sum(CASE WHEN commercial_zone_source = 'perwali_direct' THEN 1 ELSE 0 END),
                sum(CASE WHEN kelurahan_name != '' THEN 1 ELSE 0 END),
                sum(CASE WHEN bst_stops_500m > 0 THEN 1 ELSE 0 END),
                min(perwali_nsr_jt),
                max(perwali_nsr_jt)
            FROM h3_cells
            """
        ).fetchone()
    n_cells, with_rdtr, direct_perwali, with_kel, with_bst, min_nsr, max_nsr = stats
    assert with_rdtr / n_cells > 0.85, f"Expected >85% RDTR commercial overlap, got {with_rdtr}/{n_cells}"
    assert direct_perwali / n_cells > 0.75, f"Expected >75% direct Perwali 24/2024 match, got {direct_perwali}/{n_cells}"
    assert with_kel / n_cells > 0.95, f"Expected >95% kelurahan mapping, got {with_kel}/{n_cells}"
    assert with_bst / n_cells > 0.75, f"Expected >75% cells within 500m of Halte BST, got {with_bst}/{n_cells}"
    assert 1.0 <= float(min_nsr) < float(max_nsr) <= 5.0


def test_classify_poi_precision_and_recall_guards():
    def _classify(name: str, bc: str = "", tp: str = "") -> tuple[set[str], int]:
        tags_str, _, is_kos = classify_poi(
            pd.Series({"name": name, "basic_category": bc, "taxonomy_primary": tp, "osm_building": ""})
        )
        return ({t for t in tags_str.split(",") if t}, is_kos)

    # False-positive rejections
    assert "coffee_shop" not in _classify("Bank KB Bukopin Syariah", "bank_or_credit_union", "bank_or_credit_union")[0]
    assert "coffee_shop" not in _classify("Tokopipacangklong Solo", "food_and_beverage_store", "tobacco_shop")[0]
    assert _classify("Gereja Pantekosta", "christian_place_of_worship", "pentecostal_place_of_worship")[1] == 0
    assert _classify("PERSEWAAN KOSTUM ESTHER SOLO BARU", "rental_service", "clothing_rental")[1] == 0
    assert "minimarket" not in _classify("ATM Bank BCA Indomaret Palur", "atm", "atm")[0]
    assert "minimarket" not in _classify("Toko Besi Luwes", "hardware_home_and_garden_store", "hardware_store")[0]
    assert "laundry" not in _classify("Race Car Wash", "automotive_service", "automotive_repair")[0]

    # Indonesian UMKM true-positive recall
    assert "coffee_shop" in _classify("Warkop Emperan", "restaurant", "restaurant")[0]
    assert "coffee_shop" in _classify("Kafe Biru", "restaurant", "dim_sum_restaurant")[0]
    assert "laundry" in _classify("Merpati Loundry", "laundry_service", "laundry_service")[0]
    assert "minimarket" in _classify("Toko Sembako Anugrah Rahayu", "shopping", "shopping")[0]
    assert "minimarket" in _classify("Toko Kelontong Vina", "shopping", "shopping")[0]
    assert _classify("Kosan Serasi 2", "hotel", "hotel")[1] == 1
    assert _classify("Melati Kos", "lodging", "lodging")[1] == 1


def test_multi_source_poi_fusion_populated():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        rows = con.execute("SELECT source, count(*) FROM poi_entities GROUP BY source").fetchall()
    counts = {str(src): int(cnt) for src, cnt in rows}
    for required in ("overture", "osm_overpass", "foursquare_os", "pemkot_wfs"):
        assert counts.get(required, 0) > 0, f"Expected positive POI count for source '{required}', got {counts}"


def test_fill_missing_admin_from_nearest_resolves_sliver_cells():
    # Polygon centered near (-7.5600, 110.8560) ~100m square
    poly_a = json.dumps(
        {
            "type": "Polygon",
            "coordinates": [
                [
                    [110.8555, -7.5605],
                    [110.8565, -7.5605],
                    [110.8565, -7.5595],
                    [110.8555, -7.5595],
                    [110.8555, -7.5605],
                ]
            ],
        }
    )
    poly_b = json.dumps(
        {
            "type": "Polygon",
            "coordinates": [
                [
                    [110.8700, -7.5700],
                    [110.8710, -7.5700],
                    [110.8710, -7.5690],
                    [110.8700, -7.5690],
                    [110.8700, -7.5700],
                ]
            ],
        }
    )
    # Also include a polygon with empty kelurahan that MUST be ignored
    poly_empty = json.dumps(
        {
            "type": "Polygon",
            "coordinates": [
                [
                    [110.8566, -7.5601],
                    [110.8568, -7.5601],
                    [110.8568, -7.5599],
                    [110.8566, -7.5599],
                    [110.8566, -7.5601],
                ]
            ],
        }
    )
    df_rdtr = pd.DataFrame(
        [
            {"zone_group": "residential", "namobj": "A", "kecamatan": "JEBRES", "kelurahan": "JEBRES", "geom_json": poly_a},
            {"zone_group": "commercial", "namobj": "B", "kecamatan": "PASAR KLIWON", "kelurahan": "KEDUNG LUMBU", "geom_json": poly_b},
            {"zone_group": "residential", "namobj": "EMPTY", "kecamatan": "", "kelurahan": "", "geom_json": poly_empty},
        ]
    )
    cells = pd.DataFrame(
        [
            {
                "h3_id": "cell_ok",
                "lat": -7.5695,
                "lon": 110.8705,
                "kelurahan_name": "KEDUNG LUMBU",
                "kecamatan_name": "PASAR KLIWON",
            },
            {
                "h3_id": "cell_sliver",
                "lat": -7.5600,
                "lon": 110.85695,  # ~50 m east of poly_a outside polygon
                "kelurahan_name": "",
                "kecamatan_name": "",
            },
        ]
    )
    filled = fill_missing_admin_from_nearest(cells, df_rdtr)
    by_id = filled.set_index("h3_id")
    assert by_id.loc["cell_ok", "kelurahan_name"] == "KEDUNG LUMBU"
    assert by_id.loc["cell_ok", "kecamatan_name"] == "PASAR KLIWON"
    assert by_id.loc["cell_sliver", "kelurahan_name"] == "JEBRES"
    assert by_id.loc["cell_sliver", "kecamatan_name"] == "JEBRES"


def test_all_core_cells_have_non_empty_kelurahan_and_kecamatan():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        total, blank_cnt = con.execute(
            """
            SELECT
                COUNT(*),
                SUM(
                    CASE
                        WHEN TRIM(COALESCE(kelurahan_name, '')) = ''
                          OR TRIM(COALESCE(kecamatan_name, '')) = ''
                        THEN 1 ELSE 0
                    END
                )
            FROM h3_cells
            """
        ).fetchone()
    assert int(total) == 469, f"Expected 469 core cells, got {total}"
    assert int(blank_cnt) == 0, f"Expected 0 blank kelurahan/kecamatan cells, got {blank_cnt}"


def test_build_wp_viirs_ablation_frame_is_leak_free():
    row = {feat: 1.5 for feat in SUITABILITY_FEATURES}
    row["wp_pop_2025"] = 1234.5
    row["wp_youth_share"] = 0.31
    row["viirs_ntl_2025"] = 22.4
    core = pd.DataFrame([row])

    X_ab = build_wp_viirs_ablation_frame(core)
    assert "est_population" not in X_ab.columns
    assert "wp_pop_2025" in X_ab.columns
    assert "wp_youth_share" in X_ab.columns
    assert "viirs_ntl_2025" in X_ab.columns
    assert len(X_ab.columns) == len(SUITABILITY_FEATURES) + 2
    assert not X_ab.isna().any().any()

    forbidden = ("target_count", "huff_comp", "comp_count", "supply_demand")
    for col in X_ab.columns:
        for bad in forbidden:
            assert bad not in col, f"Target-derived leakage feature '{col}' found in ablation frame!"


def test_model_benchmarks_includes_scenario_8_and_snapshot_tables():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        bm_rows = con.execute(
            "SELECT model_name, feature_set FROM model_benchmarks WHERE category = 'coffee_shop'"
        ).fetchall()
        assert len(bm_rows) == 8, f"Expected 8 coffee_shop benchmark rows, got {len(bm_rows)}"
        assert any(
            fs == "full_wp_viirs" and mn == "Ablasi WorldPop 2025 + VIIRS 2025"
            for mn, fs in bm_rows
        ), f"Scenario 8 missing from coffee_shop benchmarks: {bm_rows}"

        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        for tbl in ("snapshots", "cell_snapshots", "poi_snapshots"):
            assert tbl in tables, f"Missing table {tbl} in {DB_PATH}"
            cnt = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
            assert cnt > 0, f"Expected non-empty table {tbl}, got 0 rows"
