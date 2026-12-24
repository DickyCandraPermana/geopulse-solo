# Design System: LokaPas ("Solo Ledger")

**Status:** Design Direction Source of Truth (Opsi A: "Solo Ledger", selaras dengan [02_full_redesign_blueprint.md](docs/redesign/02_full_redesign_blueprint.md))  
**Product Scope:** Panduan lokasi usaha UMKM & investor ruko Kota Surakarta dari **Pra-Sewa hingga Pasca-Buka** (Landing Page `/` + Interactive Map Workspace `/cek-lokasi` + Proyek Survei & Radar Cabang `/proyek`)

---

## 1. Brand Identity, Atmosphere & Design Dials

### Positioning
LokaPas adalah **buku besar modern bagi pebisnis F&B Kota Solo**: hangat, tenang, membumi, dan profesional tanpa kaku. Desainnya memadukan kejelasan keputusan cepat untuk pemilik usaha (Raka/Sari) dengan kedalaman validasi akademik (Spatial Block CV, ablasi `full_wp_viirs`, Out-of-Fold SHAP, serta evaluasi forecast) di dalam akordeon tertutup default.

### Wordmark & Mark
- **Wordmark:** Ikon heksagon geometris **LokaPas** (`var(--brand)` dengan inti titik `var(--accent)`) dipadukan tipografi display **`Bricolage Grotesque`** ExtraBold (`tracking -0.03em`) dan sub-label statis `Kota Solo`.
- **Single Source of Truth:** Nama brand, label kategori, kamus bahasa bisnis, serta delta fitur polaritas-sadar tersimpan terpusat di `frontend/src/config/brand.ts`.

### Craft Dials
- **ENERGY = 2 (Balanced):** Meyakinkan untuk keputusan modal sewa ruko tanpa terasa steril atau berisik.
- **RHYTHM = 3 (Varied):** Landing page bergantian komposisi (Hero split asimetris -> kontras editorial 2 kolom hairline -> 3 tab koridor interaktif -> strip 3 tahap Pra-Sewa ke Pasca-Buka -> FAQ akordeon -> CTA penutup).
- **MOTION = 2 (Purposeful):** Kurva `--ease-out-ui: cubic-bezier(0.23, 1, 0.32, 1)` dan `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`. Menghormati `prefers-reduced-motion: reduce`.

---

## 2. Locked Tailwind v4 `@theme inline` Tokens (`frontend/src/index.css`)

Dukungan penuh **Light Mode (default)** dan **Dark Mode** (kelas `.dark`, tersimpan di `localStorage` key `lokapas-theme`). Semua komponen wajib memakai token semantik ini tanpa warna mentah `bg-teal-600`, `bg-amber-500 text-white`, `dark:bg-slate-950`, atau aksen liar `indigo`/`cyan`.

