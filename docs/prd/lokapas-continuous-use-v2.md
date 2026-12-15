---
title: LokaPas v2 — Continuous Pre-Lease to Post-Launch Intelligence & Area Forecast
status: approved
author: LokaPas Product & Engineering
created: 2026-12-15
updated: 2026-12-15
---

# PRD: LokaPas v2 (Continuous Use, Radar Kompetitor & Time-Series Area Forecast)

## 1. Executive Summary

Saat ini LokaPas (`geopulse-solo`) berfungsi sebagai alat analisis lokasi **sekali pakai (*pre-lease*)**: pengguna memilih kategori usaha di Kota Surakarta, memeriksa skor kelayakan sel H3 Res-9, membandingkan maksimal 3 lokasi di `localStorage`, menyalin ringkasan WhatsApp, lalu tidak memiliki alasan untuk kembali. LokaPas v2 mengubah produk menjadi **siklus pendamping berkelanjutan (*Pra-Sewa -> Pasca-Buka*)** berbasis akun terautentikasi: pengguna menyimpan proyek survei ruko beserta kalibrasi harga sewa aktual, mengonversi lokasi terpilih menjadi gerai aktif (*Sudah Buka*) saat deal terjadi, memantau kemunculan kompetitor baru dan perubahan porsi pasar lewat **Radar Area** berkala, serta melihat **Time-Series Forecast (3-12 bulan)** berbasis snapshot historis multi-rilis untuk mengantisipasi kejenuhan kawasan sebelum modal tertanam atau terkikis.

---

## 2. Problem Statement

- **Apa masalahnya:**
  1. **Drop-off pasca-inspeksi (Single-Session Trap):** Data perbandingan di `App.tsx` (`lokapas-compare-v1`) hanya tersimpan di `localStorage` browser (maksimal 3 sel), tanpa status survei, tanpa catatan lapangan, tanpa input harga sewa aktual, dan tidak tersinkron antar perangkat.
  2. **Buta perubahan pasca-buka:** Setelah UMKM menyewa ruko dan beroperasi, kondisi pasar radius 1 km terus berubah (kompetitor baru buka/tutup, klaster kos/kuliner bertambah). Saat ini tidak ada mekanisme mendeteksi perubahan `comp_count_1km_lto` atau penurunan `post_entry_market_share` dari waktu ke waktu.
  3. **Keputusan hanya berbasis potret statis:** `data/processed/geopulse_solo.duckdb` hanya menyimpan 1 snapshot lintas-waktu (`Overture 2026-11-18.0`, `Foursquare OS 2026-11-17`, OSM, Kontur, WFS RDTR, Perwali 24/2024). Pengguna belum bisa melihat arah tren kawasan (apakah sedang tumbuh pesat atau mulai jenuh) dalam 3-12 bulan ke depan.
- **Siapa yang terdampak:** Pelaku UMKM dan calon pemilik usaha di Kota Surakarta pada 3 kategori inti (*Kedai Kopi*, *Laundry*, *Minimarket*) dari fase berburu ruko hingga operasional harian.
- **Mengapa sekarang:** Fondasi spasial H3 Res-9 (469 sel resmi Kota Surakarta), model Huff Post-Entry (+1 gerai), OOF SHAP, dan data Perwali 24/2024 sudah teruji (`pytest` & 5-fold spatial CV). Langkah berikutnya agar LokaPas dipakai rutin (bukan sekadar aplikasi cek sekali lalu tutup) adalah menghubungkan fase pra-sewa ke fase operasional dengan memori akun, radar delta POI, dan proyeksi tren waktu.

---

## 3. Goals & Success Metrics

