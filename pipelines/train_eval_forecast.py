"""Leak-free spatio-temporal panel forecast and walk-forward validation gate.

Consumes `cell_snapshots` (and optional static `h3_cells` covariates) from DuckDB,
engineers strictly causal temporal + Ring-1/Ring-2 spatial lag features at `<= t`,
evaluates expanding-window walk-forward CV against naive persistence, trains
quantile `HistGradientBoostingRegressor` models (P10/P50/P90) on growth deltas
when validated, projects Huff post-entry market share in `[0, 100]`, and
atomically persists results to `cell_forecasts`.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
from typing import Any

import duckdb
import h3
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

_ROOT_DIR = Path(__file__).resolve().parent.parent
if str(_ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(_ROOT_DIR))

from pipelines.build_duckdb_store import CATEGORIES, DB_PATH  # noqa: E402

MODEL_NAME = "HistGBR-Panel-Quantile"
QUANTILES = (0.1, 0.5, 0.9)
HORIZON_STEPS_TO_MONTHS: dict[int, int] = {1: 3, 2: 6, 4: 12}

STATIC_EXOG_FEATURES: list[str] = [
    "rdtr_comm_share",
    "rdtr_res_share",
    "perwali_nsr_jt",
    "major_roads",
    "residential_roads",
    "restricted_road_ratio",
    "dist_campus_km",
    "est_population",
    "bst_stops_500m",
]

FEATURE_COLS: list[str] = [
    "target_count_t",
    "target_count_lag1",
    "has_lag1",
    "target_delta_1",
    "comp_1km_t",
    "non_target_pois_t",
    "kos_dorm_count_t",
    "demand_pull_2km_t",
    "viirs_ntl_t",
    "spatial_lag1_target_count_t",
    "spatial_lag1_non_target_pois_t",
    "spatial_lag2_target_count_t",
    "spatial_lag2_non_target_pois_t",
    *STATIC_EXOG_FEATURES,
]


@dataclass(frozen=True)
class ForecastValidationResult:
    """Walk-forward cross-validation outcome and anti-fake validation gate."""

    is_validated: bool
    reason: str
    n_periods: int
    model_smape: float
    naive_smape: float
    directional_accuracy: float
    mae: float
    model_name: str = MODEL_NAME


def _finite_nonneg(value: float) -> float:
    if value is None:
        return 0.0
    val = float(value)
    if not math.isfinite(val):
        return 0.0
    return max(0.0, val)


def enforce_quantile_bounds(p10: float, p50: float, p90: float) -> tuple[float, float, float]:
    """Clamp forecasts to >= 0.0 and rearrange quantiles so 0.0 <= p10 <= p50 <= p90."""
    vals = sorted(_finite_nonneg(v) for v in (p10, p50, p90))
    return vals[0], vals[1], vals[2]


def project_post_entry_market_share(
    base_share_pct: float,
    comp_count_1km_t: float,
    target_count_t: float,
    pred_target_count: float,
) -> float:
    """Project post-entry Huff market share (%) bounded strictly in [0.0, 100.0].

    Higher predicted competitor counts monotonically reduce projected market share.
    """
    raw_base = 0.0 if base_share_pct is None or not math.isfinite(float(base_share_pct)) else float(base_share_pct)
    base_share = min(100.0, max(0.0, raw_base))
    if base_share <= 0.0:
        return 0.0

    t_curr = _finite_nonneg(target_count_t)
    comp_1km = _finite_nonneg(comp_count_1km_t)
    pred = _finite_nonneg(pred_target_count)

    s0 = base_share / 100.0
    r0 = (1.0 - s0) / s0

    if r0 == 0.0:
        r_pred = max(0.0, pred - t_curr)
    else:
        base_supply = comp_1km + t_curr
        if base_supply > 0.0:
            pred_supply = comp_1km + pred
            r_pred = r0 * (pred_supply / base_supply)
        else:
            r_pred = max(0.0, r0 + (pred - t_curr))

    projected = 100.0 / (1.0 + r_pred)
    return round(min(100.0, max(0.0, projected)), 2)


def _assign_period_index(df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    out = df.copy()
    cols = set(out.columns)

    if "snapshot_date" in cols and "snapshot_id" in cols:
        sdate_series = out["snapshot_date"].where(out["snapshot_date"].notna(), out["snapshot_id"]).astype(str)
        sid_series = out["snapshot_id"].astype(str)
        pairs = (
            pd.DataFrame({"sdate": sdate_series, "sid": sid_series})
            .drop_duplicates(subset=["sdate", "sid"])
            .sort_values(["sdate", "sid"])
            .reset_index(drop=True)
        )
        key_map = {
            (sd, sid): idx
            for idx, (sd, sid) in enumerate(zip(pairs["sdate"], pairs["sid"], strict=False))
        }
        out["period_idx"] = [
            key_map[(sd, sid)]
            for sd, sid in zip(sdate_series, sid_series, strict=False)
        ]
        n_periods = len(pairs)
    elif "snapshot_date" in cols:
        ordered = sorted(out["snapshot_date"].astype(str).unique())
        key_map = {k: idx for idx, k in enumerate(ordered)}
        out["period_idx"] = out["snapshot_date"].astype(str).map(key_map).astype(int)
        n_periods = len(ordered)
    elif "snapshot_id" in cols:
        ordered = sorted(out["snapshot_id"].astype(str).unique())
        key_map = {k: idx for idx, k in enumerate(ordered)}
        out["period_idx"] = out["snapshot_id"].astype(str).map(key_map).astype(int)
        n_periods = len(ordered)
    elif "period_idx" in cols:
        ordered = sorted(pd.to_numeric(out["period_idx"], errors="raise").astype(int).unique())
        key_map = {k: idx for idx, k in enumerate(ordered)}
        out["period_idx"] = pd.to_numeric(out["period_idx"], errors="raise").astype(int).map(key_map).astype(int)
        n_periods = len(ordered)
    else:
        raise ValueError("snapshots_df must contain snapshot_date, snapshot_id, or period_idx.")

    return out, n_periods


def _build_h3_neighbor_maps(h3_ids: list[str]) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    valid_set = set(h3_ids)
    ring1_map: dict[str, list[str]] = {}
    ring2_map: dict[str, list[str]] = {}
    for hid in valid_set:
        try:
            d1 = set(h3.grid_disk(hid, 1))
            d2 = set(h3.grid_disk(hid, 2))
            ring1_map[hid] = [n for n in d1 if n != hid and n in valid_set]
            ring2_map[hid] = [n for n in (d2 - d1) if n in valid_set]
        except Exception:  # noqa: BLE001
            ring1_map[hid] = []
            ring2_map[hid] = []
    return ring1_map, ring2_map


def _mean_for_neighbors(neighbors: list[str], lookup: dict[str, float]) -> float:
    vals = [lookup[n] for n in neighbors if n in lookup]
    return float(sum(vals) / len(vals)) if vals else 0.0


def _assemble_panel_rows(
    snapshots_df: pd.DataFrame,
    horizon_steps: int,
    *,
    require_target: bool,
) -> pd.DataFrame:
    if horizon_steps < 1:
        raise ValueError(f"horizon_steps must be >= 1, got {horizon_steps}.")

    base_cols = [
        "h3_id",
        "snapshot_id",
        "snapshot_date",
        "category",
        "period_idx",
        "feature_cutoff_idx",
        "target_period_idx",
        "horizon_steps",
        "post_entry_market_share",
        *FEATURE_COLS,
    ]
    if require_target:
        base_cols.extend(["target_count_future", "target_delta_future"])

    if snapshots_df is None or len(snapshots_df) == 0:
        return pd.DataFrame(columns=base_cols)

    df, _ = _assign_period_index(snapshots_df)
    df["h3_id"] = df["h3_id"].astype(str)
    if "snapshot_id" not in df.columns:
        df["snapshot_id"] = df["period_idx"].map(lambda t: f"p{int(t)}")
    else:
        df["snapshot_id"] = df["snapshot_id"].astype(str)

    if "snapshot_date" not in df.columns:
        df["snapshot_date"] = df["snapshot_id"]
    else:
        df["snapshot_date"] = df["snapshot_date"].astype(str)

    if "category" not in df.columns:
        df["category"] = "_default"
    else:
        df["category"] = df["category"].astype(str)

    if "viirs_ntl" not in df.columns and "viirs_ntl_2025" in df.columns:
        df["viirs_ntl"] = df["viirs_ntl_2025"]

    numeric_defaults = [
        "target_count",
        "comp_count_1km_lto",
        "non_target_pois",
        "kos_dorm_count",
        "demand_pull_2km",
        "viirs_ntl",
        "post_entry_market_share",
        *STATIC_EXOG_FEATURES,
    ]
    for col in numeric_defaults:
        if col not in df.columns:
            df[col] = 0.0
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0.0).astype(float)

    df = df.sort_values(["category", "period_idx", "h3_id"]).reset_index(drop=True)

    ring1_map, ring2_map = _build_h3_neighbor_maps(df["h3_id"].unique().tolist())

    cell_state: dict[tuple[str, int, str], dict[str, Any]] = {}
    period_target_vals: dict[tuple[str, int], dict[str, float]] = {}
    period_nontarget_vals: dict[tuple[str, int], dict[str, float]] = {}
    max_t_per_cat: dict[str, int] = {}

    for row in df.to_dict(orient="records"):
        cat = str(row["category"])
        t = int(row["period_idx"])
        hid = str(row["h3_id"])
        cell_state[(cat, t, hid)] = row
        period_target_vals.setdefault((cat, t), {})[hid] = float(row["target_count"])
        period_nontarget_vals.setdefault((cat, t), {})[hid] = float(row["non_target_pois"])
        if cat not in max_t_per_cat or t > max_t_per_cat[cat]:
            max_t_per_cat[cat] = t

    records: list[dict[str, Any]] = []
    for (cat, t, hid), row in cell_state.items():
        if require_target:
            future_row = cell_state.get((cat, t + horizon_steps, hid))
            if future_row is None:
                continue
            target_future = float(future_row["target_count"])
        else:
            if t != max_t_per_cat[cat]:
                continue
            target_future = math.nan

        target_t = float(row["target_count"])
        prev_row = cell_state.get((cat, t - 1, hid)) if t > 0 else None
        if prev_row is not None:
            target_lag1 = float(prev_row["target_count"])
            has_lag1 = 1.0
        else:
            target_lag1 = target_t
            has_lag1 = 0.0

        t_targets = period_target_vals[(cat, t)]
        t_nontargets = period_nontarget_vals[(cat, t)]
        r1 = ring1_map.get(hid, [])
        r2 = ring2_map.get(hid, [])

        rec: dict[str, Any] = {
            "h3_id": hid,
            "snapshot_id": str(row["snapshot_id"]),
            "snapshot_date": str(row["snapshot_date"]),
            "category": cat,
            "period_idx": t,
            "feature_cutoff_idx": t,
            "target_period_idx": t + horizon_steps,
            "horizon_steps": horizon_steps,
            "post_entry_market_share": float(row["post_entry_market_share"]),
            "target_count_t": target_t,
            "target_count_lag1": target_lag1,
            "has_lag1": has_lag1,
            "target_delta_1": target_t - target_lag1,
            "comp_1km_t": float(row["comp_count_1km_lto"]),
            "non_target_pois_t": float(row["non_target_pois"]),
            "kos_dorm_count_t": float(row["kos_dorm_count"]),
            "demand_pull_2km_t": float(row["demand_pull_2km"]),
            "viirs_ntl_t": float(row["viirs_ntl"]),
            "spatial_lag1_target_count_t": _mean_for_neighbors(r1, t_targets),
            "spatial_lag1_non_target_pois_t": _mean_for_neighbors(r1, t_nontargets),
            "spatial_lag2_target_count_t": _mean_for_neighbors(r2, t_targets),
            "spatial_lag2_non_target_pois_t": _mean_for_neighbors(r2, t_nontargets),
        }
        for col in STATIC_EXOG_FEATURES:
            rec[col] = float(row[col])
        if require_target:
            rec["target_count_future"] = target_future
            rec["target_delta_future"] = target_future - target_t

        records.append(rec)

    if not records:
        return pd.DataFrame(columns=base_cols)

    out = pd.DataFrame(records, columns=base_cols)
    assert (out["feature_cutoff_idx"] < out["target_period_idx"]).all()
    return out.sort_values(["category", "feature_cutoff_idx", "h3_id"]).reset_index(drop=True)


def build_panel_features(snapshots_df: pd.DataFrame, horizon_steps: int = 1) -> pd.DataFrame:
    """Build strictly leak-free spatio-temporal panel features for horizon `t + horizon_steps`."""
    return _assemble_panel_rows(snapshots_df, horizon_steps=horizon_steps, require_target=True)


def _build_latest_inference_features(snapshots_df: pd.DataFrame, horizon_steps: int = 1) -> pd.DataFrame:
    return _assemble_panel_rows(snapshots_df, horizon_steps=horizon_steps, require_target=False)


def _compute_smape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    y_t = np.asarray(y_true, dtype=float)
    y_p = np.asarray(y_pred, dtype=float)
    if len(y_t) == 0:
        return 0.0
    both_zero = (y_t == 0.0) & (y_p == 0.0)
    denom = np.abs(y_t) + np.abs(y_p) + 1e-6
    vals = np.where(both_zero, 0.0, 200.0 * np.abs(y_t - y_p) / denom)
    return float(np.mean(vals))


def _compute_directional_accuracy(y_curr: np.ndarray, y_future: np.ndarray, y_pred: np.ndarray) -> float:
    if len(y_curr) == 0:
        return 0.0
    actual_delta = np.asarray(y_future, dtype=float) - np.asarray(y_curr, dtype=float)
    pred_delta = np.asarray(y_pred, dtype=float) - np.asarray(y_curr, dtype=float)
    actual_sign = np.where(np.abs(actual_delta) < 1e-9, 0, np.sign(actual_delta))
    pred_sign = np.where(np.abs(pred_delta) < 1e-9, 0, np.sign(pred_delta))
    return float(np.mean(actual_sign == pred_sign))


def _fit_quantile_regressor(quantile: float, X: pd.DataFrame, y: np.ndarray) -> HistGradientBoostingRegressor:
    model = HistGradientBoostingRegressor(
        loss="quantile",
        quantile=quantile,
        max_iter=120,
        max_depth=4,
        min_samples_leaf=5,
        random_state=42,
    )
    model.fit(X, y)
    return model


def _select_homogeneous_cohort(df: pd.DataFrame, min_periods: int) -> pd.DataFrame:
    """Select one homogeneous `source_completeness` cohort so partial and full snapshots never mix."""
    if df is None or len(df) == 0 or "source_completeness" not in df.columns:
        return df

    completeness = (
        df["source_completeness"]
        .fillna("full")
        .astype(str)
        .str.strip()
        .replace("", "full")
    )
    df_full = df[completeness == "full"].copy()
    df_partial = df[completeness == "osm_only_partial"].copy()

    if len(df_full) > 0:
        _, n_full = _assign_period_index(df_full)
        if n_full >= min_periods:
            return df_full

    if len(df_partial) > 0:
        return df_partial

    if len(df_full) > 0:
        return df_full

    best_group = df
    best_periods = -1
    for tag in sorted(completeness.unique()):
        sub = df[completeness == tag].copy()
        _, n_sub = _assign_period_index(sub)
        if n_sub > best_periods:
            best_periods = n_sub
            best_group = sub
    return best_group


def evaluate_walk_forward(
    snapshots_df: pd.DataFrame,
    min_periods: int = 6,
    max_smape: float = 20.0,
    horizon_steps: int = 1,
    *,
    n_periods: int | None = None,
) -> ForecastValidationResult:
    """Run expanding-window walk-forward CV and enforce anti-fake validation thresholds."""
    if snapshots_df is None:
        return ForecastValidationResult(
            is_validated=False,
            reason=f"Data historis belum cukup untuk proyeksi tervalidasi (Tersedia 0 dari minimal {min_periods} periode).",
            n_periods=0,
            model_smape=0.0,
            naive_smape=0.0,
            directional_accuracy=0.0,
            mae=0.0,
        )

    is_precomputed_panel = {"feature_cutoff_idx", "target_period_idx", "target_count_future"}.issubset(
        snapshots_df.columns
    )
    if is_precomputed_panel:
        panel_df = snapshots_df.copy()
        if "horizon_steps" in panel_df.columns and len(panel_df) > 0:
            horizon_steps = int(panel_df["horizon_steps"].iloc[0])
        if n_periods is not None:
            resolved_periods = int(n_periods)
        elif len(panel_df) > 0:
            resolved_periods = int(panel_df["target_period_idx"].max()) + 1
        else:
            resolved_periods = 0
    else:
        if len(snapshots_df) == 0:
            resolved_periods = 0 if n_periods is None else int(n_periods)
            return ForecastValidationResult(
                is_validated=False,
                reason=(
                    f"Data historis belum cukup untuk proyeksi tervalidasi "
                    f"(Tersedia {resolved_periods} dari minimal {min_periods} periode)."
                ),
                n_periods=resolved_periods,
                model_smape=0.0,
                naive_smape=0.0,
                directional_accuracy=0.0,
                mae=0.0,
            )
        cohort_df = _select_homogeneous_cohort(snapshots_df, min_periods=min_periods)
        _, resolved_periods = _assign_period_index(cohort_df)
        if n_periods is not None:
            resolved_periods = int(n_periods)
        if resolved_periods < min_periods:
            return ForecastValidationResult(
                is_validated=False,
                reason=(
                    f"Data historis belum cukup untuk proyeksi tervalidasi "
                    f"(Tersedia {resolved_periods} dari minimal {min_periods} periode)."
                ),
                n_periods=resolved_periods,
                model_smape=0.0,
                naive_smape=0.0,
                directional_accuracy=0.0,
                mae=0.0,
            )
        panel_df = build_panel_features(cohort_df, horizon_steps=horizon_steps)

    n_periods_val = resolved_periods
    if n_periods_val < min_periods:
        return ForecastValidationResult(
            is_validated=False,
            reason=(
                f"Data historis belum cukup untuk proyeksi tervalidasi "
                f"(Tersedia {n_periods_val} dari minimal {min_periods} periode)."
            ),
            n_periods=n_periods_val,
            model_smape=0.0,
            naive_smape=0.0,
            directional_accuracy=0.0,
            mae=0.0,
        )

    y_true_all: list[np.ndarray] = []
    y_hat_all: list[np.ndarray] = []
    y_naive_all: list[np.ndarray] = []

    start_cutoff = max(2, horizon_steps)
    end_cutoff = n_periods_val - 1 - horizon_steps
    for cutoff in range(start_cutoff, end_cutoff + 1):
        train_df = panel_df[panel_df["target_period_idx"] <= cutoff]
        eval_df = panel_df[panel_df["feature_cutoff_idx"] == cutoff]
        if len(train_df) == 0 or len(eval_df) == 0:
            continue

        assert (train_df["target_period_idx"] <= cutoff).all()
        assert (train_df["feature_cutoff_idx"] < train_df["target_period_idx"]).all()

        model = _fit_quantile_regressor(
            0.5,
            train_df[FEATURE_COLS],
            train_df["target_delta_future"].to_numpy(dtype=float),
        )
        pred_delta = model.predict(eval_df[FEATURE_COLS])
        y_curr = eval_df["target_count_t"].to_numpy(dtype=float)
        y_hat = np.maximum(0.0, y_curr + pred_delta)
        y_true = eval_df["target_count_future"].to_numpy(dtype=float)

        y_true_all.append(y_true)
        y_hat_all.append(y_hat)
        y_naive_all.append(y_curr)

    if not y_true_all:
        horizon_months = HORIZON_STEPS_TO_MONTHS.get(horizon_steps, horizon_steps * 3)
        return ForecastValidationResult(
            is_validated=False,
            reason=(
                f"Data historis belum cukup untuk uji akurasi proyeksi {horizon_months} bulan "
                f"(Tersedia {n_periods_val} periode)."
            ),
            n_periods=n_periods_val,
            model_smape=0.0,
            naive_smape=0.0,
            directional_accuracy=0.0,
            mae=0.0,
        )

    y_true_vec = np.concatenate(y_true_all)
    y_hat_vec = np.concatenate(y_hat_all)
    y_naive_vec = np.concatenate(y_naive_all)

    model_smape = round(_compute_smape(y_true_vec, y_hat_vec), 4)
    naive_smape = round(_compute_smape(y_true_vec, y_naive_vec), 4)
    mae = round(float(np.mean(np.abs(y_true_vec - y_hat_vec))), 4)
    directional_accuracy = round(_compute_directional_accuracy(y_naive_vec, y_true_vec, y_hat_vec), 4)

    is_validated = bool(
        n_periods_val >= min_periods
        and model_smape <= max_smape
        and model_smape < naive_smape
    )
    if is_validated:
        reason = (
            f"Uji akurasi historis tervalidasi (SMAPE {model_smape:.1f}% vs patokan tetap "
            f"{naive_smape:.1f}%, {n_periods_val} periode)."
        )
    else:
        reason = (
            f"Akurasi uji historis belum memenuhi ambang validasi "
            f"(SMAPE {model_smape:.1f}% vs patokan tetap {naive_smape:.1f}%)."
        )

    return ForecastValidationResult(
        is_validated=is_validated,
        reason=reason,
        n_periods=n_periods_val,
        model_smape=model_smape,
        naive_smape=naive_smape,
        directional_accuracy=directional_accuracy,
        mae=mae,
        model_name=MODEL_NAME,
    )


def _load_snapshots_with_covariates(con: duckdb.DuckDBPyConnection) -> pd.DataFrame:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "cell_snapshots" not in tables:
        return pd.DataFrame()

    has_snapshots = "snapshots" in tables
    has_h3_cells = "h3_cells" in tables

    select_parts = ["cs.*"]
    joins: list[str] = []

    if has_snapshots:
        snap_cols = {r[0] for r in con.execute("DESCRIBE snapshots").fetchall()}
        select_parts.append("COALESCE(s.snapshot_date, cs.snapshot_id) AS snapshot_date")
        if "source_completeness" in snap_cols:
            select_parts.append(
                "COALESCE(NULLIF(TRIM(s.source_completeness), ''), 'full') AS source_completeness"
            )
        else:
            select_parts.append("'full' AS source_completeness")
        joins.append("LEFT JOIN snapshots s ON s.snapshot_id = cs.snapshot_id")
    else:
        select_parts.append("cs.snapshot_id AS snapshot_date")
        select_parts.append("'full' AS source_completeness")

    if has_h3_cells:
        h3_cols = {r[0] for r in con.execute("DESCRIBE h3_cells").fetchall()}
        cs_cols = {r[0] for r in con.execute("DESCRIBE cell_snapshots").fetchall()}
        for col in STATIC_EXOG_FEATURES:
            if col in h3_cols and col not in cs_cols:
                select_parts.append(f"COALESCE(hc.{col}, 0.0) AS {col}")
        joins.append("INNER JOIN h3_cells hc ON hc.h3_id = cs.h3_id")

    query = f"SELECT {', '.join(select_parts)} FROM cell_snapshots cs {' '.join(joins)}"
    return con.execute(query).df()


def _create_cell_forecasts_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS cell_forecasts (
            forecast_run_id VARCHAR,
            base_snapshot_id VARCHAR,
            h3_id VARCHAR,
            category VARCHAR,
            horizon_months INTEGER,
            metric_name VARCHAR,
            p10_value DOUBLE,
            p50_value DOUBLE,
            p90_value DOUBLE,
            model_name VARCHAR,
            backtest_smape DOUBLE,
            naive_smape DOUBLE,
            directional_accuracy DOUBLE,
            n_periods INTEGER,
            is_validated BOOLEAN,
            reason VARCHAR,
            PRIMARY KEY (h3_id, category, horizon_months, metric_name)
        )
        """
    )


