"""Historical data availability spike and OSM Attic backfill pipeline.

Probes historical data availability across OSM Overpass time-travel, Overture
Maps S3 releases, Foursquare OS Places releases, and CARTO DO VIIRS/WorldPop,
and optionally backfills quarterly historical snapshots into DuckDB
(`snapshots`, `cell_snapshots`, `poi_snapshots`) without disturbing v1 tables.
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import shutil
import sys
import time
from typing import Any

import duckdb
import h3
import httpx
import numpy as np
import pandas as pd

_ROOT_DIR = Path(__file__).resolve().parent.parent
if str(_ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(_ROOT_DIR))

from pipelines.build_duckdb_store import (
    BUF_BBOX,
    CATEGORIES,
    DB_PATH,
    H3_RES,
    HUFF_BETA,
    HUFF_RADIUS_KM,
    HUFF_SELF_DIST_KM,
    OVERPASS_MIRRORS,
    RAW_DIR,
    classify_poi,
    write_snapshot_history_tables,
)

DEFAULT_HISTORY_CACHE_DIR = RAW_DIR / "history"

DEFAULT_QUARTERS: list[str] = [
    "2023-01-01T00:00:00Z",
    "2023-04-01T00:00:00Z",
    "2023-07-01T00:00:00Z",
    "2023-10-01T00:00:00Z",
    "2024-01-01T00:00:00Z",
    "2024-04-01T00:00:00Z",
    "2024-07-01T00:00:00Z",
    "2024-10-01T00:00:00Z",
    "2025-01-01T00:00:00Z",
    "2025-04-01T00:00:00Z",
    "2025-07-01T00:00:00Z",
    "2025-10-01T00:00:00Z",
    "2026-01-01T00:00:00Z",
    "2026-04-01T00:00:00Z",
    "2026-07-01T00:00:00Z",
    "2026-10-01T00:00:00Z",
]

POI_COLUMNS = [
    "poi_id",
    "name",
    "basic_category",
    "taxonomy_primary",
    "category_tags",
    "demand_group",
    "is_kos_dorm",
    "confidence",
    "lat",
    "lon",
    "h3_id",
    "source",
]

OVERTURE_S3_LIST_URL = (
    "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/"
)
FSQ_SOURCECOOP_URL = (
    "https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/fused/"
    "fsq-os-places/2025-02-06/places/69.parquet"
)
FSQ_HF_TREE_URL = "https://huggingface.co/api/datasets/foursquare/fsq-os-places/tree/main/release"


def _bbox_str(bbox: dict[str, float]) -> str:
    return f"{bbox['ymin']},{bbox['xmin']},{bbox['ymax']},{bbox['xmax']}"


def build_historical_overpass_query(cutoff_iso: str, bbox: dict[str, float] = BUF_BBOX) -> str:
    """Build an Overpass QL time-travel query for UMKM targets and exogenous demand POIs."""
    bb = _bbox_str(bbox)
    return (
        f'[out:json][timeout:25][date:"{cutoff_iso}"];\n'
        "(\n"
        f'  nwr["amenity"~"cafe|coffee_shop|school|university|college|restaurant|fast_food|hospital|clinic|bank"]({bb});\n'
        f'  nwr["shop"~"laundry|dry_cleaning|convenience|supermarket|coffee"]({bb});\n'
        f'  nwr["building"~"dormitory|apartments"]({bb});\n'
        ");\n"
        "out center tags;\n"
    )


def _map_osm_tags_to_category(tags: dict[str, Any]) -> tuple[str, str]:
    am = str(tags.get("amenity") or "").lower()
    sh = str(tags.get("shop") or "").lower()
    bld = str(tags.get("building") or "").lower()

    if sh in ("laundry", "dry_cleaning"):
        return "laundry_service", ("laundromat" if sh == "laundry" else "dry_cleaning")
    if am in ("cafe", "coffee_shop") or sh == "coffee":
        return "coffee_shop", "coffee_shop"
    if sh in ("convenience", "supermarket"):
        return "convenience_store", (sh if sh == "supermarket" else "convenience_store")
    if am in ("university", "college", "school"):
        return am, am
    if am in ("restaurant", "fast_food", "food_court") or sh == "bakery":
        return "restaurant", "restaurant"
    if am in ("hospital", "clinic", "pharmacy", "doctors", "bank") or bool(tags.get("office")):
        return "office_health", "office_health"
    if am == "marketplace":
        return "retail", "marketplace"
    if bld in ("dormitory", "apartments"):
        return "dormitory", bld
    return "", ""


def _normalize_overpass_elements(elements: list[dict[str, Any]]) -> pd.DataFrame:
    rows: list[dict[str, Any]] = []
    for el in elements:
        center = el.get("center") or {}
        lat = el.get("lat") if "lat" in el else center.get("lat")
        lon = el.get("lon") if "lon" in el else center.get("lon")
        if lat is None or lon is None:
            continue

        tags = el.get("tags") or {}
        name = str(tags.get("name") or "").strip()
        bld = str(tags.get("building") or "").lower()
        basic_category, taxonomy_primary = _map_osm_tags_to_category(tags)

        classification_input = pd.Series(
            {
                "basic_category": basic_category,
                "taxonomy_primary": taxonomy_primary,
                "name": name,
                "osm_building": bld,
            }
        )
        category_tags, demand_group, is_kos_dorm = classify_poi(classification_input)
        lat_f = float(lat)
        lon_f = float(lon)

        rows.append(
            {
                "poi_id": f"osm_{el.get('type', 'node')}_{el.get('id')}",
                "name": name,
                "basic_category": basic_category,
                "taxonomy_primary": taxonomy_primary,
                "category_tags": category_tags,
                "demand_group": demand_group,
                "is_kos_dorm": int(is_kos_dorm),
                "confidence": 0.85,
                "lat": lat_f,
                "lon": lon_f,
                "h3_id": h3.latlng_to_cell(lat_f, lon_f, H3_RES),
                "source": "osm_historical",
            }
        )

    if not rows:
        return pd.DataFrame(columns=POI_COLUMNS)

    df = pd.DataFrame(rows, columns=POI_COLUMNS)
    return df.drop_duplicates(subset=["poi_id"], keep="last").reset_index(drop=True)


def _is_valid_overpass_payload(payload: Any) -> bool:
    if not isinstance(payload, dict):
        return False
    if payload.get("error"):
        return False
    remark = str(payload.get("remark", "")).lower()
    if "error" in remark or "timed out" in remark:
        return False
    return isinstance(payload.get("elements"), list)


def fetch_osm_pois_at_date(
    cutoff_iso: str,
    cache_dir: Path,
    mirrors: list[str] | None = None,
    *,
    bbox: dict[str, float] = BUF_BBOX,
    max_retries: int = 2,
) -> pd.DataFrame:
    """Fetch historical OSM POIs at `cutoff_iso`, caching per date to Parquet."""
    cache_path = Path(cache_dir) / f"osm_{cutoff_iso[:10]}.parquet"
    if cache_path.exists():
        return pd.read_parquet(cache_path)

    mirror_list = list(mirrors) if mirrors is not None else list(OVERPASS_MIRRORS)
    query = build_historical_overpass_query(cutoff_iso, bbox=bbox)
    last_err: str | None = None
    attempts = max(1, int(max_retries))

    for attempt in range(attempts):
        for mirror in mirror_list:
            try:
                resp = httpx.post(mirror, data={"data": query}, timeout=30.0)
                if resp.status_code == 200:
                    payload = resp.json()
                    if _is_valid_overpass_payload(payload):
                        df = _normalize_overpass_elements(payload["elements"])
                        cache_path.parent.mkdir(parents=True, exist_ok=True)
                        df.to_parquet(cache_path, index=False)
                        return df
                    err_detail = payload.get("error") or payload.get("remark") if isinstance(payload, dict) else "invalid JSON"
                    last_err = f"Overpass error payload from {mirror}: {err_detail}"
                else:
                    last_err = f"HTTP {resp.status_code} from {mirror}"
            except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
                last_err = f"{type(exc).__name__}: {exc}"

        if attempt + 1 < attempts:
            time.sleep(min(2.0, 0.5 * (2**attempt)))

    raise RuntimeError(f"All Overpass mirrors failed for {cutoff_iso} ({last_err}).")


def _probe_osm_time_travel(quarters: list[str], bbox: dict[str, float]) -> dict[str, Any]:
    if not quarters:
        return {
            "available": False,
            "mirrors_used": {},
            "sample_counts": {},
            "error": "No quarters specified.",
        }

    bb = _bbox_str(bbox)
    probe_dates = [quarters[0]] if len(quarters) == 1 else [quarters[0], quarters[-1]]
    sample_counts: dict[str, int] = {}
    mirrors_used: dict[str, str] = {}
    last_err: str | None = None

    for cutoff in probe_dates:
        query = f'[out:json][timeout:20][date:"{cutoff}"];\nnode["amenity"="cafe"]({bb});\nout count;\n'
        matched = False
        for mirror in OVERPASS_MIRRORS:
            try:
                resp = httpx.post(mirror, data={"data": query}, timeout=25.0)
                if resp.status_code == 200:
                    payload = resp.json()
                    if not _is_valid_overpass_payload(payload) or not payload["elements"]:
                        err_detail = payload.get("error") or payload.get("remark") if isinstance(payload, dict) else "empty elements"
                        last_err = f"Overpass error payload from {mirror}: {err_detail}"
                        continue
                    el0 = payload["elements"][0]
                    tags = el0.get("tags", {}) if isinstance(el0, dict) else {}
                    count_val = int(tags.get("nodes", tags.get("total", len(payload["elements"]))) or 0)
                    sample_counts[cutoff] = count_val
                    mirrors_used[cutoff] = mirror
                    matched = True
                    break
                last_err = f"HTTP {resp.status_code} from {mirror}"
            except Exception as exc:  # noqa: BLE001
                last_err = f"{type(exc).__name__}: {exc}"
        if not matched:
            return {
                "available": False,
                "mirrors_used": mirrors_used,
                "sample_counts": sample_counts,
                "error": last_err or "probe failed",
            }

    return {
        "available": True,
        "mirrors_used": mirrors_used,
        "sample_counts": sample_counts,
        "error": None,
    }


def _probe_overture_releases() -> dict[str, Any]:
    try:
        resp = httpx.get(OVERTURE_S3_LIST_URL, timeout=10.0)
        if resp.status_code != 200:
            return {"available": False, "releases": [], "error": f"HTTP {resp.status_code}"}
        releases = sorted(set(re.findall(r"<Prefix>release/([^/]+)/</Prefix>", resp.text)))
        return {
            "available": len(releases) > 0,
            "releases": releases,
            "release_count": len(releases),
            "earliest_release": releases[0] if releases else None,
            "latest_release": releases[-1] if releases else None,
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "releases": [], "error": f"{type(exc).__name__}: {exc}"}


def _probe_foursquare_releases() -> dict[str, Any]:
    releases: list[str] = []
    details: dict[str, Any] = {}

    try:
        resp = httpx.head(FSQ_SOURCECOOP_URL, timeout=10.0)
        ok_2025 = resp.status_code in (200, 302, 307)
        details["2025-02-06"] = {"available": ok_2025, "status": resp.status_code}
        if ok_2025:
            releases.append("2025-02-06")
    except Exception as exc:  # noqa: BLE001
        details["2025-02-06"] = {"available": False, "error": f"{type(exc).__name__}: {exc}"}

    try:
        resp = httpx.get(FSQ_HF_TREE_URL, timeout=10.0)
        ok_2026 = False
        if resp.status_code == 200:
            payload = resp.json()
            if isinstance(payload, list):
                ok_2026 = any("2026-11-17" in str(item.get("path", "")) for item in payload if isinstance(item, dict))
        details["2026-11-17"] = {"available": ok_2026, "status": resp.status_code}
        if ok_2026:
            releases.append("2026-11-17")
    except Exception as exc:  # noqa: BLE001
        details["2026-11-17"] = {"available": False, "error": f"{type(exc).__name__}: {exc}"}

    return {
        "available": len(releases) > 0,
        "releases": releases,
        "details": details,
    }


def _probe_viirs_worldpop_annual() -> dict[str, Any]:
    local_files = []
    if RAW_DIR.exists():
        local_files = sorted(
            p.name for p in RAW_DIR.glob("*.parquet") if "viirs" in p.name.lower() or "worldpop" in p.name.lower()
        )
    carto_cli_present = bool(shutil.which("carto.cmd") or shutil.which("carto"))

    static_2025_in_duckdb = False
    if DB_PATH.exists():
        try:
            con = duckdb.connect(str(DB_PATH), read_only=True)
            try:
                cols = {r[0] for r in con.execute("DESCRIBE h3_cells").fetchall()}
                static_2025_in_duckdb = "viirs_ntl_2025" in cols and "wp_pop_2025" in cols
            finally:
                con.close()
        except Exception:  # noqa: BLE001
            static_2025_in_duckdb = False

    return {
        "available": bool(local_files) or carto_cli_present or static_2025_in_duckdb,
        "local_files": local_files,
        "carto_cli_present": carto_cli_present,
        "static_2025_in_duckdb": static_2025_in_duckdb,
        "granularity": "annual_2025_baseline",
    }


def probe_historical_sources(quarters: list[str] | None = None) -> dict[str, Any]:
    """Probe real historical source availability across OSM, Overture, FSQ, and VIIRS/WorldPop."""
    quarters_list = list(quarters) if quarters is not None else list(DEFAULT_QUARTERS)
    notes = [
        "OSM Overpass Attic supports arbitrary [date:\"...\"] time-travel queries and provides the primary quarterly POI timeline.",
        "Overture S3 retains only recent monthly releases (typically ~2 months rolling window, not multi-year quarterly history).",
        "Foursquare OS Places provides sparse discrete snapshots (2025-02-06, 2026-11-17), not quarterly backfills.",
        "CARTO DO VIIRS NTL & WorldPop in v1 represent annual 2025 baseline context; historical snapshots carry source_completeness='osm_only_partial'.",
    ]
    if not quarters_list:
        return {
            "quarters": [],
            "sources": {
                "osm_overpass_time_travel": _probe_osm_time_travel([], BUF_BBOX),
                "overture_releases": {"available": False, "releases": [], "error": "No quarters specified."},
                "foursquare_os_releases": {"available": False, "releases": [], "details": {}},
                "viirs_worldpop_annual": _probe_viirs_worldpop_annual(),
            },
            "available_historical_periods": [],
            "available_period_count": 0,
            "recommended_backfill_source": "none",
            "notes": notes,
        }

    osm_probe = _probe_osm_time_travel(quarters_list, BUF_BBOX)
    overture_probe = _probe_overture_releases()
    fsq_probe = _probe_foursquare_releases()
    viirs_probe = _probe_viirs_worldpop_annual()

    available_periods = list(quarters_list) if osm_probe["available"] else []
    if osm_probe["available"]:
        recommended = "osm_overpass_time_travel"
    elif overture_probe["available"]:
        recommended = "overture_releases"
    else:
        recommended = "none"

    return {
        "quarters": quarters_list,
        "sources": {
            "osm_overpass_time_travel": osm_probe,
            "overture_releases": overture_probe,
            "foursquare_os_releases": fsq_probe,
            "viirs_worldpop_annual": viirs_probe,
        },
        "available_historical_periods": available_periods,
        "available_period_count": len(available_periods),
        "recommended_backfill_source": recommended,
        "notes": notes,
    }


def _compute_distance_matrix_km(lat_arr: np.ndarray, lon_arr: np.ndarray) -> np.ndarray:
    coords_rad = np.radians(np.column_stack([lat_arr, lon_arr]))
    dlat = coords_rad[:, 0:1] - coords_rad[:, 0:1].T
    dlon = coords_rad[:, 1:2] - coords_rad[:, 1:2].T
    a = np.sin(dlat / 2) ** 2 + np.cos(coords_rad[:, 0:1]) * np.cos(coords_rad[:, 0:1].T) * np.sin(dlon / 2) ** 2
    dist_km = 6371.0 * 2.0 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
    np.fill_diagonal(dist_km, 0.0)
    return dist_km


def aggregate_historical_cells(
    cells_base: pd.DataFrame,
    pois_df: pd.DataFrame,
    categories: list[str] | None = None,
) -> pd.DataFrame:
    """Aggregate historical POIs and Huff metrics onto the official h3_cells grid."""
    cats = list(categories) if categories is not None else list(CATEGORIES)
    base = cells_base.copy().reset_index(drop=True)

    for col in ("est_population", "res_buildings", "major_roads", "residential_roads"):
        if col not in base.columns:
            base[col] = 0.0
        base[col] = pd.to_numeric(base[col], errors="coerce").fillna(0.0).astype(float)

    if "viirs_ntl" in base.columns:
        base["viirs_ntl"] = pd.to_numeric(base["viirs_ntl"], errors="coerce").fillna(0.0).astype(float)
    elif "viirs_ntl_2025" in base.columns:
        base["viirs_ntl"] = pd.to_numeric(base["viirs_ntl_2025"], errors="coerce").fillna(0.0).astype(float)
    else:
        base["viirs_ntl"] = 0.0

    total_counts: Counter[str] = Counter()
    kos_counts: Counter[str] = Counter()
    edu_counts: Counter[str] = Counter()
    food_counts: Counter[str] = Counter()
    retail_counts: Counter[str] = Counter()
    office_counts: Counter[str] = Counter()
    cat_counts: dict[str, Counter[str]] = {c: Counter() for c in cats}

    if pois_df is not None and len(pois_df) > 0:
        for _, row in pois_df.iterrows():
            h_id = str(row["h3_id"])
            total_counts[h_id] += 1
            if int(row.get("is_kos_dorm", 0)) == 1:
                kos_counts[h_id] += 1
            dgroup = str(row.get("demand_group", ""))
            if dgroup == "edu":
                edu_counts[h_id] += 1
            elif dgroup == "food_drink":
                food_counts[h_id] += 1
            elif dgroup == "retail":
                retail_counts[h_id] += 1
            elif dgroup == "office_health":
                office_counts[h_id] += 1
            tags = {t for t in str(row.get("category_tags", "")).split(",") if t}
            for cat in cats:
                if cat in tags:
                    cat_counts[cat][h_id] += 1

    h3_ids = base["h3_id"].astype(str).tolist()
    base["total_pois"] = [total_counts[h] for h in h3_ids]
    base["kos_dorm_count"] = [kos_counts[h] for h in h3_ids]
    base["edu"] = [edu_counts[h] for h in h3_ids]
    base["food_drink"] = [food_counts[h] for h in h3_ids]
    base["retail"] = [retail_counts[h] for h in h3_ids]
    base["office_health"] = [office_counts[h] for h in h3_ids]

    dist_km = _compute_distance_matrix_km(
        base["lat"].to_numpy(dtype=float),
        base["lon"].to_numpy(dtype=float),
    )
    dist_lto = dist_km.copy()
    np.fill_diagonal(dist_lto, np.inf)
    w_exog_2km = np.where(dist_lto <= 2.0, 1.0 / ((dist_lto + 0.20) ** 2), 0.0)
    huff_w = np.where(
        dist_km <= HUFF_RADIUS_KM,
        1.0 / ((dist_km + HUFF_SELF_DIST_KM) ** HUFF_BETA),
        0.0,
    )

    frames: list[pd.DataFrame] = []
    n_cells = len(base)
    for cat in cats:
        df_cat = pd.DataFrame({"h3_id": h3_ids})
        target_vec = np.array([cat_counts[cat][h] for h in h3_ids], dtype=float)
        non_target = np.maximum(0.0, base["total_pois"].to_numpy(dtype=float) - target_vec)
        food_non_target = (
            np.maximum(0.0, base["food_drink"].to_numpy(dtype=float) - target_vec)
            if cat == "coffee_shop"
            else base["food_drink"].to_numpy(dtype=float)
        )
        retail_exog = (
            np.maximum(0.0, base["retail"].to_numpy(dtype=float) - target_vec)
            if cat == "minimarket"
            else base["retail"].to_numpy(dtype=float)
        )

        if cat == "coffee_shop":
            demand_mass = (
                0.08 * base["est_population"].to_numpy(dtype=float)
                + 2.0 * base["edu"].to_numpy(dtype=float)
                + 1.5 * base["kos_dorm_count"].to_numpy(dtype=float)
                + 1.3 * food_non_target
                + 1.1 * base["office_health"].to_numpy(dtype=float)
                + non_target
                + 1.0
            )
        elif cat == "laundry":
            demand_mass = (
                0.15 * base["est_population"].to_numpy(dtype=float)
                + 3.0 * base["kos_dorm_count"].to_numpy(dtype=float)
                + 2.5 * base["edu"].to_numpy(dtype=float)
                + 0.4 * base["res_buildings"].to_numpy(dtype=float)
                + 1.0 * base["residential_roads"].to_numpy(dtype=float)
                + 1.0
            )
        else:  # minimarket
            demand_mass = (
                0.12 * base["est_population"].to_numpy(dtype=float)
                + 1.5 * retail_exog
                + 0.4 * base["res_buildings"].to_numpy(dtype=float)
                + 1.2 * base["major_roads"].to_numpy(dtype=float)
                + 1.0 * base["edu"].to_numpy(dtype=float)
                + 1.0
            )

        demand_pull_2km = w_exog_2km @ demand_mass
        comp_count_1km_lto = ((dist_lto <= 1.0).astype(float) @ target_vec).astype(int)

        existing_supply_u = huff_w @ target_vec
        post_share_arr = np.zeros(n_cells, dtype=float)
        cann_risk_arr = np.zeros(n_cells, dtype=float)
        for i in range(n_cells):
            w_ji = huff_w[:, i]
            denom_u = w_ji + existing_supply_u
            p_new = np.divide(w_ji, denom_u, out=np.zeros_like(w_ji), where=denom_u > 0)
            weights = demand_mass * w_ji
            share = float(np.sum(weights * p_new) / (np.sum(weights) + 1e-9))
            post_share_arr[i] = round(100.0 * share, 2)
            cann_risk_arr[i] = round(100.0 * (1.0 - share), 2)

        df_cat["category"] = cat
        df_cat["suitability_score"] = 0.0
        df_cat["cannibalization_risk"] = cann_risk_arr
        df_cat["post_entry_market_share"] = post_share_arr
        df_cat["net_feasibility"] = 0.0
        df_cat["target_count"] = target_vec.astype(int)
        df_cat["comp_count_1km_lto"] = comp_count_1km_lto
        df_cat["demand_pull_2km"] = demand_pull_2km
        df_cat["non_target_pois"] = non_target.astype(int)
        df_cat["kos_dorm_count"] = base["kos_dorm_count"].to_numpy(dtype=int)
        df_cat["viirs_ntl"] = base["viirs_ntl"].to_numpy(dtype=float)
        frames.append(df_cat)

    return pd.concat(frames, ignore_index=True)


def run_backfill(
    quarters: list[str] | None = None,
    *,
    db_path: Path = DB_PATH,
    cache_dir: Path = DEFAULT_HISTORY_CACHE_DIR,
    mirrors: list[str] | None = None,
    source_completeness: str = "osm_only_partial",
) -> list[dict[str, Any]]:
    """Fetch/load historical OSM POIs per quarter, aggregate onto h3_cells, and persist snapshots."""
    quarters_list = list(quarters) if quarters is not None else list(DEFAULT_QUARTERS)
    con = duckdb.connect(str(db_path))
    try:
        cells_base = con.execute("SELECT * FROM h3_cells ORDER BY h3_id").df()
        if len(cells_base) == 0:
            raise RuntimeError(f"No rows found in h3_cells at {db_path}.")
        core_h3_set = set(cells_base["h3_id"].astype(str))

        summaries: list[dict[str, Any]] = []
        for cutoff_iso in quarters_list:
            snapshot_date = cutoff_iso[:10]
            snapshot_id = snapshot_date
            pois_df = fetch_osm_pois_at_date(cutoff_iso, cache_dir, mirrors=mirrors)
            cells_agg = aggregate_historical_cells(cells_base, pois_df)
            core_pois_df = pois_df[pois_df["h3_id"].astype(str).isin(core_h3_set)].copy()

            write_snapshot_history_tables(
                con,
                snapshot_id=snapshot_id,
                snapshot_date=snapshot_date,
                cells_df=cells_agg,
                pois_df=core_pois_df,
                overture_release="",
                fsq_release="",
                osm_cutoff_date=snapshot_date,
            )
            con.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_completeness VARCHAR")
            con.execute(
                "UPDATE snapshots SET source_completeness = ? WHERE snapshot_id = ?",
                [source_completeness, snapshot_id],
            )
            summaries.append(
                {
                    "snapshot_id": snapshot_id,
                    "osm_cutoff_date": snapshot_date,
                    "poi_count": int(len(core_pois_df)),
                    "cell_snapshot_rows": int(len(cells_agg)),
                    "source_completeness": source_completeness,
                }
            )
        return summaries
    finally:
        con.close()


def _parse_quarters_arg(raw: str | None) -> list[str]:
    if not raw:
        return list(DEFAULT_QUARTERS)
    return [q.strip() for q in raw.split(",") if q.strip()]


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Probe historical sources and backfill OSM snapshots.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--report-only", action="store_true", help="Probe historical source availability and print JSON.")
    mode.add_argument("--run", action="store_true", help="Fetch/cache historical OSM snapshots and write to DuckDB.")
    parser.add_argument("--quarters", type=str, default=None, help="Comma-separated ISO cutoff timestamps.")
    parser.add_argument("--db-path", type=Path, default=DB_PATH, help="Target DuckDB path.")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_HISTORY_CACHE_DIR, help="Parquet cache directory.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    quarters = _parse_quarters_arg(args.quarters)
    if args.report_only:
        report = probe_historical_sources(quarters=quarters)
        print(json.dumps(report, indent=2))
        return 0

    summaries = run_backfill(quarters=quarters, db_path=args.db_path, cache_dir=args.cache_dir)
    print(json.dumps({"snapshots_written": summaries}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
