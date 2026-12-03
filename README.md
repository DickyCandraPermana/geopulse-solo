# GeoPulse — Spatial Suitability & Cannibalization Analytics (Kota Surakarta)

> **Analitik Kelayakan Lokasi UMKM & Simulasi Kanibalisasi Berbasis Uber H3 Res-9**: Mengintegrasikan **Overture Maps Places, Transportation, Buildings & Divisions**, **5-Fold Spatial Block CV (Zero Target Leakage)**, **Out-of-Fold TreeSHAP**, **True Huff Post-Entry (+1 Store) Cannibalization Simulation**, serta **Counterfactual Relocation (`< 1 km`)** dengan visualisasi **3D MapLibre + Deck.gl**.

## Arsitektur Sistem

```mermaid
flowchart LR
    OVT["Overture Maps 2026-11-18.0 (Places, Roads, 349k Buildings, Surakarta Boundary)"] --> ETL["pipelines/build_duckdb_store.py (DuckDB Spatial + H3 Res-9 + Leak-Free Spatial CV + OOF TreeSHAP + Huff +1)"]
    ETL --> DB["data/processed/geopulse_solo.duckdb"]
    DB --> API["FastAPI Geospatial Service (backend/main.py)"]
    API --> UI["Vite + React + MapLibre + Deck.gl 3D Console (frontend/)"]
```

## Jaminan Metodologi & Perbaikan Rigor

1. **Official Kota Surakarta Boundary Clipping**: 1.940 sel penyangga (buffer) dievaluasi untuk menghindari *border effect* pada radius 2 km dan spatial lag, lalu di-*clip* tepat ke poligon resmi **Kota Surakarta** (`46.51 km²`, **469 sel H3 Res-9** aktif).
2. **Overture Building Footprints**: 349.006 tapak bangunan di-agregasi menjadi `building_count`, `res_buildings` (hunian/kos 20–160 m²), `comm_buildings` (≥250 m²), dan `building_coverage` (BCR) untuk menangkap densitas permukiman di luar koridor komersial.
3. **Zero Target Leakage**: Seluruh 19 fitur `SUITABILITY_FEATURES` murni eksogen (POI non-kompetitor, morfologi bangunan, jaringan jalan, tarikan demand eksogen, serta spatial lag ring-1 & ring-2) tanpa fitur turunan kompetitor target.
4. **Out-of-Fold TreeSHAP**: Nilai SHAP pada setiap sel dihitung langsung dari model fold validasi tempat sel tersebut diprediksi (`sigmoid(base + ΣSHAP) == Suitability Score`, terverifikasi `atol=1e-4`).
5. **True Huff Post-Entry (`+1` Gerai) Simulation**: Risiko kanibalisasi dihitung sebagai `1 - Market Share` yang tersisa jika satu gerai baru masuk pada sel kandidat terhadap suplai kompetitor eksisting dalam radius 2 km.

## Hasil Empiris Spatial Block CV (469 Sel H3 Res-9 Kota Surakarta)

| Kategori | Sel Positif | ROC-AUC | PR-AUC | NDCG@10 | Residual Moran's I (p-value) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Coffee Shop / Cafe** (`coffee_shop`) | 259 / 469 | **0.7574** | 0.7881 | 0.9149 | 0.0617 (`p=0.024`) |
| **Minimarket & Ritel** (`minimarket`) | 182 / 469 | **0.7140** | 0.5660 | 0.5326 | -0.0293 (`p=0.288`) |
| **Laundry & Binatu** (`laundry`) | 55 / 469 | **0.6032** | 0.1563 | 0.0784 | 0.0151 (`p=0.584`) |

> Tabel perbandingan lengkap lintas model (`Logistic Regression`, `Random Forest`, `HistGradientBoosting`) dan ablasi fitur (`POI + Roads` vs `+ Buildings` vs `Full + Spatial Lag`) tersedia di database (`model_benchmarks`), endpoint `GET /api/v1/benchmarks`, serta modal benchmark langsung di UI.

## Cara Menjalankan Lokal

### 1. Bangun / Refresh Feature Store DuckDB (opsional — DB sudah disertakan)
```bash
pip install -r requirements.txt
python pipelines/build_duckdb_store.py
```

### 2. Jalankan Backend FastAPI
```bash
uvicorn backend.main:app --reload --port 8000
```

### 3. Jalankan Frontend 3D Console
```bash
cd frontend
pnpm install
pnpm dev
```
Buka `http://localhost:5173` di browser.

### Menjalankan Test Otomatis (API Contract + ML/Huff Invariants)
```bash
pytest -v
```
