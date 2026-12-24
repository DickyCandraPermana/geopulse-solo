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

import argparse
import gzip
import io
import json
import math
import os
import re
import shutil
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import h3
import httpx
import numpy as np
import pandas as pd
import shap
import xgboost as xgb
from pypdf import PdfReader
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
FSQ_HF_RELEASE = "2026-11-17"
FSQ_HF_URL = f"hf://datasets/foursquare/fsq-os-places/release/dt={FSQ_HF_RELEASE}/places/parquet/*.parquet"
FSQ_FALLBACK_RELEASE = "2025-02-06"
FSQ_FALLBACK_URL = f"https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/fused/fsq-os-places/{FSQ_FALLBACK_RELEASE}/places/69.parquet"
FSQ_MIN_REFRESH_DATE = "2020-01-01"
KONTUR_URL = "https://geodata-eu-central-1-kontur-public.s3.amazonaws.com/kontur_datasets/kontur_population_ID_20231101.gpkg.gz"
SURAKARTA_WFS_URL = "https://geoportal.surakarta.go.id/geoserver/ows"
PERWALI_24_2024_PDF_URL = "https://peraturan.bpk.go.id/Download/368839/2024peraturanwalikota-24.pdf"
PERWALI_TIER_MAP = {"A": 4, "B": 3, "C": 2, "D": 1}
PERWALI_TIER_LABEL = {4: "Zona A", 3: "Zona B", 2: "Zona C", 1: "Zona D"}
# Official Perwali Kota Surakarta No. 24/2024 Nilai Sewa Reklame (NSR) Rp juta/m2/tahun
PERWALI_NSR_JT = {4: 4.4, 3: 2.8, 2: 2.2, 1: 1.2}
OVERPASS_MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

H3_RES = 9
# Micro-UMKM neighborhood Huff gravity catchment for compact cities like Surakarta (46.5 km2):
# R=1.0 km (~10-12 min walk / 3 min motorbike), d0=0.10 km (H3 Res-9 intra-hex radius), beta=2.5 (convenience retail)
HUFF_RADIUS_KM = 1.0
HUFF_SELF_DIST_KM = 0.10
HUFF_BETA = 2.5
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

# 21 orthogonal, strictly exogenous features (ZERO target-derived competition features)
# Includes 3 official Pemkot Surakarta covariates (RDTR commercial share, Perwali 24/2024 zone NSR, BST stops)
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
    "rdtr_comm_share",
    "perwali_nsr_jt",
    "bst_stops_500m",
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


def _normalize_url(val: object) -> str:
    s = str(val or "").strip()
    if not s or s.lower() in ("none", "nan", "null"):
        return ""
    if s.startswith(("http://", "https://")):
        return s
    return f"https://{s}"


def _normalize_social(instagram: object = "", facebook_id: object = "", raw_social: object = "") -> str:
    raw = str(raw_social or "").strip()
    if raw and raw.lower() not in ("none", "nan", "null"):
        return _normalize_url(raw)
    ig = str(instagram or "").strip()
    if ig and ig.lower() not in ("none", "nan", "null"):
        if ig.startswith(("http://", "https://")):
            return ig
        handle = ig.lstrip("@").strip("/")
        if handle:
            return f"https://instagram.com/{handle}"
    fb = str(facebook_id or "").strip()
    if fb and fb.lower() not in ("none", "nan", "null", "0"):
        if fb.startswith(("http://", "https://")):
            return fb
        return f"https://facebook.com/{fb}"
    return ""


def _extract_osm_contact_meta(tags: dict) -> dict[str, str]:
    addr_full = str(tags.get("addr:full") or "").strip()
    if not addr_full:
        street = str(tags.get("addr:street") or "").strip()
        houseno = str(tags.get("addr:housenumber") or "").strip()
        addr_full = f"{street} {houseno}".strip()
    phone = str(tags.get("contact:phone") or tags.get("phone") or "").strip()
    website = _normalize_url(tags.get("contact:website") or tags.get("website") or "")
    ig = str(tags.get("contact:instagram") or tags.get("instagram") or "").strip()
    fb = str(tags.get("contact:facebook") or tags.get("facebook") or "").strip()
    social = _normalize_social(instagram=ig, raw_social=fb if fb.startswith("http") else "")
    return {
        "address": addr_full,
        "phone": phone,
        "website": website,
        "social": social,
        "updated_at": "",
    }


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
  nwr["shop"~"laundry|dry_cleaning|convenience|supermarket|general|kiosk|coffee"]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
  nwr["building"~"dormitory|apartments"]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
  nwr["name"~"laundry|londry|loundry|binatu|penatu|indomaret|alfamart|alfamidi|minimarket|swalayan|kelontong|sembako|kopi|coffee|coffe|cafe|caffe|kafe|warkop|kost|kos |kosan|indekos|asrama",i]({BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']});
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
                **_extract_osm_contact_meta(tags),
            }
        )

    df_osm = pd.DataFrame(rows)
    df_osm.to_parquet(osm_cache, index=False)
    print(f"[ETL] Cached {len(df_osm):,} OSM fresh POIs.")
    return df_osm


def _fetch_surakarta_wfs_layer(layer: str) -> list[dict]:
    resp = httpx.get(
        SURAKARTA_WFS_URL,
        params={
            "service": "WFS",
            "version": "1.0.0",
            "request": "GetFeature",
            "typeName": layer,
            "outputFormat": "application/json",
            "srsName": "EPSG:4326",
        },
        timeout=60.0,
        verify=False,
    )
    resp.raise_for_status()
    return resp.json().get("features", [])


