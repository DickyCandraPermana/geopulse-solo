"""Fetch & cache CARTO Data Observatory public enrichment for Kota Surakarta.

Sources (Public Data in CARTO Data Observatory via `carto sql query carto_dw`):
1. WorldPop Population Age and Sex Structures - Indonesia (Grid 100m, R2025AV1, year 2025)
2. Colorado School of Mines VIIRS Nighttime Lights - Global (H3 Res-8, yearly 2025)

Outputs cached Parquet files in `data/raw/`:
- data/raw/carto_do_worldpop_2025_h9.parquet
- data/raw/carto_do_viirs_ntl_2025_h8.parquet
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import h3
import numpy as np
import pandas as pd

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "data" / "raw"

WORLDPOP_OUT = RAW_DIR / "carto_do_worldpop_2025_h9.parquet"
VIIRS_OUT = RAW_DIR / "carto_do_viirs_ntl_2025_h8.parquet"

BUF_BBOX = {"xmin": 110.75, "xmax": 110.89, "ymin": -7.62, "ymax": -7.51}


def _find_carto_bin() -> str:
    for cand in ("carto.cmd", "carto"):
        resolved = shutil.which(cand)
        if resolved:
            return resolved
    raise RuntimeError("CARTO CLI (`carto`) not found on PATH.")


def _run_carto_sql(sql: str) -> list[dict]:
    carto_bin = _find_carto_bin()
    res = subprocess.run(
        [carto_bin, "sql", "query", "carto_dw", "--json"],
        input=sql,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if res.returncode != 0:
        raise RuntimeError(f"CARTO SQL failed (exit {res.returncode}): {res.stderr or res.stdout}")
    payload = json.loads(res.stdout)
    if isinstance(payload, dict) and payload.get("success") is False:
        raise RuntimeError(f"CARTO SQL error: {payload}")
    rows = payload.get("rows", []) if isinstance(payload, dict) else []
    return rows


def fetch_viirs_ntl_2025(force: bool = False) -> pd.DataFrame:
    if VIIRS_OUT.exists() and not force:
        print(f"[CARTO-DO] Loading cached {VIIRS_OUT.name}...")
        return pd.read_parquet(VIIRS_OUT)

    poly_wkt = (
        f"POLYGON(({BUF_BBOX['xmin']} {BUF_BBOX['ymin']}, "
        f"{BUF_BBOX['xmax']} {BUF_BBOX['ymin']}, "
        f"{BUF_BBOX['xmax']} {BUF_BBOX['ymax']}, "
        f"{BUF_BBOX['xmin']} {BUF_BBOX['ymax']}, "
        f"{BUF_BBOX['xmin']} {BUF_BBOX['ymin']}))"
    )
    sql = f"""
    SELECT
      g.geoid AS h3_8,
      CAST(d.average AS FLOAT64) AS viirs_ntl_avg,
      CAST(d.median AS FLOAT64) AS viirs_ntl_median,
      CAST(d.maximum AS FLOAT64) AS viirs_ntl_max
    FROM `carto-do-public-data.carto.geography_glo_h3res8_v1` g
    JOIN `carto-do-public-data.coschoolofmines.demographics_nighttimelights_glo_h3res8_v1_yearly_2025` d
      ON g.geoid = d.geoid
    WHERE ST_INTERSECTS(g.geom, ST_GEOGFROMTEXT('{poly_wkt}'))
    """
    rows = _run_carto_sql(sql)
    df = pd.DataFrame(rows)
    if df.empty:
        raise RuntimeError("No VIIRS Nighttime Lights rows returned for Surakarta bbox.")
    for col in ("viirs_ntl_avg", "viirs_ntl_median", "viirs_ntl_max"):
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0.0).astype(float)
    df = df.drop_duplicates(subset=["h3_8"]).reset_index(drop=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    df.to_parquet(VIIRS_OUT, index=False)
    print(f"[CARTO-DO] Saved {len(df):,} VIIRS H3-8 rows -> {VIIRS_OUT}")
    return df


def fetch_worldpop_2025_h9(force: bool = False) -> pd.DataFrame:
    if WORLDPOP_OUT.exists() and not force:
        print(f"[CARTO-DO] Loading cached {WORLDPOP_OUT.name}...")
        return pd.read_parquet(WORLDPOP_OUT)

    strips = [110.75, 110.785, 110.82, 110.855, 110.89]
    all_rows: list[dict] = []
    for idx in range(len(strips) - 1):
        x0, x1 = strips[idx], strips[idx + 1]
        poly_wkt = (
            f"POLYGON(({x0} {BUF_BBOX['ymin']}, "
            f"{x1} {BUF_BBOX['ymin']}, "
            f"{x1} {BUF_BBOX['ymax']}, "
            f"{x0} {BUF_BBOX['ymax']}, "
            f"{x0} {BUF_BBOX['ymin']}))"
        )
        sql = f"""
        SELECT
          d.geoid,
          ST_Y(ST_CENTROID(g.geom)) AS lat,
          ST_X(ST_CENTROID(g.geom)) AS lon,
          CAST(COALESCE(d.population, 0) AS FLOAT64) AS population,
          CAST(
            COALESCE(d.population_f_15, 0) + COALESCE(d.population_f_20, 0) +
            COALESCE(d.population_f_25, 0) + COALESCE(d.population_f_30, 0) +
            COALESCE(d.population_m_15, 0) + COALESCE(d.population_m_20, 0) +
            COALESCE(d.population_m_25, 0) + COALESCE(d.population_m_30, 0)
          AS FLOAT64) AS youth_15_34,
          CAST(
            COALESCE(d.population_f_35, 0) + COALESCE(d.population_f_40, 0) +
            COALESCE(d.population_f_45, 0) + COALESCE(d.population_f_50, 0) +
            COALESCE(d.population_f_55, 0) +
            COALESCE(d.population_m_35, 0) + COALESCE(d.population_m_40, 0) +
            COALESCE(d.population_m_45, 0) + COALESCE(d.population_m_50, 0) +
            COALESCE(d.population_m_55, 0)
          AS FLOAT64) AS adult_35_59,
          CAST(
            COALESCE(d.population_f_60, 0) + COALESCE(d.population_f_65, 0) +
            COALESCE(d.population_f_70, 0) + COALESCE(d.population_f_75, 0) +
            COALESCE(d.population_f_80, 0) + COALESCE(d.population_f_85, 0) +
            COALESCE(d.population_f_90, 0) +
            COALESCE(d.population_m_60, 0) + COALESCE(d.population_m_65, 0) +
            COALESCE(d.population_m_70, 0) + COALESCE(d.population_m_75, 0) +
            COALESCE(d.population_m_80, 0) + COALESCE(d.population_m_85, 0) +
            COALESCE(d.population_m_90, 0)
          AS FLOAT64) AS senior_60p
        FROM `carto-do-public-data.worldpop.geography_idn_grid100m_R2025AV1` g
        JOIN `carto-do-public-data.worldpop.demographics_populationbyagesex_idn_grid100m_R2025AV1_year_R2025AV1` d
          ON g.geoid = d.geoid
        WHERE d.year_estimate = 2025
          AND ST_INTERSECTS(g.geom, ST_GEOGFROMTEXT('{poly_wkt}'))
        """
        strip_rows = _run_carto_sql(sql)
        print(f"[CARTO-DO] WorldPop strip {idx + 1}/4 ({x0:.3f}..{x1:.3f}): {len(strip_rows):,} rows")
        all_rows.extend(strip_rows)

    wp_raw = pd.DataFrame(all_rows).drop_duplicates(subset=["geoid"]).reset_index(drop=True)
    if len(wp_raw) < 20_000:
        raise RuntimeError(f"Expected >= 20,000 unique WorldPop 100m rows in Surakarta bbox, got {len(wp_raw):,}.")

    for col in ("lat", "lon", "population", "youth_15_34", "adult_35_59", "senior_60p"):
        wp_raw[col] = pd.to_numeric(wp_raw[col], errors="coerce").fillna(0.0).astype(float)

    wp_raw["h3_id"] = [h3.latlng_to_cell(lat, lon, 9) for lat, lon in zip(wp_raw["lat"], wp_raw["lon"])]
    wp_h9 = (
        wp_raw.groupby("h3_id", as_index=False)[["population", "youth_15_34", "adult_35_59", "senior_60p"]]
        .sum()
        .rename(
            columns={
                "population": "wp_pop_2025",
                "youth_15_34": "wp_youth_15_34",
                "adult_35_59": "wp_adult_35_59",
                "senior_60p": "wp_senior_60p",
            }
        )
    )
    wp_h9["wp_youth_share"] = wp_h9["wp_youth_15_34"] / np.maximum(wp_h9["wp_pop_2025"], 1.0)

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    wp_h9.to_parquet(WORLDPOP_OUT, index=False)
    print(
        f"[CARTO-DO] Saved {len(wp_h9):,} WorldPop 2025 H3-9 cells "
        f"(from {len(wp_raw):,} 100m cells) -> {WORLDPOP_OUT}"
    )
    return wp_h9


def main() -> None:
    fetch_viirs_ntl_2025()
    fetch_worldpop_2025_h9()


if __name__ == "__main__":
    main()
