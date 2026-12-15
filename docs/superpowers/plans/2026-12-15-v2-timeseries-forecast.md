# LokaPas v2 Subsystem 3: Historical Backfill & Validated Time-Series Forecast Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mengaudit dan menarik data historis nyata Kota Surakarta (`spike` + backfill pipeline), melatih model peramalan spasio-temporal 3-12 bulan (`target_count` & `post_entry_market_share` P10/P50/P90) dengan gerbang validasi *walk-forward backtest*, serta menyajikannya secara jujur lewat API dan tab **Proyeksi 3-12 Bulan** di UI.

**Architecture:** Tahap 1 melakukan spike/backfill arsip publik nyata (OSM Overpass `[date:"..."]`, rilis historis Overture/Foursquare, seri VIIRS NTL / WorldPop) ke tabel `cell_snapshots` DuckDB. Tahap 2 melatih model **Global Spatio-Temporal Panel (LightGBM/HistGBR Quantile P10/P50/P90 + Spatial Lag Ring-1/Ring-2)** dengan *strict temporal + spatial leakage guard* dan membandingkannya terhadap baseline *naive persistence*. Jika histori belum memenuhi `T >= 6` periode atau gagal mengalahkan ambang `SMAPE <= 20%`, model menandai `is_validated=False` dan UI hanya menampilkan tren historis terukur tanpa angka prediksi fiktif.

**Tech Stack:** Python 3.13, DuckDB, scikit-learn (`HistGradientBoostingRegressor` quantile loss) / LightGBM, `httpx`, FastAPI, React 18, TypeScript, `pytest`, `vitest`.

