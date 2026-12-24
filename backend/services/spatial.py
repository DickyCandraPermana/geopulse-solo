"""Read-only DuckDB query & counterfactual search service for GeoPulse."""

from __future__ import annotations

import json
import math
import threading
from pathlib import Path
from typing import Optional

import duckdb
import h3

from backend.schemas import (
    BoundaryResponse,
    CategoryMetrics,
    CategoryType,
    CounterfactualCellSummary,
    CounterfactualResponse,
    ForecastHistoryPoint,
    ForecastHorizonPoint,
    ForecastResponse,
    ForecastValidationSummary,
    HexCellSummary,
    InspectResponse,
    ModelBenchmark,
    NearbyPoi,
    RoadsResponse,
    SearchResultItem,
    ShapContribution,
    ShapDeltaItem,
)
from backend.services.unit_economics import build_demographic_profile

CATEGORY_LABELS: dict[str, str] = {
    "coffee_shop": "Coffee Shop / Cafe",
    "laundry": "Laundry & Binatu",
    "minimarket": "Minimarket & Ritel",
}

SUITABILITY_FEATURES: list[str] = [
    "non_target_pois",
    "edu",
    "food_non_target",
    "retail",
    "office_health",
    "est_population",
    "kos_dorm_count",
    "res_buildings",
    "building_coverage",
    "road_segments",
    "major_roads",
    "residential_roads",
    "restricted_road_ratio",
    "dist_campus_km",
    "demand_pull_2km",
    "lag1_non_target_pois",
    "lag1_population",
    "lag2_res_buildings",
    "rdtr_comm_share",
    "perwali_nsr_jt",
    "bst_stops_500m",
]

FEATURE_LABELS: dict[str, str] = {
    "non_target_pois": "Kepadatan POI Sekitar (Non-Kompetitor)",
    "edu": "Klaster Kampus & Sekolah",
    "food_non_target": "Aglomerasi Kuliner Sekitar",
    "retail": "Aktivitas Ritel Sekitar",
    "office_health": "Perkantoran, Bank & Fasilitas Kesehatan",
    "est_population": "Perkiraan Penduduk Sekitar (Kontur)",
    "kos_dorm_count": "Klaster Kos & Asrama",
    "res_buildings": "Bangunan Hunian / Kos (20–160 m²)",
    "building_coverage": "Rasio Tutupan Bangunan (BCR)",
    "road_segments": "Kepadatan Jaringan Jalan",
    "major_roads": "Akses Jalan Arteri / Kolektor",
    "residential_roads": "Jalan Lingkungan & Permukiman",
    "restricted_road_ratio": "Rasio Segmen Jalan Terbatas",
    "dist_campus_km": "Jarak ke Kampus Terdekat (km)",
    "demand_pull_2km": "Tarikan Demand Eksogen (Radius 2 km)",
    "lag1_non_target_pois": "Spillover POI Tetangga (Ring-1)",
    "lag1_population": "Kepadatan Penduduk Tetangga (Ring-1)",
    "lag2_res_buildings": "Kepadatan Hunian Kawasan (Ring-2)",
    "rdtr_comm_share": "Porsi Zona Perdagangan & Jasa (RDTR)",
    "perwali_nsr_jt": "Kelas Kawasan Jalan (Perwali 24/2024)",
    "bst_stops_500m": "Halte BST dalam Radius 500 m",
}


def decision_status(suitability: float, risk: float) -> str:
    if risk >= 65.0:
        return "Oversaturated — Hindari"
    if risk >= 35.0:
        return "Waspada Kompetisi"
    if suitability >= 50.0:
        return "Layak Ekspansi"
    return "Potensi Moderat"


def compute_road_access_score(
    major_roads: int,
    road_segments: int,
    bst_stops_500m: int,
    restricted_road_ratio: float,
) -> float:
    s_major = min(1.0, max(0.0, major_roads / 18.0))
    s_seg = min(1.0, max(0.0, road_segments / 90.0))
    s_bst = min(1.0, max(0.0, bst_stops_500m / 25.0))
    s_open = max(0.0, min(1.0, 1.0 - restricted_road_ratio))
    return round(100.0 * (0.45 * s_major + 0.25 * s_seg + 0.20 * s_bst + 0.10 * s_open), 1)


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, max(0.0, a))))


def _is_finite_number(value: object) -> bool:
    if value is None:
        return False
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def _finite_float(value: object, default: float = 0.0) -> float:
    if not _is_finite_number(value):
        return default
    return float(value)


def _finite_int(value: object, default: int = 0) -> int:
    if not _is_finite_number(value):
        return default
    return int(round(float(value)))


def _format_feature_val(feat: str, val: float) -> str:
    if feat in ("building_coverage", "restricted_road_ratio", "rdtr_comm_share"):
        return f"{val * 100:.1f}%"
    if feat == "perwali_nsr_jt":
        return f"Rp {val:.1f} jt"
    if feat in ("demand_pull_2km", "lag1_building_area"):
        return f"{val:,.0f}"
    if val == int(val):
        return f"{int(val)}"
    return f"{val:.1f}"


