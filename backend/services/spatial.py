"""Read-only DuckDB query & counterfactual search service for GeoPulse."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Optional

import duckdb
import h3

from backend.schemas import (
    CategoryMetrics,
    CategoryType,
    CounterfactualCellSummary,
    CounterfactualResponse,
    HexCellSummary,
    InspectResponse,
    NearbyPoi,
    ShapContribution,
    ShapDeltaItem,
)

CATEGORY_LABELS: dict[str, str] = {
    "coffee_shop": "Coffee Shop / Cafe",
    "laundry": "Laundry & Binatu",
    "minimarket": "Minimarket & Ritel",
}

FEATURE_LABELS: dict[str, str] = {
    "non_target_pois": "Kepadatan POI Sekitar (Non-Kompetitor)",
    "edu": "Klaster Kampus & Sekolah",
    "food_non_target": "Aglomerasi Kuliner Sekitar",
    "retail": "Aktivitas Ritel Sekitar",
    "road_segments": "Kepadatan Jaringan Jalan",
    "major_roads": "Akses Jalan Arteri / Kolektor",
    "oneway_ratio": "Rasio Pembatasan / Satu Arah",
    "huff_comp_index_lto": "Indeks Tekanan Kompetitor (Huff)",
    "comp_count_1km_lto": "Jumlah Kompetitor (Radius 1 km)",
    "demand_pull_2km": "Tarikan Demand (Radius 2 km)",
    "supply_demand_ratio": "Rasio Suplai vs Demand",
    "lag1_non_target_pois": "Spillover POI Tetangga (Ring-1)",
    "lag1_road_segments": "Konektivitas Jalan Tetangga (Ring-1)",
    "lag2_non_target_pois": "Spillover POI Kawasan (Ring-2)",
}


def decision_status(suitability: float, risk: float) -> str:
    if risk >= 65.0:
        return "Oversaturated — Hindari"
    if risk >= 35.0:
        return "Waspada Kompetisi"
    if suitability >= 50.0:
        return "Layak Ekspansi"
    return "Potensi Moderat"


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, max(0.0, a))))


class SpatialService:
    def __init__(self, db_path: Path):
        self.db_path = db_path

    def _connect(self) -> duckdb.DuckDBPyConnection:
        return duckdb.connect(str(self.db_path), read_only=True)

    def get_categories_metrics(self) -> list[CategoryMetrics]:
        with self._connect() as con:
            rows = con.execute(
                """
                SELECT category, roc_auc, pr_auc, ndcg_at_10, morans_i,
                       n_cells, n_positive, overture_release, updated_at
                FROM model_metrics
                ORDER BY CASE category
                    WHEN 'coffee_shop' THEN 1
                    WHEN 'laundry' THEN 2
                    ELSE 3 END
                """
            ).fetchall()
        return [
            CategoryMetrics(
                category=r[0],
                label=CATEGORY_LABELS.get(r[0], r[0]),
                roc_auc=float(r[1]),
                pr_auc=float(r[2]),
                ndcg_at_10=float(r[3]),
                morans_i=float(r[4]),
                n_cells=int(r[5]),
                n_positive=int(r[6]),
                overture_release=str(r[7]),
                updated_at=str(r[8]),
            )
            for r in rows
        ]

    def get_hexgrid(self, category: CategoryType, risk_filter: str = "all") -> list[HexCellSummary]:
        where_extra = ""
        if risk_filter == "low":
            where_extra = "AND p.cannibalization_risk < 35.0"
        elif risk_filter == "moderate":
            where_extra = "AND p.cannibalization_risk >= 35.0 AND p.cannibalization_risk <= 65.0"
        elif risk_filter == "high":
            where_extra = "AND p.cannibalization_risk > 65.0"

        with self._connect() as con:
            rows = con.execute(
                f"""
                SELECT c.h3_id, c.zone_name, c.lat, c.lon,
                       p.target_count, c.total_pois, c.road_segments,
                       p.suitability_score, p.cannibalization_risk, p.net_feasibility
                FROM cell_predictions p
                JOIN h3_cells c ON c.h3_id = p.h3_id
                WHERE p.category = ? {where_extra}
                ORDER BY p.net_feasibility DESC
                """,
                [category],
            ).fetchall()

        return [
            HexCellSummary(
                h3_id=r[0],
                zone_name=r[1],
                lat=float(r[2]),
                lon=float(r[3]),
                target_count=int(r[4]),
                total_pois=int(r[5]),
                road_segments=int(r[6]),
                suitability_score=float(r[7]),
                cannibalization_risk=float(r[8]),
                net_feasibility=float(r[9]),
                decision_status=decision_status(float(r[7]), float(r[8])),
            )
            for r in rows
        ]

    def inspect_cell(self, h3_id: str, category: CategoryType) -> Optional[InspectResponse]:
        with self._connect() as con:
            row = con.execute(
                """
                SELECT c.h3_id, p.category, c.zone_name, c.lat, c.lon,
                       p.suitability_score, p.cannibalization_risk, p.net_feasibility,
                       p.target_count, p.comp_count_1km_lto, p.non_target_pois,
                       p.edu, p.food_non_target, p.retail,
                       p.road_segments, p.major_roads, p.oneway_ratio,
                       p.huff_comp_index_lto, p.demand_pull_2km, p.supply_demand_ratio,
                       p.shap_base_value, p.shap_json
                FROM cell_predictions p
                JOIN h3_cells c ON c.h3_id = p.h3_id
                WHERE p.h3_id = ? AND p.category = ?
                """,
                [h3_id, category],
            ).fetchone()
            if not row:
                return None

            ring_cells = list(h3.grid_disk(h3_id, 2))
            placeholders = ",".join(["?"] * len(ring_cells))
            poi_rows = con.execute(
                f"""
                SELECT poi_id, name, basic_category, taxonomy_primary, category_tags,
                       demand_group, confidence, lat, lon
                FROM poi_entities
                WHERE h3_id IN ({placeholders}) AND name != ''
                ORDER BY confidence DESC
                LIMIT 250
                """,
                ring_cells,
            ).fetchall()

        feat_values = {
            "non_target_pois": float(row[10]),
            "edu": float(row[11]),
            "food_non_target": float(row[12]),
            "retail": float(row[13]),
            "road_segments": float(row[14]),
            "major_roads": float(row[15]),
            "oneway_ratio": float(row[16]),
            "huff_comp_index_lto": float(row[17]),
            "comp_count_1km_lto": float(row[9]),
            "demand_pull_2km": float(row[18]),
            "supply_demand_ratio": float(row[19]),
        }
        shap_dict: dict[str, float] = json.loads(row[21])
        shap_items = []
        for feat, sval in shap_dict.items():
            shap_items.append(
                ShapContribution(
                    feature=feat,
                    label=FEATURE_LABELS.get(feat, feat),
                    value=round(feat_values.get(feat, 0.0), 3),
                    shap_value=round(float(sval), 4),
                    direction="positive" if sval >= 0 else "negative",
                )
            )
        shap_items.sort(key=lambda item: abs(item.shap_value), reverse=True)

        clat, clon = float(row[3]), float(row[4])
        competitors: list[NearbyPoi] = []
        demands: list[NearbyPoi] = []
        for pr in poi_rows:
            dist = haversine_m(clat, clon, float(pr[7]), float(pr[8]))
            tags = str(pr[4] or "")
            is_comp = category in tags.split(",")
            item = NearbyPoi(
                poi_id=str(pr[0]),
                name=str(pr[1]),
                role="COMPETITOR" if is_comp else "DEMAND",
                sub_category=str(pr[3] or pr[2] or pr[5]),
                lat=float(pr[7]),
                lon=float(pr[8]),
                distance_m=round(dist, 1),
                confidence=round(float(pr[6]), 2),
            )
            if is_comp:
                competitors.append(item)
            else:
                demands.append(item)

        competitors.sort(key=lambda x: x.distance_m)
        demands.sort(key=lambda x: x.distance_m)
        nearby = competitors[:8] + demands[:10]

        suit, risk = float(row[5]), float(row[6])
        return InspectResponse(
            h3_id=row[0],
            category=row[1],
            zone_name=row[2],
            lat=clat,
            lon=clon,
            suitability_score=suit,
            cannibalization_risk=risk,
            net_feasibility=float(row[7]),
            decision_status=decision_status(suit, risk),
            target_count=int(row[8]),
            comp_count_1km_lto=int(row[9]),
            non_target_pois=int(row[10]),
            edu_count=int(row[11]),
            food_non_target=int(row[12]),
            retail_count=int(row[13]),
            road_segments=int(row[14]),
            major_roads=int(row[15]),
            oneway_ratio=round(float(row[16]), 3),
            huff_comp_index_lto=round(float(row[17]), 3),
            demand_pull_2km=round(float(row[18]), 2),
            supply_demand_ratio=round(float(row[19]), 4),
            shap_base_value=float(row[20]),
            shap_contributions=shap_items[:10],
            nearby_pois=nearby,
        )

    def find_counterfactual(
        self, h3_id: str, category: CategoryType, max_shift_meters: int = 1000
    ) -> Optional[CounterfactualResponse]:
        # H3 Res-9 edge ~174m, ring distance ~300m -> ring k=4..8 covers up to 2.5km safely
        max_ring = min(9, max(3, int(math.ceil(max_shift_meters / 260.0)) + 1))
        disk_cells = list(h3.grid_disk(h3_id, max_ring))
        placeholders = ",".join(["?"] * len(disk_cells))

        with self._connect() as con:
            rows = con.execute(
                f"""
                SELECT c.h3_id, c.zone_name, c.lat, c.lon,
                       p.suitability_score, p.cannibalization_risk, p.net_feasibility,
                       p.shap_json, p.huff_comp_index_lto, p.comp_count_1km_lto,
                       p.demand_pull_2km, p.oneway_ratio
                FROM cell_predictions p
                JOIN h3_cells c ON c.h3_id = p.h3_id
                WHERE p.category = ? AND p.h3_id IN ({placeholders})
                """,
                [category, *disk_cells],
            ).fetchall()

        by_id = {r[0]: r for r in rows}
        if h3_id not in by_id:
            return None

        orig = by_id[h3_id]
        olat, olon = float(orig[2]), float(orig[3])
        o_suit, o_risk, o_net = float(orig[4]), float(orig[5]), float(orig[6])
        o_shap: dict[str, float] = json.loads(orig[7])

        candidates = []
        for cid, cand in by_id.items():
            if cid == h3_id:
                continue
            dist_m = haversine_m(olat, olon, float(cand[2]), float(cand[3]))
            if dist_m <= max_shift_meters:
                candidates.append((dist_m, cand))

        if not candidates:
            return None

        # Prioritize candidates that reduce cannibalization risk while maximizing net_feasibility
        safer = [item for item in candidates if float(item[1][5]) < o_risk]
        pool = safer if safer else candidates
        best_dist, best = max(
            pool,
            key=lambda item: (float(item[1][6]) - 0.15 * float(item[1][5]), -item[0]),
        )

        b_suit, b_risk, b_net = float(best[4]), float(best[5]), float(best[6])
        b_shap: dict[str, float] = json.loads(best[7])

        # Top-3 SHAP & metric drivers explaining why the shift improves viability
        deltas: list[ShapDeltaItem] = []
        comp_drop = float(orig[8]) - float(best[8])
        for feat in o_shap:
            d_val = float(b_shap.get(feat, 0.0)) - float(o_shap.get(feat, 0.0))
            if feat in ("huff_comp_index_lto", "comp_count_1km_lto", "supply_demand_ratio") and comp_drop > 0:
                expl = f"Tekanan kompetitor Huff turun di sel tujuan (selisih SHAP {d_val:+.3f})"
            elif feat == "oneway_ratio":
                expl = f"Akses jalan & friksi satu arah berubah ({float(best[11]):.1%} vs {float(orig[11]):.1%})"
            elif d_val >= 0:
                expl = f"Kontribusi positif terhadap kelayakan lokasi meningkat ({d_val:+.3f})"
            else:
                expl = f"Trade-off faktor spasial pada sel baru ({d_val:+.3f})"
            deltas.append(
                ShapDeltaItem(
                    feature=feat,
                    label=FEATURE_LABELS.get(feat, feat),
                    delta_shap=round(d_val, 4),
                    explanation=expl,
                )
            )

        deltas.sort(key=lambda x: abs(x.delta_shap), reverse=True)
        # Ensure risk reduction explanation appears clearly if competition dropped significantly
        top_deltas = deltas[:3]

        return CounterfactualResponse(
            category=category,
            origin=CounterfactualCellSummary(
                h3_id=orig[0],
                zone_name=orig[1],
                lat=olat,
                lon=olon,
                suitability_score=o_suit,
                cannibalization_risk=o_risk,
                net_feasibility=o_net,
                decision_status=decision_status(o_suit, o_risk),
            ),
            recommended_shift=CounterfactualCellSummary(
                h3_id=best[0],
                zone_name=best[1],
                lat=float(best[2]),
                lon=float(best[3]),
                suitability_score=b_suit,
                cannibalization_risk=b_risk,
                net_feasibility=b_net,
                decision_status=decision_status(b_suit, b_risk),
            ),
            shift_distance_m=round(best_dist, 1),
            est_travel_min=round(max(0.8, best_dist / 280.0), 1),
            net_gain=round(b_net - o_net, 2),
            risk_reduction=round(o_risk - b_risk, 2),
            top_shap_deltas=top_deltas,
        )
