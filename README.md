# LokaPas (GeoPulse Solo) — Panduan Lokasi Usaha & Analitik Kanibalisasi (Kota Surakarta)

> **Analitik Kelayakan Lokasi UMKM & Simulasi Kanibalisasi Berbasis Uber H3 Res-9**: Mengintegrasikan **Overture Maps (Places, Roads, 349k Buildings, Official Kota Surakarta Boundary)**, **OpenStreetMap Overpass POIs (ODbL)**, **Kontur H3 Population (CC BY 4.0)**, **5-Fold Spatial Block CV (Zero Target Leakage)**, **Exact Out-of-Fold SHAP**, **True Huff Post-Entry (+1 Store) Cannibalization Simulation**, serta **Counterfactual Relocation (`< 1 km`)** dengan **Landing Page & Workspace Peta 3D**.

## Arsitektur Sistem

```mermaid
flowchart LR
    DATA["Overture 2026-11-18.0 + OSM Overpass + Kontur H3 Pop"] --> ETL["pipelines/build_duckdb_store.py (DuckDB Spatial + H3 Res-9 + Leak-Free Spatial CV + OOF SHAP + Huff +1)"]
    ETL --> DB["data/processed/geopulse_solo.duckdb"]
    DB --> API["FastAPI Geospatial Service (backend/main.py)"]
    API --> UI["LokaPas Landing & 3D Map Console (frontend/)"]
```

## Jaminan Metodologi & Upgrade Kualitas Data

1. **Multi-Source Open Geospatial Fusion**: Menggabungkan Overture Places (`21.040`) + POI terbaru hasil deduplikasi spasial dari **OpenStreetMap Overpass** (`+294`: `+47 coffee_shop`, `+9 laundry`, `+68 minimarket`, `+36 kos/asrama`, `+136 sekolah/kampus`), **349.006 tapak bangunan**, serta **Kontur Population H3-8** yang di-disagregasi secara dasimetrik ke H3-9 (`320.167` jiwa di 469 sel resmi Kota Surakarta).
2. **Official Kota Surakarta Boundary Clipping**: 1.940 sel penyangga (buffer) dievaluasi untuk menghindari *border effect* pada radius 2 km dan spatial lag, lalu di-*clip* tepat ke poligon resmi **Kota Surakarta** (`46.51 km²`, **469 sel H3 Res-9** aktif).
3. **Zero Target Leakage**: Seluruh 18 fitur `SUITABILITY_FEATURES` murni eksogen (POI non-kompetitor, populasi penduduk, kos/asrama, jarak ke kampus, morfologi bangunan, jaringan jalan, tarikan demand eksogen, serta spatial lag ring-1 & ring-2) tanpa fitur turunan kompetitor target.
4. **Adaptive Champion + Exact Out-of-Fold SHAP**: Memilih model terbaik per kategori pada 5-Fold Spatial Block CV (`Logistic Regression L2 / log1p+L2 / Balanced L2` vs `Regularized XGBoost`), dengan nilai SHAP dihitung langsung **Out-of-Fold** (`sigmoid(base + ΣSHAP) == Suitability Score`, terverifikasi `atol=1e-4`).
5. **True Huff Post-Entry (`+1` Gerai) Simulation**: Risiko kanibalisasi dihitung sebagai `1 - Market Share` yang tersisa jika satu gerai baru masuk pada sel kandidat terhadap suplai kompetitor eksisting dalam radius 2 km.

## Hasil Empiris Spatial Block CV (469 Sel H3 Res-9 Kota Surakarta, Zero Leakage)

| Kategori | Sel Positif | Champion Model | ROC-AUC | PR-AUC | NDCG@10 | Residual Moran's I (p-value) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| **Coffee Shop / Cafe** (`coffee_shop`) | 274 / 469 | `Logistic Regression (L2)` | **0.7725** | 0.8433 | 1.0000 | 0.0624 (`p=0.040`) |
| **Minimarket & Ritel** (`minimarket`) | 195 / 469 | `Logistic Regression (log1p + L2)` | **0.7902** | 0.7364 | 1.0000 | -0.0480 (`p=0.088`) |
| **Laundry & Binatu** (`laundry`) | 61 / 469 | `Logistic Regression (Balanced L2)` | **0.6242** | 0.2184 | 0.3301 | 0.0949 (`p=0.001`) |

> Tabel perbandingan lengkap 7 model/ablasi per kategori (`Random Forest`, `HistGradientBoosting`, `XGBoost POI+Roads`, `+ Buildings`, `+ Kontur Pop & OSM`, `XGBoost Full + Spatial Lag`, dan Champion) tersedia di `model_benchmarks`, endpoint `GET /api/v1/benchmarks`, serta akordeon **"Lihat Detail Validasi Model"** pada modal **Sumber Data** di UI.

## Cara Menjalankan Lokal

```bash
# 1. Refresh DuckDB store (opsional — DB sudah disertakan)
pip install -r requirements.txt
python pipelines/build_duckdb_store.py

# 2. Jalankan Backend FastAPI
uvicorn backend.main:app --reload --port 8000

# 3. Jalankan Frontend LokaPas
cd frontend
pnpm install
pnpm dev

# 4. Jalankan seluruh test otomatis (API + ML/Huff/Kontur Invariants)
pytest -v
```