class SpatialService:
    def __init__(self, db_path: Path):
        self.db_path = db_path
        self._lock = threading.Lock()
        self._con: Optional[duckdb.DuckDBPyConnection] = None
        self._db_fingerprint: tuple[int, int] | None = None
        self._roads_cache: dict[str, RoadsResponse] = {}

    def _current_db_fingerprint(self) -> tuple[int, int]:
        st = self.db_path.stat()
        return (st.st_ino, st.st_mtime_ns)

    def _reload_if_changed_unlocked(self) -> bool:
        """Reload read-only DuckDB connection if the backing file changed on disk.

        Caller must hold ``self._lock``.
        """
        fp = self._current_db_fingerprint()
        if self._con is None:
            self._con = duckdb.connect(str(self.db_path), read_only=True)
            self._db_fingerprint = fp
            self._roads_cache.clear()
            return True
        if fp != self._db_fingerprint:
            # [INVARIANT] Close old inode handle and invalidate caches before reopening
            # so atomic os.replace() swaps never serve stale rows or leak descriptors.
            try:
                self._con.close()
            except Exception:
                pass
            self._con = None
            self._db_fingerprint = None
            self._roads_cache.clear()
            self._con = duckdb.connect(str(self.db_path), read_only=True)
            self._db_fingerprint = fp
            return True
        return False

    def reload_if_changed(self) -> bool:
        with self._lock:
            return self._reload_if_changed_unlocked()

    def _cursor(self) -> duckdb.DuckDBPyConnection:
        with self._lock:
            if self._con is None:
                self._con = duckdb.connect(str(self.db_path), read_only=True)
                self._db_fingerprint = self._current_db_fingerprint()
            else:
                self._reload_if_changed_unlocked()
            return self._con.cursor()

    def close(self) -> None:
        with self._lock:
            if self._con is not None:
                self._con.close()
                self._con = None
            self._db_fingerprint = None
            self._roads_cache.clear()

    def get_categories_metrics(self) -> list[CategoryMetrics]:
        with self._cursor() as cur:
            rows = cur.execute(
                """
                SELECT category, champion_model, roc_auc, pr_auc, ndcg_at_10, morans_i, morans_p_value,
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
                champion_model=str(r[1]),
                roc_auc=float(r[2]),
                pr_auc=float(r[3]),
                ndcg_at_10=float(r[4]),
                morans_i=float(r[5]),
                morans_p_value=float(r[6]),
                n_cells=int(r[7]),
                n_positive=int(r[8]),
                overture_release=str(r[9]),
                updated_at=str(r[10]),
            )
            for r in rows
        ]

    def get_benchmarks(self, category: Optional[CategoryType] = None) -> list[ModelBenchmark]:
        where_clause = "WHERE category = ?" if category else ""
        params = [category] if category else []
        with self._cursor() as cur:
            rows = cur.execute(
                f"""
                SELECT category, model_name, feature_set, roc_auc, pr_auc,
                       ndcg_at_10, brier_score, morans_i
                FROM model_benchmarks
                {where_clause}
                ORDER BY CASE category
                    WHEN 'coffee_shop' THEN 1
                    WHEN 'laundry' THEN 2
                    ELSE 3 END, roc_auc DESC
                """,
                params,
            ).fetchall()
        return [
            ModelBenchmark(
                category=r[0],
                model_name=str(r[1]),
                feature_set=str(r[2]),
                roc_auc=float(r[3]),
                pr_auc=float(r[4]),
                ndcg_at_10=float(r[5]),
                brier_score=float(r[6]),
                morans_i=float(r[7]),
            )
            for r in rows
        ]

    def get_boundary(self) -> Optional[BoundaryResponse]:
        with self._cursor() as cur:
            row = cur.execute("SELECT name, area_km2, geojson FROM admin_boundary LIMIT 1").fetchone()
        if not row:
            return None
        return BoundaryResponse(
            name=str(row[0]),
            area_km2=float(row[1]),
            geojson=json.loads(str(row[2])),
        )

    def get_official_roads(self, tier: str = "major") -> RoadsResponse:
        if tier in self._roads_cache:
            return self._roads_cache[tier]

        where_clause = (
            "WHERE road_class IN ('arteri_primer', 'arteri_sekunder', 'kolektor_primer', 'kolektor_sekunder')"
            if tier == "major"
            else ""
        )
        with self._cursor() as cur:
            tables = {r[0] for r in cur.execute("SHOW TABLES").fetchall()}
            if "official_roads" not in tables:
                return RoadsResponse(count=0, geojson={"type": "FeatureCollection", "features": []})
            rows = cur.execute(
                f"SELECT road_class, remark, geom_json FROM official_roads {where_clause}"
            ).fetchall()

        features: list[dict] = []
        for road_class, remark, geom_json in rows:
            rc = str(road_class or "")
            try:
                geom = json.loads(str(geom_json))
            except Exception:
                continue
            if geom.get("type") == "LineString" and isinstance(geom.get("coordinates"), list):
                geom["coordinates"] = [
                    [round(float(pt[0]), 5), round(float(pt[1]), 5)]
                    for pt in geom["coordinates"]
                    if len(pt) >= 2
                ]
            road_tier = (
                "arteri" if rc.startswith("arteri") else ("kolektor" if rc.startswith("kolektor") else "lokal")
            )
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "name": str(remark or ""),
                        "road_class": rc,
                        "tier": road_tier,
                    },
                    "geometry": geom,
                }
            )

        res = RoadsResponse(count=len(features), geojson={"type": "FeatureCollection", "features": features})
        self._roads_cache[tier] = res
        return res

    def search_locations(self, query: str = "", limit: int = 8) -> list[SearchResultItem]:
        q = query.strip().lower()
        results: list[SearchResultItem] = []

        with self._cursor() as cur:
            zone_rows = cur.execute(
                """
                SELECT zone_name, h3_id, lat, lon
                FROM (
                    SELECT zone_name, h3_id, lat, lon,
                           ROW_NUMBER() OVER (PARTITION BY zone_name ORDER BY total_pois DESC, road_segments DESC) AS rn
                    FROM h3_cells
                ) t
                WHERE rn = 1
                ORDER BY zone_name
                """
            ).fetchall()

            for zname, h3_id, lat, lon in zone_rows:
                if len(q) < 2 or q in str(zname).lower():
                    results.append(
                        SearchResultItem(
                            kind="zone",
                            label=str(zname),
                            sublabel="Kawasan di Kota Solo",
                            h3_id=str(h3_id),
                            lat=float(lat),
                            lon=float(lon),
                        )
                    )

            if len(q) >= 2 and len(results) < limit:
                like_pat = f"%{q}%"
                prefix_pat = f"{q}%"
                poi_rows = cur.execute(
                    """
                    SELECT p.name, p.taxonomy_primary, p.basic_category, c.zone_name, c.h3_id, c.lat, c.lon
                    FROM poi_entities p
                    JOIN h3_cells c ON c.h3_id = p.h3_id
                    WHERE p.name != '' AND LOWER(p.name) LIKE ?
                    ORDER BY CASE WHEN LOWER(p.name) LIKE ? THEN 0 ELSE 1 END,
                             p.confidence DESC
                    LIMIT ?
                    """,
                    [like_pat, prefix_pat, limit * 3],
                ).fetchall()

                seen: set[tuple[str, str]] = set()
                for pname, tax, bc, zname, h3_id, lat, lon in poi_rows:
                    key = (str(pname).lower(), str(h3_id))
                    if key in seen:
                        continue
                    seen.add(key)
                    cat_txt = str(tax or bc or "Tempat").replace("_", " ")
                    results.append(
                        SearchResultItem(
                            kind="poi",
                            label=str(pname),
                            sublabel=f"{cat_txt} · {zname}",
                            h3_id=str(h3_id),
                            lat=float(lat),
                            lon=float(lon),
                        )
                    )
                    if len(results) >= limit:
                        break

        return results[:limit]

    def get_hexgrid(self, category: CategoryType, risk_filter: str = "all") -> list[HexCellSummary]:
        where_extra = ""
        if risk_filter == "low":
            where_extra = "AND p.cannibalization_risk < 35.0"
        elif risk_filter == "moderate":
            where_extra = "AND p.cannibalization_risk >= 35.0 AND p.cannibalization_risk < 65.0"
        elif risk_filter == "high":
            where_extra = "AND p.cannibalization_risk >= 65.0"

        with self._cursor() as cur:
            rows = cur.execute(
                f"""
                SELECT c.h3_id, c.zone_name, c.kelurahan_name, c.commercial_zone_tier,
                       c.perwali_nsr_jt, c.rdtr_comm_share,
                       c.lat, c.lon, c.est_population,
                       p.target_count, c.total_pois, c.road_segments,
                       c.major_roads, c.bst_stops_500m, c.restricted_road_ratio,
                       p.suitability_score, p.cannibalization_risk,
                       p.post_entry_market_share, p.net_feasibility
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
                kelurahan_name=str(r[2] or ""),
                commercial_zone_tier=str(r[3] or "Zona C"),
                perwali_nsr_jt=float(r[4] or 2.2),
                rdtr_comm_share=float(r[5] or 0.0),
                lat=float(r[6]),
                lon=float(r[7]),
                est_population=int(r[8]),
                target_count=int(r[9]),
                total_pois=int(r[10]),
                road_segments=int(r[11]),
                major_roads=int(r[12] or 0),
                bst_stops_500m=int(r[13] or 0),
                restricted_road_ratio=round(float(r[14] or 0.0), 3),
                road_access_score=compute_road_access_score(
                    int(r[12] or 0),
                    int(r[11]),
                    int(r[13] or 0),
                    float(r[14] or 0.0),
                ),
                suitability_score=float(r[15]),
                cannibalization_risk=float(r[16]),
                post_entry_market_share=float(r[17]),
                net_feasibility=float(r[18]),
                decision_status=decision_status(float(r[15]), float(r[16])),
            )
            for r in rows
        ]

    def inspect_cell(self, h3_id: str, category: CategoryType) -> Optional[InspectResponse]:
        if not h3.is_valid_cell(h3_id):
            return None
        feat_sql = ", ".join(f"p.{col}" for col in SUITABILITY_FEATURES)
        with self._cursor() as cur:
            cell_cols = {
                str(r[0])
                for r in cur.execute("DESCRIBE h3_cells").fetchall()
            }
            optional_demo_cols = [
                col
                for col in (
                    "wp_adult_35_59",
                    "wp_senior_60p",
                    "wp_pop_1km",
                    "wp_youth_15_34_1km",
                    "wp_adult_35_59_1km",
                    "wp_senior_60p_1km",
                )
                if col in cell_cols
            ]
            demo_sql = (
                ", " + ", ".join(f"c.{col}" for col in optional_demo_cols)
                if optional_demo_cols
                else ""
            )
            rel = cur.execute(
                f"""
                SELECT c.h3_id, p.category, c.zone_name,
                       c.kelurahan_name, c.kecamatan_name,
                       c.commercial_zone_tier, c.commercial_zone_source,
                       c.rdtr_res_share, c.dist_ppk_km,
                       c.lat, c.lon,
                       c.wp_pop_2025, c.wp_youth_15_34, c.wp_youth_share, c.viirs_ntl_2025{demo_sql},
                       c.building_count, c.comm_buildings,
                       p.suitability_score, p.cannibalization_risk, p.post_entry_market_share,
                       p.captured_demand_post_entry, p.net_feasibility,
                       p.target_count, p.comp_count_1km_lto, p.huff_comp_index_lto,
                       p.supply_demand_ratio, p.shap_base_value, p.shap_json,
                       {feat_sql}
                FROM cell_predictions p
                JOIN h3_cells c ON c.h3_id = p.h3_id
                WHERE p.h3_id = ? AND p.category = ?
                """,
                [h3_id, category],
            )
            cols = [desc[0] for desc in rel.description]
            row_tuple = rel.fetchone()
            if not row_tuple:
                return None

            row = dict(zip(cols, row_tuple))

            ring_cells = list(h3.grid_disk(h3_id, 2))
            placeholders = ",".join(["?"] * len(ring_cells))
            poi_rows = cur.execute(
                f"""
                SELECT poi_id, name, basic_category, taxonomy_primary, category_tags,
                       demand_group, confidence, lat, lon,
                       source, address, phone, website, social, updated_at
                FROM poi_entities
                WHERE h3_id IN ({placeholders}) AND name != ''
                ORDER BY confidence DESC
                LIMIT 250
                """,
                ring_cells,
            ).fetchall()

        shap_dict: dict[str, float] = json.loads(str(row["shap_json"]))
        shap_items = []
        for feat, sval in shap_dict.items():
            fval = float(row.get(feat, 0.0))
            shap_items.append(
                ShapContribution(
                    feature=feat,
                    label=FEATURE_LABELS.get(feat, feat),
                    value=round(fval, 4),
                    shap_value=round(float(sval), 4),
                    direction="positive" if sval >= 0 else "negative",
                )
            )
        shap_items.sort(key=lambda item: abs(item.shap_value), reverse=True)

        clat, clon = float(row["lat"]), float(row["lon"])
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
                source=str(pr[9] or ""),
                address=str(pr[10] or ""),
                phone=str(pr[11] or ""),
                website=str(pr[12] or ""),
                social=str(pr[13] or ""),
                updated_at=str(pr[14] or ""),
            )
            if is_comp:
                competitors.append(item)
            else:
                demands.append(item)

        competitors.sort(key=lambda x: x.distance_m)
        demands.sort(key=lambda x: x.distance_m)
        nearby = competitors[:8] + demands[:10]

        suit = float(row["suitability_score"])
        risk = float(row["cannibalization_risk"])
        wp_pop_2025 = _finite_float(row.get("wp_pop_2025"))
        wp_youth_15_34 = _finite_float(row.get("wp_youth_15_34"))
        wp_adult_35_59 = _finite_float(row.get("wp_adult_35_59"))
        wp_senior_60p = _finite_float(row.get("wp_senior_60p"))
        wp_pop_1km = _finite_float(row.get("wp_pop_1km")) or wp_pop_2025
        wp_youth_15_34_1km = _finite_float(row.get("wp_youth_15_34_1km")) or wp_youth_15_34
        wp_adult_35_59_1km = _finite_float(row.get("wp_adult_35_59_1km")) or wp_adult_35_59
        wp_senior_60p_1km = _finite_float(row.get("wp_senior_60p_1km")) or wp_senior_60p
        viirs_ntl_2025 = _finite_float(row.get("viirs_ntl_2025"))
        demo_profile = build_demographic_profile(
            wp_pop_1km=wp_pop_1km,
            wp_youth_15_34_1km=wp_youth_15_34_1km,
            wp_adult_35_59_1km=wp_adult_35_59_1km,
            wp_senior_60p_1km=wp_senior_60p_1km,
            post_entry_market_share=float(row["post_entry_market_share"]),
            dist_campus_km=float(row["dist_campus_km"]),
            edu_count=int(row["edu"]),
            kos_dorm_count=int(row["kos_dorm_count"]),
            office_health_count=int(row["office_health"]),
            bst_stops_500m=int(row.get("bst_stops_500m") or 0),
            rdtr_comm_share=float(row.get("rdtr_comm_share") or 0.0),
            viirs_ntl_2025=viirs_ntl_2025,
            food_non_target=int(row["food_non_target"]),
            retail_count=int(row["retail"]),
            res_buildings=int(row["res_buildings"]),
            rdtr_res_share=float(row.get("rdtr_res_share") or 0.0),
        )
        return InspectResponse(
            h3_id=str(row["h3_id"]),
            category=row["category"],
            zone_name=str(row["zone_name"]),
            kelurahan_name=str(row.get("kelurahan_name") or ""),
            kecamatan_name=str(row.get("kecamatan_name") or ""),
            commercial_zone_tier=str(row.get("commercial_zone_tier") or "Zona C"),
            commercial_zone_source=str(row.get("commercial_zone_source") or "rdtr_inferred"),
            perwali_nsr_jt=round(float(row.get("perwali_nsr_jt") or 2.2), 2),
            rdtr_comm_share=round(float(row.get("rdtr_comm_share") or 0.0), 4),
            rdtr_res_share=round(float(row.get("rdtr_res_share") or 0.0), 4),
            dist_ppk_km=round(float(row.get("dist_ppk_km") or 0.0), 2),
            bst_stops_500m=int(row.get("bst_stops_500m") or 0),
            lat=clat,
            lon=clon,
            suitability_score=suit,
            cannibalization_risk=risk,
            post_entry_market_share=float(row["post_entry_market_share"]),
            captured_demand_post_entry=round(float(row["captured_demand_post_entry"]), 2),
            net_feasibility=float(row["net_feasibility"]),
            decision_status=decision_status(suit, risk),
            target_count=int(row["target_count"]),
            comp_count_1km_lto=int(row["comp_count_1km_lto"]),
            non_target_pois=int(row["non_target_pois"]),
            edu_count=int(row["edu"]),
            food_non_target=int(row["food_non_target"]),
            retail_count=int(row["retail"]),
            office_health_count=int(row["office_health"]),
            est_population=int(row["est_population"]),
            wp_pop_2025=round(wp_pop_2025, 1),
            wp_youth_15_34=round(wp_youth_15_34, 1),
            wp_adult_35_59=round(wp_adult_35_59, 1),
            wp_senior_60p=round(wp_senior_60p, 1),
            wp_youth_share=round(float(row.get("wp_youth_share") or 0.0), 4),
            wp_pop_1km=round(wp_pop_1km, 1),
            wp_youth_15_34_1km=round(wp_youth_15_34_1km, 1),
            wp_adult_35_59_1km=round(wp_adult_35_59_1km, 1),
            wp_senior_60p_1km=round(wp_senior_60p_1km, 1),
            demographic_profile=demo_profile,
            viirs_ntl_2025=round(viirs_ntl_2025, 2),
            kos_dorm_count=int(row["kos_dorm_count"]),
            dist_campus_km=round(float(row["dist_campus_km"]), 2),
            building_count=int(row["building_count"]),
            res_buildings=int(row["res_buildings"]),
            comm_buildings=int(row["comm_buildings"]),
            building_coverage=round(float(row["building_coverage"]), 4),
            road_segments=int(row["road_segments"]),
            major_roads=int(row["major_roads"]),
            residential_roads=int(row["residential_roads"]),
            restricted_road_ratio=round(float(row["restricted_road_ratio"]), 3),
            huff_comp_index_lto=round(float(row["huff_comp_index_lto"]), 3),
            demand_pull_2km=round(float(row["demand_pull_2km"]), 2),
            supply_demand_ratio=round(float(row["supply_demand_ratio"]), 4),
            shap_base_value=float(row["shap_base_value"]),
            shap_contributions=shap_items[:10],
            nearby_pois=nearby,
        )

    def find_counterfactual(
        self, h3_id: str, category: CategoryType, max_shift_meters: int = 1000
    ) -> Optional[CounterfactualResponse]:
        if not h3.is_valid_cell(h3_id):
            return None
        # H3 Res-9 edge ~174m, ring distance ~300m -> ring k=3..9 covers up to 2.5km safely
        max_ring = min(9, max(3, int(math.ceil(max_shift_meters / 260.0)) + 1))
        disk_cells = list(h3.grid_disk(h3_id, max_ring))
        placeholders = ",".join(["?"] * len(disk_cells))
        feat_sql = ", ".join(f"p.{col}" for col in SUITABILITY_FEATURES)

        with self._cursor() as cur:
            rel = cur.execute(
                f"""
                SELECT c.h3_id, c.zone_name, c.lat, c.lon,
                       p.suitability_score, p.cannibalization_risk, p.post_entry_market_share,
                       p.captured_demand_post_entry, p.net_feasibility, p.shap_json,
                       {feat_sql}
                FROM cell_predictions p
                JOIN h3_cells c ON c.h3_id = p.h3_id
                WHERE p.category = ? AND p.h3_id IN ({placeholders})
                """,
                [category, *disk_cells],
            )
            cols = [desc[0] for desc in rel.description]
            rows = [dict(zip(cols, r)) for r in rel.fetchall()]

        by_id = {str(r["h3_id"]): r for r in rows}
        if h3_id not in by_id:
            return None

        orig = by_id[h3_id]
        olat, olon = float(orig["lat"]), float(orig["lon"])
        o_suit = float(orig["suitability_score"])
        o_risk = float(orig["cannibalization_risk"])
        o_share = float(orig["post_entry_market_share"])
        o_cap = float(orig["captured_demand_post_entry"])
        o_net = float(orig["net_feasibility"])
        o_shap: dict[str, float] = json.loads(str(orig["shap_json"]))

        candidates: list[tuple[float, dict]] = []
        for cid, cand in by_id.items():
            if cid == h3_id:
                continue
            dist_m = haversine_m(olat, olon, float(cand["lat"]), float(cand["lon"]))
            if dist_m <= max_shift_meters:
                candidates.append((dist_m, cand))

        if not candidates:
            return None

        # Candidate selection without double-penalizing risk (net_feasibility already balances suit & share)
        better_and_safer = [
            item
            for item in candidates
            if float(item[1]["net_feasibility"]) > o_net and float(item[1]["cannibalization_risk"]) < o_risk
        ]
        if o_risk < 35.0:
            meaningfully_better_low = [
                item
                for item in candidates
                if float(item[1]["net_feasibility"]) > o_net + 2.0
                and float(item[1]["cannibalization_risk"]) < 35.0
            ]
            pool = (
                better_and_safer
                if any(float(item[1]["net_feasibility"]) > o_net + 2.0 for item in better_and_safer)
                else (meaningfully_better_low if meaningfully_better_low else candidates)
            )
        else:
            safer = [item for item in candidates if float(item[1]["cannibalization_risk"]) < o_risk]
            pool = better_and_safer if better_and_safer else (safer if safer else candidates)

        best_dist, best = max(
            pool,
            key=lambda item: (float(item[1]["net_feasibility"]), -item[0]),
        )

        b_suit = float(best["suitability_score"])
        b_risk = float(best["cannibalization_risk"])
        b_share = float(best["post_entry_market_share"])
        b_cap = float(best["captured_demand_post_entry"])
        b_net = float(best["net_feasibility"])
        b_shap: dict[str, float] = json.loads(str(best["shap_json"]))

        is_already_optimal = (b_net <= o_net and b_risk >= o_risk) or (
            o_risk < 35.0 and b_net <= o_net + 2.0
        )

        deltas: list[ShapDeltaItem] = []
        for feat in o_shap:
            d_val = float(b_shap.get(feat, 0.0)) - float(o_shap.get(feat, 0.0))
            orig_v = float(orig.get(feat, 0.0))
            cand_v = float(best.get(feat, 0.0))
            v_str = f"{_format_feature_val(feat, orig_v)} → {_format_feature_val(feat, cand_v)}"
            if d_val >= 0:
                expl = f"{v_str} mendorong kelayakan ({d_val:+.3f} log-odds)"
            else:
                expl = f"{v_str} menekan kelayakan ({d_val:+.3f} log-odds)"
            deltas.append(
                ShapDeltaItem(
                    feature=feat,
                    label=FEATURE_LABELS.get(feat, feat),
                    delta_shap=round(d_val, 4),
                    explanation=expl,
                )
            )

        deltas.sort(key=lambda x: abs(x.delta_shap), reverse=True)
        top_deltas = deltas[:3]

        cap_gain_pct = round(((b_cap - o_cap) / max(o_cap, 1e-6)) * 100.0, 1)

        return CounterfactualResponse(
            category=category,
            origin=CounterfactualCellSummary(
                h3_id=str(orig["h3_id"]),
                zone_name=str(orig["zone_name"]),
                lat=olat,
                lon=olon,
                suitability_score=o_suit,
                cannibalization_risk=o_risk,
                post_entry_market_share=o_share,
                net_feasibility=o_net,
                decision_status=decision_status(o_suit, o_risk),
            ),
            recommended_shift=CounterfactualCellSummary(
                h3_id=str(best["h3_id"]),
                zone_name=str(best["zone_name"]),
                lat=float(best["lat"]),
                lon=float(best["lon"]),
                suitability_score=b_suit,
                cannibalization_risk=b_risk,
                post_entry_market_share=b_share,
                net_feasibility=b_net,
                decision_status=decision_status(b_suit, b_risk),
            ),
            shift_distance_m=round(best_dist, 1),
            est_travel_min=round(max(0.8, best_dist / 280.0), 1),
            net_gain=round(b_net - o_net, 2),
            risk_reduction=round(o_risk - b_risk, 2),
            market_share_gain=round(b_share - o_share, 2),
            captured_demand_gain_pct=cap_gain_pct,
            is_already_optimal=is_already_optimal,
            top_shap_deltas=top_deltas,
        )

    def _synthesized_v1_snapshot(self, cur: duckdb.DuckDBPyConnection, tables: set[str]) -> dict[str, str]:
        overture_release = ""
        created_at = ""
        snapshot_id = "2026-11-18"
        if "model_metrics" in tables:
            row = cur.execute("SELECT overture_release, updated_at FROM model_metrics LIMIT 1").fetchone()
            if row:
                overture_release = str(row[0] or "")
                created_at = str(row[1] or "")
                if len(created_at) >= 10:
                    snapshot_id = created_at[:10]
        return {
            "snapshot_id": snapshot_id,
            "snapshot_date": snapshot_id,
            "overture_release": overture_release,
            "fsq_release": "",
            "osm_cutoff_date": "",
            "created_at": created_at,
        }

    def _snapshots_source_filter(self, cur: duckdb.DuckDBPyConnection) -> tuple[bool, str]:
        snap_cols = {r[0] for r in cur.execute("DESCRIBE snapshots").fetchall()}
        has_col = "source_completeness" in snap_cols
        where_clause = (
            "WHERE COALESCE(source_completeness, '') != 'osm_only_partial'"
            if has_col
            else ""
        )
        return has_col, where_clause

    def list_snapshots(self) -> list[dict[str, str]]:
        with self._cursor() as cur:
            tables = {r[0] for r in cur.execute("SHOW TABLES").fetchall()}
            if "snapshots" in tables:
                _, where_clause = self._snapshots_source_filter(cur)
                rows = cur.execute(
                    f"""
                    SELECT snapshot_id, snapshot_date, overture_release, fsq_release, osm_cutoff_date, created_at
                    FROM snapshots
                    {where_clause}
                    ORDER BY snapshot_date ASC, snapshot_id ASC
                    """
                ).fetchall()
                if rows:
                    return [
                        {
                            "snapshot_id": str(r[0]),
                            "snapshot_date": str(r[1]),
                            "overture_release": str(r[2] or ""),
                            "fsq_release": str(r[3] or ""),
                            "osm_cutoff_date": str(r[4] or ""),
                            "created_at": str(r[5] or ""),
                        }
                        for r in rows
                    ]
            return [self._synthesized_v1_snapshot(cur, tables)]

    def get_latest_snapshot_id(self) -> str:
        snaps = self.list_snapshots()
        return snaps[-1]["snapshot_id"] if snaps else "2026-11-18"

    def _snapshot_read_mode(
        self,
        cur: duckdb.DuckDBPyConnection,
        tables: set[str],
        snapshot_table: str,
        snapshot_id: str,
    ) -> str:
        has_snapshots = False
        has_source_col = False
        if "snapshots" in tables:
            has_source_col, where_clause = self._snapshots_source_filter(cur)
            has_snapshots = (
                cur.execute(f"SELECT COUNT(*) FROM snapshots {where_clause}").fetchone()[0] > 0
            )
        if snapshot_table in tables and has_snapshots:
            if has_source_col:
                is_complete = (
                    cur.execute(
                        """
                        SELECT COUNT(*)
                        FROM snapshots
                        WHERE snapshot_id = ?
                          AND COALESCE(source_completeness, '') != 'osm_only_partial'
                        """,
                        [snapshot_id],
                    ).fetchone()[0]
                    > 0
                )
                if not is_complete:
                    return "empty"
            return "snapshot"
        v1_snap_id = self._synthesized_v1_snapshot(cur, tables)["snapshot_id"]
        if snapshot_id == v1_snap_id:
            return "v1"
        return "empty"

    def get_snapshot_pois(
        self,
        snapshot_id: str,
        category: CategoryType,
        lat: float,
        lon: float,
        radius_m: float = 1000.0,
    ) -> list[dict]:
        center_h3 = h3.latlng_to_cell(float(lat), float(lon), 9)
        max_ring = max(1, int(math.ceil(max(0.0, float(radius_m)) / 250.0)) + 1)
        disk_cells = list(h3.grid_disk(center_h3, max_ring))
        placeholders = ",".join(["?"] * len(disk_cells))

        with self._cursor() as cur:
            tables = {r[0] for r in cur.execute("SHOW TABLES").fetchall()}
            mode = self._snapshot_read_mode(cur, tables, "poi_snapshots", snapshot_id)

            if mode == "snapshot":
                rows = cur.execute(
                    f"""
                    SELECT poi_id, name, basic_category, taxonomy_primary, category_tags,
                           demand_group, confidence, lat, lon, source
                    FROM poi_snapshots
                    WHERE snapshot_id = ? AND h3_id IN ({placeholders})
                    """,
                    [snapshot_id, *disk_cells],
                ).fetchall()
            elif mode == "v1" and "poi_entities" in tables:
                rows = cur.execute(
                    f"""
                    SELECT poi_id, name, basic_category, taxonomy_primary, category_tags,
                           demand_group, confidence, lat, lon, source
                    FROM poi_entities
                    WHERE h3_id IN ({placeholders})
                    """,
                    disk_cells,
                ).fetchall()
            else:
                return []

        results: list[dict] = []
        for poi_id, name, basic_cat, tax_prim, cat_tags, demand_grp, conf, plat, plo, src in rows:
            plat_f = float(plat)
            plon_f = float(plo)
            dist = haversine_m(float(lat), float(lon), plat_f, plon_f)
            if dist > radius_m:
                continue
            tags = [t.strip() for t in str(cat_tags or "").split(",") if t.strip()]
            role = "COMPETITOR" if category in tags else "DEMAND"
            results.append(
                {
                    "poi_id": str(poi_id),
                    "name": str(name or ""),
                    "role": role,
                    "sub_category": str(tax_prim or basic_cat or demand_grp or ""),
                    "lat": plat_f,
                    "lon": plon_f,
                    "distance_m": round(dist, 1),
                    "source": str(src or ""),
                    "confidence": round(float(conf or 0.0), 2),
                }
            )
        results.sort(key=lambda item: item["distance_m"])
        return results

    def get_snapshot_cell_metrics(
        self,
        snapshot_id: str,
        h3_id: str,
        category: CategoryType,
    ) -> Optional[dict]:
        with self._cursor() as cur:
            tables = {r[0] for r in cur.execute("SHOW TABLES").fetchall()}
            mode = self._snapshot_read_mode(cur, tables, "cell_snapshots", snapshot_id)

            if mode == "snapshot":
                rel = cur.execute(
                    """
                    SELECT snapshot_id, h3_id, category, suitability_score, cannibalization_risk,
                           post_entry_market_share, net_feasibility, target_count, comp_count_1km_lto,
                           demand_pull_2km, non_target_pois, kos_dorm_count, viirs_ntl
                    FROM cell_snapshots
                    WHERE snapshot_id = ? AND h3_id = ? AND category = ?
                    """,
                    [snapshot_id, h3_id, category],
                )
            elif mode == "v1" and "cell_predictions" in tables:
                if "h3_cells" in tables:
                    rel = cur.execute(
                        """
                        SELECT ? AS snapshot_id, p.h3_id, p.category, p.suitability_score,
                               p.cannibalization_risk, p.post_entry_market_share, p.net_feasibility,
                               p.target_count, p.comp_count_1km_lto, p.demand_pull_2km,
                               p.non_target_pois, p.kos_dorm_count,
                               COALESCE(c.viirs_ntl_2025, 0.0) AS viirs_ntl
                        FROM cell_predictions p
                        LEFT JOIN h3_cells c ON c.h3_id = p.h3_id
                        WHERE p.h3_id = ? AND p.category = ?
                        """,
                        [snapshot_id, h3_id, category],
                    )
                else:
                    rel = cur.execute(
                        """
                        SELECT ? AS snapshot_id, h3_id, category, suitability_score,
                               cannibalization_risk, post_entry_market_share, net_feasibility,
                               target_count, comp_count_1km_lto, demand_pull_2km,
                               non_target_pois, kos_dorm_count, 0.0 AS viirs_ntl
                        FROM cell_predictions
                        WHERE h3_id = ? AND category = ?
                        """,
                        [snapshot_id, h3_id, category],
                    )
            else:
                return None

            cols = [desc[0] for desc in rel.description]
            row_tuple = rel.fetchone()
            if not row_tuple:
                return None

        row = dict(zip(cols, row_tuple))
        return {
            "snapshot_id": str(row["snapshot_id"]),
            "h3_id": str(row["h3_id"]),
            "category": str(row["category"]),
            "suitability_score": float(row["suitability_score"]),
            "cannibalization_risk": float(row["cannibalization_risk"]),
            "post_entry_market_share": float(row["post_entry_market_share"]),
            "net_feasibility": float(row["net_feasibility"]),
            "target_count": int(row["target_count"]),
            "comp_count_1km_lto": int(row["comp_count_1km_lto"]),
            "demand_pull_2km": float(row["demand_pull_2km"]),
            "non_target_pois": int(row["non_target_pois"]),
            "kos_dorm_count": int(row["kos_dorm_count"]),
            "viirs_ntl": float(row["viirs_ntl"]),
        }

    def get_cell_forecast(
        self,
        h3_id: str,
        category: CategoryType,
    ) -> Optional[ForecastResponse]:
        """Return cell historical snapshot trajectory and validated multi-horizon forecasts."""
        with self._cursor() as cur:
            tables = {r[0] for r in cur.execute("SHOW TABLES").fetchall()}
            if "cell_predictions" not in tables:
                return None

            pred_cols = {r[0] for r in cur.execute("DESCRIBE cell_predictions").fetchall()}
            select_pred = [
                "target_count" if "target_count" in pred_cols else "0 AS target_count",
                (
                    "post_entry_market_share"
                    if "post_entry_market_share" in pred_cols
                    else "0.0 AS post_entry_market_share"
                ),
                "suitability_score" if "suitability_score" in pred_cols else "0.0 AS suitability_score",
                "net_feasibility" if "net_feasibility" in pred_cols else "0.0 AS net_feasibility",
            ]
            pred_row = cur.execute(
                f"""
                SELECT {", ".join(select_pred)}
                FROM cell_predictions
                WHERE h3_id = ? AND category = ?
                LIMIT 1
                """,
                [h3_id, category],
            ).fetchone()
            if pred_row is None:
                return None

            history: list[ForecastHistoryPoint] = []
            if "cell_snapshots" in tables:
                if "snapshots" in tables:
                    hist_rows = cur.execute(
                        """
                        SELECT cs.snapshot_id,
                               COALESCE(CAST(s.snapshot_date AS VARCHAR), CAST(cs.snapshot_id AS VARCHAR)) AS snapshot_date,
                               cs.target_count,
                               cs.post_entry_market_share,
                               cs.suitability_score,
                               cs.net_feasibility
                        FROM cell_snapshots cs
                        LEFT JOIN snapshots s ON s.snapshot_id = cs.snapshot_id
                        WHERE cs.h3_id = ? AND cs.category = ?
                        ORDER BY snapshot_date ASC, cs.snapshot_id ASC
                        """,
                        [h3_id, category],
                    ).fetchall()
                else:
                    hist_rows = cur.execute(
                        """
                        SELECT snapshot_id,
                               CAST(snapshot_id AS VARCHAR) AS snapshot_date,
                               target_count,
                               post_entry_market_share,
                               suitability_score,
                               net_feasibility
                        FROM cell_snapshots
                        WHERE h3_id = ? AND category = ?
                        ORDER BY snapshot_date ASC, snapshot_id ASC
                        """,
                        [h3_id, category],
                    ).fetchall()

                history = [
                    ForecastHistoryPoint(
                        snapshot_id=str(r[0]),
                        snapshot_date=str(r[1]),
                        target_count=_finite_int(r[2]),
                        post_entry_market_share=_finite_float(r[3]),
                        suitability_score=_finite_float(r[4]),
                        net_feasibility=_finite_float(r[5]),
                    )
                    for r in hist_rows
                ]

            if not history:
                v1_snap = self._synthesized_v1_snapshot(cur, tables)
                history = [
                    ForecastHistoryPoint(
                        snapshot_id=v1_snap["snapshot_id"],
                        snapshot_date=v1_snap["snapshot_date"],
                        target_count=_finite_int(pred_row[0]),
                        post_entry_market_share=_finite_float(pred_row[1]),
                        suitability_score=_finite_float(pred_row[2]),
                        net_feasibility=_finite_float(pred_row[3]),
                    )
                ]

            fc_rows: list[tuple] = []
            if "cell_forecasts" in tables:
                fc_rows = cur.execute(
                    """
                    SELECT horizon_months, metric_name, p10_value, p50_value, p90_value,
                           model_name, backtest_smape, naive_smape, directional_accuracy,
                           n_periods, is_validated, reason
                    FROM cell_forecasts
                    WHERE h3_id = ? AND category = ?
                    ORDER BY horizon_months ASC, metric_name ASC
                    """,
                    [h3_id, category],
                ).fetchall()

        grouped: dict[int, dict[str, dict]] = {}
        unvalidated_reason = ""
        for (
            horizon_months,
            metric_name,
            p10_val,
            p50_val,
            p90_val,
            model_name,
            backtest_smape,
            naive_smape,
            directional_accuracy,
            n_periods,
            is_validated,
            reason,
        ) in fc_rows:
            reason_txt = str(reason or "").strip()
            if not bool(is_validated) and not unvalidated_reason and reason_txt:
                unvalidated_reason = reason_txt
            if horizon_months is None:
                continue
            h_key = int(horizon_months)
            grouped.setdefault(h_key, {})[str(metric_name)] = {
                "p10": p10_val,
                "p50": p50_val,
                "p90": p90_val,
                "model_name": model_name,
                "backtest_smape": backtest_smape,
                "naive_smape": naive_smape,
                "directional_accuracy": directional_accuracy,
                "n_periods": n_periods,
                "is_validated": is_validated,
                "reason": reason_txt,
            }

        horizons: list[ForecastHorizonPoint] = []
        validated_meta: Optional[dict] = None
        for h_months in sorted(grouped):
            metrics_map = grouped[h_months]
            tc = metrics_map.get("target_count")
            sh = metrics_map.get("post_entry_market_share")
            if tc is None or sh is None:
                continue
            if not (bool(tc["is_validated"]) and bool(sh["is_validated"])):
                continue
            quantiles = (
                tc["p10"],
                tc["p50"],
                tc["p90"],
                sh["p10"],
                sh["p50"],
                sh["p90"],
            )
            if not all(_is_finite_number(q) for q in quantiles):
                continue
            val_metrics = (
                tc["backtest_smape"],
                tc["naive_smape"],
                tc["directional_accuracy"],
                tc["n_periods"],
                sh["backtest_smape"],
                sh["naive_smape"],
                sh["directional_accuracy"],
                sh["n_periods"],
            )
            if not all(_is_finite_number(v) for v in val_metrics):
                continue
            if not all(
                int(m["n_periods"]) >= 6
                and float(m["backtest_smape"]) <= 20.0
                and float(m["backtest_smape"]) < float(m["naive_smape"])
                for m in (tc, sh)
            ):
                continue

            horizons.append(
                ForecastHorizonPoint(
                    horizon_months=h_months,
                    target_count_p10=float(tc["p10"]),
                    target_count_p50=float(tc["p50"]),
                    target_count_p90=float(tc["p90"]),
                    share_p10=float(sh["p10"]),
                    share_p50=float(sh["p50"]),
                    share_p90=float(sh["p90"]),
                )
            )
            if validated_meta is None:
                validated_meta = tc

        if horizons and validated_meta is not None:
            return ForecastResponse(
                h3_id=h3_id,
                category=category,
                forecast_available=True,
                reason=str(validated_meta["reason"] or ""),
                history=history,
                horizons=horizons,
                validation=ForecastValidationSummary(
                    model_name=str(validated_meta["model_name"] or "HistGBR-Panel-Quantile"),
                    backtest_smape=float(validated_meta["backtest_smape"]),
                    naive_smape=float(validated_meta["naive_smape"]),
                    directional_accuracy=float(validated_meta["directional_accuracy"]),
                    n_periods=int(validated_meta["n_periods"]),
                    is_validated=True,
                ),
            )

        if unvalidated_reason:
            fallback_reason = unvalidated_reason
        elif fc_rows:
            fallback_reason = (
                f"Proyeksi belum memenuhi syarat validasi untuk ditampilkan "
                f"(tersedia {len(history)} periode historis)."
            )
        elif len(history) >= 6:
            fallback_reason = (
                f"Model proyeksi untuk kategori ini belum dilatih atau divalidasi "
                f"(tersedia {len(history)} periode historis)."
            )
        else:
            fallback_reason = (
                f"Data historis belum cukup untuk proyeksi tervalidasi "
                f"(Tersedia {len(history)} dari minimal 6 periode)."
            )
        return ForecastResponse(
            h3_id=h3_id,
            category=category,
            forecast_available=False,
            reason=fallback_reason,
            history=history,
            horizons=[],
            validation=None,
        )