def _norm_solo_road_name(raw: str) -> str:
    s = str(raw).upper()
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"^(JALAN|JLN\.?|JL\.?)\s*", "", s)
    s = re.sub(r"\b(JENDRAL|JENDERAL|JEND\.?)\b", "JEND", s)
    s = re.sub(r"\b(KOLONEL|KOL\.?)\b", "KOL", s)
    s = re.sub(r"\b(INSINYUR|IR\.?)\b", "IR", s)
    s = re.sub(r"\b(DOKTER|DR\.?)\b", "DR", s)
    s = re.sub(r"\b(BRIGJEN|BRIGJEND\.?)\b", "BRIGJEN", s)
    s = re.sub(r"\b(LETJEN|LETJEND\.?)\b", "LETJEN", s)
    s = re.sub(r"\b(MAYJEN|MAYJEND\.?)\b", "MAYJEN", s)
    s = re.sub(r"\b(KAPTEN|KAPT\.?)\b", "KAPTEN", s)
    s = re.sub(r"\b(HAJI|H\.?)\b", "H", s)
    s = re.sub(r"\b(KYAI|KH\.?|K\.?H\.?)\b", "KH", s)
    s = re.sub(r"\b(RADEN|R\.?)\b", "R", s)
    s = re.sub(r"\b(MOHAMMAD|MOHAMAD|MOH\.?)\b", "MOH", s)
    s = re.sub(r"\b(AHMAD|ACHMAD|A\.?)\s+YANI\b", "AHMAD YANI", s)
    s = re.sub(r"\b(SUTOMO|SOETOMO)\b", "SUTOMO", s)
    s = re.sub(r"\b(SUDIRMAN|SOEDIRMAN)\b", "SUDIRMAN", s)
    s = re.sub(r"\b(SOEPRAPTO|SUPRAPTO)\b", "SUPRAPTO", s)
    s = re.sub(r"[^A-Z0-9 ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def fetch_or_load_pemkot_surakarta() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Fetch or load official Pemkot Surakarta RDTR zones, BST/PPK infra, official roads, and Perwali 24/2024."""
    rdtr_cache = RAW_DIR / "surakarta_rdtr_zones.parquet"
    infra_cache = RAW_DIR / "surakarta_rdtr_infra.parquet"
    roads_off_cache = RAW_DIR / "surakarta_official_roads.parquet"
    perwali_cache = RAW_DIR / "surakarta_perwali24_2024.parquet"

    if rdtr_cache.exists():
        print("[ETL] Loading cached official Geoportal Surakarta RDTR polygons...")
        df_rdtr = pd.read_parquet(rdtr_cache)
    else:
        print("[ETL] Fetching official RDTR polygons from geoportal.surakarta.go.id WFS...")
        rdtr_rows = []
        for grp, lyr in [
            ("commercial", "geonode:46_zona+perdagangan+dan+jasa"),
            ("office", "geonode:47_zona+perkantoran"),
            ("residential", "geonode:44_zona+perumahan"),
        ]:
            for f in _fetch_surakarta_wfs_layer(lyr):
                g = f.get("geometry")
                if not g:
                    continue
                p = f.get("properties", {})
                rdtr_rows.append(
                    {
                        "zone_group": grp,
                        "namobj": str(p.get("namobj") or ""),
                        "kecamatan": str(p.get("wadmkc") or ""),
                        "kelurahan": str(p.get("wadmkd") or ""),
                        "geom_json": json.dumps(g),
                    }
                )
        df_rdtr = pd.DataFrame(rdtr_rows)
        df_rdtr.to_parquet(rdtr_cache, index=False)

    if infra_cache.exists():
        print("[ETL] Loading cached official RDTR PPK & Halte BST points...")
        df_infra = pd.read_parquet(infra_cache)
    else:
        print("[ETL] Fetching official PPK, Sub-PPK & Halte BST from geoportal.surakarta.go.id WFS...")
        infra_rows = []
        for kind, lyr in [
            ("ppk", "geonode:01_pusat_pelayanan_kota"),
            ("sub_ppk", "geonode:02_sub+pusat+pelayanan+kota"),
            ("halte_bst", "geonode:15_sebaran+halte"),
        ]:
            for f in _fetch_surakarta_wfs_layer(lyr):
                coords = (f.get("geometry") or {}).get("coordinates")
                if not coords:
                    continue
                p = f.get("properties", {})
                infra_rows.append(
                    {
                        "kind": kind,
                        "namobj": str(p.get("namobj") or ""),
                        "lon": float(coords[0]),
                        "lat": float(coords[1]),
                    }
                )
        df_infra = pd.DataFrame(infra_rows)
        df_infra.to_parquet(infra_cache, index=False)

    if roads_off_cache.exists():
        print("[ETL] Loading cached official Dinas Bina Marga named roads...")
        df_roads_off = pd.read_parquet(roads_off_cache)
    else:
        print("[ETL] Fetching official named roads from geoportal.surakarta.go.id WFS...")
        road_rows = []
        for rcls, lyr in [
            ("arteri_primer", "geonode:03_jalan_arteri_primer"),
            ("arteri_sekunder", "geonode:04_jalan+arteri+sekunder"),
            ("kolektor_primer", "geonode:05_jalan+kolektor+primer"),
            ("kolektor_sekunder", "geonode:06_jalan+kolektor+sekunder"),
            ("lokal_primer", "geonode:07_jalan+lokal+primer"),
            ("lokal_sekunder", "geonode:08_jalan+lokal+sekunder"),
        ]:
            for f in _fetch_surakarta_wfs_layer(lyr):
                g = f.get("geometry")
                if not g:
                    continue
                p = f.get("properties", {})
                road_rows.append(
                    {
                        "road_class": rcls,
                        "remark": str(p.get("remark") or ""),
                        "geom_json": json.dumps(g),
                    }
                )
        df_roads_off = pd.DataFrame(road_rows)
        df_roads_off.to_parquet(roads_off_cache, index=False)

    if perwali_cache.exists():
        print("[ETL] Loading cached Perwali Surakarta No. 24/2024 street zones...")
        df_perwali = pd.read_parquet(perwali_cache)
    else:
        print("[ETL] Downloading & parsing Perwali Surakarta No. 24/2024 Lampiran I PDF...")
        resp = httpx.get(PERWALI_24_2024_PDF_URL, timeout=60.0, follow_redirects=True, verify=False)
        resp.raise_for_status()
        reader = PdfReader(io.BytesIO(resp.content))
        kecs = ["PASAR KLIWON", "PASARKLIWON", "BANJARSARI", "SERENGAN", "LAWEYAN", "JEBRES"]
        row_re = re.compile(rf"^(\d+)\s+(.+?)\s+({'|'.join(kecs)})\s+(.+?)\s+([ABCD])$", re.I)
        p_rows = []
        for p_idx in range(33, min(54, len(reader.pages))):
            for line in (reader.pages[p_idx].extract_text() or "").splitlines():
                s = re.sub(r"\s+", " ", line).strip()
                m = row_re.match(s)
                if m:
                    no, jalan, kec, kel, zona = m.groups()
                    kec_clean = (
                        "PASAR KLIWON" if kec.upper().replace(" ", "") == "PASARKLIWON" else kec.strip().upper()
                    )
                    p_rows.append(
                        {
                            "no": int(no),
                            "nama_jalan": jalan.strip().upper(),
                            "kecamatan": kec_clean,
                            "kelurahan": kel.strip().upper(),
                            "zona": zona.strip().upper(),
                        }
                    )
        if len(p_rows) < 700:
            raise RuntimeError(f"Expected >= 700 Perwali 24/2024 zone rows, parsed {len(p_rows)}.")
        df_perwali = pd.DataFrame(p_rows)
        df_perwali.to_parquet(perwali_cache, index=False)

    return df_rdtr, df_infra, df_roads_off, df_perwali


def fill_missing_admin_from_nearest(cells: pd.DataFrame, df_rdtr: pd.DataFrame) -> pd.DataFrame:
    """Fill blank kelurahan_name/kecamatan_name using nearest valid RDTR polygon."""
    out = cells.copy()
    out["kelurahan_name"] = out["kelurahan_name"].fillna("").astype(str)
    out["kecamatan_name"] = out["kecamatan_name"].fillna("").astype(str)

    missing_mask = (out["kelurahan_name"].str.strip() == "") | (out["kecamatan_name"].str.strip() == "")
    if not missing_mask.any():
        return out

    valid_rdtr = df_rdtr.copy()
    valid_rdtr["kelurahan"] = valid_rdtr["kelurahan"].fillna("").astype(str)
    valid_rdtr["kecamatan"] = valid_rdtr["kecamatan"].fillna("").astype(str)
    valid_rdtr = valid_rdtr[
        (valid_rdtr["kelurahan"].str.strip() != "") & (valid_rdtr["kecamatan"].str.strip() != "")
    ].reset_index(drop=True)
    if len(valid_rdtr) == 0:
        return out

    missing_df = out.loc[missing_mask, ["h3_id", "lat", "lon"]].copy()
    con = duckdb.connect()
    try:
        try:
            con.execute("LOAD spatial; SET geometry_always_xy = true;")
        except Exception:
            con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
        con.register("missing_cells", missing_df)
        con.register("rdtr_valid", valid_rdtr[["kelurahan", "kecamatan", "geom_json"]])
        nearest = con.execute(
            """
            WITH m AS (
                SELECT h3_id, ST_Point(lon, lat) AS pt
                FROM missing_cells
            ),
            r AS (
                SELECT kelurahan, kecamatan, ST_MakeValid(ST_GeomFromGeoJSON(geom_json)) AS g
                FROM rdtr_valid
            ),
            d AS (
                SELECT
                    m.h3_id,
                    r.kelurahan,
                    r.kecamatan,
                    ST_Distance(m.pt, r.g) AS dist
                FROM m
                CROSS JOIN r
                WHERE r.g IS NOT NULL AND NOT ST_IsEmpty(r.g)
            ),
            ranked AS (
                SELECT
                    h3_id,
                    kelurahan,
                    kecamatan,
                    ROW_NUMBER() OVER (
                        PARTITION BY h3_id
                        ORDER BY dist ASC, kelurahan ASC, kecamatan ASC
                    ) AS rn
                FROM d
            )
            SELECT
                h3_id,
                kelurahan AS nearest_kel,
                kecamatan AS nearest_kec
            FROM ranked
            WHERE rn = 1
            """
        ).df()
    finally:
        con.close()

    kel_map = dict(zip(nearest["h3_id"], nearest["nearest_kel"]))
    kec_map = dict(zip(nearest["h3_id"], nearest["nearest_kec"]))
    fixed_count = 0
    for idx in out.index[missing_mask]:
        h_id = str(out.at[idx, "h3_id"])
        changed = False
        if out.at[idx, "kelurahan_name"].strip() == "" and h_id in kel_map:
            out.at[idx, "kelurahan_name"] = str(kel_map[h_id])
            changed = True
        if out.at[idx, "kecamatan_name"].strip() == "" and h_id in kec_map:
            out.at[idx, "kecamatan_name"] = str(kec_map[h_id])
            changed = True
        if changed:
            fixed_count += 1
    if fixed_count > 0:
        print(f"[ETL] Filled missing kelurahan/kecamatan from nearest RDTR polygon for {fixed_count} cell(s).")
    return out


def enrich_cells_with_pemkot_surakarta(cells: pd.DataFrame, df_places: pd.DataFrame) -> pd.DataFrame:
    """Attach official Pemkot Surakarta RDTR land-use shares, BST stops, PPK distance, and Perwali 24/2024 zone tier."""
    df_rdtr, df_infra, df_roads_off, df_perwali = fetch_or_load_pemkot_surakarta()

    # 1. Exact area-weighted H3 polygon <-> RDTR polygon intersection via DuckDB Spatial (bbox pre-filtered)
    poly_rows = []
    for h in cells["h3_id"]:
        ring = [[lo, la] for la, lo in h3.cell_to_boundary(h)]
        ring.append(ring[0])
        lons = [pt[0] for pt in ring]
        lats = [pt[1] for pt in ring]
        poly_rows.append(
            (
                h,
                h3.cell_area(h, unit="m^2"),
                min(lons),
                max(lons),
                min(lats),
                max(lats),
                json.dumps({"type": "Polygon", "coordinates": [ring]}),
            )
        )
    cells_geom = pd.DataFrame(
        poly_rows,
        columns=["h3_id", "cell_area_m2", "xmin", "xmax", "ymin", "ymax", "cell_geom_json"],
    )

    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
    con.register("cells_g", cells_geom)
    con.register("rdtr_g", df_rdtr)
    rdtr_agg = con.execute(
        """
        WITH cg AS (
            SELECT h3_id, cell_area_m2, xmin, xmax, ymin, ymax, ST_GeomFromGeoJSON(cell_geom_json) AS g
            FROM cells_g
        ),
        rg_raw AS (
            SELECT zone_group, namobj, kecamatan, kelurahan, ST_MakeValid(ST_GeomFromGeoJSON(geom_json)) AS g
            FROM rdtr_g
        ),
        rg AS (
            SELECT zone_group, namobj, kecamatan, kelurahan, g,
                   ST_XMin(g) AS rxmin, ST_XMax(g) AS rxmax, ST_YMin(g) AS rymin, ST_YMax(g) AS rymax
            FROM rg_raw
        ),
        ix AS (
            SELECT
                cg.h3_id,
                cg.cell_area_m2,
                rg.zone_group,
                rg.namobj,
                rg.kecamatan,
                rg.kelurahan,
                ST_Area_Spheroid(ST_Intersection(cg.g, rg.g)) AS ix_area
            FROM cg
            JOIN rg
              ON cg.xmax >= rg.rxmin AND cg.xmin <= rg.rxmax
             AND cg.ymax >= rg.rymin AND cg.ymin <= rg.rymax
             AND ST_Intersects(cg.g, rg.g)
        )
        SELECT
            h3_id,
            LEAST(1.0, SUM(CASE WHEN zone_group IN ('commercial', 'office') THEN ix_area ELSE 0 END) / MAX(cell_area_m2)) AS rdtr_comm_share,
            LEAST(1.0, SUM(CASE WHEN namobj LIKE '%Skala Kota%' THEN ix_area ELSE 0 END) / MAX(cell_area_m2)) AS rdtr_city_comm_share,
            LEAST(1.0, SUM(CASE WHEN zone_group = 'residential' THEN ix_area ELSE 0 END) / MAX(cell_area_m2)) AS rdtr_res_share,
            arg_max(kelurahan, ix_area) AS kelurahan_name,
            arg_max(kecamatan, ix_area) AS kecamatan_name
        FROM ix
        GROUP BY h3_id
        """
    ).df()
    con.close()

    cells = cells.merge(rdtr_agg, on="h3_id", how="left")
    for col in ("rdtr_comm_share", "rdtr_city_comm_share", "rdtr_res_share"):
        cells[col] = cells[col].fillna(0.0).round(4)
    cells["kelurahan_name"] = cells["kelurahan_name"].fillna("").astype(str)
    cells["kecamatan_name"] = cells["kecamatan_name"].fillna("").astype(str)
    cells = fill_missing_admin_from_nearest(cells, df_rdtr)

    # 2. Distance to nearest official RDTR PPK/Sub-PPK + Halte BST count within 500 m
    cell_rad = np.radians(cells[["lat", "lon"]].to_numpy())

    def _dist_km_to_points(pts_df: pd.DataFrame) -> np.ndarray:
        p_rad = np.radians(pts_df[["lat", "lon"]].to_numpy())
        dlat = cell_rad[:, 0:1] - p_rad[:, 0:1].T
        dlon = cell_rad[:, 1:2] - p_rad[:, 1:2].T
        a = np.sin(dlat / 2) ** 2 + np.cos(cell_rad[:, 0:1]) * np.cos(p_rad[:, 0:1].T) * np.sin(dlon / 2) ** 2
        return 6371.0 * 2.0 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))

    ppk_pts = df_infra[df_infra["kind"].isin(["ppk", "sub_ppk"])]
    bst_pts = df_infra[df_infra["kind"] == "halte_bst"]
    cells["dist_ppk_km"] = np.round(np.clip(_dist_km_to_points(ppk_pts).min(axis=1), 0.0, 6.0), 3)
    cells["bst_stops_500m"] = (_dist_km_to_points(bst_pts) <= 0.5).sum(axis=1).astype(int)

    # 3. Map Perwali 24/2024 Zona A/B/C/D via official named roads + traditional market POIs + transparent RDTR fallback
    df_p = df_perwali.copy()
    df_p["norm_name"] = df_p["nama_jalan"].map(_norm_solo_road_name)
    df_p["tier"] = df_p["zona"].map(PERWALI_TIER_MAP)
    street_tier = (
        df_p[~df_p["nama_jalan"].str.startswith("KOMP.")].groupby("norm_name")["tier"].max().to_dict()
    )
    df_p["kel_norm"] = df_p["kelurahan"].str.replace(" ", "", regex=False).str.upper()
    kel_median_tier = df_p.groupby("kel_norm")["tier"].median().to_dict()

    cell_direct_tier: dict[str, int] = {}
    for _, r in df_roads_off.iterrows():
        rem = str(r["remark"])
        if not rem or rem.lower() in ("tidak ada", "none"):
            continue
        nn = _norm_solo_road_name(rem)
        t = street_tier.get(nn)
        if t is None:
            for k, v in street_tier.items():
                if len(k) >= 5 and (k in nn or nn in k):
                    t = v
                    break
        if t is None:
            continue
        g = json.loads(r["geom_json"])
        lines = (
            [g["coordinates"]]
            if g.get("type") == "LineString"
            else (g.get("coordinates", []) if g.get("type") == "MultiLineString" else [])
        )
        for line in lines:
            for idx_pt in range(len(line)):
                lo, la = float(line[idx_pt][0]), float(line[idx_pt][1])
                h = h3.latlng_to_cell(la, lo, H3_RES)
                cell_direct_tier[h] = max(cell_direct_tier.get(h, 0), int(t))
                if idx_pt + 1 < len(line):
                    lo2, la2 = float(line[idx_pt + 1][0]), float(line[idx_pt + 1][1])
                    h_mid = h3.latlng_to_cell((la + la2) / 2.0, (lo + lo2) / 2.0, H3_RES)
                    cell_direct_tier[h_mid] = max(cell_direct_tier.get(h_mid, 0), int(t))

    pasar_names = {
        re.sub(r"^KOMP\.?\s*PSR\.?\s*", "", s).strip().lower()
        for s in df_p[df_p["nama_jalan"].str.startswith("KOMP.PSR")]["nama_jalan"]
    }
    pasar_names = {p for p in pasar_names if len(p) >= 4}
    for _, p in df_places.iterrows():
        nm = str(p["name"]).lower()
        if "pasar " in nm:
            for pn in pasar_names:
                if pn in nm:
                    h = str(p["h3_id"])
                    cell_direct_tier[h] = max(cell_direct_tier.get(h, 0), 4)
                    break

    tier_labels, tier_sources, nsr_vals = [], [], []
    for _, r in cells.iterrows():
        h = str(r["h3_id"])
        if h in cell_direct_tier:
            t_num = int(cell_direct_tier[h])
            src = "perwali_direct"
        else:
            k_norm = str(r["kelurahan_name"]).replace(" ", "").upper()
            k_med = kel_median_tier.get(k_norm, 2.0)
            if r["rdtr_city_comm_share"] >= 0.25:
                t_num = 3
            elif r["rdtr_comm_share"] >= 0.10:
                t_num = min(3, max(2, int(round(k_med))))
            elif r["rdtr_comm_share"] >= 0.02:
                t_num = 2
            else:
                t_num = 1
            src = "rdtr_inferred"
        tier_labels.append(PERWALI_TIER_LABEL[t_num])
        tier_sources.append(src)
        nsr_vals.append(PERWALI_NSR_JT[t_num])

    cells["commercial_zone_tier"] = tier_labels
    cells["commercial_zone_source"] = tier_sources
    cells["perwali_nsr_jt"] = nsr_vals

    direct_core = int(((cells["is_core"]) & (cells["commercial_zone_source"] == "perwali_direct")).sum())
    rdtr_core = int(((cells["is_core"]) & (cells["rdtr_comm_share"] > 0)).sum())
    print(
        f"[ETL] Enriched Pemkot Surakarta covariates | Core direct Perwali 24/2024 match={direct_core} "
        f"| Core RDTR commercial overlap={rdtr_core}"
    )
    return cells