| ID | Goal | KPI / Target Terukur (Kota Surakarta, 90 hari pasca-rilis v2) |
| :--- | :--- | :--- |
| **G-1** | Mendorong retensi lintas sesi pada fase survei pra-sewa | **>= 35%** pengguna terdaftar membuat minimal **1 Survey Project** dengan `>= 2` kandidat lokasi tersimpan di server, dan **>= 25%** kembali membuka proyek dalam 14 hari. |
| **G-2** | Menghubungkan fase Pra-Sewa ke Pasca-Buka secara aktif | **>= 15%** proyek survei memiliki minimal 1 lokasi yang dikonversi ke status **`Sudah Buka` (Monitored Store)** dalam 60 hari. |
| **G-3** | Memberikan sinyal Radar Kompetitor yang akurat dan tidak berisik | **>= 60%** alert perubahan area (kompetitor baru / perubahan market share >= 2 poin persen) dibuka/dibaca pengguna dalam 72 jam, dengan tingkat laporan *false-positive POI* dari pengguna **< 10%**. |
| **G-4** | Menghadirkan Time-Series Forecast yang jujur dan tervalidasi | Model forecast hanya aktif jika lolos gerbang akurasi walk-forward backtest (**SMAPE <= 20%** atau **Directional Accuracy >= 70%** dibanding baseline *naive persistence*) pada sel uji Kota Surakarta. |
| **G-5** | Menjaga pengalaman eksplorasi peta tetap cepat tanpa regresi v1 | P95 latency endpoint baca peta/inspeksi eksisting tetap **< 250 ms**, dan pengunjung anonim tetap bisa melihat peta publik sebelum login. |

---

## 4. User Personas

### Persona Utama: Raka (Calon Pemilik & Pengelola Kedai Kopi / UMKM Solo)
- **Konteks:** Sedang mencari ruko di Koridor Slamet Riyadi atau Kawasan UNS Kentingan, lalu akan mengelola gerai tersebut minimal 1-3 tahun ke depan.
- **Tujuan:** Membandingkan 4-6 kandidat ruko lengkap dengan catatan survei dan harga sewa riil dari pemilik ruko, lalu setelah resmi buka, ingin tahu lebih awal jika muncul kompetitor baru atau pergeseran keramaian di sekitar tokonya.
- **Pain Point:** Catatan survei tercecer di WhatsApp/Excel, takut baru sadar area sudah terlalu padat setelah tanda tangan kontrak sewa 2 tahun, dan tidak sempat mengecek Google Maps secara manual setiap minggu untuk melacak kompetitor baru.

### Persona Sekunder: Sari (Pemilik Laundry / Minimarket Aktif di Surakarta)
- **Konteks:** Sudah menyewa tempat dan berjalan 6 bulan, memakai HP dan laptop bergantian.
- **Tujuan:** Memantau apakah ada kompetitor baru di radius 1 km, melihat tren pertumbuhan hunian/kos/aktivitas kawasan dalam 6 bulan ke depan, dan mengevaluasi apakah lokasi saat ini masih sehat menjelang perpanjangan kontrak sewa tahunan.
- **Pain Point:** Omzet mulai turun tanpa tahu apakah penyebabnya murni musiman atau karena ada 3 kompetitor baru buka di kelurahan sebelah.

---

## 5. User Stories & Acceptance Criteria

### Epic A: Akun & Sinkronisasi Workspace (Pra-Sewa)
- **US-A1:** *Sebagai* pencari lokasi UMKM, *saya ingin* login dengan Google atau email agar proyek survei dan perbandingan lokasi saya tidak hilang saat pindah perangkat atau membersihkan browser.
  - [ ] Given pengguna belum login di halaman `/cek-lokasi`, When pengguna mengklik "Simpan ke Proyek", Then modal login (Google OAuth / Email Magic Link atau Password) muncul tanpa menghapus konteks sel H3 yang sedang dibuka.
  - [ ] Given pengguna memiliki item tersimpan di `localStorage` (`lokapas-compare-v1`) sebelum login, When pengguna berhasil login pertama kali, Then sistem menawarkan impor otomatis item tersebut ke Proyek default pengguna.
- **US-A2:** *Sebagai* pencari ruko, *saya ingin* menyimpan lebih dari 3 kandidat lokasi ke dalam Proyek Survei beserta status (*Incaran*, *Sudah Survei*, *Negosiasi*, *Ditolak*, *Sudah Buka*), harga sewa penawaran (Rp/tahun), dan catatan lapangan.
  - [ ] Given pengguna membuka proyek di `/proyek/:projectId`, When pengguna mengisi harga sewa aktual (mis. Rp 45.000.000/tahun) dan luas ruko, Then sistem menampilkan perbandingan terhadap indeks kawasan Perwali 24/2024 (`perwali_nsr_jt`) dan perkiraan biaya sewa per bulan.
  - [ ] Given pengguna mengubah status kandidat menjadi `Sudah Buka`, When perubahan disimpan, Then sistem otomatis mendaftarkan sel H3 + titik koordinat gerai ke daftar **Lokasi Dipantau (Radar)** milik pengguna.

