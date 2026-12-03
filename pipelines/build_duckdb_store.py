"""Build GeoPulse Surakarta DuckDB feature store for all 3 UMKM categories.

Pulls Overture Maps 2026-11-18.0 places & road segments (cached in data/raw/),
tessellates into Uber H3 Res-9 cells, computes leave-target-out Huff Gravity
competition & spatial lag features, evaluates 5-Fold Spatial Block CV + Moran's I,
extracts exact TreeSHAP explanations, and persists results into
data/processed/geopulse_solo.duckdb.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import h3
import numpy as np
import pandas as pd
import shap
import xgboost as xgb
from sklearn.cluster import KMeans
from sklearn.metrics import average_precision_score, ndcg_score, roc_auc_score

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "data" / "raw"
PROCESSED_DIR = ROOT_DIR / "data" / "processed"
DB_PATH = PROCESSED_DIR / "geopulse_solo.duckdb"

OVERTURE_RELEASE = "2026-11-18.0"
H3_RES = 9
BUF_BBOX = {"xmin": 110.75, "xmax": 110.89, "ymin": -7.62, "ymax": -7.51}
CORE_BBOX = {"xmin": 110.775, "xmax": 110.865, "ymin": -7.595, "ymax": -7.525}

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

FEATURE_COLS = [
    "non_target_pois",
    "edu",
    "food_non_target",
    "retail",
    "road_segments",
    "major_roads",
    "oneway_ratio",
    "huff_comp_index_lto",
    "comp_count_1km_lto",
    "demand_pull_2km",
    "supply_demand_ratio",
    "lag1_non_target_pois",
    "lag1_road_segments",
    "lag2_non_target_pois",
]


def nearest_zone(lat: float, lon: float) -> str:
    best_name = SOLO_ZONES[0][0]
    best_dist = float("inf")
    for name, zlat, zlon in SOLO_ZONES:
        d = (lat - zlat) ** 2 + (lon - zlon) ** 2
        if d < best_dist:
            best_dist = d
            best_name = name
    return best_name


def fetch_or_load_raw() -> tuple[pd.DataFrame, pd.DataFrame]:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    places_cache = RAW_DIR / "overture_places_solo.parquet"
    roads_cache = RAW_DIR / "overture_roads_solo.parquet"

    if places_cache.exists() and roads_cache.exists():
        print("[ETL] Loading cached Overture parquets from data/raw/...")
        return pd.read_parquet(places_cache), pd.read_parquet(roads_cache)

    print(f"[ETL] Querying live Overture Maps {OVERTURE_RELEASE} via DuckDB S3...")
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")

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
    con.close()

    df_places.to_parquet(places_cache, index=False)
    df_roads.to_parquet(roads_cache, index=False)
    print(f"[ETL] Cached {len(df_places):,} places and {len(df_roads):,} road segments.")
    return df_places, df_roads


def classify_poi(row: pd.Series) -> tuple[str, str]:
    bc = str(row["basic_category"]).lower()
    tp = str(row["taxonomy_primary"]).lower()
    nm = str(row["name"]).lower()

    is_coffee = (bc in {"coffee_shop", "cafe"} or tp in {"coffee_shop", "cafe", "tea_room"}) and tp != "internet_cafe"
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

    return ",".join(tags), dgroup


def build_base_cells(df_places: pd.DataFrame, df_roads: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    df_places = df_places.copy()
    df_roads = df_roads.copy()

    classified = df_places.apply(classify_poi, axis=1)
    df_places["category_tags"] = [c[0] for c in classified]
    df_places["demand_group"] = [c[1] for c in classified]
    df_places["h3_id"] = [h3.latlng_to_cell(lat, lon, H3_RES) for lat, lon in zip(df_places["lat"], df_places["lon"])]

    df_roads["h3_id"] = [h3.latlng_to_cell(lat, lon, H3_RES) for lat, lon in zip(df_roads["lat"], df_roads["lon"])]
    df_roads["is_major"] = df_roads["class"].isin(["primary", "secondary", "trunk", "tertiary"]).astype(int)

    road_agg = (
        df_roads.groupby("h3_id")
        .agg(
            road_segments=("id", "count"),
            major_roads=("is_major", "sum"),
            restricted_roads=("has_restriction", "sum"),
        )
        .reset_index()
    )
    road_agg["oneway_ratio"] = road_agg["restricted_roads"] / (road_agg["road_segments"] + 1e-6)

    poi_agg = (
        df_places.groupby("h3_id")
        .agg(
            total_pois=("id", "count"),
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

    cells = road_agg.merge(poi_agg, on="h3_id", how="outer").merge(grp_piv, on="h3_id", how="left").fillna(0)
    centroids = [h3.cell_to_latlng(c) for c in cells["h3_id"]]
    cells["lat"] = [c[0] for c in centroids]
    cells["lon"] = [c[1] for c in centroids]
    cells["zone_name"] = [nearest_zone(la, lo) for la, lo in zip(cells["lat"], cells["lon"])]
    cells["is_core"] = (
        cells["lon"].between(CORE_BBOX["xmin"], CORE_BBOX["xmax"])
        & cells["lat"].between(CORE_BBOX["ymin"], CORE_BBOX["ymax"])
        & ((cells["total_pois"] >= 3) | (cells["road_segments"] >= 8))
    )

    return cells, df_places


def compute_category_predictions(
    cells: pd.DataFrame, category: str
) -> tuple[pd.DataFrame, dict]:
    df = cells.copy().reset_index(drop=True)
    cnt_col = f"cnt_{category}"
    df["target_count"] = df[cnt_col].astype(int)
    df["non_target_pois"] = np.maximum(0, df["total_pois"] - df["target_count"])

    # Avoid target leakage in category-aligned demand subgroups
    if category == "coffee_shop":
        df["food_non_target"] = np.maximum(0, df["food_drink"] - df["target_count"])
    else:
        df["food_non_target"] = df["food_drink"]

    if category == "minimarket":
        df["retail_non_target"] = np.maximum(0, df["retail"] - df["target_count"])
    else:
        df["retail_non_target"] = df["retail"]

    # Rename for unified feature columns
    df["retail"] = df["retail_non_target"]

    # Haversine matrix across buffer cells (exclude diagonal for leave-target-out)
    coords_rad = np.radians(df[["lat", "lon"]].to_numpy())
    dlat = coords_rad[:, 0:1] - coords_rad[:, 0:1].T
    dlon = coords_rad[:, 1:2] - coords_rad[:, 1:2].T
    a = np.sin(dlat / 2) ** 2 + np.cos(coords_rad[:, 0:1]) * np.cos(coords_rad[:, 0:1].T) * np.sin(dlon / 2) ** 2
    dist_km = 6371.0 * 2 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
    np.fill_diagonal(dist_km, np.inf)

    mask_2km = (dist_km <= 2.0).astype(float)
    mask_1km = (dist_km <= 1.0).astype(float)
    gravity_weights = (1.0 / (dist_km ** 2 + 0.05)) * mask_2km

    target_vec = df["target_count"].to_numpy(dtype=float)
    df["huff_comp_index_lto"] = gravity_weights @ target_vec
    df["comp_count_1km_lto"] = mask_1km @ target_vec

    # Category-specific demand pull weights
    if category == "coffee_shop":
        demand_vec = 1.6 * df["edu"] + 1.3 * df["food_non_target"] + 1.1 * df["office_health"] + df["non_target_pois"]
    elif category == "laundry":
        demand_vec = 2.0 * df["edu"] + 1.4 * df["office_health"] + 1.2 * df["food_non_target"] + df["non_target_pois"]
    else:  # minimarket
        demand_vec = 1.5 * df["retail"] + 1.4 * df["major_roads"] + 1.2 * df["edu"] + df["non_target_pois"]

    df["demand_pull_2km"] = gravity_weights @ demand_vec.to_numpy(dtype=float)
    df["supply_demand_ratio"] = (df["huff_comp_index_lto"] + 1.0) / (df["demand_pull_2km"] + 1.0)

    # Spatial Lag k=1 and k=2
    idx_map = {h: idx for idx, h in enumerate(df["h3_id"])}
    lag1_poi, lag1_road, lag2_poi = [], [], []
    for h in df["h3_id"]:
        r1 = [idx_map[n] for n in h3.grid_disk(h, 1) if n in idx_map and n != h]
        r2 = [idx_map[n] for n in h3.grid_disk(h, 2) if n in idx_map and n != h]
        lag1_poi.append(float(df.iloc[r1]["non_target_pois"].mean()) if r1 else 0.0)
        lag1_road.append(float(df.iloc[r1]["road_segments"].mean()) if r1 else 0.0)
        lag2_poi.append(float(df.iloc[r2]["non_target_pois"].mean()) if r2 else 0.0)

    df["lag1_non_target_pois"] = lag1_poi
    df["lag1_road_segments"] = lag1_road
    df["lag2_non_target_pois"] = lag2_poi

    # Evaluate and train on Core Surakarta active cells
    core = df[df["is_core"]].copy().reset_index(drop=True)
    core["y_suitable"] = (core["target_count"] > 0).astype(int)

    kmeans = KMeans(n_clusters=5, random_state=42, n_init=10)
    core["spatial_fold"] = kmeans.fit_predict(core[["lat", "lon"]])

    X = core[FEATURE_COLS]
    y = core["y_suitable"].to_numpy()
    oof_preds = np.zeros(len(core), dtype=float)

    n_pos = int(core["y_suitable"].sum())
    is_sparse = n_pos < 120
    xgb_kwargs = (
        dict(n_estimators=100, max_depth=2, min_child_weight=8, reg_lambda=10.0, learning_rate=0.04, subsample=0.8, colsample_bytree=0.8, random_state=42, eval_metric="logloss")
        if is_sparse
        else dict(n_estimators=180, max_depth=4, learning_rate=0.05, subsample=0.85, colsample_bytree=0.85, random_state=42, eval_metric="logloss")
    )

    for fold in range(5):
        tr_idx = core["spatial_fold"] != fold
        va_idx = core["spatial_fold"] == fold
        if len(np.unique(y[tr_idx])) < 2:
            oof_preds[va_idx] = float(y[tr_idx].mean())
            continue
        pos_weight = 1.0 if is_sparse else max(1.0, float((y[tr_idx] == 0).sum() / max(1, (y[tr_idx] == 1).sum())))
        clf = xgb.XGBClassifier(**xgb_kwargs, scale_pos_weight=pos_weight)
        clf.fit(X[tr_idx], y[tr_idx])
        oof_preds[va_idx] = clf.predict_proba(X[va_idx])[:, 1]

    roc_auc = float(roc_auc_score(y, oof_preds))
    pr_auc = float(average_precision_score(y, oof_preds))
    ndcg10 = float(ndcg_score([y], [oof_preds], k=10))

    # Residual Global Moran's I
    residuals = y - oof_preds
    n = len(core)
    core_idx_map = {h: i for i, h in enumerate(core["h3_id"])}
    W = np.zeros((n, n), dtype=float)
    for i, h in enumerate(core["h3_id"]):
        for nb in h3.grid_disk(h, 1):
            if nb in core_idx_map and nb != h:
                W[i, core_idx_map[nb]] = 1.0
    row_sums = W.sum(axis=1, keepdims=True)
    W = np.divide(W, row_sums, out=np.zeros_like(W), where=row_sums > 0)
    res_c = residuals - residuals.mean()
    morans_i = float((n / np.sum(W)) * (res_c @ W @ res_c) / (np.sum(res_c ** 2) + 1e-9)) if np.sum(W) > 0 else 0.0

    # Fit final model on all core cells for exact TreeSHAP explanations
    full_pos_weight = 1.0 if is_sparse else max(1.0, float((y == 0).sum() / max(1, (y == 1).sum())))
    final_model = xgb.XGBClassifier(**xgb_kwargs, scale_pos_weight=full_pos_weight)
    final_model.fit(X, y)

    explainer = shap.TreeExplainer(final_model)
    shap_vals = explainer.shap_values(X)
    if isinstance(shap_vals, list):
        shap_vals = shap_vals[1]
    elif shap_vals.ndim == 3:
        shap_vals = shap_vals[:, :, 1]

    base_val = explainer.expected_value
    if isinstance(base_val, (list, np.ndarray)):
        base_val = float(np.asarray(base_val).ravel()[-1])
    else:
        base_val = float(base_val)

    # Suitability & Cannibalization Risk Index
    core["suitability_score"] = np.round(oof_preds * 100.0, 2)
    z_rho = (core["supply_demand_ratio"] - core["supply_demand_ratio"].mean()) / (core["supply_demand_ratio"].std() + 1e-6)
    z_comp = (core["comp_count_1km_lto"] - core["comp_count_1km_lto"].mean()) / (core["comp_count_1km_lto"].std() + 1e-6)
    z_self = (core["target_count"] - core["target_count"].mean()) / (core["target_count"].std() + 1e-6)
    raw_risk = 0.45 * z_rho + 0.30 * z_comp + 0.35 * z_self
    core["cannibalization_risk"] = np.round(100.0 / (1.0 + np.exp(-raw_risk)), 2)
    core["net_feasibility"] = np.round(
        0.65 * core["suitability_score"] + 0.35 * (100.0 - core["cannibalization_risk"]), 2
    )
    core["category"] = category
    core["shap_base_value"] = round(base_val, 5)
    core["shap_json"] = [
        json.dumps({col: round(float(shap_vals[i, j]), 5) for j, col in enumerate(FEATURE_COLS)})
        for i in range(len(core))
    ]

    metrics = {
        "category": category,
        "roc_auc": round(roc_auc, 4),
        "pr_auc": round(pr_auc, 4),
        "ndcg_at_10": round(ndcg10, 4),
        "morans_i": round(morans_i, 4),
        "n_cells": int(len(core)),
        "n_positive": int(core["y_suitable"].sum()),
        "overture_release": OVERTURE_RELEASE,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    print(
        f"[ML:{category:11s}] cells={metrics['n_cells']} pos={metrics['n_positive']:3d} | "
        f"AUC={metrics['roc_auc']:.4f} | PR-AUC={metrics['pr_auc']:.4f} | "
        f"NDCG@10={metrics['ndcg_at_10']:.4f} | Moran's I={metrics['morans_i']:.4f}"
    )
    return core, metrics


def main() -> None:
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    df_places, df_roads = fetch_or_load_raw()
    cells, df_places_tagged = build_base_cells(df_places, df_roads)

    core_cells = cells[cells["is_core"]].copy()
    core_h3_set = set(core_cells["h3_id"])

    pred_frames = []
    metric_rows = []
    for cat in CATEGORIES:
        pred_df, met = compute_category_predictions(cells, cat)
        pred_frames.append(pred_df)
        metric_rows.append(met)

    all_preds = pd.concat(pred_frames, ignore_index=True)
    df_metrics = pd.DataFrame(metric_rows)

    # Master tables scoped cleanly for fast serving
    h3_cells_tbl = core_cells[
        ["h3_id", "zone_name", "lat", "lon", "road_segments", "major_roads", "oneway_ratio", "total_pois"]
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
        "net_feasibility",
        "shap_base_value",
        "shap_json",
    ] + FEATURE_COLS
    cell_preds_tbl = all_preds[pred_cols].copy()

    if DB_PATH.exists():
        DB_PATH.unlink()

    con = duckdb.connect(str(DB_PATH))
    con.register("h3_cells_df", h3_cells_tbl)
    con.register("poi_df", poi_tbl)
    con.register("preds_df", cell_preds_tbl)
    con.register("metrics_df", df_metrics)

    con.execute("CREATE TABLE h3_cells AS SELECT * FROM h3_cells_df")
    con.execute("CREATE TABLE poi_entities AS SELECT * FROM poi_df")
    con.execute("CREATE TABLE cell_predictions AS SELECT * FROM preds_df")
    con.execute("CREATE TABLE model_metrics AS SELECT * FROM metrics_df")
    con.close()

    size_mb = DB_PATH.stat().st_size / (1024 * 1024)
    print(f"[DB] Saved {DB_PATH} ({size_mb:.2f} MB) | POIs={len(poi_tbl):,} | Pred rows={len(cell_preds_tbl):,}")


if __name__ == "__main__":
    main()