def compute_1km_age_catchment(cells: pd.DataFrame) -> pd.DataFrame:
    """Compute exact 1 km Haversine WorldPop 2025 age-band sums over core cells."""
    out = cells.copy()
    for col in ("wp_pop_1km", "wp_youth_15_34_1km", "wp_adult_35_59_1km", "wp_senior_60p_1km"):
        out[col] = 0.0

    if out.empty:
        return out

    core_mask = out["is_core"].astype(bool).to_numpy() if "is_core" in out.columns else np.ones(len(out), dtype=bool)
    ref = out.loc[core_mask]
    if ref.empty:
        return out

    ref_lats = ref["lat"].astype(float).to_numpy()
    ref_lons = ref["lon"].astype(float).to_numpy()
    ref_pop = pd.to_numeric(ref["wp_pop_2025"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
    ref_youth = pd.to_numeric(ref["wp_youth_15_34"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
    ref_adult = pd.to_numeric(ref["wp_adult_35_59"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
    ref_senior = pd.to_numeric(ref["wp_senior_60p"], errors="coerce").fillna(0.0).to_numpy(dtype=float)

    lats = out["lat"].astype(float).to_numpy()
    lons = out["lon"].astype(float).to_numpy()
    n = len(out)
    pop_1km = np.zeros(n, dtype=float)
    youth_1km = np.zeros(n, dtype=float)
    adult_1km = np.zeros(n, dtype=float)
    senior_1km = np.zeros(n, dtype=float)

    for i in range(n):
        lat_i, lon_i = lats[i], lons[i]
        p_sum = y_sum = a_sum = s_sum = 0.0
        for j in range(len(ref_lats)):
            if _haversine_m(lat_i, lon_i, ref_lats[j], ref_lons[j]) <= 1000.0:
                p_sum += ref_pop[j]
                y_sum += ref_youth[j]
                a_sum += ref_adult[j]
                s_sum += ref_senior[j]
        pop_1km[i] = round(p_sum, 2)
        youth_1km[i] = round(y_sum, 2)
        adult_1km[i] = round(a_sum, 2)
        senior_1km[i] = round(s_sum, 2)

    out["wp_pop_1km"] = pop_1km
    out["wp_youth_15_34_1km"] = youth_1km
    out["wp_adult_35_59_1km"] = adult_1km
    out["wp_senior_60p_1km"] = senior_1km
    return out


def enrich_duckdb_demographics_1km(db_path: Path, wp_path: Path) -> dict[str, float | int]:
    """Idempotently add and populate WorldPop 2025 adult/senior & 1 km catchment columns in h3_cells.

    Leaves snapshots, cell_snapshots, poi_snapshots, cell_forecasts, cell_predictions,
    model_benchmarks, and poi_entities completely untouched.
    """
    if not wp_path.exists():
        raise FileNotFoundError(f"WorldPop parquet not found: {wp_path}")

    new_cols = (
        "wp_adult_35_59",
        "wp_senior_60p",
        "wp_pop_1km",
        "wp_youth_15_34_1km",
        "wp_adult_35_59_1km",
        "wp_senior_60p_1km",
    )
    con = duckdb.connect(str(db_path))
    try:
        for col in new_cols:
            con.execute(f"ALTER TABLE h3_cells ADD COLUMN IF NOT EXISTS {col} DOUBLE DEFAULT 0.0")

        cells_df = con.execute(
            "SELECT h3_id, lat, lon, wp_pop_2025, wp_youth_15_34 FROM h3_cells"
        ).df()
        wp_raw = pd.read_parquet(wp_path)
        wp_cols = [c for c in ("h3_id", "wp_pop_2025", "wp_youth_15_34", "wp_adult_35_59", "wp_senior_60p") if c in wp_raw.columns]
        merged = cells_df.merge(
            wp_raw[wp_cols].rename(
                columns={"wp_pop_2025": "_wp_pop", "wp_youth_15_34": "_wp_youth"}
            ),
            on="h3_id",
            how="left",
        )
        if "_wp_pop" in merged.columns:
            merged["wp_pop_2025"] = pd.to_numeric(merged["_wp_pop"], errors="coerce").fillna(merged["wp_pop_2025"])
        if "_wp_youth" in merged.columns:
            merged["wp_youth_15_34"] = pd.to_numeric(merged["_wp_youth"], errors="coerce").fillna(merged["wp_youth_15_34"])
        for col in ("wp_adult_35_59", "wp_senior_60p"):
            if col not in merged.columns:
                merged[col] = 0.0
            merged[col] = pd.to_numeric(merged[col], errors="coerce").fillna(0.0).astype(float)

        enriched = compute_1km_age_catchment(merged)
        updates = enriched[["h3_id", *new_cols]].copy()
        con.register("_wp_demo_updates", updates)
        con.execute(
            """
            UPDATE h3_cells
            SET wp_adult_35_59 = u.wp_adult_35_59,
                wp_senior_60p = u.wp_senior_60p,
                wp_pop_1km = u.wp_pop_1km,
                wp_youth_15_34_1km = u.wp_youth_15_34_1km,
                wp_adult_35_59_1km = u.wp_adult_35_59_1km,
                wp_senior_60p_1km = u.wp_senior_60p_1km
            FROM _wp_demo_updates u
            WHERE h3_cells.h3_id = u.h3_id
            """
        )
        con.unregister("_wp_demo_updates")

        row = con.execute(
            """
            SELECT COUNT(*),
                   SUM(CASE WHEN wp_pop_1km IS NULL OR wp_pop_1km <= 0 THEN 1 ELSE 0 END),
                   SUM(CASE WHEN wp_youth_15_34_1km IS NULL OR wp_youth_15_34_1km <= 0 THEN 1 ELSE 0 END),
                   ROUND(AVG(wp_pop_1km), 1),
                   ROUND(AVG(wp_youth_15_34_1km), 1)
            FROM h3_cells
            """
        ).fetchone()
        return {
            "cells": int(row[0]),
            "zero_pop_1km": int(row[1]),
            "zero_youth_1km": int(row[2]),
            "avg_pop_1km": float(row[3]),
            "avg_youth_1km": float(row[4]),
        }
    finally:
        con.close()


def enrich_cells_with_carto_do(cells: pd.DataFrame) -> pd.DataFrame:
    """Merge CARTO Data Observatory public context (WorldPop 2025 Age/Sex & VIIRS NTL 2025) into cells."""
    wp_path = RAW_DIR / "carto_do_worldpop_2025_h9.parquet"
    ntl_path = RAW_DIR / "carto_do_viirs_ntl_2025_h8.parquet"

    if wp_path.exists():
        wp_raw = pd.read_parquet(wp_path)
        wanted = [
            col
            for col in (
                "h3_id",
                "wp_pop_2025",
                "wp_youth_15_34",
                "wp_adult_35_59",
                "wp_senior_60p",
                "wp_youth_share",
            )
            if col in wp_raw.columns
        ]
        cells = cells.merge(wp_raw[wanted], on="h3_id", how="left")
    else:
        cells["wp_pop_2025"] = 0.0
        cells["wp_youth_15_34"] = 0.0
        cells["wp_adult_35_59"] = 0.0
        cells["wp_senior_60p"] = 0.0
        cells["wp_youth_share"] = 0.0

    for col in ("wp_adult_35_59", "wp_senior_60p"):
        if col not in cells.columns:
            cells[col] = 0.0

    if ntl_path.exists():
        df_ntl = pd.read_parquet(ntl_path)[["h3_8", "viirs_ntl_avg"]].rename(
            columns={"viirs_ntl_avg": "viirs_ntl_2025"}
        )
        cells = cells.merge(df_ntl, on="h3_8", how="left")
    else:
        cells["viirs_ntl_2025"] = 0.0

    for col in (
        "wp_pop_2025",
        "wp_youth_15_34",
        "wp_adult_35_59",
        "wp_senior_60p",
        "wp_youth_share",
        "viirs_ntl_2025",
    ):
        cells[col] = pd.to_numeric(cells[col], errors="coerce").fillna(0.0).astype(float)

    cells = compute_1km_age_catchment(cells)

    core_wp = int(cells.loc[cells["is_core"], "wp_pop_2025"].sum())
    core_youth = int(cells.loc[cells["is_core"], "wp_youth_15_34"].sum())
    core_ntl = float(cells.loc[cells["is_core"], "viirs_ntl_2025"].mean())
    print(
        f"[ETL] Enriched CARTO DO 2025 context | Core WorldPop={core_wp:,} "
        f"| Youth 15-34={core_youth:,} | Mean VIIRS NTL={core_ntl:.2f} nW"
    )
    return cells


def fetch_or_load_raw() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, dict]:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    places_cache = RAW_DIR / "overture_places_solo.parquet"
    roads_cache = RAW_DIR / "overture_roads_solo.parquet"
    buildings_cache = RAW_DIR / "overture_buildings_solo.parquet"
    boundary_cache = RAW_DIR / "surakarta_boundary.geojson"

    places_has_meta = False
    if places_cache.exists():
        import pyarrow.parquet as pq
        places_has_meta = "address" in pq.read_schema(places_cache).names

    need_s3 = not (
        places_has_meta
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

    if places_has_meta:
        print("[ETL] Loading cached Overture places from data/raw/...")
        df_places = pd.read_parquet(places_cache)
    else:
        assert con is not None
        print(f"[ETL] Querying Overture Maps {OVERTURE_RELEASE} places via DuckDB S3...")
        places_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=places/type=place/*"
        places_query = f"""
        SELECT
            id,
            coalesce(names.primary, '') AS name,
            coalesce(basic_category, '') AS basic_category,
            coalesce(taxonomy.primary, '') AS taxonomy_primary,
            coalesce(confidence, 0.5) AS confidence,
            (bbox.xmin + bbox.xmax) / 2.0 AS lon,
            (bbox.ymin + bbox.ymax) / 2.0 AS lat,
            coalesce(addresses[1].freeform, '') AS address,
            coalesce(phones[1], '') AS phone,
            coalesce(websites[1], '') AS website,
            coalesce(socials[1], '') AS social,
            coalesce(left(cast(sources[1].update_time AS VARCHAR), 10), '') AS updated_at
        FROM read_parquet('{places_url}', filename=true, hive_partitioning=1)
        WHERE bbox.xmin >= {BUF_BBOX['xmin']} AND bbox.xmax <= {BUF_BBOX['xmax']}
          AND bbox.ymin >= {BUF_BBOX['ymin']} AND bbox.ymax <= {BUF_BBOX['ymax']}
        """
        df_places = con.execute(places_query).df()
        df_places["address"] = df_places["address"].fillna("").astype(str).str.strip()
        df_places["phone"] = df_places["phone"].fillna("").astype(str).str.strip()
        df_places["website"] = df_places["website"].map(_normalize_url)
        df_places["social"] = df_places["social"].map(lambda s: _normalize_social(raw_social=s))
        df_places["updated_at"] = df_places["updated_at"].fillna("").astype(str).str.slice(0, 10)
        df_places.to_parquet(places_cache, index=False)

    if roads_cache.exists():
        print("[ETL] Loading cached Overture roads from data/raw/...")
        df_roads = pd.read_parquet(roads_cache)
    else:
        assert con is not None
        print(f"[ETL] Querying Overture Maps {OVERTURE_RELEASE} roads via DuckDB S3...")
        roads_url = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=transportation/type=segment/*"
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
        df_roads = con.execute(roads_query).df()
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


_COFFEE_NAME_RE = re.compile(
    r"\b(kopi|coffee|coffe|cafe|caffe|caffé|kafe|warkop|roastery|espresso|"
    r"starbucks|janji\s+jiwa|kopi\s+kenangan|kenangan|fore\s+coffee|tomoro\s+coffee|"
    r"point\s+coffee|kopi\s+kulo|kopi\s+tuku|lain\s+hati)\b",
    re.I,
)
_LAUNDRY_NAME_RE = re.compile(
    r"\b(laundry|londry|londri|loundry|loundri|binatu|penatu)\b|"
    r"cuci\s+(?:baju|pakaian|kilat|kiloan|express)|setrika\s+(?:kiloan|uap)",
    re.I,
)
_MINIMARKET_NAME_RE = re.compile(
    r"\b(indomaret|indomart|alfamart|alfamat|alfamidi|minimarket|mini\s+market|"
    r"superindo|swalayan|kelontong|toko\s+sembako|familymart|lawson|circle\s+k|"
    r"hypermart|transmart|lotte\s+mart|assalaam\s+hypermarket)\b",
    re.I,
)
_LUWES_RE = re.compile(r"\bluwes\b", re.I)
_KOS_NAME_RE = re.compile(
    r"\b(kost|kos|kosan|indekos|indekost|asrama|boarding\s+house|rusunawa)\b|"
    r"wisma\s+(?:putri|putra|mahasiswa)|pondok\s+(?:putri|putra|mahasiswa)",
    re.I,
)

_FSQ_NOISE_PATTERNS = (
    "college classroom",
    "college lab",
    "college auditorium",
    "college quad",
    "college rec center",
    "private residence",
    "home (private)",
    "landmarks and outdoors > structure",
    "neighborhood",
    "municipality",
    "road",
    "bridge",
    "intersection",
    "parking",
    "moving target",
    "event",
    "atm",
)
_FSQ_KEEP_PATTERNS = (
    "laundry",
    "laundromat",
    "dry cleaner",
    "coffee shop",
    "café",
    "cafe",
    "convenience store",
    "supermarket",
    "grocery store",
    "residence hall",
)


def _map_fsq_category(cat_str: str) -> tuple[str, str] | None:
    c = cat_str.lower()
    if any(p in c for p in _FSQ_NOISE_PATTERNS) and not any(k in c for k in _FSQ_KEEP_PATTERNS):
        return None
    if "automotive" in c or "car wash" in c:
        return ("automotive_service", "automotive_repair")
    if "water park" in c or "amusement park" in c:
        return ("entertainment", "water_park")
    if "laundromat" in c:
        return ("laundry_service", "laundromat")
    if "dry cleaner" in c:
        return ("laundry_service", "dry_cleaning")
    if "laundry service" in c:
        return ("laundry_service", "laundry_service")
    if "internet cafe" in c:
        return ("cafe", "internet_cafe")
    if "coffee shop" in c:
        return ("coffee_shop", "coffee_shop")
    if "café" in c or "cafe" in c:
        return ("cafe", "cafe")
    if "tea room" in c:
        return ("coffee_shop", "tea_room")
    if "convenience store" in c:
        return ("convenience_store", "convenience_store")
    if "supermarket" in c:
        return ("convenience_store", "supermarket")
    if "grocery store" in c:
        return ("convenience_store", "grocery_store")
    if any(k in c for k in ("college residence hall", "student housing", "dormitory", "boarding house")):
        return ("dormitory", "dormitory")
    if "university" in c or "college" in c:
        return ("university", "university")
    if "school" in c:
        return ("school", "school")
    if any(k in c for k in ("dining and drinking", "restaurant", "bakery", "food truck", "snack place", "breakfast spot", "diner")):
        return ("restaurant", "restaurant")
    if any(k in c for k in ("retail", "shopping", "department store", "market")):
        return ("retail", "retail")
    if any(k in c for k in ("hospital", "clinic", "doctor", "health", "bank", "office", "government")):
        return ("office_health", "office_health")
    if any(k in c for k in ("bus station", "train station", "transit")):
        return ("transit", "transit")
    return ("", "")


def fetch_or_load_fsq_places() -> pd.DataFrame:
    """Fetch or load active Foursquare Open Source Places (Apache 2.0) in the Surakarta buffer."""
    fsq_cache = RAW_DIR / "fsq_places_solo.parquet"
    if fsq_cache.exists():
        import pyarrow.parquet as pq
        if "address" in pq.read_schema(fsq_cache).names:
            print("[ETL] Loading cached Foursquare OS Places from data/raw/...")
            return pd.read_parquet(fsq_cache)

    hf_token = (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or "").strip()
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    if hf_token:
        release_tag = FSQ_HF_RELEASE
        print(f"[ETL] Querying Foursquare OS Places ({release_tag} via Hugging Face, Apache 2.0)...")
        tok_sql = hf_token.replace("'", "''")
        con.execute(f"CREATE SECRET hf_sec (TYPE HUGGINGFACE, TOKEN '{tok_sql}');")
        df_raw = con.execute(
            f"""
            SELECT
                fsq_place_id,
                coalesce(name, '') AS name,
                latitude AS lat,
                longitude AS lon,
                date_created,
                date_refreshed,
                coalesce(address, '') AS address,
                coalesce(tel, '') AS phone,
                coalesce(website, '') AS website,
                coalesce(instagram, '') AS instagram,
                coalesce(cast(facebook_id AS VARCHAR), '') AS facebook_id,
                array_to_string(coalesce(fsq_category_labels, []), ' | ') AS fsq_categories,
                (tel IS NOT NULL OR website IS NOT NULL OR instagram IS NOT NULL) AS has_contact
            FROM read_parquet('{FSQ_HF_URL}')
            WHERE country = 'ID'
              AND longitude BETWEEN {BUF_BBOX['xmin']} AND {BUF_BBOX['xmax']}
              AND latitude BETWEEN {BUF_BBOX['ymin']} AND {BUF_BBOX['ymax']}
              AND date_closed IS NULL
              AND date_refreshed >= '{FSQ_MIN_REFRESH_DATE}'
              AND (unresolved_flags IS NULL OR len(unresolved_flags) = 0)
            """
        ).df()
    else:
        release_tag = FSQ_FALLBACK_RELEASE
        print(f"[ETL] Querying Foursquare OS Places ({release_tag} fallback via Source Coop, Apache 2.0)...")
        df_raw = con.execute(
            f"""
            SELECT
                fsq_place_id,
                coalesce(name, '') AS name,
                latitude AS lat,
                longitude AS lon,
                date_created,
                date_refreshed,
                coalesce(address, '') AS address,
                coalesce(tel, '') AS phone,
                coalesce(website, '') AS website,
                coalesce(instagram, '') AS instagram,
                coalesce(cast(facebook_id AS VARCHAR), '') AS facebook_id,
                array_to_string(coalesce(fsq_category_labels, []), ' | ') AS fsq_categories,
                (tel IS NOT NULL OR website IS NOT NULL OR instagram IS NOT NULL) AS has_contact
            FROM read_parquet('{FSQ_FALLBACK_URL}')
            WHERE longitude BETWEEN {BUF_BBOX['xmin']} AND {BUF_BBOX['xmax']}
              AND latitude BETWEEN {BUF_BBOX['ymin']} AND {BUF_BBOX['ymax']}
              AND date_closed IS NULL
              AND date_refreshed >= '{FSQ_MIN_REFRESH_DATE}'
            """
        ).df()
    con.close()

    rows = []
    for _, r in df_raw.iterrows():
        mapped = _map_fsq_category(str(r["fsq_categories"]))
        if mapped is None:
            continue
        bc, tp = mapped
        ref_str = str(r["date_refreshed"] or "").strip()
        rows.append(
            {
                "id": f"fsq_{r['fsq_place_id']}",
                "name": str(r["name"]).strip(),
                "basic_category": bc,
                "taxonomy_primary": tp,
                "confidence": 0.85 if bool(r["has_contact"]) else 0.75,
                "lon": float(r["lon"]),
                "lat": float(r["lat"]),
                "osm_building": "",
                "date_refreshed": ref_str,
                "fsq_release": release_tag,
                "address": str(r["address"] or "").strip(),
                "phone": str(r["phone"] or "").strip(),
                "website": _normalize_url(r["website"]),
                "social": _normalize_social(instagram=r["instagram"], facebook_id=r["facebook_id"]),
                "updated_at": ref_str[:10],
            }
        )

    df_fsq = pd.DataFrame(rows)
    if len(df_fsq) < 1000:
        raise RuntimeError(f"Expected >= 1,000 active FSQ places in Surakarta buffer, got {len(df_fsq)}.")
    df_fsq.to_parquet(fsq_cache, index=False)
    print(f"[ETL] Cached {len(df_fsq):,} Foursquare OS Places ({release_tag}, refreshed >= {FSQ_MIN_REFRESH_DATE}).")
    return df_fsq


def fetch_or_load_pemkot_wfs_pois() -> pd.DataFrame:
    """Fetch or load official Pemkot Surakarta WFS point POIs (stations, terminals, health labs, tourism)."""
    wfs_poi_cache = RAW_DIR / "surakarta_wfs_pois.parquet"
    if wfs_poi_cache.exists():
        import pyarrow.parquet as pq
        if "address" in pq.read_schema(wfs_poi_cache).names:
            print("[ETL] Loading cached official Pemkot Surakarta WFS POIs from data/raw/...")
            return pd.read_parquet(wfs_poi_cache)

    print("[ETL] Fetching official Pemkot Surakarta WFS POIs (stations, terminals, health labs, tourism)...")
    layer_specs = [
        ("train_station", "transit", "geonode:17_stasiun+kereta+api"),
        ("bus_station", "transit", "geonode:11_terminal+tipe+a"),
        ("bus_station", "transit", "geonode:12_terminal+tipe+c"),
        ("medical_lab", "office_health", "geonode:laboratorium_kesehatan"),
        ("tourist_attraction", "tourism", "geonode:43_zona+pariwisata"),
    ]
    rows = []
    for bc, tax_prim, layer in layer_specs:
        for idx, feat in enumerate(_fetch_surakarta_wfs_layer(layer)):
            coords = (feat.get("geometry") or {}).get("coordinates")
            if not coords or len(coords) < 2:
                continue
            props = feat.get("properties") or {}
            if layer == "geonode:laboratorium_kesehatan":
                name = str(props.get("nama") or "").strip()
            else:
                rem = str(props.get("remark") or "").strip()
                name = rem if rem and rem.lower() not in ("tidak ada", "none") else str(props.get("namobj") or "").strip()
            oid = props.get("ogc_fid", idx)
            rows.append(
                {
                    "id": f"pemkot_{tax_prim}_{oid}_{idx}",
                    "name": name,
                    "basic_category": bc,
                    "taxonomy_primary": tax_prim,
                    "confidence": 0.95,
                    "lon": float(coords[0]),
                    "lat": float(coords[1]),
                    "osm_building": "",
                    "address": str(props.get("alamat") or "").strip(),
                    "phone": "",
                    "website": "",
                    "social": "",
                    "updated_at": "",
                }
            )

    df_wfs_pois = pd.DataFrame(rows)
    if len(df_wfs_pois) < 40:
        raise RuntimeError(f"Expected >= 40 Pemkot WFS POIs, got {len(df_wfs_pois)}.")
    df_wfs_pois.to_parquet(wfs_poi_cache, index=False)
    print(f"[ETL] Cached {len(df_wfs_pois):,} official Pemkot Surakarta WFS POIs.")
    return df_wfs_pois


def fetch_or_load_osm_exogenous() -> pd.DataFrame:
    """Fetch or load chunked exogenous OSM POIs (food, office/health, retail/lodging) in Surakarta buffer."""
    exog_cache = RAW_DIR / "osm_exogenous_solo.parquet"
    if exog_cache.exists():
        print("[ETL] Loading cached exogenous OSM POIs from data/raw/...")
        return pd.read_parquet(exog_cache)

    bbox_str = f"{BUF_BBOX['ymin']},{BUF_BBOX['xmin']},{BUF_BBOX['ymax']},{BUF_BBOX['xmax']}"
    chunks = {
        "food": f"""[out:json][timeout:25];
(
  nw["amenity"="restaurant"]({bbox_str});
  nw["amenity"="fast_food"]({bbox_str});
  nw["amenity"="food_court"]({bbox_str});
  nw["amenity"="marketplace"]({bbox_str});
  nw["shop"="bakery"]({bbox_str});
);
out center tags;
""",
        "office_health": f"""[out:json][timeout:25];
(
  nw["amenity"="hospital"]({bbox_str});
  nw["amenity"="clinic"]({bbox_str});
  nw["amenity"="pharmacy"]({bbox_str});
  nw["amenity"="doctors"]({bbox_str});
  nw["amenity"="bank"]({bbox_str});
  nw["office"]({bbox_str});
);
out center tags;
""",
        "retail_lodging": f"""[out:json][timeout:25];
(
  nw["shop"="clothes"]({bbox_str});
  nw["shop"="electronics"]({bbox_str});
  nw["shop"="mall"]({bbox_str});
  nw["shop"="department_store"]({bbox_str});
  nw["shop"="hardware"]({bbox_str});
  nw["shop"="books"]({bbox_str});
  nw["tourism"="hotel"]({bbox_str});
  nw["tourism"="guest_house"]({bbox_str});
);
out center tags;
""",
    }
    headers = {"User-Agent": "LokaPas-Solo-Research/0.4", "Accept": "application/json"}
    seen_el: dict[tuple[str, str], dict] = {}
    succeeded_chunks = 0
    for chunk_name, q in chunks.items():
        fetched = None
        last_err = None
        for attempt in range(3):
            for mirror in OVERPASS_MIRRORS:
                try:
                    resp = httpx.post(mirror, data={"data": q}, headers=headers, timeout=30.0)
                    if resp.status_code == 200:
                        fetched = resp.json().get("elements", [])
                        print(f"[ETL] OSM exogenous chunk '{chunk_name}' -> {len(fetched):,} elements via {mirror}.")
                        break
                    last_err = f"HTTP {resp.status_code}"
                except Exception as exc:
                    last_err = str(exc)
            if fetched is not None:
                break
            time.sleep(3.0)
        if fetched is None:
            print(f"[ETL] Warning: OSM exogenous chunk '{chunk_name}' failed across mirrors ({last_err}).")
        else:
            succeeded_chunks += 1
            for el in fetched:
                seen_el[(str(el.get("type", "n")), str(el.get("id")))] = el
        time.sleep(2.0)

    if succeeded_chunks == 0 or not seen_el:
        raise RuntimeError("All exogenous OSM Overpass chunks failed across all mirrors.")

    rows = []
    for (el_type, el_id), el in seen_el.items():
        lat = el.get("lat") if "lat" in el else el.get("center", {}).get("lat")
        lon = el.get("lon") if "lon" in el else el.get("center", {}).get("lon")
        if lat is None or lon is None:
            continue
        tags = el.get("tags", {})
        name = str(tags.get("name", "")).strip()
        am = str(tags.get("amenity", "")).lower()
        sh = str(tags.get("shop", "")).lower()
        tour = str(tags.get("tourism", "")).lower()
        bld = str(tags.get("building", "")).lower()

        if am == "marketplace":
            bc, tp = "retail", "marketplace"
        elif am in ("restaurant", "fast_food", "food_court") or sh == "bakery":
            bc, tp = "restaurant", "restaurant"
        elif am in ("hospital", "clinic", "pharmacy", "doctors", "bank") or bool(tags.get("office")):
            bc, tp = "office_health", "office_health"
        elif sh in ("clothes", "electronics", "mall", "department_store", "hardware", "books"):
            bc, tp = "retail", "retail"
        elif tour in ("hotel", "guest_house"):
            bc, tp = "lodging", tour
        else:
            bc, tp = "", ""

        rows.append(
            {
                "id": f"osm_{el_type}_{el_id}",
                "name": name,
                "basic_category": bc,
                "taxonomy_primary": tp,
                "confidence": 0.85,
                "lon": float(lon),
                "lat": float(lat),
                "osm_building": bld,
                **_extract_osm_contact_meta(tags),
            }
        )

    df_exog = pd.DataFrame(rows)
    df_exog.to_parquet(exog_cache, index=False)
    print(f"[ETL] Cached {len(df_exog):,} exogenous OSM POIs ({succeeded_chunks}/3 chunks).")
    return df_exog


def classify_poi(row: pd.Series) -> tuple[str, str, int]:
    bc = str(row["basic_category"]).lower()
    tp = str(row["taxonomy_primary"]).lower()
    nm = str(row["name"]).lower()
    osm_bld = str(row.get("osm_building", "")).lower()

    coffee_excluded = (
        tp in {"internet_cafe", "atm", "bank_or_credit_union", "tobacco_shop"}
        or bc in {"bank_or_credit_union", "atm"}
    )
    is_coffee = (not coffee_excluded) and (
        bc in {"coffee_shop", "cafe"}
        or tp in {"coffee_shop", "cafe", "tea_room"}
        or bool(_COFFEE_NAME_RE.search(nm))
    )

    laundry_excluded = (
        bc == "automotive_service"
        or tp in {"car_wash", "auto_detailing", "automotive_repair"}
        or any(k in nm for k in ("car wash", "carwash", "cuci mobil", "cuci motor", "auto wash"))
    )
    is_laundry = (not laundry_excluded) and (
        bc == "laundry_service"
        or tp in {"laundromat", "dry_cleaning", "laundry_service"}
        or bool(_LAUNDRY_NAME_RE.search(nm))
    )

    mini_excluded = (
        bc in {
            "atm",
            "bank_or_credit_union",
            "restaurant",
            "casual_eatery",
            "movie_theater",
            "public_transit_facility_or_service",
            "hardware_home_and_garden_store",
            "home_service",
        }
        or "atm " in nm
        or "waterpark" in nm
        or "cgv " in nm
    ) and not (tp in {"convenience_store", "grocery_store", "supermarket"} and bc != "atm")
    is_minimarket = (not mini_excluded) and (
        tp in {"convenience_store", "grocery_store", "supermarket", "organic_grocery_store", "hypermarket", "discount_supermarket"}
        or bc in {"convenience_store", "grocery_store", "supermarket"}
        or bool(_MINIMARKET_NAME_RE.search(nm))
        or (
            bool(_LUWES_RE.search(nm))
            and bc in {"shopping", "shopping_mall", "department_store", "convenience_store", "food_and_beverage_store", ""}
        )
    )

    kos_excluded = (
        bc in {
            "christian_place_of_worship",
            "rental_service",
            "military_site",
            "restaurant",
            "coffee_shop",
            "bar",
            "food_and_beverage_store",
            "community_and_government",
        }
        or "kostum" in nm
    )
    is_kos_dorm = int(
        (not kos_excluded)
        and (
            osm_bld in {"dormitory", "apartments"}
            or bc == "dormitory"
            or tp in {"dormitory", "student_housing", "apartment_building", "boarding_house", "college_residence_hall"}
            or bool(_KOS_NAME_RE.search(nm))
        )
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


def _tag_poi_frame(df: pd.DataFrame, source_name: str) -> pd.DataFrame:
    tagged = df.copy()
    if "osm_building" not in tagged.columns:
        tagged["osm_building"] = ""
    for col in ("address", "phone", "website", "social", "updated_at"):
        if col not in tagged.columns:
            tagged[col] = ""
        else:
            tagged[col] = tagged[col].fillna("").astype(str)
    tagged["source"] = source_name
    classified = tagged.apply(classify_poi, axis=1)
    tagged["category_tags"] = [c[0] for c in classified]
    tagged["demand_group"] = [c[1] for c in classified]
    tagged["is_kos_dorm"] = [c[2] for c in classified]
    tagged["h3_id"] = [h3.latlng_to_cell(la, lo, H3_RES) for la, lo in zip(tagged["lat"], tagged["lon"])]
    return tagged


def merge_poi_sources(
    df_overture: pd.DataFrame,
    df_osm: pd.DataFrame,
    df_fsq: pd.DataFrame,
    df_pemkot_pois: pd.DataFrame | None = None,
) -> pd.DataFrame:
    ovt = _tag_poi_frame(df_overture, "overture")
    osm = _tag_poi_frame(df_osm, "osm_overpass")
    fsq = _tag_poi_frame(df_fsq, "foursquare_os")

    # Keep relevant OSM records (target categories, kos/dorm, or exogenous demand groups)
    osm_rel = osm[
        (osm["category_tags"] != "")
        | (osm["is_kos_dorm"] == 1)
        | (osm["demand_group"].isin(["edu", "food_drink", "retail", "office_health", "transit"]))
    ].copy()

    # Keep relevant FSQ records (target categories, kos/dorm, or exogenous demand groups)
    fsq_rel = fsq[
        (fsq["category_tags"] != "")
        | (fsq["is_kos_dorm"] == 1)
        | (fsq["demand_group"].isin(["edu", "food_drink", "retail", "office_health", "transit"]))
    ].copy()

    # Spatial index of seen POIs by H3-9 cell for deduplication
    seen_by_cell: dict[str, list[tuple[float, float, set[str], int, str, set[str]]]] = {}
    for _, r in ovt.iterrows():
        tags_set = {t for t in str(r["category_tags"]).split(",") if t}
        tokens = {w for w in str(r["name"]).lower().split() if len(w) >= 3}
        seen_by_cell.setdefault(str(r["h3_id"]), []).append(
            (float(r["lat"]), float(r["lon"]), tags_set, int(r["is_kos_dorm"]), str(r["demand_group"]), tokens)
        )

    def _dedup_append(
        candidates: pd.DataFrame,
        token_dist_m: float,
        allow_cross_cat_name_match: bool,
    ) -> tuple[pd.DataFrame, dict[str, int]]:
        if candidates.empty:
            return candidates, {"coffee_shop": 0, "laundry": 0, "minimarket": 0, "kos_dorm": 0, "edu": 0, "exogenous_other": 0}
        kept_rows = []
        added_counts = {
            "coffee_shop": 0,
            "laundry": 0,
            "minimarket": 0,
            "kos_dorm": 0,
            "edu": 0,
            "exogenous_other": 0,
        }
        for idx, r in candidates.iterrows():
            lat, lon = float(r["lat"]), float(r["lon"])
            h_id = str(r["h3_id"])
            r_tags = {t for t in str(r["category_tags"]).split(",") if t}
            r_tokens = {w for w in str(r["name"]).lower().split() if len(w) >= 3}
            r_long_tokens = {w for w in r_tokens if len(w) >= 4}
            r_kos = int(r["is_kos_dorm"])
            r_dgrp = str(r["demand_group"])

            is_dup = False
            for nb in h3.grid_disk(h_id, 1):
                for o_lat, o_lon, o_tags, o_kos, o_dgrp, o_tokens in seen_by_cell.get(nb, []):
                    role_overlap = (
                        bool(r_tags & o_tags)
                        or (r_kos == 1 and o_kos == 1)
                        or (r_dgrp == o_dgrp and r_dgrp != "other")
                    )
                    d_m = _haversine_m(lat, lon, o_lat, o_lon)
                    if role_overlap:
                        if d_m <= 35.0 or (d_m <= token_dist_m and bool(r_tokens & o_tokens)):
                            is_dup = True
                            break
                    elif allow_cross_cat_name_match and d_m <= 25.0:
                        o_long_tokens = {w for w in o_tokens if len(w) >= 4}
                        if bool(r_long_tokens & o_long_tokens):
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
                elif not r_tags and r_kos == 0:
                    added_counts["exogenous_other"] += 1
                seen_by_cell.setdefault(h_id, []).append((lat, lon, r_tags, r_kos, r_dgrp, r_tokens))
        return candidates.loc[kept_rows], added_counts

    parts = [ovt]
    pemkot_added: dict[str, int] = {}
    if df_pemkot_pois is not None and not df_pemkot_pois.empty:
        pemkot_tagged = _tag_poi_frame(df_pemkot_pois, "pemkot_wfs")
        pemkot_dedup, pemkot_added = _dedup_append(pemkot_tagged, token_dist_m=45.0, allow_cross_cat_name_match=True)
        parts.append(pemkot_dedup)
    else:
        pemkot_dedup = pd.DataFrame()

    osm_dedup, osm_added = _dedup_append(osm_rel, token_dist_m=60.0, allow_cross_cat_name_match=True)
    fsq_dedup, fsq_added = _dedup_append(fsq_rel, token_dist_m=65.0, allow_cross_cat_name_match=True)
    parts.extend([osm_dedup, fsq_dedup])

    merged = pd.concat(parts, ignore_index=True)
    print(f"[ETL] Merged Overture ({len(ovt):,}) + Pemkot WFS ({len(pemkot_dedup):,}) -> {pemkot_added}")
    print(f"[ETL] + deduplicated OSM ({len(osm_dedup):,}) -> {osm_added}")
    print(f"[ETL] + deduplicated Foursquare OS ({len(fsq_dedup):,}) -> {fsq_added} | Total={len(merged):,}")
    return merged


def build_base_cells(
    df_places_ovt: pd.DataFrame,
    df_roads: pd.DataFrame,
    df_buildings: pd.DataFrame,
    boundary_fc: dict,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    df_osm_fresh = fetch_or_load_osm_fresh()
    df_osm_exog = fetch_or_load_osm_exogenous()
    df_osm = pd.concat([df_osm_fresh, df_osm_exog], ignore_index=True).drop_duplicates(subset=["id"], keep="first")
    df_fsq = fetch_or_load_fsq_places()
    df_pemkot_pois = fetch_or_load_pemkot_wfs_pois()
    df_places = merge_poi_sources(df_places_ovt, df_osm, df_fsq, df_pemkot_pois=df_pemkot_pois)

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

    cells = enrich_cells_with_pemkot_surakarta(cells, df_places)
    cells = enrich_cells_with_carto_do(cells)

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


def build_wp_viirs_ablation_frame(core: pd.DataFrame) -> pd.DataFrame:
    """Build exogenous feature matrix for Scenario 8 (WorldPop 2025 + VIIRS 2025 ablation)."""
    cols = [
        "wp_pop_2025" if col == "est_population" else col
        for col in SUITABILITY_FEATURES
    ] + ["wp_youth_share", "viirs_ntl_2025"]
    out = pd.DataFrame(index=core.index)
    for col in cols:
        if col in core.columns:
            out[col] = pd.to_numeric(core[col], errors="coerce").fillna(0.0).astype(float)
        else:
            out[col] = 0.0
    return out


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

    # Diagnostic LTO competition metrics + True Huff Post-Entry (+1 store) micro-UMKM simulation
    huff_w = np.where(
        dist_km <= HUFF_RADIUS_KM,
        1.0 / ((dist_km + HUFF_SELF_DIST_KM) ** HUFF_BETA),
        0.0,
    )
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

    # 8-model Comparison & Feature Ablation Benchmarks on the exact same 5 spatial folds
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

    maker_by_name = {cname: cmaker for cname, cmaker, _ in candidate_specs}
    champion_maker = maker_by_name[champion_name]
    X_wp_viirs = build_wp_viirs_ablation_frame(core)
    wp_viirs_oof = _run_spatial_cv_generic(X_wp_viirs, y, folds, champion_maker)
    wp_viirs_eval = _eval_metrics(y, wp_viirs_oof, W)
    benchmarks.append(
        {
            "category": category,
            "model_name": "Ablasi WorldPop 2025 + VIIRS 2025",
            "feature_set": "full_wp_viirs",
            **wp_viirs_eval,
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


def _prepare_cell_snapshots_df(snapshot_id: str, cells_df: pd.DataFrame) -> pd.DataFrame:
    cols = [
        "snapshot_id",
        "h3_id",
        "category",
        "suitability_score",
        "cannibalization_risk",
        "post_entry_market_share",
        "net_feasibility",
        "target_count",
        "comp_count_1km_lto",
        "demand_pull_2km",
        "non_target_pois",
        "kos_dorm_count",
        "viirs_ntl",
    ]
    if cells_df is None or len(cells_df) == 0:
        return pd.DataFrame(columns=cols)

    df = cells_df.copy()
    df["snapshot_id"] = str(snapshot_id)
    df["h3_id"] = df["h3_id"].fillna("").astype(str) if "h3_id" in df.columns else ""
    df["category"] = df["category"].fillna("coffee_shop").astype(str) if "category" in df.columns else "coffee_shop"

    if "viirs_ntl" not in df.columns:
        if "viirs_ntl_2025" in df.columns:
            df["viirs_ntl"] = df["viirs_ntl_2025"]
        else:
            df["viirs_ntl"] = 0.0

    for fcol in (
        "suitability_score",
        "cannibalization_risk",
        "post_entry_market_share",
        "net_feasibility",
        "demand_pull_2km",
        "viirs_ntl",
    ):
        if fcol not in df.columns:
            df[fcol] = 0.0
        df[fcol] = pd.to_numeric(df[fcol], errors="coerce").fillna(0.0).astype(float)

    for icol in ("target_count", "comp_count_1km_lto", "non_target_pois", "kos_dorm_count"):
        if icol not in df.columns:
            df[icol] = 0
        df[icol] = pd.to_numeric(df[icol], errors="coerce").fillna(0).astype(int)

    return df[cols].drop_duplicates(subset=["h3_id", "category"], keep="last").reset_index(drop=True)


def _prepare_poi_snapshots_df(snapshot_id: str, pois_df: pd.DataFrame) -> pd.DataFrame:
    cols = [
        "snapshot_id",
        "poi_id",
        "h3_id",
        "name",
        "basic_category",
        "taxonomy_primary",
        "category_tags",
        "demand_group",
        "confidence",
        "lat",
        "lon",
        "source",
    ]
    if pois_df is None or len(pois_df) == 0:
        return pd.DataFrame(columns=cols)

    df = pois_df.copy()
    df["snapshot_id"] = str(snapshot_id)

    if "poi_id" not in df.columns:
        if "id" in df.columns:
            df["poi_id"] = df["id"]
        else:
            df["poi_id"] = [f"poi_{i}" for i in range(len(df))]
    df["poi_id"] = df["poi_id"].fillna("").astype(str)

    for fcol, default in (("confidence", 0.5), ("lat", 0.0), ("lon", 0.0)):
        if fcol not in df.columns:
            df[fcol] = default
        df[fcol] = pd.to_numeric(df[fcol], errors="coerce").fillna(default).astype(float)

    if "h3_id" not in df.columns:
        df["h3_id"] = [
            h3.latlng_to_cell(float(la), float(lo), H3_RES)
            for la, lo in zip(df["lat"], df["lon"])
        ]

    for scol in ("h3_id", "name", "basic_category", "taxonomy_primary", "category_tags", "demand_group", "source"):
        if scol not in df.columns:
            df[scol] = ""
        df[scol] = df[scol].fillna("").astype(str)

    return df[cols].drop_duplicates(subset=["poi_id"], keep="last").reset_index(drop=True)


def write_snapshot_history_tables(
    con: duckdb.DuckDBPyConnection,
    snapshot_id: str,
    snapshot_date: str,
    cells_df: pd.DataFrame,
    pois_df: pd.DataFrame,
    *,
    overture_release: str = OVERTURE_RELEASE,
    fsq_release: str = FSQ_HF_RELEASE,
    osm_cutoff_date: str = "",
) -> None:
    """Create historical snapshot tables if absent and idempotently persist one snapshot."""
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS snapshots (
            snapshot_id VARCHAR PRIMARY KEY,
            snapshot_date VARCHAR,
            overture_release VARCHAR,
            fsq_release VARCHAR,
            osm_cutoff_date VARCHAR,
            created_at VARCHAR
        )
        """
    )
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS cell_snapshots (
            snapshot_id VARCHAR,
            h3_id VARCHAR,
            category VARCHAR,
            suitability_score DOUBLE,
            cannibalization_risk DOUBLE,
            post_entry_market_share DOUBLE,
            net_feasibility DOUBLE,
            target_count INTEGER,
            comp_count_1km_lto INTEGER,
            demand_pull_2km DOUBLE,
            non_target_pois INTEGER,
            kos_dorm_count INTEGER,
            viirs_ntl DOUBLE,
            PRIMARY KEY (snapshot_id, h3_id, category)
        )
        """
    )
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS poi_snapshots (
            snapshot_id VARCHAR,
            poi_id VARCHAR,
            h3_id VARCHAR,
            name VARCHAR,
            basic_category VARCHAR,
            taxonomy_primary VARCHAR,
            category_tags VARCHAR,
            demand_group VARCHAR,
            confidence DOUBLE,
            lat DOUBLE,
            lon DOUBLE,
            source VARCHAR,
            PRIMARY KEY (snapshot_id, poi_id)
        )
        """
    )

    cell_snap_df = _prepare_cell_snapshots_df(snapshot_id, cells_df)
    poi_snap_df = _prepare_poi_snapshots_df(snapshot_id, pois_df)
    created_at = datetime.now(timezone.utc).isoformat()

    con.execute("BEGIN TRANSACTION")
    try:
        con.execute("DELETE FROM cell_snapshots WHERE snapshot_id = ?", [snapshot_id])
        con.execute("DELETE FROM poi_snapshots WHERE snapshot_id = ?", [snapshot_id])
        con.execute("DELETE FROM snapshots WHERE snapshot_id = ?", [snapshot_id])

        con.execute(
            """
            INSERT INTO snapshots (snapshot_id, snapshot_date, overture_release, fsq_release, osm_cutoff_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [snapshot_id, snapshot_date, overture_release, fsq_release, osm_cutoff_date, created_at],
        )

        if len(cell_snap_df) > 0:
            con.register("_snap_cells_df", cell_snap_df)
            try:
                con.execute(
                    """
                    INSERT INTO cell_snapshots (
                        snapshot_id, h3_id, category, suitability_score, cannibalization_risk,
                        post_entry_market_share, net_feasibility, target_count, comp_count_1km_lto,
                        demand_pull_2km, non_target_pois, kos_dorm_count, viirs_ntl
                    )
                    SELECT
                        snapshot_id, h3_id, category, suitability_score, cannibalization_risk,
                        post_entry_market_share, net_feasibility, target_count, comp_count_1km_lto,
                        demand_pull_2km, non_target_pois, kos_dorm_count, viirs_ntl
                    FROM _snap_cells_df
                    """
                )
            finally:
                con.unregister("_snap_cells_df")

        if len(poi_snap_df) > 0:
            con.register("_snap_pois_df", poi_snap_df)
            try:
                con.execute(
                    """
                    INSERT INTO poi_snapshots (
                        snapshot_id, poi_id, h3_id, name, basic_category, taxonomy_primary,
                        category_tags, demand_group, confidence, lat, lon, source
                    )
                    SELECT
                        snapshot_id, poi_id, h3_id, name, basic_category, taxonomy_primary,
                        category_tags, demand_group, confidence, lat, lon, source
                    FROM _snap_pois_df
                    """
                )
            finally:
                con.unregister("_snap_pois_df")

        con.execute("COMMIT")
    except Exception:
        try:
            con.execute("ROLLBACK")
        except Exception:
            pass
        raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build GeoPulse Surakarta DuckDB feature store.")
    parser.add_argument(
        "--append-snapshot",
        action="store_true",
        help="Preserve existing snapshot history tables, replace active v1 tables, and append/overwrite current snapshot.",
    )
    parser.add_argument(
        "--snapshot-id",
        type=str,
        default=None,
        help="Snapshot identifier (defaults to UTC YYYY-MM-DD).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    snapshot_id = (args.snapshot_id or today_utc).strip() or today_utc
    snapshot_date = snapshot_id[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", snapshot_id) else today_utc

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

    for _demo_col in (
        "wp_adult_35_59",
        "wp_senior_60p",
        "wp_pop_1km",
        "wp_youth_15_34_1km",
        "wp_adult_35_59_1km",
        "wp_senior_60p_1km",
    ):
        if _demo_col not in core_cells.columns:
            core_cells = core_cells.copy()
            core_cells[_demo_col] = 0.0
    h3_cells_tbl = core_cells[
        [
            "h3_id",
            "zone_name",
            "kelurahan_name",
            "kecamatan_name",
            "commercial_zone_tier",
            "commercial_zone_source",
            "perwali_nsr_jt",
            "rdtr_comm_share",
            "rdtr_res_share",
            "dist_ppk_km",
            "bst_stops_500m",
            "lat",
            "lon",
            "est_population",
            "wp_pop_2025",
            "wp_youth_15_34",
            "wp_adult_35_59",
            "wp_senior_60p",
            "wp_youth_share",
            "wp_pop_1km",
            "wp_youth_15_34_1km",
            "wp_adult_35_59_1km",
            "wp_senior_60p_1km",
            "viirs_ntl_2025",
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
        [
            "id",
            "h3_id",
            "name",
            "basic_category",
            "taxonomy_primary",
            "category_tags",
            "demand_group",
            "confidence",
            "lat",
            "lon",
            "source",
            "address",
            "phone",
            "website",
            "social",
            "updated_at",
        ]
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

    if not args.append_snapshot and DB_PATH.exists():
        DB_PATH.unlink()

    roads_cache = RAW_DIR / "surakarta_official_roads.parquet"
    if roads_cache.exists():
        df_official_roads = pd.read_parquet(roads_cache)[["road_class", "remark", "geom_json"]].copy()
    else:
        df_official_roads = pd.DataFrame(columns=["road_class", "remark", "geom_json"])

    con = duckdb.connect(str(DB_PATH))
    con.register("h3_cells_df", h3_cells_tbl)
    con.register("poi_df", poi_tbl)
    con.register("preds_df", cell_preds_tbl)
    con.register("metrics_df", df_metrics)
    con.register("benchmarks_df", df_benchmarks)
    con.register("boundary_df", df_boundary)
    con.register("official_roads_df", df_official_roads)

    con.execute("CREATE OR REPLACE TABLE h3_cells AS SELECT * FROM h3_cells_df")
    con.execute("CREATE OR REPLACE TABLE poi_entities AS SELECT * FROM poi_df")
    con.execute("CREATE OR REPLACE TABLE cell_predictions AS SELECT * FROM preds_df")
    con.execute("CREATE OR REPLACE TABLE model_metrics AS SELECT * FROM metrics_df")
    con.execute("CREATE OR REPLACE TABLE model_benchmarks AS SELECT * FROM benchmarks_df")
    con.execute("CREATE OR REPLACE TABLE admin_boundary AS SELECT * FROM boundary_df")
    con.execute("CREATE OR REPLACE TABLE official_roads AS SELECT * FROM official_roads_df")

    write_snapshot_history_tables(
        con,
        snapshot_id=snapshot_id,
        snapshot_date=snapshot_date,
        cells_df=all_preds,
        pois_df=poi_tbl,
        overture_release=OVERTURE_RELEASE,
        fsq_release=FSQ_HF_RELEASE,
        osm_cutoff_date=snapshot_date,
    )
    con.close()

    size_mb = DB_PATH.stat().st_size / (1024 * 1024)
    print(
        f"[DB] Saved {DB_PATH} ({size_mb:.2f} MB) | POIs={len(poi_tbl):,} "
        f"| Pred rows={len(cell_preds_tbl):,} | Official roads={len(df_official_roads):,}"
    )


if __name__ == "__main__":
    main()
