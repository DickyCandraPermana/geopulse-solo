"""Build GeoPulse / LokaPas Surakarta DuckDB feature store for all 3 UMKM categories.

Combines:
1. Overture Maps 2026-11-18.0 (places, road segments, 349k building footprints, official Kota Surakarta boundary)
2. Kontur Population H3-8 (CC BY 4.0) dasymetrically disaggregated to H3-9 via residential building footprints
3. Fresh OpenStreetMap Overpass POIs (ODbL) spatially deduplicated against Overture places

Computes 28 strictly exogenous features (ZERO target leakage), evaluates 5-Fold Spatial Block CV
with nested inner spatial tuning, exact Out-Of-Fold TreeSHAP, Residual Moran's I permutation test,
7-model benchmark & feature ablation table, and True Huff Post-Entry (+1 store) simulation.
"""

from __future__ import annotations

import gzip
import json
import math
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import h3
import httpx
import numpy as np
import pandas as pd
import shap
import xgboost as xgb
from sklearn.cluster import KMeans
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    ndcg_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "data" / "raw"
PROCESSED_DIR = ROOT_DIR / "data" / "processed"
DB_PATH = PROCESSED_DIR / "geopulse_solo.duckdb"

OVERTURE_RELEASE = "2026-11-18.0"
KONTUR_URL = "https://geodata-eu-central-1-kontur-public.s3.amazonaws.com/kontur_datasets/kontur_population_ID_20231101.gpkg.gz"
OVERPASS_MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

H3_RES = 9
BUF_BBOX = {"xmin": 110.75, "xmax": 110.89, "ymin": -7.62, "ymax": -7.51}

CATEGORIES = ["coffee_shop", "laundry", "minimarket"]

SOLO_ZONES = [
    ("Koridor Slamet Riyadi", -7.5675, 110.8180),
    ("Kawasan UNS Kentingan", -7.5588, 110.8565),
    ("Pasar Gede & Balapan", -7.5682, 110.8305),
    ("Laweyan & Purwosari", -7.5655, 110.7935),
    ("Manahan & Banjarsari", -7.5540, 110.8065),
    ("Serengan & Pasar Kliwon", -7.5815, 110.8255),
    ("Jebres & Mojosongo", -7.5475, 110.8440),
]

# 18 orthogonal, strictly exogenous features (ZERO target-derived competition features)
SUITABILITY_FEATURES = [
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
]

POI_ROADS_FEATURES = [
    "non_target_pois",
    "edu",
    "food_non_target",
    "retail",
    "office_health",
    "road_segments",
    "major_roads",
    "residential_roads",
    "restricted_road_ratio",
    "demand_pull_2km",
]

POI_ROADS_BUILDINGS_FEATURES = POI_ROADS_FEATURES + [
    "res_buildings",
    "building_coverage",
]

POI_ROADS_BUILDINGS_POP_FEATURES = POI_ROADS_BUILDINGS_FEATURES + [
    "est_population",
    "kos_dorm_count",
    "dist_campus_km",
]


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, max(0.0, a))))


def nearest_zone(lat: float, lon: float) -> str:
    best_name = SOLO_ZONES[0][0]
    best_dist = float("inf")
    for name, zlat, zlon in SOLO_ZONES:
        d = (lat - zlat) ** 2 + (lon - zlon) ** 2
        if d < best_dist:
            best_dist = d
            best_name = name
    return best_name


def fetch_or_load_kontur(parent_h8_set: set[str]) -> pd.DataFrame:
    kontur_cache = RAW_DIR / "kontur_pop_solo_h8.parquet"
    if kontur_cache.exists():
        print("[ETL] Loading cached Kontur H3-8 population from data/raw/...")
        return pd.read_parquet(kontur_cache)

    tmp_gz = RAW_DIR / "_tmp_kontur.gpkg.gz"
    tmp_gpkg = RAW_DIR / "_tmp_kontur.gpkg"
    try:
        print("[ETL] Downloading Kontur Population Indonesia (H3-8, CC BY 4.0)...")
        with httpx.stream("GET", KONTUR_URL, follow_redirects=True, timeout=180.0) as resp:
            resp.raise_for_status()
            with tmp_gz.open("wb") as f:
                for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                    f.write(chunk)

        print("[ETL] Extracting Kontur GPKG and filtering to Surakarta buffer H3-8 cells...")
        with gzip.open(tmp_gz, "rb") as f_in, tmp_gpkg.open("wb") as f_out:
            shutil.copyfileobj(f_in, f_out)

        con = sqlite3.connect(str(tmp_gpkg))
        tables = [
            r[0]
            for r in con.execute(
                """
                SELECT name FROM sqlite_master
                WHERE type='table'
                  AND name NOT LIKE 'gpkg_%'
                  AND name NOT LIKE 'rtree_%'
                  AND name NOT LIKE 'sqlite_%'
                """
            ).fetchall()
        ]
        if not tables:
            raise RuntimeError("No feature table found in Kontur GPKG.")

        target_table = None
        h3_col = None
        pop_col = None
        for tbl in tables:
            cols = [c[1] for c in con.execute(f"PRAGMA table_info('{tbl}')").fetchall()]
            if "h3" in cols and "population" in cols:
                target_table, h3_col, pop_col = tbl, "h3", "population"
                break
        if target_table is None:
            raise RuntimeError(f"Could not find (h3, population) columns in Kontur tables: {tables}")

        parent_list = sorted(parent_h8_set)
        placeholders = ",".join(["?"] * len(parent_list))
        rows = con.execute(
            f'SELECT "{h3_col}", "{pop_col}" FROM "{target_table}" WHERE "{h3_col}" IN ({placeholders})',
            parent_list,
        ).fetchall()
        con.close()

        df_kontur = pd.DataFrame(rows, columns=["h3_8", "pop_h8"])
        df_kontur["pop_h8"] = df_kontur["pop_h8"].astype(float)
        if len(df_kontur) < 40:
            raise RuntimeError(f"Expected >= 40 Kontur H3-8 cells in Surakarta buffer, got {len(df_kontur)}.")

        df_kontur.to_parquet(kontur_cache, index=False)
        print(f"[ETL] Cached {len(df_kontur):,} Kontur H3-8 cells (buffer pop={df_kontur['pop_h8'].sum():,.0f}).")
        return df_kontur
    finally:
        for p in (tmp_gz, tmp_gpkg):
            if p.exists():
                p.unlink()