| Token CSS Var | Utility Tailwind v4 | Light Mode | Dark Mode | Peran & Kontras WCAG AA |
| :--- | :--- | :---: | :---: | :--- |
| `--surface-canvas` | `bg-canvas` | `#f7f6f2` | `#0c1312` | Latar kanvas utama hangat. |
| `--surface-panel` | `bg-surface` | `#ffffff` | `#131d1b` | Panel header, drawer, modal, dan kartu utama. |
| `--surface-elevated` | `bg-elevated` | `#efece6` | `#1a2724` | Input search, tab non-aktif, hover baris. |
| `--line-subtle` | `border-line` | `#dcd9d0` | `#253330` | Garis pemisah struktural `1px` hairline. |
| `--fg-primary` | `text-fg` | `#141a18` | `#f0f4f2` | Judul dan angka skor utama. |
| `--fg-secondary` | `text-fg-secondary` | `#4a5552` | `#a3b5af` | Paragraf isi dan label pendukung. |
| `--fg-muted` | `text-fg-muted` | `#596662` | `#899e97` | Metadata sekunder dan placeholder. |
| `--brand` | `bg-brand` / `text-brand` / `border-brand` | `#0b5d56` | `#2dd4bf` | Deep Bengawan Teal; CTA utama, tab aktif, focus ring. |
| `--brand-hover` | `hover:bg-brand-hover` | `#084742` | `#5eead4` | State hover tombol primer. |
| `--brand-fg` | `text-brand-fg` | `#ffffff` | `#06201d` | Teks di atas tombol primer solid. |
| `--brand-soft` | `bg-brand-soft` | `#e6f4f2` | `rgba(45, 212, 191, 0.14)` | Latar halus status terpilih & sorotan informasi. |
| `--accent` | `bg-accent` / `text-accent` | `#b45309` | `#f59e0b` | Warm Solo Terracotta; aksen kontekstual & `Akses Jalan`. |
| `--accent-fg` | `text-accent-fg` | `#ffffff` | `#1f1303` | Teks kontras tinggi di atas `--accent`. |
| `--status-safe` / `-soft` | `text-status-safe` / `bg-status-safe-soft` | `#047857` / `#ecfdf5` | `#34d399` / `rgba(52, 211, 153, 0.14)` | Status `Lega` / `Sangat Direkomendasikan`. |
| `--status-warn` / `-soft` | `text-status-warn` / `bg-status-warn-soft` | `#92400e` / `#fffbeb` | `#fbbf24` / `rgba(251, 191, 36, 0.14)` | Status `Sedang` / peringatan ringan. |
| `--status-danger` / `-soft` | `text-status-danger` / `bg-status-danger-soft` | `#be123c` / `#fff1f2` | `#fb7185` / `rgba(251, 113, 133, 0.14)` | Status `Terlalu Padat` / error / penurunan porsi. |

### Semantik Warna Peta
- **Tingkat Saingan (`risk`):** `#047857` -> `#D97706` -> `#BE123C` (light) dan `#10B981` -> `#F59E0B` -> `#FB7185` (dark). Opasitas poligon default **55%** agar nama jalan Solo tetap terbaca jelas.
- **Akses Jalan (`roads`):** Skala *sequential* **tanpa merah**: `#CBD5CE` -> `#4B8B82` -> `#0B5D56` -> `#78350F` (light) dan `#1E3532` -> `#2C7A72` -> `#2DD4BF` -> `#FBBF24` (dark).
- **Atribusi Peta Wajib:** `attributionControl: { compact: true }` selalu aktif di MapLibre.

---

## 3. Tipografi & Aturan Copywriting

- **Display (`--font-display`):** `Bricolage Grotesque` (`600`, `700`, `800`) untuk headline, modal title, dan angka skor jangkar besar.
- **UI & Body (`--font-sans`):** `Plus Jakarta Sans` (`400`, `500`, `600`, `700`, `800`) untuk seluruh teks antarmuka Bahasa Indonesia.
- **Mono (`--font-mono`):** `IBM Plex Mono` (`400`, `500`) terbatas pada ID H3 ringkas, kode shortcut `/`, dan tabel validasi model akademik.
- **Batas Ukuran & Angka:** Minimum `13px` untuk body copy, `12px` untuk metadata, dan `tabular-nums` wajib pada skor, persentase, meter, dan harga sewa.
- **Aturan Bahasa:**
  - Zero em dash (`\u2014`) di teks UI.
  - Istilah peta seragam: **Tingkat Saingan** (bukan campur `Risiko`).
  - `formatHumanDelta` di `brand.ts` bersifat **polaritas-sadar** agar penurunan hambatan (seperti `restricted_road_ratio`, `dist_campus_km`, atau jumlah kompetitor) dijelaskan sebagai perbaikan positif.
  - Mode kategori tunggal (`isSingleCategoryMode()`) menampilkan teks statis `Kedai Kopi` tanpa membocorkan instruksi multi-kategori.

---

## 4. Arsitektur Rute & Komponen v2

Aplikasi memakai **1 shell header seragam (`56px` desktop / `52px` mobile)** lintas workspace dengan 3 rute SPA (`frontend/src/lib/routes.ts`):