### Epic B: Radar Kompetitor & Pemantauan Area (Pasca-Buka)
- **US-B1:** *Sebagai* pemilik usaha aktif, *saya ingin* melihat perubahan jumlah kompetitor, POI pendorong baru (kos, kampus, kuliner), dan pergeseran *Estimasi Porsi Pasar* dari bulan ke bulan di sekitar gerai saya.
  - [ ] Given pengguna membuka tab **Radar Area** pada lokasi `Sudah Buka`, When data snapshot terbaru dibandingkan dengan snapshot saat gerai dibuka (atau bulan sebelumnya), Then UI menampilkan daftar delta POI spesifik (nama tempat, kategori, jarak meter dari toko, tanggal terdeteksi, sumber data).
  - [ ] Given terdapat perubahan delta signifikan (mis. `>= 1` kompetitor baru dalam radius 1 km atau penurunan `post_entry_market_share >= 2%`), When pipeline pembaruan bulanan selesai, Then sistem membuat notifikasi in-app dan mengirim ringkasan ke email (serta WhatsApp jika pengguna mengaktifkan kanal tersebut).
- **US-B2:** *Sebagai* pemilik usaha, *saya ingin* menandai POI kompetitor baru sebagai "Tutup / Salah Kategori" agar perhitungan radar di proyek pribadi saya tetap akurat.
  - [ ] Given pengguna mengklik tombol verifikasi pada satu item POI di radar, When pengguna memilih "Sudah Tutup" atau "Bukan Kompetitor", Then sistem menyimpan override lokal di proyek pengguna dan menghitung ulang estimasi porsi pasar privat tanpa merusak dataset publik global.

### Epic C: Time-Series Area Forecast (3-12 Bulan)
- **US-C1:** *Sebagai* calon penyewa atau pemilik usaha, *saya ingin* melihat proyeksi pertumbuhan kompetitor dan indeks kepadatan/permintaan kawasan untuk 3, 6, dan 12 bulan ke depan beserta tingkat keyakinannya.
  - [ ] Given pengguna mengklik sebuah sel H3 pada mode Inspeksi atau Radar, When sel tersebut memiliki histori snapshot yang memenuhi ambang validasi model, Then panel menampilkan grafik historis + proyeksi 3/6/12 bulan (*Skenario Dasar*, *Batas Bawah*, *Batas Atas*) untuk `target_count` (tekanan kompetitor) dan `net_feasibility` / `post_entry_market_share`.
  - [ ] Given model forecast untuk kategori atau metrik tertentu belum memenuhi ambang akurasi backtest pada fase awal pengumpulan data, When pengguna membuka tab Forecast, Then UI secara jujur menampilkan status *"Data historis belum cukup untuk proyeksi tervalidasi (Tersedia X dari minimal Y periode)"* dan hanya menampilkan tren historis yang sudah terekam.

---

## 6. Functional Requirements