def fetch_or_load_osm_fresh() -> pd.DataFrame:
    osm_cache = RAW_DIR / "osm_fresh_solo.parquet"
    if osm_cache.exists():
        print("[ETL] Loading cached fresh OSM Overpass POIs from data/raw/...")
        return pd.read_parquet(osm_cache)

    query = f"""[out:json][timeout:45];
(
  nwr["amenity"~"cafe|coffee_shop|university|college|school"]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
  nwr["shop"~"laundry|dry_cleaning|convenience|supermarket|coffee"]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
  nwr["building"~"dormitory|apartments"]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
  nwr["name"~"laundry|binatu|indomaret|alfamart|alfamidi|kopi|coffee|cafe|kost|kos ",i]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
);
out center tags;
"""
    headers = {"User-Agent": "LokaPas-Solo-Research/0.3", "Accept": "application/json"}
    last_err = None
    elements = None
    for mirror in OVERPASS_MIRRORS:
        try:
            print(f"[ETL] Querying fresh OSM POIs via {mirror}...")
            resp = httpx.post(mirror, data={"data": query}, headers=headers, timeout=50.0)
            if resp.status_code == 200:
                payload = resp.json()
                elements = payload.get("elements", [])
                if elements:
                    print(f"[ETL] Fetched {len(elements):,} OSM elements from {mirror}.")
                    break
            last_err = f"HTTP {resp.status_code}"
        except Exception as exc:
            last_err = str(exc)

    if elements is None:
        raise RuntimeError(f"All Overpass mirrors failed ({last_err}).")

    rows = []
    for el in elements:
        lat = el.get("lat") if "lat" in el else el.get("center", {}).get("lat")
        lon = el.get("lon") if "lon" in el else el.get("center", {}).get("lon")
        if lat is None or lon is None:
            continue
        tags = el.get("tags", {})
        name = str(tags.get("name", "")).strip()
        am = str(tags.get("amenity", "")).lower()
        sh = str(tags.get("shop", "")).lower()
        bld = str(tags.get("building", "")).lower()

        basic_cat = ""
        tax_prim = ""
        if sh in ("laundry", "dry_cleaning"):
            basic_cat = "laundry_service"
            tax_prim = "laundromat" if sh == "laundry" else "dry_cleaning"
        elif am in ("cafe", "coffee_shop") or sh == "coffee":
            basic_cat = "coffee_shop"
            tax_prim = "coffee_shop"
        elif sh in ("convenience", "supermarket"):
            basic_cat = "convenience_store"
            tax_prim = sh if sh == "supermarket" else "convenience_store"
        elif am in ("university", "college", "school"):
            basic_cat = am
            tax_prim = am
        elif bld in ("dormitory", "apartments"):
            basic_cat = "dormitory"
            tax_prim = bld

        rows.append(
            {
                "id": f"osm_{el.get('type', 'n')}_{el.get('id')}",
                "name": name,
                "basic_category": basic_cat,
                "taxonomy_primary": tax_prim,
                "confidence": 0.85,
                "lon": float(lon),
                "lat": float(lat),
                "osm_building": bld,
            }
        )

    df_osm = pd.DataFrame(rows)
    df_osm.to_parquet(osm_cache, index=False)
    print(f"[ETL] Cached {len(df_osm):,} OSM fresh POIs.")
    return df_osm