**Spec:** `docs/prd/lokapas-continuous-use-v2.md` (FR-9, FR-10; US-C1; OQ-1, OQ-4; G-4; Risk #1).

## Global Constraints

- Wilayah terkunci pada **469 sel resmi Kota Surakarta** dan 3 kategori (`coffee_shop`, `laundry`, `minimarket`).
- **Anti-Fake Forecast Policy (`FR-10`, `OQ-4`):** Forecast hanya ditampilkan bila `n_periods >= 6`, `backtest_smape <= 20.0`, dan model mengalahkan *naive persistence baseline* pada walk-forward validation. Jika tidak terpenuhi, endpoint mengembalikan `forecast_available: false` dan UI dilarang menampilkan kurva prediksi.
- **Zero Temporal/Spatial Leakage:** Fitur lag (`t-1`, `t-2`) dan *spatial lag* (`Ring-1`, `Ring-2`) pada saat memprediksi `t + h` hanya boleh menggunakan informasi yang tersedia pada `<= t`.
- Tidak memprediksi nominal omzet rupiah secara langsung (`Section 10 Non-Goals`); output hanya memproyeksikan jumlah kompetitor lokal, sinyal aktivitas kawasan, dan `post_entry_market_share` + interval `P10..P90`.
- Mengikuti bahasa Indonesia pebisnis tanpa em dash atau buzzword AI.

## Review Focus

- **Histori periode kurang dari ambang (`T < 6`) atau validasi kalah dari baseline:** Memanggil `GET /api/v1/forecast/{h3_id}` ketika histori belum cukup atau `SMAPE > 20%` — harus mengembalikan `200 OK` dengan `forecast_available: false`, `reason`, dan array histori yang ada (tidak boleh error 500 atau memaksa prediksi fiktif) (diuji di Task 3 & Task 4).
- **Temporal leakage pada fitur lag saat training/backtest:** Fitur `target_count_t` atau informasi periode masa depan tidak sengaja masuk saat mengevaluasi horizon `h` — harus tertangkap oleh invariant test temporal split (`train_cutoff < eval_target_date`) (diuji di Task 2).
- **Interval kuantila terbalik (`P10 > P50` atau `P50 > P90`):** Model quantile terpisah bisa menghasilkan quantile crossing — harus di-enforce monoton (`p10 <= p50 <= p90`) dan `target_count >= 0` (diuji di Task 2).
- **Rate limit / timeout saat backfill OSM Overpass historis:** Salah satu cermin Overpass gagal atau melempar HTTP 429 pada tanggal historis — harus fallback ke mirror berikutnya + cache per tanggal ke `data/raw/history/` agar bisa dilanjutkan tanpa mengulang dari awal (diuji di Task 1).
- **Proyeksi `post_entry_market_share` keluar rentang `[0, 100]`:** Perhitungan market share masa depan dari prediksi jumlah kompetitor menghasilkan nilai negatif atau > 100% — harus ter-clamp dan konsisten dengan formula Huff (diuji di Task 2).

---

### File Structure

- `pipelines/backfill_historical_snapshots.py` — Audit ketersediaan & backfill snapshot historis kuartalan (`2023..2026`) ke cache `data/raw/history/` dan tabel `cell_snapshots` DuckDB.
- `pipelines/train_eval_forecast.py` — Feature engineering spasio-temporal bebas leakage, walk-forward CV vs naive persistence, quantile training (`P10/P50/P90`), dan penulisan ke tabel `cell_forecasts` DuckDB.
- `backend/services/spatial.py` — Method `get_cell_forecast(h3_id, category)` membaca histori `cell_snapshots` + baris `cell_forecasts`.
- `backend/schemas.py` & `backend/routers/forecast.py` — Endpoint `GET /api/v1/forecast/{h3_id}` dan `ForecastResponse` schema.
- `backend/main.py` — Mount `forecast.router`.
- `frontend/src/lib/forecast.ts` & `frontend/src/components/ForecastPanel.tsx` — Grafik tren historis + pita prediksi `P10..P90` (3, 6, 12 bulan) atau status jujur bila belum tervalidasi.
- `frontend/src/components/InspectorDrawer.tsx` — Integrasi tab **Proyeksi 3-12 Bulan**.

---

### Task 1: Historical Data Availability Spike & Backfill Pipeline

**Files:**
- Create: `pipelines/backfill_historical_snapshots.py`
- Test: `tests/test_historical_backfill.py`

**Interfaces:**
- Consumes: `BUF_BBOX`, `OVERPASS_MIRRORS`, `CATEGORIES`, `write_snapshot_history_tables` (`pipelines.build_duckdb_store`)
- Produces: `fetch_osm_pois_at_date(cutoff_iso, cache_dir, mirrors) -> pd.DataFrame`, `probe_historical_sources(quarters) -> dict[str, bool]`, CLI `python pipelines/backfill_historical_snapshots.py --report-only|--run`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_historical_backfill.py
from pipelines.backfill_historical_snapshots import fetch_osm_pois_at_date

def test_fetch_osm_falls_back_on_429_and_uses_cache(tmp_path, monkeypatch):
    calls = []
    def fake_post(url, data, timeout):
        calls.append(url)
        if "mirror1" in url:
            return FakeResponse(429, {})
        return FakeResponse(200, {"elements": [{"type": "node", "id": 1, "lat": -7.567, "lon": 110.818, "tags": {"amenity": "cafe", "name": "Kopi A"}}]})
    monkeypatch.setattr("httpx.post", fake_post)
    df1 = fetch_osm_pois_at_date("2025-01-01T00:00:00Z", tmp_path, mirrors=["https://mirror1", "https://mirror2"])
    assert len(df1) == 1
    assert len(calls) == 2

    # Second call reads local parquet cache without HTTP
    df2 = fetch_osm_pois_at_date("2025-01-01T00:00:00Z", tmp_path, mirrors=["https://mirror1"])
    assert len(df2) == 1
    assert len(calls) == 2
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_historical_backfill.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `pipelines/backfill_historical_snapshots.py` & execute `--report-only` spike**

Implementasikan fallback mirror + exponential backoff + cache per tanggal (`data/raw/history/osm_{date}.parquet`) untuk query Overpass `[date:"YYYY-MM-DDT00:00:00Z"]`, probe ketersediaan release historis Overture S3 & FSQ & multi-year VIIRS, lalu tulis agregat per kuartal ke `cell_snapshots` (`source_completeness` flag dicatat di metadata `snapshots`). Jalankan `python pipelines/backfill_historical_snapshots.py --report-only` untuk memverifikasi jumlah periode historis nyata (`OQ-1`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_historical_backfill.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill_historical_snapshots.py tests/test_historical_backfill.py
git commit -m "feat(pipeline): add historical snapshot probe and cached backfill script"
```

---

### Task 2: Leak-Free Spatio-Temporal Panel Forecast & Walk-Forward Validation Gate

**Files:**
- Create: `pipelines/train_eval_forecast.py`
- Test: `tests/test_forecast_model.py`

**Interfaces:**
- Consumes: `cell_snapshots` table in DuckDB
- Produces: `build_panel_features(snapshots_df, horizon_steps) -> pd.DataFrame`, `evaluate_walk_forward(panel_df, min_periods=6, max_smape=20.0) -> ForecastValidationResult`, `enforce_quantile_bounds(p10, p50, p90) -> tuple[float, float, float]`, DuckDB table `cell_forecasts`.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_forecast_model.py
import pandas as pd
from pipelines.train_eval_forecast import build_panel_features, evaluate_walk_forward, enforce_quantile_bounds

def test_insufficient_periods_triggers_unvalidated_gate():
    df = make_synthetic_panel(n_cells=20, n_periods=4)  # < 6 periods
    res = evaluate_walk_forward(df, min_periods=6, max_smape=20.0)
    assert res.is_validated is False
    assert "minimal 6 periode" in res.reason.lower()

def test_panel_features_have_no_future_leakage_and_quantiles_monotonic():
    df = make_synthetic_panel(n_cells=30, n_periods=8)
    panel = build_panel_features(df, horizon_steps=1)
    assert (panel["feature_cutoff_idx"] < panel["target_period_idx"]).all()
    p10, p50, p90 = enforce_quantile_bounds(5.2, 4.8, 4.9)
    assert 0.0 <= p10 <= p50 <= p90

def test_validated_model_beats_naive_on_growing_synthetic_series():
    df = make_synthetic_panel(n_cells=40, n_periods=10, trend_slope=0.5)
    res = evaluate_walk_forward(df, min_periods=6, max_smape=20.0)
    assert res.is_validated is True
    assert res.model_smape <= 20.0
    assert res.model_smape < res.naive_smape
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_forecast_model.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `pipelines/train_eval_forecast.py`**

Bangun fitur lag `t`, `t-1`, delta pertumbuhan lokal, *spatial lag Ring-1/Ring-2* pada `t`, dan kovariat statis eksogen (RDTR, kelas jalan, kampus). Gunakan `HistGradientBoostingRegressor(loss="quantile", quantile=q)` untuk `q in (0.1, 0.5, 0.9)` pada target `target_count` di `t + h` (`h in {1, 2, 4}` kuartal = `3, 6, 12` bulan), proyeksikan `post_entry_market_share` berbasis rasio suplai baru, dan hitung SMAPE & Directional Accuracy dengan expanding-window walk-forward CV dibanding *naive persistence*. Simpan hasil + flag `is_validated` ke tabel `cell_forecasts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_forecast_model.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add pipelines/train_eval_forecast.py tests/test_forecast_model.py
git commit -m "feat(ml): add leak-free spatiotemporal panel forecast with walk-forward gate"
```

---

### Task 3: Forecast API Endpoint & Honest Fallback Contract

**Files:**
- Create: `backend/routers/forecast.py`
- Modify: `backend/services/spatial.py`, `backend/schemas.py`, `backend/main.py`
- Test: `tests/test_forecast_api.py`

**Interfaces:**
- Consumes: `SpatialService.get_cell_forecast(h3_id, category)`
- Produces: `GET /api/v1/forecast/{h3_id}?category=...` returning `ForecastResponse` (`forecast_available: bool`, `reason: str`, `history: list[SnapshotPoint]`, `horizons: list[ForecastHorizonPoint]`, `validation: ForecastValidationSummary | None`)

- [ ] **Step 1: Write the failing test**

```python
# tests/test_forecast_api.py
def test_forecast_endpoint_returns_honest_unavailable_when_not_validated(client):
    h3_id = client.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    resp = client.get(f"/api/v1/forecast/{h3_id}?category=coffee_shop")
    assert resp.status_code == 200
    body = resp.json()
    assert body["h3_id"] == h3_id
    assert isinstance(body["forecast_available"], bool)
    if not body["forecast_available"]:
        assert body["horizons"] == []
        assert len(body["reason"]) > 0

def test_forecast_unknown_cell_returns_404(client):
    assert client.get("/api/v1/forecast/89invalid?category=coffee_shop").status_code == 404
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_forecast_api.py -v`
Expected: FAIL with `404`

- [ ] **Step 3: Implement `SpatialService.get_cell_forecast`, `ForecastResponse` & `backend/routers/forecast.py`**

Validasi `h3_id` terhadap 469 sel kategori tersebut (`404` jika tidak ada). Baca histori `cell_snapshots` yang tersedia; baca `cell_forecasts`. Jika tabel belum ada atau `is_validated == False`, kembalikan `forecast_available=False`, `horizons=[]`, dan alasan yang jelas (*"Data historis belum cukup untuk proyeksi tervalidasi (Tersedia X dari minimal 6 periode)"*).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_forecast_api.py tests/test_api.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/services/spatial.py backend/schemas.py backend/routers/forecast.py backend/main.py tests/test_forecast_api.py
git commit -m "feat(api): add honest cell forecast endpoint with validation gate"
```

---

### Task 4: Frontend Proyeksi 3-12 Bulan Tab & Validation Banner

**Files:**
- Create: `frontend/src/lib/forecast.ts`, `frontend/src/components/ForecastPanel.tsx`
- Modify: `frontend/src/types/geopulse.ts`, `frontend/src/components/InspectorDrawer.tsx`
- Test: `frontend/src/lib/__tests__/forecast.test.ts`

**Interfaces:**
- Consumes: `GET /api/v1/forecast/{h3_id}?category=...`
- Produces: Tab/Section **Proyeksi 3-12 Bulan** di `InspectorDrawer` dengan grafik SVG ringan (histori solid + rentang `P10..P90`) atau kartu status jujur saat `forecast_available === false`.

- [ ] **Step 1: Write the failing test**

```ts
// frontend/src/lib/__tests__/forecast.test.ts
import { describe, expect, it } from "vitest";
import { getForecastBannerCopy } from "../forecast";

describe("getForecastBannerCopy", () => {
  it("shows transparent unavailable notice without fake projections when unvalidated", () => {
    const copy = getForecastBannerCopy({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: false,
      reason: "Tersedia 2 dari minimal 6 periode historis.",
      history: [],
      horizons: [],
      validation: null,
    });
    expect(copy.showChart).toBe(false);
    expect(copy.message).toContain("2 dari minimal 6 periode");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && pnpm vitest run src/lib/__tests__/forecast.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `forecast.ts`, `ForecastPanel.tsx` & wire into `InspectorDrawer.tsx`**

Render chart SVG sederhana (tanpa menambah library charting berat) untuk menampilkan titik historis terukur + Skenario Dasar (`P50`) + rentang optimis/konservatif (`P10..P90`) pada horizon 3, 6, dan 12 bulan, plus catatan akurasi backtest (`SMAPE` & `Directional Accuracy`). Jika `forecast_available === false`, tampilkan histori yang ada saja dengan badge informasi transparan.

- [ ] **Step 4: Run tests & build**

Run: `cd frontend && pnpm vitest run && pnpm build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat(frontend): add 3-12 month forecast panel with validation status"
```