def train_and_write_forecasts(
    db_path: Path = DB_PATH,
    min_periods: int = 6,
    max_smape: float = 20.0,
) -> dict[str, Any]:
    """Evaluate walk-forward backtests, train quantile models if validated, and persist `cell_forecasts`."""
    forecast_run_id = datetime.now(timezone.utc).strftime("fc_%Y%m%dT%H%M%SZ")
    out_cols = [
        "forecast_run_id",
        "base_snapshot_id",
        "h3_id",
        "category",
        "horizon_months",
        "metric_name",
        "p10_value",
        "p50_value",
        "p90_value",
        "model_name",
        "backtest_smape",
        "naive_smape",
        "directional_accuracy",
        "n_periods",
        "is_validated",
        "reason",
    ]

    con = duckdb.connect(str(db_path))
    try:
        all_df = _load_snapshots_with_covariates(con)
        _create_cell_forecasts_table(con)

        if len(all_df) == 0:
            con.execute("BEGIN TRANSACTION")
            try:
                con.execute("DELETE FROM cell_forecasts")
                con.execute("COMMIT")
            except Exception:
                con.execute("ROLLBACK")
                raise
            return {
                "forecast_run_id": forecast_run_id,
                "base_snapshot_id": None,
                "rows_written": 0,
                "validations": [],
            }

        forecast_rows: list[dict[str, Any]] = []
        validation_summaries: list[dict[str, Any]] = []
        latest_base_snapshot_id: str | None = None

        present_cats = [c for c in CATEGORIES if c in set(all_df["category"].astype(str))]
        for category in present_cats:
            df_cat = all_df[all_df["category"].astype(str) == category].copy()
            df_cohort = _select_homogeneous_cohort(df_cat, min_periods=min_periods)
            if len(df_cohort) == 0:
                continue
            _, n_cohort_periods = _assign_period_index(df_cohort)
            latest_df = _build_latest_inference_features(df_cohort, horizon_steps=1)
            if len(latest_df) == 0:
                continue
            base_snapshot_id = str(latest_df.iloc[0]["snapshot_id"])
            latest_base_snapshot_id = base_snapshot_id

            for horizon_steps, horizon_months in HORIZON_STEPS_TO_MONTHS.items():
                panel_df = build_panel_features(df_cohort, horizon_steps=horizon_steps)
                val_res = evaluate_walk_forward(
                    panel_df,
                    min_periods=min_periods,
                    max_smape=max_smape,
                    horizon_steps=horizon_steps,
                    n_periods=n_cohort_periods,
                )
                validation_summaries.append(
                    {
                        "category": category,
                        "horizon_months": horizon_months,
                        "is_validated": val_res.is_validated,
                        "n_periods": val_res.n_periods,
                        "backtest_smape": val_res.model_smape,
                        "naive_smape": val_res.naive_smape,
                        "directional_accuracy": val_res.directional_accuracy,
                        "mae": val_res.mae,
                        "reason": val_res.reason,
                    }
                )

                if val_res.is_validated:
                    X_train = panel_df[FEATURE_COLS]
                    y_train = panel_df["target_delta_future"].to_numpy(dtype=float)
                    X_latest = latest_df[FEATURE_COLS]
                    preds_delta = {
                        q: _fit_quantile_regressor(q, X_train, y_train).predict(X_latest)
                        for q in QUANTILES
                    }

                    for idx, row in enumerate(latest_df.itertuples(index=False)):
                        y_t = float(row.target_count_t)
                        p10_cnt, p50_cnt, p90_cnt = enforce_quantile_bounds(
                            y_t + float(preds_delta[0.1][idx]),
                            y_t + float(preds_delta[0.5][idx]),
                            y_t + float(preds_delta[0.9][idx]),
                        )
                        common_meta = {
                            "forecast_run_id": forecast_run_id,
                            "base_snapshot_id": base_snapshot_id,
                            "h3_id": str(row.h3_id),
                            "category": category,
                            "horizon_months": horizon_months,
                            "model_name": val_res.model_name,
                            "backtest_smape": val_res.model_smape,
                            "naive_smape": val_res.naive_smape,
                            "directional_accuracy": val_res.directional_accuracy,
                            "n_periods": val_res.n_periods,
                            "is_validated": True,
                            "reason": val_res.reason,
                        }
                        forecast_rows.append(
                            {
                                **common_meta,
                                "metric_name": "target_count",
                                "p10_value": round(p10_cnt, 4),
                                "p50_value": round(p50_cnt, 4),
                                "p90_value": round(p90_cnt, 4),
                            }
                        )

                        base_share = float(row.post_entry_market_share)
                        comp_1km = float(row.comp_1km_t)
                        s_p10, s_p50, s_p90 = enforce_quantile_bounds(
                            project_post_entry_market_share(base_share, comp_1km, y_t, p90_cnt),
                            project_post_entry_market_share(base_share, comp_1km, y_t, p50_cnt),
                            project_post_entry_market_share(base_share, comp_1km, y_t, p10_cnt),
                        )
                        forecast_rows.append(
                            {
                                **common_meta,
                                "metric_name": "post_entry_market_share",
                                "p10_value": min(100.0, s_p10),
                                "p50_value": min(100.0, s_p50),
                                "p90_value": min(100.0, s_p90),
                            }
                        )
                else:
                    for row in latest_df.itertuples(index=False):
                        common_meta = {
                            "forecast_run_id": forecast_run_id,
                            "base_snapshot_id": base_snapshot_id,
                            "h3_id": str(row.h3_id),
                            "category": category,
                            "horizon_months": horizon_months,
                            "p10_value": None,
                            "p50_value": None,
                            "p90_value": None,
                            "model_name": val_res.model_name,
                            "backtest_smape": val_res.model_smape,
                            "naive_smape": val_res.naive_smape,
                            "directional_accuracy": val_res.directional_accuracy,
                            "n_periods": val_res.n_periods,
                            "is_validated": False,
                            "reason": val_res.reason,
                        }
                        for metric_name in ("target_count", "post_entry_market_share"):
                            forecast_rows.append({**common_meta, "metric_name": metric_name})

        out_df = pd.DataFrame(forecast_rows, columns=out_cols)
        con.execute("BEGIN TRANSACTION")
        try:
            con.execute("DELETE FROM cell_forecasts")
            if len(out_df) > 0:
                con.register("_cell_forecasts_df", out_df)
                try:
                    con.execute(
                        """
                        INSERT INTO cell_forecasts (
                            forecast_run_id, base_snapshot_id, h3_id, category, horizon_months,
                            metric_name, p10_value, p50_value, p90_value, model_name,
                            backtest_smape, naive_smape, directional_accuracy, n_periods,
                            is_validated, reason
                        )
                        SELECT
                            forecast_run_id, base_snapshot_id, h3_id, category, horizon_months,
                            metric_name, p10_value, p50_value, p90_value, model_name,
                            backtest_smape, naive_smape, directional_accuracy, n_periods,
                            is_validated, reason
                        FROM _cell_forecasts_df
                        """
                    )
                finally:
                    con.unregister("_cell_forecasts_df")
            con.execute("COMMIT")
        except Exception:
            try:
                con.execute("ROLLBACK")
            except Exception:
                pass
            raise

        return {
            "forecast_run_id": forecast_run_id,
            "base_snapshot_id": latest_base_snapshot_id,
            "rows_written": int(len(out_df)),
            "validations": validation_summaries,
        }
    finally:
        con.close()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Train and validate leak-free spatio-temporal forecasts into cell_forecasts."
    )
    parser.add_argument("--db-path", type=Path, default=DB_PATH, help="Target DuckDB path.")
    parser.add_argument("--min-periods", type=int, default=6, help="Minimum historical snapshot periods required.")
    parser.add_argument("--max-smape", type=float, default=20.0, help="Maximum validated backtest SMAPE (%%).")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    summary = train_and_write_forecasts(
        db_path=args.db_path,
        min_periods=args.min_periods,
        max_smape=args.max_smape,
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