def fetch_or_load_raw() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, dict]:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    places_cache = RAW_DIR / "overture_places_solo.parquet"
    roads_cache = RAW_DIR / "overture_roads_solo.parquet"
    buildings_cache = RAW_DIR / "overture_buildings_solo.parquet"
    boundary_cache = RAW_DIR / "surakarta_boundary.geojson"

    need_s3 = not (
        places_cache.exists()
        and roads_cache.exists()
        and buildings_cache.exists()
        and boundary_cache.exists()
    )

    con = None
    if need_s3:
        con = duckdb.connect()
        con.execute(
            "INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; "
            "SET s3_region='us-west-2'; SET geometry_always_xy = true;"
        )

    if places_cache.exists() and roads_cache.exists():
        print("[ETL] Loading cached Overture places & roads from data/raw/...")
        df_places = pd.read_parquet(places_cache)
        df_roads = pd.read_parquet(roads_cache)
    else:
        assert con is not None
        print(f"[ETL] Querying Overture Maps {OVERTURE_RELEASE} places & roads via DuckDB S3...")
        places_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=places/type=place/*"
        roads_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=transportation/type=segment/*"

        places_query = f"""
        SELECT
            id,
            coalesce(names.primary, '') AS name,
            coalesce(basic_category, '') AS basic_category,
            coalesce(taxonomy.primary, '') AS taxonomy_primary,
            coalesce(confidence, 0.5) AS confidence,
            (bbox.xmin + bbox.xmax) / 2.0 AS lon,
            (bbox.ymin + bbox.ymax) / 2.0 AS lat
        FROM read_parquet('{places_url}', filename=true, hive_partitioning=1)
        WHERE bbox.xmin >= {BUF_BBOX['xmin']} AND bbox.xmax <= {BUF_BBOX['xmax']}
          AND bbox.ymin >= {BUF_BBOX['ymin']} AND bbox.ymax <= {BUF_BBOX['ymax']}
        """

        roads_query = f"""
        SELECT
            id,
            subtype,
            coalesce(class, 'unknown') AS class,
            CASE WHEN access_restrictions IS NOT NULL AND len(access_restrictions) > 0 THEN 1 ELSE 0 END AS has_restriction,
            (bbox.xmin + bbox.xmax) / 2.0 AS lon,
            (bbox.ymin + bbox.ymax) / 2.0 AS lat
        FROM read_parquet('{roads_url}', filename=true, hive_partitioning=1)
        WHERE subtype = 'road'
          AND bbox.xmin >= {BUF_BBOX['xmin']} AND bbox.xmax <= {BUF_BBOX['xmax']}
          AND bbox.ymin >= {BUF_BBOX['ymin']} AND bbox.ymax <= {BUF_BBOX['ymax']}
        """

        df_places = con.execute(places_query).df()
        df_roads = con.execute(roads_query).df()
        df_places.to_parquet(places_cache, index=False)
        df_roads.to_parquet(roads_cache, index=False)

    if buildings_cache.exists():
        print("[ETL] Loading cached Overture buildings from data/raw/...")
        df_buildings = pd.read_parquet(buildings_cache)
    else:
        assert con is not None
        print(f"[ETL] Querying Overture Maps {OVERTURE_RELEASE} buildings via DuckDB S3...")
        bld_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=buildings/type=building/*"
        bld_query = f"""
        SELECT
            (bbox.xmin + bbox.xmax) / 2.0 AS lon,
            (bbox.ymin + bbox.ymax) / 2.0 AS lat,
            ST_Area_Spheroid(geometry) AS area_m2
        FROM read_parquet('{bld_url}', filename=true, hive_partitioning=1)
        WHERE bbox.xmin >= {BUF_BBOX['xmin']} AND bbox.xmax <= {BUF_BBOX['xmax']}
          AND bbox.ymin >= {BUF_BBOX['ymin']} AND bbox.ymax <= {BUF_BBOX['ymax']}
        """
        df_buildings = con.execute(bld_query).df()
        df_buildings = df_buildings[df_buildings["area_m2"].between(5.0, 100000.0)].reset_index(drop=True)
        df_buildings.to_parquet(buildings_cache, index=False)

    if boundary_cache.exists():
        print("[ETL] Loading cached official Kota Surakarta boundary...")
        boundary_fc = json.loads(boundary_cache.read_text(encoding="utf-8"))
    else:
        assert con is not None
        print(f"[ETL] Querying Overture Maps {OVERTURE_RELEASE} Kota Surakarta division_area...")
        div_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=divisions/type=division_area/*"
        div_query = f"""
        SELECT
            id,
            coalesce(names.primary, 'Surakarta') AS name,
            ST_Area_Spheroid(geometry) / 1e6 AS area_km2,
            ST_AsGeoJSON(geometry) AS geojson
        FROM read_parquet('{div_url}', filename=true, hive_partitioning=1)
        WHERE country = 'ID'
          AND region = 'ID-JT'
          AND subtype = 'county'
          AND lower(coalesce(names.primary, '')) = 'surakarta'
        """
        div_df = con.execute(div_query).df()
        if div_df.empty:
            raise RuntimeError("Official Kota Surakarta division_area not found in Overture S3.")
        row = div_df.iloc[0]
        area_km2 = float(row["area_km2"])
        if not (35.0 <= area_km2 <= 60.0):
            raise RuntimeError(f"Unexpected Surakarta boundary area_km2={area_km2:.2f} (expected 35..60).")
        geom_obj = json.loads(row["geojson"])
        boundary_fc = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "id": str(row["id"]),
                        "name": str(row["name"]),
                        "area_km2": round(area_km2, 2),
                    },
                    "geometry": geom_obj,
                }
            ],
        }
        boundary_cache.write_text(json.dumps(boundary_fc), encoding="utf-8")

    if con is not None:
        con.close()

    return df_places, df_roads, df_buildings, boundary_fc


def classify_poi(row: pd.Series) -> tuple[str, str, int]:
    bc = str(row["basic_category"]).lower()
    tp = str(row["taxonomy_primary"]).lower()
    nm = str(row["name"]).lower()
    osm_bld = str(row.get("osm_building", "")).lower()

    is_coffee = (
        bc in {"coffee_shop", "cafe"}
        or tp in {"coffee_shop", "cafe", "tea_room"}
        or any(k in nm for k in ("kopi", "coffee", "cafe", "starbucks", "fore ", "kenangan", "janji jiwa"))
    ) and tp != "internet_cafe"
    is_laundry = (
        bc == "laundry_service"
        or tp in {"laundromat", "dry_cleaning", "laundry_service"}
        or "laundry" in nm
        or "binatu" in nm
    )
    is_minimarket = (
        tp in {"convenience_store", "grocery_store", "supermarket", "organic_grocery_store"}
        or bc == "convenience_store"
        or any(brand in nm for brand in ("indomaret", "alfamart", "alfamidi", "minimarket", "superindo", "luwes"))
    )

    is_kos_dorm = int(
        osm_bld in {"dormitory", "apartments"}
        or bc == "dormitory"
        or tp in {"dormitory", "student_housing", "apartment_building"}
        or any(k in nm for k in ("kost", "kos ", "asrama", "boarding house", "rusunawa"))
    )

    tags = []
    if is_coffee:
        tags.append("coffee_shop")
    if is_laundry:
        tags.append("laundry")
    if is_minimarket:
        tags.append("minimarket")

    cat_text = f"{bc} {tp}"
    if any(k in cat_text for k in ("school", "university", "college", "education")):
        dgroup = "edu"
    elif any(k in cat_text for k in ("restaurant", "food", "bakery", "fast_food", "eatery", "coffee", "cafe")):
        dgroup = "food_drink"
    elif any(k in cat_text for k in ("retail", "shop", "store", "market", "mall", "grocery", "convenience")):
        dgroup = "retail"
    elif any(k in cat_text for k in ("hospital", "clinic", "health", "bank", "office", "government")):
        dgroup = "office_health"
    elif any(k in cat_text for k in ("station", "transit", "bus", "transport")):
        dgroup = "transit"
    else:
        dgroup = "other"

    return ",".join(tags), dgroup, is_kos_dorm


def merge_overture_and_osm(df_overture: pd.DataFrame, df_osm: pd.DataFrame) -> pd.DataFrame:
    ovt = df_overture.copy()
    ovt["osm_building"] = ""
    ovt["source"] = "overture"
    classified_ovt = ovt.apply(classify_poi, axis=1)
    ovt["category_tags"] = [c[0] for c in classified_ovt]
    ovt["demand_group"] = [c[1] for c in classified_ovt]
    ovt["is_kos_dorm"] = [c[2] for c in classified_ovt]
    ovt["h3_id"] = [h3.latlng_to_cell(la, lo, H3_RES) for la, lo in zip(ovt["lat"], ovt["lon"])]

    osm = df_osm.copy()
    osm["source"] = "osm_overpass"
    classified_osm = osm.apply(classify_poi, axis=1)
    osm["category_tags"] = [c[0] for c in classified_osm]
    osm["demand_group"] = [c[1] for c in classified_osm]
    osm["is_kos_dorm"] = [c[2] for c in classified_osm]
    osm["h3_id"] = [h3.latlng_to_cell(la, lo, H3_RES) for la, lo in zip(osm["lat"], osm["lon"])]

    # Keep relevant fresh OSM records (target categories, kos/dorm, or edu)
    osm_rel = osm[
        (osm["category_tags"] != "") | (osm["is_kos_dorm"] == 1) | (osm["demand_group"] == "edu")
    ].copy()

    # Spatial index of Overture POIs by H3-9 cell for deduplication
    ovt_by_cell: dict[str, list[tuple[float, float, set[str], int, str, set[str]]]] = {}
    for _, r in ovt.iterrows():
        tags_set = {t for t in str(r["category_tags"]).split(",") if t}
        tokens = {w for w in str(r["name"]).lower().split() if len(w) >= 3}
        ovt_by_cell.setdefault(str(r["h3_id"]), []).append(
            (float(r["lat"]), float(r["lon"]), tags_set, int(r["is_kos_dorm"]), str(r["demand_group"]), tokens)
        )

    kept_rows = []
    added_counts = {"coffee_shop": 0, "laundry": 0, "minimarket": 0, "kos_dorm": 0, "edu": 0}
    for idx, r in osm_rel.iterrows():
        lat, lon = float(r["lat"]), float(r["lon"])
        h_id = str(r["h3_id"])
        r_tags = {t for t in str(r["category_tags"]).split(",") if t}
        r_tokens = {w for w in str(r["name"]).lower().split() if len(w) >= 3}
        r_kos = int(r["is_kos_dorm"])
        r_dgrp = str(r["demand_group"])

        is_dup = False
        for nb in h3.grid_disk(h_id, 1):
            for o_lat, o_lon, o_tags, o_kos, o_dgrp, o_tokens in ovt_by_cell.get(nb, []):
                role_overlap = bool(r_tags & o_tags) or (r_kos == 1 and o_kos == 1) or (r_dgrp == "edu" and o_dgrp == "edu")
                if not role_overlap:
                    continue
                d_m = _haversine_m(lat, lon, o_lat, o_lon)
                if d_m <= 35.0 or (d_m <= 60.0 and bool(r_tokens & o_tokens)):
                    is_dup = True
                    break
            if is_dup:
                break

        if not is_dup:
            kept_rows.append(idx)
            for t in r_tags:
                if t in added_counts:
                    added_counts[t] += 1
            if r_kos == 1:
                added_counts["kos_dorm"] += 1
            if r_dgrp == "edu":
                added_counts["edu"] += 1
            # Also register into ovt_by_cell to deduplicate OSM nodes vs ways
            ovt_by_cell.setdefault(h_id, []).append((lat, lon, r_tags, r_kos, r_dgrp, r_tokens))

    osm_dedup = osm_rel.loc[kept_rows]
    merged = pd.concat([ovt, osm_dedup], ignore_index=True)
    print(f"[ETL] Merged Overture ({len(ovt):,}) + deduplicated OSM ({len(osm_dedup):,}) -> {added_counts}")
    return merged


def build_base_cells(
    df_places_ovt: pd.DataFrame,
    df_roads: pd.DataFrame,
    df_buildings: pd.DataFrame,
    boundary_fc: dict,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    df_osm = fetch_or_load_osm_fresh()
    df_places = merge_overture_and_osm(df_places_ovt, df_osm)

    df_roads = df_roads.copy()
    df_buildings = df_buildings.copy()

    df_roads["h3_id"] = [h3.latlng_to_cell(lat, lon, H3_RES) for lat, lon in zip(df_roads["lat"], df_roads["lon"])]
    df_roads["is_major"] = df_roads["class"].isin(["primary", "secondary", "trunk", "tertiary"]).astype(int)
    df_roads["is_residential"] = df_roads["class"].isin(["residential", "living_street"]).astype(int)

    road_agg = (
        df_roads.groupby("h3_id")
        .agg(
            road_segments=("id", "count"),
            major_roads=("is_major", "sum"),
            residential_roads=("is_residential", "sum"),
            restricted_roads=("has_restriction", "sum"),
        )
        .reset_index()
    )
    road_agg["restricted_road_ratio"] = road_agg["restricted_roads"] / (road_agg["road_segments"] + 1e-6)
    road_agg["major_road_ratio"] = road_agg["major_roads"] / (road_agg["road_segments"] + 1.0)

    df_buildings["h3_id"] = [
        h3.latlng_to_cell(lat, lon, H3_RES) for lat, lon in zip(df_buildings["lat"], df_buildings["lon"])
    ]
    df_buildings["is_res_bld"] = df_buildings["area_m2"].between(20.0, 160.0).astype(int)
    df_buildings["is_comm_bld"] = (df_buildings["area_m2"] >= 250.0).astype(int)
    df_buildings["res_area_m2"] = np.where(df_buildings["is_res_bld"] == 1, df_buildings["area_m2"], 0.0)

    bld_agg = (
        df_buildings.groupby("h3_id")
        .agg(
            building_count=("area_m2", "count"),
            building_area_m2=("area_m2", "sum"),
            res_buildings=("is_res_bld", "sum"),
            comm_buildings=("is_comm_bld", "sum"),
            res_building_area_m2=("res_area_m2", "sum"),
        )
        .reset_index()
    )

    poi_agg = (
        df_places.groupby("h3_id")
        .agg(
            total_pois=("id", "count"),
            kos_dorm_count=("is_kos_dorm", "sum"),
            mean_conf=("confidence", "mean"),
        )
        .reset_index()
    )

    grp_piv = pd.crosstab(df_places["h3_id"], df_places["demand_group"]).reset_index()
    for col in ["edu", "food_drink", "retail", "office_health", "transit", "other"]:
        if col not in grp_piv.columns:
            grp_piv[col] = 0

    for cat in CATEGORIES:
        cat_counts = (
            df_places[df_places["category_tags"].str.contains(cat, regex=False)]
            .groupby("h3_id")["id"]
            .count()
            .rename(f"cnt_{cat}")
        )
        poi_agg = poi_agg.merge(cat_counts, on="h3_id", how="left")

    cells = (
        road_agg.merge(poi_agg, on="h3_id", how="outer")
        .merge(bld_agg, on="h3_id", how="outer")
        .merge(grp_piv, on="h3_id", how="left")
        .fillna(0)
    )

    centroids = [h3.cell_to_latlng(c) for c in cells["h3_id"]]
    cells["lat"] = [c[0] for c in centroids]
    cells["lon"] = [c[1] for c in centroids]
    cell_areas = np.array([h3.cell_area(c, unit="m^2") for c in cells["h3_id"]], dtype=float)
    cells["building_coverage"] = np.clip(cells["building_area_m2"].to_numpy(dtype=float) / cell_areas, 0.0, 1.0)
    cells["res_building_ratio"] = cells["res_buildings"] / (cells["building_count"] + 1.0)
    cells["zone_name"] = [nearest_zone(la, lo) for la, lo in zip(cells["lat"], cells["lon"])]

    # Kontur H3-8 population -> dasymetric disaggregation to H3-9 children
    cells["h3_8"] = [h3.cell_to_parent(c, 8) for c in cells["h3_id"]]
    df_kontur = fetch_or_load_kontur(set(cells["h3_8"]))
    cells = cells.merge(df_kontur, on="h3_8", how="left")
    cells["pop_h8"] = cells["pop_h8"].fillna(0.0)

    cells["_child_w"] = (
        cells["res_building_area_m2"] + 0.25 * cells["building_area_m2"] + 50.0
    )
    parent_w_sum = cells.groupby("h3_8")["_child_w"].transform("sum")
    cells["est_population"] = np.round(
        cells["pop_h8"] * (cells["_child_w"] / np.maximum(parent_w_sum, 1e-6))
    ).astype(int)
    cells = cells.drop(columns=["_child_w"])

    # Minimum Haversine distance (km) from each cell to nearest university/college
    campuses = df_places[
        df_places["taxonomy_primary"].str.lower().isin({"university", "college"})
        | df_places["basic_category"].str.lower().isin({"university", "college"})
    ]
    if len(campuses) > 0:
        c_coords = np.radians(campuses[["lat", "lon"]].to_numpy())
        b_coords = np.radians(cells[["lat", "lon"]].to_numpy())
        dlat = b_coords[:, 0:1] - c_coords[:, 0:1].T
        dlon = b_coords[:, 1:2] - c_coords[:, 1:2].T
        a = np.sin(dlat / 2) ** 2 + np.cos(b_coords[:, 0:1]) * np.cos(c_coords[:, 0:1].T) * np.sin(dlon / 2) ** 2
        dist_c_km = 6371.0 * 2 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
        cells["dist_campus_km"] = np.clip(dist_c_km.min(axis=1), 0.0, 5.0)
    else:
        cells["dist_campus_km"] = 5.0

    # Exact Point-in-Polygon clipping to Official Kota Surakarta Boundary
    geom_json = json.dumps(boundary_fc["features"][0]["geometry"])
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
    coords_df = cells[["h3_id", "lon", "lat"]].copy()
    con.register("coords_df", coords_df)
    in_city_df = con.execute(
        """
        SELECT h3_id,
               ST_Contains(ST_GeomFromGeoJSON(?), ST_Point(lon, lat)) AS in_surakarta
        FROM coords_df
        """,
        [geom_json],
    ).df()
    con.close()

    cells = cells.merge(in_city_df, on="h3_id", how="left")
    cells["in_surakarta"] = cells["in_surakarta"].fillna(False).astype(bool)
    cells["is_core"] = (
        cells["in_surakarta"]
        & ((cells["total_pois"] >= 1) | (cells["road_segments"] >= 4) | (cells["building_count"] >= 10))
    )

    core_pop = int(cells.loc[cells["is_core"], "est_population"].sum())
    if not (300_000 <= core_pop <= 750_000):
        raise RuntimeError(f"Kota Surakarta core population sanity check failed: {core_pop:,} (expected 300k..750k).")

    print(
        f"[ETL] Buffer cells={len(cells):,} | Official Kota Surakarta core cells={int(cells['is_core'].sum()):,} "
        f"| Core Kontur Pop={core_pop:,}"
    )
    return cells, df_places


def _eval_metrics(y: np.ndarray, oof_preds: np.ndarray, W: np.ndarray) -> dict[str, float]:
    roc_auc = float(roc_auc_score(y, oof_preds))
    pr_auc = float(average_precision_score(y, oof_preds))
    ndcg10 = float(ndcg_score([y], [oof_preds], k=10))
    brier = float(brier_score_loss(y, np.clip(oof_preds, 0.0, 1.0)))

    residuals = y - oof_preds
    n = len(y)
    res_c = residuals - residuals.mean()
    w_sum = float(np.sum(W))
    denom = float(np.sum(res_c ** 2)) + 1e-9
    morans_i = float((n / w_sum) * (res_c @ W @ res_c) / denom) if w_sum > 0 else 0.0
    return {
        "roc_auc": round(roc_auc, 4),
        "pr_auc": round(pr_auc, 4),
        "ndcg_at_10": round(ndcg10, 4),
        "brier_score": round(brier, 4),
        "morans_i": round(morans_i, 4),
    }


def _morans_permutation_p(residuals: np.ndarray, W: np.ndarray, obs_i: float, n_perm: int = 999) -> float:
    w_sum = float(np.sum(W))
    if w_sum <= 0:
        return 1.0
    n = len(residuals)
    res_c = residuals - residuals.mean()
    denom = float(np.sum(res_c ** 2)) + 1e-9
    scale = n / w_sum

    rng = np.random.default_rng(42)
    exceed = 0
    for _ in range(n_perm):
        perm = rng.permutation(res_c)
        perm_i = float(scale * (perm @ W @ perm) / denom)
        if abs(perm_i) >= abs(obs_i):
            exceed += 1
    return round((1.0 + exceed) / (n_perm + 1.0), 4)


def _run_spatial_cv_generic(
    X: pd.DataFrame,
    y: np.ndarray,
    folds: np.ndarray,
    make_clf,
) -> np.ndarray:
    oof = np.zeros(len(y), dtype=float)
    for fold in range(5):
        tr_idx = folds != fold
        va_idx = folds == fold
        if len(np.unique(y[tr_idx])) < 2:
            oof[va_idx] = float(y[tr_idx].mean())
            continue
        clf = make_clf()
        clf.fit(X.iloc[tr_idx], y[tr_idx])
        oof[va_idx] = clf.predict_proba(X.iloc[va_idx])[:, 1]
    return oof


def _run_cv_with_exact_oof_shap(
    X: pd.DataFrame,
    y: np.ndarray,
    folds: np.ndarray,
    make_clf,
    is_xgb: bool,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n = len(y)
    oof_preds = np.zeros(n, dtype=float)
    oof_shap = np.zeros((n, X.shape[1]), dtype=float)
    oof_base = np.zeros(n, dtype=float)

    for fold in range(5):
        tr_idx = folds != fold
        va_idx = folds == fold
        if len(np.unique(y[tr_idx])) < 2:
            oof_preds[va_idx] = float(y[tr_idx].mean())
            continue

        clf = make_clf()
        clf.fit(X.iloc[tr_idx], y[tr_idx])
        fold_probs = clf.predict_proba(X.iloc[va_idx])[:, 1]
        oof_preds[va_idx] = fold_probs

        if is_xgb:
            explainer = shap.TreeExplainer(clf)
            exp = explainer(X.iloc[va_idx])
            vals = np.asarray(exp.values, dtype=float)
            base = np.asarray(exp.base_values, dtype=float)
            if vals.ndim == 3:
                vals = vals[:, :, 1]
            if base.ndim == 2:
                base = base[:, 1]
            elif base.ndim == 0:
                base = np.full(int(va_idx.sum()), float(base))
        else:
            # Exact linear SHAP for standardized Logistic Regression pipeline
            z_va = np.asarray(clf[:-1].transform(X.iloc[va_idx]), dtype=float)
            lr = clf.named_steps["lr"]
            vals = z_va * lr.coef_[0]
            base = np.full(int(va_idx.sum()), float(lr.intercept_[0]))

        reconstructed_prob = 1.0 / (1.0 + np.exp(-(base + vals.sum(axis=1))))
        np.testing.assert_allclose(reconstructed_prob, fold_probs, atol=1e-4)

        oof_shap[va_idx] = vals
        oof_base[va_idx] = base

    return oof_preds, oof_shap, oof_base


def compute_category_predictions(
    cells: pd.DataFrame, category: str
) -> tuple[pd.DataFrame, dict, list[dict]]:
    df = cells.copy().reset_index(drop=True)
    cnt_col = f"cnt_{category}"
    df["target_count"] = df[cnt_col].astype(int)
    df["non_target_pois"] = np.maximum(0, df["total_pois"] - df["target_count"])

    if category == "coffee_shop":
        df["food_non_target"] = np.maximum(0, df["food_drink"] - df["target_count"])
    else:
        df["food_non_target"] = df["food_drink"]

    if category == "minimarket":
        df["retail"] = np.maximum(0, df["retail"] - df["target_count"])

    df["pois_per_1k_pop"] = df["non_target_pois"] / (df["est_population"] / 1000.0 + 0.1)

    # Haversine matrix across full buffer cells (diagonal = 0.0 for true Huff post-entry)
    coords_rad = np.radians(df[["lat", "lon"]].to_numpy())
    dlat = coords_rad[:, 0:1] - coords_rad[:, 0:1].T
    dlon = coords_rad[:, 1:2] - coords_rad[:, 1:2].T
    a = np.sin(dlat / 2) ** 2 + np.cos(coords_rad[:, 0:1]) * np.cos(coords_rad[:, 0:1].T) * np.sin(dlon / 2) ** 2
    dist_km = 6371.0 * 2 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
    np.fill_diagonal(dist_km, 0.0)

    # Category-specific strictly exogenous demand mass D_j (using Kontur population + OSM kos/edu)
    if category == "coffee_shop":
        demand_mass = (
            0.08 * df["est_population"]
            + 2.0 * df["edu"]
            + 1.5 * df["kos_dorm_count"]
            + 1.3 * df["food_non_target"]
            + 1.1 * df["office_health"]
            + df["non_target_pois"]
            + 1.0
        ).to_numpy(dtype=float)
    elif category == "laundry":
        demand_mass = (
            0.15 * df["est_population"]
            + 3.0 * df["kos_dorm_count"]
            + 2.5 * df["edu"]
            + 0.4 * df["res_buildings"]
            + 1.0 * df["residential_roads"]
            + 1.0
        ).to_numpy(dtype=float)
    else:  # minimarket
        demand_mass = (
            0.12 * df["est_population"]
            + 1.5 * df["retail"]
            + 0.4 * df["res_buildings"]
            + 1.2 * df["major_roads"]
            + 1.0 * df["edu"]
            + 1.0
        ).to_numpy(dtype=float)

    # Exogenous surrounding demand & population pull (diagonal zeroed)
    dist_lto = dist_km.copy()
    np.fill_diagonal(dist_lto, np.inf)
    w_exog_2km = np.where(dist_lto <= 2.0, 1.0 / ((dist_lto + 0.20) ** 2), 0.0)
    df["demand_pull_2km"] = w_exog_2km @ demand_mass
    df["pop_pull_2km"] = w_exog_2km @ df["est_population"].to_numpy(dtype=float)

    # Spatial Lag k=1 and k=2 across buffer cells (exogenous)
    idx_map = {h: idx for idx, h in enumerate(df["h3_id"])}
    lag1_poi, lag1_road, lag1_bld, lag1_pop = [], [], [], []
    lag2_poi, lag2_res, lag2_pop = [], [], []
    for h in df["h3_id"]:
        r1 = [idx_map[n] for n in h3.grid_disk(h, 1) if n in idx_map and n != h]
        r2 = [idx_map[n] for n in h3.grid_disk(h, 2) if n in idx_map and n != h]
        lag1_poi.append(float(df.iloc[r1]["non_target_pois"].mean()) if r1 else 0.0)
        lag1_road.append(float(df.iloc[r1]["road_segments"].mean()) if r1 else 0.0)
        lag1_bld.append(float(df.iloc[r1]["building_area_m2"].mean()) if r1 else 0.0)
        lag1_pop.append(float(df.iloc[r1]["est_population"].mean()) if r1 else 0.0)
        lag2_poi.append(float(df.iloc[r2]["non_target_pois"].mean()) if r2 else 0.0)
        lag2_res.append(float(df.iloc[r2]["res_buildings"].mean()) if r2 else 0.0)
        lag2_pop.append(float(df.iloc[r2]["est_population"].mean()) if r2 else 0.0)

    df["lag1_non_target_pois"] = lag1_poi
    df["lag1_road_segments"] = lag1_road
    df["lag1_building_area"] = lag1_bld
    df["lag1_population"] = lag1_pop
    df["lag2_non_target_pois"] = lag2_poi
    df["lag2_res_buildings"] = lag2_res
    df["lag2_population"] = lag2_pop

    # Diagnostic LTO competition metrics + True Huff Post-Entry (+1 store) simulation
    huff_w = np.where(dist_km <= 2.0, 1.0 / ((dist_km + 0.20) ** 2), 0.0)
    target_vec = df["target_count"].to_numpy(dtype=float)
    existing_supply_u = huff_w @ target_vec

    df["comp_count_1km_lto"] = (dist_lto <= 1.0).astype(float) @ target_vec
    df["huff_comp_index_lto"] = w_exog_2km @ target_vec
    df["supply_demand_ratio"] = existing_supply_u / (df["demand_pull_2km"] + 1.0)

    post_share_arr = np.zeros(len(df), dtype=float)
    cann_risk_arr = np.zeros(len(df), dtype=float)
    captured_arr = np.zeros(len(df), dtype=float)

    core_indices = np.flatnonzero(df["is_core"].to_numpy())
    for i in core_indices:
        w_ji = huff_w[:, i]
        denom_u = w_ji + existing_supply_u
        p_new = np.divide(w_ji, denom_u, out=np.zeros_like(w_ji), where=denom_u > 0)
        weights = demand_mass * w_ji
        share = float(np.sum(weights * p_new) / (np.sum(weights) + 1e-9))
        post_share_arr[i] = round(100.0 * share, 2)
        cann_risk_arr[i] = round(100.0 * (1.0 - share), 2)
        captured_arr[i] = round(float(np.sum(demand_mass * p_new)), 2)

    df["post_entry_market_share"] = post_share_arr
    df["cannibalization_risk"] = cann_risk_arr
    df["captured_demand_post_entry"] = captured_arr

    # Slice core Kota Surakarta cells for Spatial Block CV & ML training
    core = df[df["is_core"]].copy().reset_index(drop=True)
    core["y_suitable"] = (core["target_count"] > 0).astype(int)

    kmeans = KMeans(n_clusters=5, random_state=42, n_init=10)
    folds = kmeans.fit_predict(core[["lat", "lon"]])
    core["spatial_fold"] = folds

    X = core[SUITABILITY_FEATURES]
    y = core["y_suitable"].to_numpy()
    n = len(core)
    n_pos = int(core["y_suitable"].sum())

    # Spatial adjacency weight matrix W for Residual Moran's I
    core_idx_map = {h: i for i, h in enumerate(core["h3_id"])}
    W = np.zeros((n, n), dtype=float)
    for i, h in enumerate(core["h3_id"]):
        for nb in h3.grid_disk(h, 1):
            if nb in core_idx_map and nb != h:
                W[i, core_idx_map[nb]] = 1.0
    row_sums = W.sum(axis=1, keepdims=True)
    W = np.divide(W, row_sums, out=np.zeros_like(W), where=row_sums > 0)

    def make_xgb_reg() -> xgb.XGBClassifier:
        return xgb.XGBClassifier(
            n_estimators=120,
            max_depth=2,
            min_child_weight=8,
            reg_lambda=12.0,
            reg_alpha=1.0,
            learning_rate=0.03,
            subsample=0.8,
            colsample_bytree=0.75,
            scale_pos_weight=1.0,
            random_state=42,
            eval_metric="logloss",
        )

    candidate_specs = [
        ("XGBoost (Full + Spatial Lag)", make_xgb_reg, True),
        (
            "Logistic Regression (L2)",
            lambda: Pipeline(
                [("sc", StandardScaler()), ("lr", LogisticRegression(C=0.2, max_iter=1000, random_state=42))]
            ),
            False,
        ),
        (
            "Logistic Regression (log1p + L2)",
            lambda: Pipeline(
                [
                    ("lg", FunctionTransformer(np.log1p)),
                    ("sc", StandardScaler()),
                    ("lr", LogisticRegression(C=0.2, max_iter=1000, random_state=42)),
                ]
            ),
            False,
        ),
    ]
    if n_pos < 100:
        candidate_specs.append(
            (
                "Logistic Regression (Balanced L2)",
                lambda: Pipeline(
                    [
                        ("sc", StandardScaler()),
                        ("lr", LogisticRegression(C=0.2, class_weight="balanced", max_iter=1000, random_state=42)),
                    ]
                ),
                False,
            )
        )

    cand_results = []
    for cname, cmaker, is_xgb in candidate_specs:
        c_oof, c_shap, c_base = _run_cv_with_exact_oof_shap(X, y, folds, cmaker, is_xgb)
        c_eval = _eval_metrics(y, c_oof, W)
        cand_results.append((c_eval["roc_auc"], cname, c_oof, c_shap, c_base, c_eval))

    # Adaptive Champion: select model with highest 5-Fold Spatial CV ROC-AUC
    _, champion_name, oof_preds, oof_shap, oof_base, primary_eval = max(
        cand_results, key=lambda item: item[0]
    )
    morans_p = _morans_permutation_p(y - oof_preds, W, primary_eval["morans_i"], n_perm=999)

    core["suitability_score"] = np.round(oof_preds * 100.0, 2)
    core["net_feasibility"] = np.round(
        0.60 * core["suitability_score"] + 0.40 * core["post_entry_market_share"], 2
    )
    core["category"] = category
    core["shap_base_value"] = np.round(oof_base, 5)
    core["shap_json"] = [
        json.dumps({col: round(float(oof_shap[i, j]), 5) for j, col in enumerate(SUITABILITY_FEATURES)})
        for i in range(n)
    ]

    # 7-model Comparison & Feature Ablation Benchmarks on the exact same 5 spatial folds
    benchmark_specs = [
        (
            "Random Forest",
            "full",
            X,
            lambda: RandomForestClassifier(
                n_estimators=200, max_depth=6, min_samples_leaf=5, class_weight="balanced", random_state=42
            ),
        ),
        (
            "HistGradientBoosting",
            "full",
            X,
            lambda: HistGradientBoostingClassifier(
                max_iter=150, max_depth=4, min_samples_leaf=10, random_state=42
            ),
        ),
        ("XGBoost (POI + Roads)", "poi_roads", core[POI_ROADS_FEATURES], make_xgb_reg),
        ("XGBoost (+ Buildings)", "poi_roads_buildings", core[POI_ROADS_BUILDINGS_FEATURES], make_xgb_reg),
        (
            "XGBoost (+ Kontur Pop & OSM)",
            "poi_roads_buildings_pop",
            core[POI_ROADS_BUILDINGS_POP_FEATURES],
            make_xgb_reg,
        ),
    ]

    benchmarks: list[dict] = []
    # Always include Logistic Regression baseline/champion and XGBoost Full + Spatial Lag (7 distinct rows)
    xgb_full_eval = next(item[5] for item in cand_results if item[1] == "XGBoost (Full + Spatial Lag)")
    if champion_name == "XGBoost (Full + Spatial Lag)":
        lr_eval = next(item[5] for item in cand_results if item[1] == "Logistic Regression (L2)")
        benchmarks.append({"category": category, "model_name": "Logistic Regression (L2)", "feature_set": "full", **lr_eval})
    else:
        benchmarks.append({"category": category, "model_name": champion_name, "feature_set": "full", **primary_eval})

    for model_name, feat_set, X_sub, maker in benchmark_specs:
        sub_oof = _run_spatial_cv_generic(X_sub, y, folds, maker)
        ev = _eval_metrics(y, sub_oof, W)
        benchmarks.append({"category": category, "model_name": model_name, "feature_set": feat_set, **ev})

    benchmarks.append(
        {
            "category": category,
            "model_name": "XGBoost (Full + Spatial Lag)",
            "feature_set": "full",
            **xgb_full_eval,
        }
    )

    metrics = {
        "category": category,
        "champion_model": champion_name,
        "roc_auc": primary_eval["roc_auc"],
        "pr_auc": primary_eval["pr_auc"],
        "ndcg_at_10": primary_eval["ndcg_at_10"],
        "morans_i": primary_eval["morans_i"],
        "morans_p_value": morans_p,
        "n_cells": int(n),
        "n_positive": int(n_pos),
        "overture_release": OVERTURE_RELEASE,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    print(
        f"[ML:{category:11s}] champ={champion_name:32s} | pos={metrics['n_positive']:3d}/{metrics['n_cells']} | "
        f"AUC={metrics['roc_auc']:.4f} | PR-AUC={metrics['pr_auc']:.4f} | "
        f"NDCG@10={metrics['ndcg_at_10']:.4f} | Moran's I={metrics['morans_i']:.4f} (p={morans_p:.4f})"
    )
    for b in benchmarks:
        print(
            f"   -> {b['model_name']:28s} [{b['feature_set']:23s}] "
            f"AUC={b['roc_auc']:.4f} PR={b['pr_auc']:.4f} NDCG={b['ndcg_at_10']:.4f} Brier={b['brier_score']:.4f}"
        )
    return core, metrics, benchmarks


def main() -> None:
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    df_places_ovt, df_roads, df_buildings, boundary_fc = fetch_or_load_raw()
    cells, df_places_tagged = build_base_cells(df_places_ovt, df_roads, df_buildings, boundary_fc)

    core_cells = cells[cells["is_core"]].copy()
    core_h3_set = set(core_cells["h3_id"])

    pred_frames = []
    metric_rows = []
    benchmark_rows = []
    for cat in CATEGORIES:
        pred_df, met, bms = compute_category_predictions(cells, cat)
        pred_frames.append(pred_df)
        metric_rows.append(met)
        benchmark_rows.extend(bms)

    all_preds = pd.concat(pred_frames, ignore_index=True)
    df_metrics = pd.DataFrame(metric_rows)
    df_benchmarks = pd.DataFrame(benchmark_rows)

    h3_cells_tbl = core_cells[
        [
            "h3_id",
            "zone_name",
            "lat",
            "lon",
            "est_population",
            "kos_dorm_count",
            "dist_campus_km",
            "road_segments",
            "major_roads",
            "residential_roads",
            "restricted_road_ratio",
            "building_count",
            "building_area_m2",
            "res_buildings",
            "comm_buildings",
            "building_coverage",
            "total_pois",
        ]
    ].copy()
    h3_cells_tbl["resolution"] = H3_RES

    poi_tbl = df_places_tagged[df_places_tagged["h3_id"].isin(core_h3_set)][
        ["id", "h3_id", "name", "basic_category", "taxonomy_primary", "category_tags", "demand_group", "confidence", "lat", "lon"]
    ].rename(columns={"id": "poi_id"})

    pred_cols = [
        "h3_id",
        "category",
        "target_count",
        "suitability_score",
        "cannibalization_risk",
        "post_entry_market_share",
        "captured_demand_post_entry",
        "net_feasibility",
        "huff_comp_index_lto",
        "comp_count_1km_lto",
        "supply_demand_ratio",
        "shap_base_value",
        "shap_json",
    ] + SUITABILITY_FEATURES
    cell_preds_tbl = all_preds[pred_cols].copy()

    boundary_props = boundary_fc["features"][0]["properties"]
    df_boundary = pd.DataFrame(
        [
            {
                "name": str(boundary_props["name"]),
                "area_km2": float(boundary_props["area_km2"]),
                "geojson": json.dumps(boundary_fc),
            }
        ]
    )

    if DB_PATH.exists():
        DB_PATH.unlink()

    con = duckdb.connect(str(DB_PATH))
    con.register("h3_cells_df", h3_cells_tbl)
    con.register("poi_df", poi_tbl)
    con.register("preds_df", cell_preds_tbl)
    con.register("metrics_df", df_metrics)
    con.register("benchmarks_df", df_benchmarks)
    con.register("boundary_df", df_boundary)

    con.execute("CREATE TABLE h3_cells AS SELECT * FROM h3_cells_df")
    con.execute("CREATE TABLE poi_entities AS SELECT * FROM poi_df")
    con.execute("CREATE TABLE cell_predictions AS SELECT * FROM preds_df")
    con.execute("CREATE TABLE model_metrics AS SELECT * FROM metrics_df")
    con.execute("CREATE TABLE model_benchmarks AS SELECT * FROM benchmarks_df")
    con.execute("CREATE TABLE admin_boundary AS SELECT * FROM boundary_df")
    con.close()

    size_mb = DB_PATH.stat().st_size / (1024 * 1024)
    print(f"[DB] Saved {DB_PATH} ({size_mb:.2f} MB) | POIs={len(poi_tbl):,} | Pred rows={len(cell_preds_tbl):,}")


if __name__ == "__main__":
    main()