| ID | Kebutuhan Fungsional | Prioritas |
| :--- | :--- | :--- |
| **FR-1** | **Autentikasi Akun Penuh:** Dukungan registrasi & login menggunakan Google OAuth 2.0 dan Email (Magic Link / Password) berbasis JWT/HttpOnly cookie session. Pengunjung anonim tetap dapat mengakses landing (`/`) dan peta eksplorasi dasar (`/cek-lokasi`), namun fitur simpan proyek, radar, dan alert mewajibkan login. | Must |
| **FR-2** | **Manajemen Proyek Survei (*Pre-Lease Workspace*):** Pengguna dapat membuat banyak Proyek (mis. *"Ekspansi Kopi Solo 2027"*), memilih 1 kategori usaha per proyek (`coffee_shop`, `laundry`, `minimarket`), dan menyimpan hingga 20 kandidat sel/titik lokasi per proyek (menghapus batas 3 item di MVP 1). | Must |
| **FR-3** | **Detail Kandidat & Kalibrasi Sewa:** Setiap item kandidat menyimpan `h3_id`, koordinat pin presisi (`lat`, `lon`), nama label kustom (mis. *"Ruko Jl. Kebangkitan Nasional"*), status pipeline (`incaran`, `survei`, `negosiasi`, `ditolak`, `sudah_buka`), harga sewa penawaran (Rp/tahun), luas bangunan (m2), dan catatan lapangan. | Must |
| **FR-4** | **Konversi Otomatis Pra-Sewa -> Pasca-Buka:** Mengubah status kandidat menjadi `sudah_buka` (atau menambahkan lokasi langsung sebagai `sudah_buka`) secara otomatis mengaktifkan entri **Monitored Location** lengkap dengan `baseline_snapshot_id` (potret kondisi saat usaha mulai dipantau). | Must |
| **FR-5** | **Pipeline Snapshot Historis Terjadwal:** `pipelines/build_duckdb_store.py` ditingkatkan agar menyimpan hasil agregasi per `snapshot_id` (`YYYY-MM-DD`) ke tabel time-series (`cell_snapshots`, `poi_snapshots`) daripada menimpa data lama. Mendukung backfill rilis historis (Overture historical releases, OSM Overpass timestamped queries, Foursquare OS historical releases, dan multi-year VIIRS NTL / WorldPop). | Must |
| **FR-6** | **Mesin Deteksi Delta & Radar Area:** Job pasca-snapshot membandingkan snapshot `T` vs `T-1` dan `T` vs `baseline_snapshot_id` untuk setiap Monitored Location dalam radius 1.000 m, menghasilkan daftar POI baru, POI hilang/tutup, perubahan `suitability_score`, perubahan `cannibalization_risk`, dan perubahan `post_entry_market_share`. | Must |
| **FR-7** | **Pusat Notifikasi & Digest Berkala:** Panel notifikasi in-app + email digest (bulanan dan/atau instan saat ada kompetitor baru terdeteksi). Pengguna dapat mengatur ambang batas alert (mis. radius 500 m atau 1.000 m, atau hanya jika porsi pasar turun `>= 2%`). | Should |
| **FR-8** | **Koreksi POI Privat (*User Ground-Truth Override*):** Pengguna dapat menandai POI di radar lokasinya sebagai `closed` atau `misclassified` untuk rekalkulasi skor privat di workspace miliknya (sekaligus menjadi sinyal audit kualitas data bagi admin). | Should |
| **FR-9** | **Time-Series Area Forecast (3, 6, 12 Bulan):** Model peramalan spasio-temporal per sel H3 & kategori untuk memprediksi: (a) proyeksi jumlah kompetitor lokal (`target_count` dalam catchment 1 km), (b) proyeksi indikator aktivitas kawasan / demand eksogen, dan (c) proyeksi `post_entry_market_share` beserta interval prediksi (*P10 - P90*). | Must |
| **FR-10** | **Gerbang Kejujuran & Transparansi Forecast:** Output forecast wajib menyertakan metrik validasi *walk-forward backtesting* (MAE, SMAPE, Directional Accuracy) dan *baseline comparison* vs model naif. Jika histori periode belum memenuhi syarat minimum validasi, endpoint mengembalikan `forecast_available: false` dan UI dilarang menampilkan angka prediksi fiktif. | Must |

---

## 7. Non-Functional Requirements

- **Performa:**
  - Endpoint baca peta v1 (`/api/v1/hexgrid`, `/api/v1/inspect/{h3_id}`) tetap P95 `< 250 ms`.
  - Endpoint workspace & radar (`/api/v1/projects`, `/api/v1/monitors/{id}/radar`) P95 `< 350 ms` untuk hingga 50 lokasi terpantau per user.
  - Pipeline bulanan + deteksi delta + update forecast untuk 469 sel Kota Surakarta selesai dalam `< 30 menit` pada worker/batch run tanpa mengganggu ketersediaan API produksi (*blue-green* atau atomic DuckDB swap).
- **Keamanan & Privasi:**
  - Data proyek survei, harga sewa negosiasi, dan catatan lapangan bersifat privat per akun (`user_id` scoping terverifikasi di setiap endpoint; HTTP 403/404 untuk akses lintas akun).
  - Password (jika dipakai) di-hash dengan Argon2id; token sesi menggunakan JWT berumur pendek + HttpOnly/Secure/SameSite cookie refresh token.
  - Tidak ada rahasia/API key di-log atau dikirim ke frontend.
