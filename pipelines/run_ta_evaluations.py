"""Automated empirical evaluation suite for LokaPas TA readiness (Task 6).

Evaluates:
1. Buffered Spatial Block CV (ring buffers k=0, 1, 2) for LR (L2) and XGBoost.
2. Huff gravity distance-decay sensitivity across beta values.
3. Composite feasibility weight sensitivity vs. baseline 60/40.
4. Macro population consistency (Kontur & WorldPop 2025) vs. BPS Kota Surakarta 2025.
5. Spearman rank calibration between Perwali 24/2024 NSR tiers and rent reference CSV.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import duckdb  # noqa: E402
import h3  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import xgboost as xgb  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402
from sklearn.cluster import KMeans  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402
from sklearn.metrics import average_precision_score, brier_score_loss, ndcg_score, roc_auc_score  # noqa: E402
from sklearn.pipeline import Pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402

from pipelines.build_duckdb_store import (  # noqa: E402
    DB_PATH,
    HUFF_BETA,
    HUFF_RADIUS_KM,
    HUFF_SELF_DIST_KM,
    PERWALI_NSR_JT,
    SUITABILITY_FEATURES,
)

DEFAULT_RENT_CSV = ROOT_DIR / "docs" / "template_kalibrasi_sewa_surakarta.csv"
DEFAULT_OUTPUT_DIR = ROOT_DIR / "data" / "processed" / "reports"

PERWALI_ZONE_NSR = {
    "zona a": PERWALI_NSR_JT[4],
    "zona b": PERWALI_NSR_JT[3],
    "zona c": PERWALI_NSR_JT[2],
    "zona d": PERWALI_NSR_JT[1],
}


def _load_category_frame(db_path: Path, category: str) -> pd.DataFrame:
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        df = con.execute(
            """
            SELECT p.*, c.lat, c.lon
            FROM cell_predictions p
            JOIN h3_cells c ON p.h3_id = c.h3_id
            WHERE p.category = ?
            ORDER BY p.h3_id
            """,
            [category],
        ).df()
    finally:
        con.close()

    if len(df) == 0:
        raise ValueError(f"No rows found in cell_predictions for category='{category}' in {db_path}")
    return df


def _make_xgb_reg() -> xgb.XGBClassifier:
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


def _make_lr_l2() -> Pipeline:
    return Pipeline(
        [
            ("sc", StandardScaler()),
            ("lr", LogisticRegression(C=0.2, max_iter=1000, random_state=42)),
        ]
    )


def _safe_spearman(ref: np.ndarray, cand: np.ndarray) -> float:
    if len(ref) == 0:
        return 0.0
    if np.allclose(ref, cand, atol=1e-12):
        return 1.0
    if np.std(ref) == 0.0 or np.std(cand) == 0.0:
        return 0.0
    res = spearmanr(ref, cand)
    val = float(res.statistic)
    return 0.0 if np.isnan(val) else val


def _top_k_overlap(ref: np.ndarray, cand: np.ndarray, k: int = 10) -> float:
    n = len(ref)
    if n == 0:
        return 0.0
    eff_k = min(k, n)
    if np.allclose(ref, cand, atol=1e-12):
        return 1.0
    ref_idx = set(np.argsort(-ref, kind="mergesort")[:eff_k].tolist())
    cand_idx = set(np.argsort(-cand, kind="mergesort")[:eff_k].tolist())
    return float(len(ref_idx & cand_idx) / eff_k)


def _compute_demand_mass(df: pd.DataFrame, category: str) -> np.ndarray:
    if category == "coffee_shop":
        return (
            0.08 * df["est_population"]
            + 2.0 * df["edu"]
            + 1.5 * df["kos_dorm_count"]
            + 1.3 * df["food_non_target"]
            + 1.1 * df["office_health"]
            + df["non_target_pois"]
            + 1.0
        ).to_numpy(dtype=float)
    if category == "laundry":
        return (
            0.15 * df["est_population"]
            + 3.0 * df["kos_dorm_count"]
            + 2.5 * df["edu"]
            + 0.4 * df["res_buildings"]
            + 1.0 * df["residential_roads"]
            + 1.0
        ).to_numpy(dtype=float)
    return (
        0.12 * df["est_population"]
        + 1.5 * df["retail"]
        + 0.4 * df["res_buildings"]
        + 1.2 * df["major_roads"]
        + 1.0 * df["edu"]
        + 1.0
    ).to_numpy(dtype=float)


def _compute_huff_shares(
    dist_km: np.ndarray,
    demand_mass: np.ndarray,
    target_vec: np.ndarray,
    beta: float,
) -> np.ndarray:
    huff_w = np.where(
        dist_km <= HUFF_RADIUS_KM,
        1.0 / ((dist_km + HUFF_SELF_DIST_KM) ** beta),
        0.0,
    )
    existing_supply_u = huff_w @ target_vec
    shares = np.zeros(len(target_vec), dtype=float)
    for i in range(len(target_vec)):
        w_ji = huff_w[:, i]
        denom_u = w_ji + existing_supply_u
        p_new = np.divide(w_ji, denom_u, out=np.zeros_like(w_ji), where=denom_u > 0)
        weights = demand_mass * w_ji
        shares[i] = 100.0 * float(np.sum(weights * p_new) / (np.sum(weights) + 1e-9))
    return shares


def run_buffered_spatial_cv(
    db_path: Path,
    category: str = "coffee_shop",
    buffer_rings: tuple[int, ...] = (0, 1, 2),
) -> pd.DataFrame:
    """Evaluate 5-fold Spatial Block CV with optional H3 k-ring exclusion buffer."""
    df = _load_category_frame(db_path, category)
    kmeans = KMeans(n_clusters=5, random_state=42, n_init=10)
    folds = kmeans.fit_predict(df[["lat", "lon"]])

    X = df[SUITABILITY_FEATURES].fillna(0.0)
    y = (df["target_count"] > 0).astype(int).to_numpy()
    h3_ids = df["h3_id"].astype(str).tolist()
    h3_arr = np.array(h3_ids, dtype=object)

    model_specs = [
        ("Logistic Regression (L2)", _make_lr_l2),
        ("XGBoost (Full + Spatial Lag)", _make_xgb_reg),
    ]

    rows: list[dict[str, Any]] = []
    for k in buffer_rings:
        if k < 0:
            raise ValueError(f"buffer_ring must be >= 0, got {k}")

        fold_masks: list[tuple[np.ndarray, np.ndarray, int]] = []
        for fold in range(5):
            va_mask = folds == fold
            base_tr_mask = folds != fold
            if k > 0:
                buffer_h3: set[str] = set()
                for h in h3_arr[va_mask]:
                    buffer_h3.update(h3.grid_disk(str(h), int(k)))
                in_buffer = np.array([h in buffer_h3 for h in h3_ids], dtype=bool)
                tr_mask = base_tr_mask & (~in_buffer)
                dropped = int((base_tr_mask & in_buffer).sum())
            else:
                tr_mask = base_tr_mask
                dropped = 0
            fold_masks.append((tr_mask, va_mask, dropped))

        mean_dropped = float(np.mean([d for _, _, d in fold_masks]))

        for model_name, maker in model_specs:
            oof = np.zeros(len(y), dtype=float)
            for tr_mask, va_mask, _ in fold_masks:
                y_tr = y[tr_mask]
                if len(y_tr) == 0:
                    oof[va_mask] = 0.5
                    continue
                if len(np.unique(y_tr)) < 2:
                    oof[va_mask] = float(y_tr.mean())
                    continue
                clf = maker()
                clf.fit(X.iloc[tr_mask], y_tr)
                oof[va_mask] = clf.predict_proba(X.iloc[va_mask])[:, 1]

            rows.append(
                {
                    "buffer_ring": int(k),
                    "model_name": model_name,
                    "mean_train_dropped": round(mean_dropped, 2),
                    "roc_auc": round(float(roc_auc_score(y, oof)), 4),
                    "pr_auc": round(float(average_precision_score(y, oof)), 4),
                    "ndcg_at_10": round(float(ndcg_score([y], [oof], k=10)), 4),
                    "brier_score": round(float(brier_score_loss(y, np.clip(oof, 0.0, 1.0))), 4),
                }
            )

    return pd.DataFrame(rows)


def run_huff_sensitivity(
    db_path: Path,
    category: str = "coffee_shop",
    betas: tuple[float, ...] = (1.5, 2.0, 2.5, 3.0),
) -> pd.DataFrame:
    """Recompute Huff post-entry market share across distance-decay beta values."""
    df = _load_category_frame(db_path, category)
    coords_rad = np.radians(df[["lat", "lon"]].to_numpy(dtype=float))
    dlat = coords_rad[:, 0:1] - coords_rad[:, 0:1].T
    dlon = coords_rad[:, 1:2] - coords_rad[:, 1:2].T
    a = (
        np.sin(dlat / 2) ** 2
        + np.cos(coords_rad[:, 0:1]) * np.cos(coords_rad[:, 0:1].T) * np.sin(dlon / 2) ** 2
    )
    dist_km = 6371.0 * 2.0 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
    np.fill_diagonal(dist_km, 0.0)

    demand_mass = _compute_demand_mass(df, category)
    target_vec = df["target_count"].to_numpy(dtype=float)

    ref_shares = _compute_huff_shares(dist_km, demand_mass, target_vec, beta=HUFF_BETA)

    rows: list[dict[str, Any]] = []
    for beta in betas:
        shares = ref_shares if abs(beta - HUFF_BETA) < 1e-12 else _compute_huff_shares(
            dist_km, demand_mass, target_vec, beta=float(beta)
        )
        rows.append(
            {
                "beta": float(beta),
                "mean_share": round(float(np.mean(shares)), 4),
                "std_share": round(float(np.std(shares)), 4),
                "spearman_vs_2_5": round(_safe_spearman(ref_shares, shares), 6),
                "top10_overlap_vs_2_5": round(_top_k_overlap(ref_shares, shares, k=10), 4),
            }
        )

    return pd.DataFrame(rows)


def run_composite_weight_sensitivity(
    db_path: Path,
    category: str = "coffee_shop",
    weights: tuple[tuple[float, float], ...] = (
        (0.50, 0.50),
        (0.60, 0.40),
        (0.70, 0.30),
        (0.80, 0.20),
    ),
) -> pd.DataFrame:
    """Measure rank stability of net_feasibility across suitability/market-share weights."""
    df = _load_category_frame(db_path, category)
    suit = df["suitability_score"].to_numpy(dtype=float)
    share = df["post_entry_market_share"].to_numpy(dtype=float)
    ref_net = 0.60 * suit + 0.40 * share

    rows: list[dict[str, Any]] = []
    for w_suit, w_share in weights:
        net = float(w_suit) * suit + float(w_share) * share
        rows.append(
            {
                "w_suitability": float(w_suit),
                "w_market_share": float(w_share),
                "mean_net": round(float(np.mean(net)), 4),
                "std_net": round(float(np.std(net)), 4),
                "spearman": round(_safe_spearman(ref_net, net), 6),
                "top10_overlap": round(_top_k_overlap(ref_net, net, k=10), 4),
            }
        )

    return pd.DataFrame(rows)


def run_population_macro_consistency(
    db_path: Path,
    bps_total_2025: int = 529079,
    bps_youth_2025: int = 157290,
) -> dict[str, Any]:
    """Compare aggregated Kontur and WorldPop 2025 totals against BPS 2025 projections."""
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        row = con.execute(
            """
            SELECT
                COUNT(*) AS n_cells,
                COALESCE(SUM(est_population), 0) AS kontur_total,
                COALESCE(SUM(wp_pop_2025), 0.0) AS worldpop_total,
                COALESCE(SUM(wp_youth_15_34), 0.0) AS worldpop_youth_15_34
            FROM h3_cells
            """
        ).fetchone()
    finally:
        con.close()

    n_cells = int(row[0])
    kontur_total = int(round(float(row[1])))
    worldpop_total = round(float(row[2]), 2)
    worldpop_youth = round(float(row[3]), 2)

    kontur_abs_err = kontur_total - bps_total_2025
    wp_abs_err = round(worldpop_total - bps_total_2025, 2)
    youth_abs_err = round(worldpop_youth - bps_youth_2025, 2)

    return {
        "n_cells": n_cells,
        "bps_total_2025": int(bps_total_2025),
        "bps_youth_2025": int(bps_youth_2025),
        "kontur_total": kontur_total,
        "kontur_abs_error": kontur_abs_err,
        "kontur_rel_error_pct": round((kontur_abs_err / bps_total_2025) * 100.0, 2),
        "worldpop_total": worldpop_total,
        "worldpop_abs_error": wp_abs_err,
        "worldpop_rel_error_pct": round((wp_abs_err / bps_total_2025) * 100.0, 2),
        "worldpop_youth_15_34": worldpop_youth,
        "worldpop_youth_abs_error": youth_abs_err,
        "worldpop_youth_rel_error_pct": round((youth_abs_err / bps_youth_2025) * 100.0, 2),
    }


def _compute_spearman_pair(x: np.ndarray, y: np.ndarray) -> tuple[float | None, float | None]:
    if len(x) < 3 or np.std(x) == 0.0 or np.std(y) == 0.0:
        return None, None
    res = spearmanr(x, y)
    rho = float(res.statistic)
    pval = float(res.pvalue)
    if np.isnan(rho) or np.isnan(pval):
        return None, None
    return round(rho, 4), round(pval, 6)


def run_rent_calibration_spearman(
    rent_csv_path: Path,
    verified_only: bool = False,
) -> dict[str, Any]:
    """Compute Spearman correlation between Perwali 24/2024 NSR tier and rent reference data."""
    path = Path(rent_csv_path)
    if not path.exists():
        return {
            "csv_path": str(path),
            "verified_only": bool(verified_only),
            "n_samples": 0,
            "n_excluded_non_rent": 0,
            "spearman_rho": None,
            "p_value": None,
            "normalized_n_samples": 0,
            "normalized_spearman_rho": None,
            "normalized_p_value": None,
        }

    df = pd.read_csv(path)
    if "perwali_zona" not in df.columns or "harga_juta" not in df.columns:
        raise ValueError("Rent calibration CSV must contain 'perwali_zona' and 'harga_juta' columns.")

    work = df.copy()
    work["nsr_jt"] = work["perwali_zona"].astype(str).str.strip().str.lower().map(PERWALI_ZONE_NSR)
    work["harga_juta"] = pd.to_numeric(work["harga_juta"], errors="coerce")
    work = work.dropna(subset=["nsr_jt", "harga_juta"])
    work = work[work["harga_juta"] > 0]

    n_excluded_non_rent = 0
    if "satuan" in work.columns:
        units = work["satuan"].astype(str).str.strip().str.lower()
        has_annual = (units == "juta_per_tahun").any()
        has_other = (~units.isin({"juta_per_tahun", "", "nan"})).any()
        if has_annual and has_other:
            before = len(work)
            work = work[units == "juta_per_tahun"].copy()
            n_excluded_non_rent = before - len(work)

    if verified_only and "status_verifikasi" in work.columns:
        status_norm = work["status_verifikasi"].astype(str).str.strip().str.lower()
        is_verified = (
            status_norm.str.contains("verif", regex=False)
            | (status_norm == "survey_lapangan")
        ) & (~status_norm.str.contains("indikatif|unverified|belum", regex=True))
        work = work[is_verified].copy()

    n_samples = int(len(work))
    rho, pval = _compute_spearman_pair(
        work["nsr_jt"].to_numpy(dtype=float),
        work["harga_juta"].to_numpy(dtype=float),
    )

    norm_n = 0
    norm_rho: float | None = None
    norm_pval: float | None = None
    if "luas_bangunan_m2" in work.columns:
        lb = pd.to_numeric(work["luas_bangunan_m2"], errors="coerce")
        valid_lb = lb.notna() & (lb > 0)
        sub = work[valid_lb]
        norm_n = int(len(sub))
        if norm_n >= 3:
            price_per_m2 = (sub["harga_juta"] / lb[valid_lb]).to_numpy(dtype=float)
            norm_rho, norm_pval = _compute_spearman_pair(
                sub["nsr_jt"].to_numpy(dtype=float),
                price_per_m2,
            )

    return {
        "csv_path": str(path),
        "verified_only": bool(verified_only),
        "n_samples": n_samples,
        "n_excluded_non_rent": int(n_excluded_non_rent),
        "spearman_rho": rho,
        "p_value": pval,
        "normalized_n_samples": norm_n,
        "normalized_spearman_rho": norm_rho,
        "normalized_p_value": norm_pval,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run LokaPas TA empirical evaluation suite.")
    parser.add_argument("--db-path", type=Path, default=DB_PATH, help="Path to geopulse_solo.duckdb")
    parser.add_argument("--category", type=str, default="coffee_shop", help="Category to evaluate")
    parser.add_argument(
        "--rent-csv",
        type=Path,
        default=DEFAULT_RENT_CSV,
        help="Path to Surakarta rent calibration reference CSV",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help="Directory for output CSV and JSON reports",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    out_dir: Path = args.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    cv_df = run_buffered_spatial_cv(args.db_path, category=args.category)
    huff_df = run_huff_sensitivity(args.db_path, category=args.category)
    weight_df = run_composite_weight_sensitivity(args.db_path, category=args.category)
    pop_summary = run_population_macro_consistency(args.db_path)
    rent_all = run_rent_calibration_spearman(args.rent_csv, verified_only=False)
    rent_verified = run_rent_calibration_spearman(args.rent_csv, verified_only=True)

    cv_path = out_dir / "buffered_spatial_cv.csv"
    huff_path = out_dir / "huff_sensitivity.csv"
    weight_path = out_dir / "composite_weight_sensitivity.csv"
    summary_path = out_dir / "ta_evaluation_summary.json"

    cv_df.to_csv(cv_path, index=False)
    huff_df.to_csv(huff_path, index=False)
    weight_df.to_csv(weight_path, index=False)

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "db_path": str(args.db_path),
        "category": args.category,
        "population_macro_consistency": pop_summary,
        "rent_calibration_all": rent_all,
        "rent_calibration_verified_only": rent_verified,
        "buffered_spatial_cv": cv_df.to_dict(orient="records"),
        "huff_sensitivity": huff_df.to_dict(orient="records"),
        "composite_weight_sensitivity": weight_df.to_dict(orient="records"),
    }
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print(f"[EVAL] Saved {cv_path}")
    print(f"[EVAL] Saved {huff_path}")
    print(f"[EVAL] Saved {weight_path}")
    print(f"[EVAL] Saved {summary_path}")
    print(
        f"[EVAL] WorldPop vs BPS 2025: {pop_summary['worldpop_total']:.0f} vs "
        f"{pop_summary['bps_total_2025']} ({pop_summary['worldpop_rel_error_pct']:+.2f}%)"
    )
    print(
        f"[EVAL] Rent Spearman (all annual, n={rent_all['n_samples']}): "
        f"rho={rent_all['spearman_rho']}, p={rent_all['p_value']}"
    )


if __name__ == "__main__":
    main()
