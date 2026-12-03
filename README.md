# GeoPulse — Spatial Suitability & Cannibalization Analytics (Kota Surakarta)

> **Fase 1 Vertical Slice (Topik 01 TA):** Analitik kelayakan lokasi UMKM dan risiko kanibalisasi berbasis **Uber H3 Res-9**, **Overture Maps Places & Transportation**, **Huff Gravity Competition Index**, **XGBoost + Spatial Lag**, **TreeSHAP**, serta **Counterfactual Relocation (`< 1 km`)** dengan visualisasi **3D MapLibre + Deck.gl**.

## Arsitektur Sistem

```mermaid
flowchart LR
    OVT["Overture Maps 2026-11-18.0 (Places & Roads S3)"] --> ETL["pipelines/build_duckdb_store.py (DuckDB + H3 v4 + XGBoost + TreeSHAP)"]
    ETL --> DB["data/processed/geopulse_solo.duckdb"]
    DB --> API["FastAPI Geospatial Service (backend/main.py)"]
    API --> UI["Vite + React + MapLibre + Deck.gl 3D Console (frontend/)"]
```

## Kategori UMKM & Hasil Baseline Empiris (Overture `2026-11-18.0`, 732 Sel H3 Res-9 Surakarta)

| Kategori | Sel Positif | Spatial CV ROC-AUC | PR-AUC | NDCG@10 | Residual Moran's I |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Coffee Shop / Cafe** (`coffee_shop`) | 302 | **0.8084** | 0.7768 | 1.0000 | 0.0721 |
| **Minimarket & Ritel** (`minimarket`) | 219 | **0.7884** | 0.5707 | 0.7846 | 0.0406 |
| **Laundry & Binatu** (`laundry`) | 71 | **0.6338** | 0.1324 | 0.0663 | 0.0118 |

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

### Menjalankan Test Otomatis Backend
```bash
pytest -v
```