- **Keandalan & Integritas Data:**
  - Pemisahan tegas antara **Analytical Store (DuckDB, read-only dari sisi API web)** dan **Transactional App DB (PostgreSQL / SQLite WAL)** agar *concurrent writes* dari pengguna tidak pernah mengunci atau merusak file DuckDB.
  - Kompatibilitas penuh fitur v1 (tidak ada penghapusan logika Huff, OOF SHAP, atau pembatasan boundary resmi Surakarta).
- **Aksesibilitas & Bahasa UI:**
  - Mengikuti aturan [DESIGN.md](file:///d:/semester%206/ta-ideas-plans/geopulse-solo/DESIGN.md): tetap memakai kamus bahasa pebisnis Indonesia (tanpa buzzword AI, tanpa karakter em dash di teks UI), mendukung Light/Dark mode, dan keyboard-accessible untuk drawer/modal baru.

---

## 8. Technical Specifications

### 8.1 Pilihan Pendekatan Arsitektur (Trade-Offs & Rekomendasi)

#### A. Penyimpanan State Pengguna & Proyek
| Opsi | Kelebihan | Kekurangan | Rekomendasi |
| :--- | :--- | :--- | :--- |
| **Opsi 1: SQLite (WAL mode) + SQLAlchemy** | Zero infra tambahan, cocok untuk single-VPS deployment saat ini, mudah di-backup. | Kurang ideal jika nanti API di-scale multi-container horizontal. | Cocok jika tetap 1 node VPS. |
| **Opsi 2: PostgreSQL (terpisah dari DuckDB)** | Aman untuk concurrent writes, mendukung JSONB, migrasi Alembic standar, siap multi-worker/scale. | Butuh container/service Postgres tambahan di `docker-compose.yml`. | **Direkomendasikan** untuk sistem berakun penuh & job notifikasi. |

#### B. Arsitektur Time-Series Forecast Model
Karena saat ini baru tersedia 1 snapshot statis, ada 2 tahap pembangunan model forecast:
1. **Tahap Pengisian Data Historis (Backfill + Akumulasi Snapshot):**
   - Mengambil seri historis publik yang benar-benar tersedia secara retrospektif: rilis historis **Overture Maps** (jika tersedia di S3), query historis **OSM Overpass `[date:"YYYY-MM-DDT00:00:00Z"]`** (kuartalan 2023-2026), rilis historis **Foursquare OS Places**, serta seri tahunan **VIIRS Nighttime Lights & WorldPop** (via CARTO DO / sumber publik) untuk membangun panel minimal `T >= 8` kuartal (atau snapshot bulanan ke depan).
2. **Pemilihan Model Peramalan:**

| Opsi Model | Cara Kerja | Trade-Off | Rekomendasi |
| :--- | :--- | :--- | :--- |
| **Model 1: Local Exponential Smoothing / ARIMA per Sel H3** | Fit seri waktu per sel secara terpisah. | Gagal saat jumlah periode masih pendek (`T < 12`) dan buta terhadap efek tetangga (sel sebelah baru ramai). | Tidak disarankan sebagai model utama. |
| **Model 2: Global Spatio-Temporal Panel Regression / LightGBM + Spatial Lag (`Ring-1/Ring-2`)** | Melatih 1 model global lintas seluruh 469 sel dengan fitur lagged (`t-1, t-2`), *spatial lag* pertumbuhan tetangga, dan kovariat eksogen (RDTR, jalan, kampus, NTL), plus *Quantile Regression* (P10/P50/P90) dan model turunan Huff untuk memproyeksikan market share masa depan. | Memerlukan disiplin *strict temporal + spatial leakage guard* dan minimal ~4-8 snapshot historis agar lag valid. | **Direkomendasikan** karena 469 sel H3 memberi `469 x T` baris observasi sekaligus menangkap limpahan pertumbuhan (*spillover*) antar-sel tetangga. |

### 8.2 Data Model

#### 1. Analytical Store (`geopulse_solo.duckdb` — Snapshot & Forecast)
- `snapshots(snapshot_id PK, snapshot_date, overture_release, fsq_release, osm_cutoff_date, created_at)`
- `cell_snapshots(snapshot_id, h3_id, category, suitability_score, cannibalization_risk, post_entry_market_share, net_feasibility, target_count, comp_count_1km_lto, demand_pull_2km, non_target_pois, kos_dorm_count, viirs_ntl, ...)` — PK `(snapshot_id, h3_id, category)`
- `poi_snapshots(snapshot_id, poi_id, name, category, role, sub_category, lat, lon, h3_id, source, confidence)` — PK `(snapshot_id, poi_id)`
- `cell_forecasts(forecast_run_id, base_snapshot_id, h3_id, category, horizon_months [3|6|12], metric_name, p10_value, p50_value, p90_value, model_name, backtest_smape, directional_accuracy, is_validated)`

#### 2. Transactional App DB (PostgreSQL)
- `users(id UUID PK, email UNIQUE, full_name, auth_provider, google_sub, password_hash, notification_email_enabled, created_at)`
- `survey_projects(id UUID PK, user_id FK, name, category, notes, created_at, updated_at)`
- `project_locations(id UUID PK, project_id FK, h3_id, label, lat, lon, status [incaran|survei|negosiasi|ditolak|sudah_buka], asking_rent_idr_year, area_sqm, field_notes, baseline_snapshot_id, opened_at, created_at, updated_at)`
- `monitored_locations(id UUID PK, user_id FK, project_location_id FK NULL, h3_id, category, label, lat, lon, radius_m DEFAULT 1000, baseline_snapshot_id, alert_enabled, min_share_drop_pct DEFAULT 2.0, last_checked_snapshot_id, created_at)`
- `poi_user_overrides(id UUID PK, monitored_location_id FK, poi_id, override_status [closed|misclassified|verified], note, created_at)`
- `radar_alerts(id UUID PK, monitored_location_id FK, from_snapshot_id, to_snapshot_id, new_competitors_count, lost_competitors_count, share_delta_pct, payload_json, read_at, sent_email_at, created_at)`

### 8.3 API Routes Baru (FastAPI `/api/v1/...`)
- **Auth:** `POST /api/v1/auth/google`, `POST /api/v1/auth/magic-link`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- **Projects & Pre-Lease:** `GET/POST /api/v1/projects`, `GET/PATCH/DELETE /api/v1/projects/{project_id}`, `POST /api/v1/projects/{project_id}/locations`, `PATCH/DELETE /api/v1/projects/{project_id}/locations/{loc_id}`, `POST /api/v1/projects/import-local`
- **Radar & Monitoring (Post-Launch):** `GET/POST /api/v1/monitors`, `GET /api/v1/monitors/{monitor_id}/radar` (delta POI, tren historis antar snapshot, skor terkoreksi override), `POST /api/v1/monitors/{monitor_id}/overrides`, `GET /api/v1/alerts`, `PATCH /api/v1/alerts/{alert_id}/read`
- **Forecast:** `GET /api/v1/forecast/{h3_id}?category=...` (mengembalikan histori snapshot terukur + proyeksi 3/6/12 bulan + metrik validasi, atau status belum tersedia jika backtest belum lolos).
- **Legacy v1 (dipertahankan):** seluruh endpoint `/api/v1/hexgrid`, `/api/v1/inspect/{h3_id}`, `/api/v1/counterfactual`, `/api/v1/benchmarks`, `/api/v1/search`, `/api/v1/boundary`, `/api/v1/roads` tetap aktif tanpa breaking change.

### 8.4 Integrasi & Jobs
- **OAuth & Email Provider:** Google OAuth 2.0 + SMTP/Resend untuk magic link & radar digest email.
- **Scheduled Batch Pipeline:** Cron/worker bulanan (atau mingguan untuk Overpass delta) menjalankan `build_duckdb_store.py --append-snapshot`, lalu memanggil `run_radar_diff.py` untuk men-generate `radar_alerts`, dan `train_eval_forecast.py` untuk memperbarui tabel `cell_forecasts`.

---

## 9. Out of Scope

- Ekspansi ke kota lain di luar **Kota Surakarta** (masih terkunci pada 469 sel resmi Kota Surakarta).
- Penambahan kategori usaha baru di luar 3 kategori inti (*Kedai Kopi*, *Laundry*, *Minimarket*).
- Integrasi data POS kasir / mutasi rekening / input omzet harian secara real-time.
- Fitur **Multi-Branch Self-Cannibalization Portfolio** (simulasi cabang ke-2 memakan omzet cabang ke-1 milik sendiri — disimpan untuk fase berikutnya setelah v2 stabil).
- Aplikasi mobile native (iOS/Android); v2 tetap berupa web app responsif.

---

## 10. Non-Goals

- **Bukan alat akuntansi/ERP UMKM:** tidak mengelola stok, karyawan, atau pembukuan harian.
- **Tidak memprediksi nominal omzet rupiah secara langsung:** model forecast memproyeksikan *kepadatan kompetitor*, *perkiraan porsi pasar*, dan *skor lokasi* berbasis data spasial terbuka (tanpa mengklaim angka omzet tanpa data transaksi riil).
- **Tidak memaksa metrik forecast palsu:** jika data historis multi-periode untuk suatu kategori tidak mencukupi atau gagal mengalahkan baseline naif, produk tidak akan memaksakan grafik prediksi.

---

## 11. Dependencies & Risks

| Risiko / Dependensi | Dampak | Pemilik | Mitigasi |
| :--- | :--- | :--- | :--- |
| **Ketersediaan data historis untuk Time-Series Forecast:** rilis lama Overture Maps atau Foursquare mungkin tidak lagi tersedia lengkap atau skema berubah antar versi. | Tinggi — menunda akurasi model forecast 3-12 bulan. | Data/ML | Lakukan spike audit arsip Overture S3 & OSM Overpass timestamp query (`[date:"..."]`) di minggu ke-1; mulai simpan snapshot internal rutin segera setelah v2 rilis; pasang gerbang kejujuran (*fallback ke tren historis + what-if* jika `T` belum cukup). |
| **Noise / False-Positive POI Churn:** perubahan tag di OSM atau deduplikasi Overture/FSQ bisa terbaca seolah "kompetitor baru buka/tutup" padahal hanya edit nama/koordinat bergeser 15 m. | Tinggi — mengganggu kepercayaan user pada Radar Area. | Data Engineering | Terapkan *fuzzy spatial-name matching* (radius 50 m + kesamaan nama Jaro-Winkler) antar snapshot sebelum menandai POI sebagai `NEW` atau `CLOSED`, plus tombol feedback override user (`FR-8`). |
| **Perubahan arsitektur 1-DB ke 2-DB (DuckDB + Postgres):** menambah kompleksitas deployment (`docker-compose.yml`, backup, auth secrets). | Sedang — butuh setup migrasi & CI test baru. | Backend/Infra | Bungkus Postgres + Alembic + FastAPI di `docker-compose.yml`, sediakan SQLite fallback untuk mode dev/test lokal (`pytest`). |
| **Spam/Deliverability Notifikasi Email:** alert radar masuk folder spam atau terasa terlalu sering. | Sedang — menurunkan retensi pasca-buka. | Backend/Product | Kirim *digest* berkala (default bulanan atau saat delta bermakna saja) dengan tautan langsung ke peta sel terkait dan tombol unsubscribe 1 klik. |

---

## 12. Open Questions & Keputusan Terkunci

| No | Pertanyaan / Keputusan | Pemilik | Status |
| :--- | :--- | :--- | :--- |
| **OQ-1** | Hasil uji ketersediaan arsip historis: berapa periode historis nyata (2023-2026) yang berhasil ditarik dari **OSM Overpass time-travel**, **Overture releases**, dan **VIIRS/WorldPop** untuk 469 sel Kota Surakarta? | Data/ML | **Menjadi Task Spike #1** pada Plan Time-Series Forecast sebelum training model. |
| **OQ-2** | Kanal notifikasi fase awal v2. | Product Owner | **Terkunci:** In-App + Email Digest di v2; WhatsApp Bot/Gateway ditunda ke fase lanjutan. |
| **OQ-3** | Akses halaman `/cek-lokasi` sebelum login. | Product Owner | **Terkunci:** Tetap dapat dijelajahi secara *read-only* tanpa login; login dipicu saat klik *Simpan ke Proyek*, *Pantau Lokasi*, atau mengelola workspace pribadi. |
| **OQ-4** | Ambang minimum data historis & akurasi backtest untuk mengaktifkan tab Forecast. | Data/ML & Product | **Terkunci:** Minimal `T >= 6` snapshot kuartalan/periodik dan `SMAPE <= 20%` (serta mengalahkan baseline *naive persistence*). |