1. **`/` (`LandingPage.tsx`)**
   - Navbar solid `56px` (`LokaPas | Kota Solo`, tautan jangkar, `Masuk` / `Proyek & Radar`, toggle tema, `Buka Peta`).
   - Hero split asimetris (`48%`/`52%`) dengan widget pencarian patokan Solo + pratinjau SVG interaktif Kota Surakarta (klik poligon/pin langsung menuju `/cek-lokasi?h3=...`).
   - Kontras editorial 2 kolom hairline tanpa kartu kembar.
   - Tab interaktif 3 koridor nyata (`Slamet Riyadi`, `UNS Kentingan`, `Manahan`) dengan error recovery jujur (`Coba Lagi`).
   - Strip 3 tahap **Pra-Sewa -> Negosiasi -> Pasca-Buka**, FAQ jujur v2 (5 item), dan footer 1 baris.
2. **`/cek-lokasi` (`TopControlBar.tsx` + `SoloHexMap.tsx` + `InspectorDrawer.tsx`)**
   - Layout `h-dvh`, sinkronisasi penuh URL `?h3=` via `window.history.replaceState`.
   - `TopControlBar`: `sr-only` `<h1>`, shortcut `/` fokus pencarian, indikator `{terfilter} dari {total} area`, serta dropdown `Akun` yang memisahkan `Keluar` dari tombol tema.
   - `SoloHexMap` + modul `components/map/*`: kontrol filter 1 baris, popover `Layer`, `MapLegend` (mobile via chip `? Legenda`), `MapCompareTray` anti-overlap, serta `MapAreaListDrawer` ramah keyboard.
   - `InspectorDrawer` + modul `components/inspector/*`: desktop idle berupa kartu mengambang ramping `w-80`; mobile berupa **bottom sheet 3-stop** (`peek` / `half` / `full`) via `useInspectorSheet`. Progressive disclosure 4 tingkat (`Summary Verdict`, `Ringkas & POI`, `Faktor & Geser` dengan `CounterfactualCard` + `ShapWaterfallChart`, serta `Tren & Sewa` dengan `ForecastPanel` + akordeon tertutup `InspectorAnalystDetails`).
3. **`/proyek` (`ProjectsView.tsx` + modul `components/projects/*`)**
   - Header seragam + `<h1>Proyek Survei & Radar Cabang</h1>` + 2 tab tingkat atas:
     - **`Survei Pra-Sewa`**: master-detail (`ProjectSidebarList`, `LocalCompareImportBanner`, `CandidateTable` hairline `tabular-nums`, dan slide-over `CandidateEditorSheet` dengan kalkulasi `Rp/bln`).
     - **`Radar Cabang`**: papan portofolio cabang berstatus `Sudah Buka` beserta `RadarPanel` lapang untuk memantau kompetitor baru dan verifikasi status POI (`Sudah Tutup` / `Bukan Kompetitor`).
   - Error `fetchProjects` tidak pernah ditelan menjadi empty state; selalu menampilkan banner error + `Coba Lagi`.

### Utilitas Aksesibilitas & Feedback Bersama
- `components/ui/AccessibleDialog.tsx`: fondasi dialog standar (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trap, return focus, `Escape`, backdrop click) dipakai oleh `AuthModal`, `BenchmarkModal`, dan `CompareModal`.
- `components/ui/ToastBanner.tsx`: pemberitahuan `role="status"` dengan dukungan aksi **Undo 5 detik** (dipakai saat mengosongkan daftar perbandingan cepat) dan konfirmasi simpan ke proyek.
- `BenchmarkModal.tsx`: menyertakan label `full_wp_viirs: "Lengkap + Kepadatan Penduduk & Aktivitas Malam"` di akordeon evaluasi 5-Fold Spatial Block CV.

---

## 5. Checklist Resiliensi & Guardrail

- Setiap pemuatan data (`fetchHexgrid`, `inspectCell`, `fetchProjects`, `fetchMonitors`, `fetchAlerts`, `fetchBenchmarks`) memiliki state `loading`, `empty`, dan `error + Coba Lagi`.
- Alur magic-link menyimpan `returnTo` secara aman di `sessionStorage` agar pengguna kembali ke halaman/lokasi sebelumnya.
- Flat hairline dividers (`border-b border-line`), hindari *nested card soup* 4 lapis.
- Seluruh tombol interaktif di mobile memenuhi area sentuh nyaman dan tidak memakai `h-screen` agar aman pada browser mobile dengan bilah alamat dinamis.
