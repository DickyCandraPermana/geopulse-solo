# Design System: LokaPas (MVP 1)

**Status:** Design Direction Source of Truth (Tentative brand name: `LokaPas`, centralized in `frontend/src/config/brand.ts`)  
**Product Scope:** Panduan lokasi usaha UMKM & investor ruko di Kota Solo (Landing Page + Interactive Map Workspace + Pencarian Patokan + Perbandingan Lokasi + Ringkasan WhatsApp)

---

## 1. Brand Identity, Atmosphere & Anti-Slop Dials

### Positioning
LokaPas adalah **teman cerdas sebelum teken sewa tempat usaha di Kota Solo**. Desainnya harus terasa seperti **aplikasi bisnis modern yang bersih, hangat, dan membumi** (setara produk ritel/keuangan modern Indonesia seperti Bibit atau Paper.id), **bukan** kokpit riset GIS gelap penuh angka statistik.

### Wordmark & Emblem Policy
- **MVP Placeholder Mark:** Ikon pin lokasi geometris di dalam kotak berujung membulat lembut (`Deep Solo Teal #0F766E`) dipadukan dengan wordmark **LokaPas** (`Plus Jakarta Sans` ExtraBold). Identitas ini adalah placeholder bersih yang konsisten sampai logo final dibuat khusus.
- **Fleksibilitas Nama:** Seluruh nama brand, kota, dan kamus bahasa bisnis disimpan di `frontend/src/config/brand.ts` agar perubahan nama brand cukup dilakukan di satu file.

### Liveliness & Craft Dials
- **ENERGY = 2 (Balanced):** Percaya diri, rapi, dan meyakinkan untuk keputusan modal usaha, tanpa terkesan kaku/kosong maupun terlalu ramai ala agensi iklan.
- **RHYTHM = 3 (Varied):** Setiap bagian di landing page memiliki komposisi visual yang berbeda (split hero interaktif -> kontras editorial dua kolom -> contoh nyata Kota Solo dengan tab -> FAQ akordeon -> penutup terfokus). Dilarang mengulang grid 3 kartu identik antar bagian.
- **MOTION = 2 (Purposeful):** Transisi halus pada buka-tutup drawer, perpindahan tab, hover tombol, serta animasi `flyTo` pada peta. Semua animasi wajib menghormati `prefers-reduced-motion: reduce`.

---

## 2. Visual Theme & Modes (Light-First + First-Class Dark Mode)

- **Light Mode (Default):** Kanvas kertas gading hangat (`Warm Stone #FAFAF8`) dengan permukaan kerja putih bersih (`Pure Paper #FFFFFF`) dan basemap peta terang **Carto Voyager**. Alasan: pelaku usaha di Indonesia terbiasa membaca nama jalan, perempatan, dan patokan di peta terang seperti Google Maps.
- **Dark Mode (Toggle Kelas Pertama, tersimpan di `localStorage` key `lokapas-theme`):** Kanvas slate malam yang tenang (`Deep Obsidian #0B1120`) dengan panel elevasi arang (`Elevated Charcoal #0F172A`) dan basemap **Carto Dark Matter**. Alasan: nyaman dipakai meninjau lokasi pada malam hari tanpa nuansa neon cyberpunk.

---

## 3. Color Palette & Semantic Roles

Dibatasi maksimal **2 warna inti + 1 aksen hangat** (di luar warna netral dan warna status semantik peta) agar hierarki visual tetap tajam:

| Peran | Nama Deskriptif | Light Mode Hex | Dark Mode Hex | Fungsi & Alasan Satu Baris |
| :--- | :--- | :---: | :---: | :--- |
| **Core Primary** | Deep Solo Teal | `#0F766E` (hover `#115E59`) | `#14B8A6` (surface `#0D9488/20`) | CTA utama, kategori usaha aktif, sel terpilih; memberi kesan aman, terpercaya, dan bertumbuh. |
| **Warm Accent** | Warm Terracotta Amber | `#D97706` | `#F59E0B` | Peringatan kepadatan sedang & tombol eksplorasi area padat; memberi kehangatan lokal UMKM Solo. |
| **Status: Lega** | Fresh Emerald | `#059669` | `#10B981` | Menandai area persaingan lega (<35%) dan rekomendasi lokasi geser. |
| **Status: Sedang** | Honey Amber | `#D97706` | `#F59E0B` | Menandai area persaingan cukup ketat (35% hingga <65%). |
| **Status: Padat** | Crisp Coral Rose | `#E11D48` | `#FB7185` | Menandai area terlalu padat saingan (≥65%) dan titik asal sebelum geser. |
| **Canvas** | Warm Stone / Deep Obsidian | `#FAFAF8` | `#0B1120` | Latar utama halaman agar tidak menyilaukan mata di mode terang maupun gelap. |
| **Surface** | Pure Paper / Elevated Charcoal | `#FFFFFF` | `#0F172A` | Latar kartu, navbar, dan panel inspeksi untuk memisahkan area kerja dari kanvas. |
| **Border** | Subtle Stone / Slate Line | `#E2E8F0` | `#1E293B` | Garis tepi struktural 1px pengganti bayangan berat. |
| **Text Primary** | Ink Slate / Crisp Snow | `#0F172A` | `#F8FAFC` | Judul, angka skor utama, dan label penting (kontras tinggi >12:1). |
| **Text Secondary** | Muted Slate / Soft Mist | `#475569` | `#94A3B8` | Subjudul, deskripsi pendukung, dan keterangan metrik (lolos WCAG AA ≥4.5:1). |

**Larangan Warna Keras:**
- Dilarang memakai gradien ungu-biru atau cyan-ungu ala AI generik.
- Dilarang memberi efek *neon glow* pada kartu, badge, atau tombol.
- Dilarang memakai garis vertikal berwarna di sisi kiri kartu (*colored left stripe*) sebagai hiasan.

---

## 4. Typography & Tone of Voice

### Font Family
- **Utama:** `Plus Jakarta Sans` (bobot `400`, `500`, `600`, `700`, `800`). Dipilih karena dirancang oleh desainer Indonesia, berkarakter ramah sekaligus profesional untuk aplikasi bisnis modern.
- **Angka:** Terapkan `font-variant-numeric: tabular-nums` pada seluruh skor, persentase, jarak meter, dan tabel perbandingan agar kolom sejajar rapi.
- **Monospace:** Hanya dipakai sangat minimal untuk kode referensi pendek area (misal `#c0193f`) dan tabel validasi akademik di dalam akordeon tersembunyi.

### Skala Tipografi
- **Hero H1 (Landing):** `clamp(2.25rem, 4vw, 3.25rem)` (36px sampai 52px), ExtraBold (`800`), tracking `-0.025em`, line-height `1.12`.
- **Section H2 (Landing):** `1.75rem` sampai `2rem` (28px sampai 32px), Bold (`700`), tracking `-0.02em`.
- **Card / Panel Title:** `0.9375rem` sampai `1rem` (15px sampai 16px), Bold (`700`).
- **Body Copy:** `0.875rem` sampai `0.9375rem` (14px sampai 15px), Regular (`400`), line-height `1.6`.
- **Workspace Dense Metadata:** `0.6875rem` sampai `0.8125rem` (11px sampai 13px), Medium/Semibold.

### Aturan Bahasa & Kejujuran Copywriting
1. **Tanpa tanda hubung panjang (em dash):** Dilarang menulis karakter em dash di teks antarmuka pengguna; gunakan koma, titik, titik dua, atau tanda kurung.
2. **Tanpa buzzword AI:** Dilarang menulis kata *"AI-Powered"*, *"Revolusioner"*, *"Next-Gen"*, *"Seamless"*, *"Cerdas Tanpa Batas"*.
3. **Berbasis Data Nyata Saja:** Hanya tampilkan angka yang benar-benar berasal dari data DuckDB saat ini: **469 area di Kota Surakarta**, luas resmi **46,5 km²**, **349.006 tapak bangunan**, **14.193 lokasi & fasilitas**, serta **3 jenis usaha** (*Kedai Kopi*, *Laundry*, *Minimarket*). Dilarang membuat testimoni palsu, logo *"Trusted By"* fiktif, atau klaim persentase keberhasilan omzet.
4. **Kamus Bahasa Pebisnis (Larangan Jargon di Layar Utama):**

| Field / Konsep Teknis | Terjemahan End-User di UI |
| :--- | :--- |
| `net_feasibility` | **Skor Lokasi** (`0` sampai `100`) |
| `suitability_score` | **Potensi Ramai** (`0%` sampai `100%`) |
| `cannibalization_risk` | **Tingkat Saingan** (`Lega <35%`, `Sedang 35–65%`, `Terlalu Padat ≥65%`) |
| `post_entry_market_share` | **Estimasi Porsi Pasar (+1 Gerai)** (`% pembeli sekitar`) |
| `shap_contributions` | **Kenapa Skor Lokasi Ini Segini?** (`Poin Plus` & `Perlu Waspada`) |
| `find_counterfactual` | **Carikan Lokasi Lebih Lega (< 1 km)** |
| `building_count` & `res_buildings` | **Rumah & Bangunan Sekitar** |
| `model_benchmarks` | Disimpan di modal **Tentang Data & Cara Kerja** dalam akordeon tertutup (*Untuk Analis & Akademik*) |

---

## 5. Geometry, Elevation & Surface Discipline

- **Hierarki Radius Sudut:**
  - Tombol, input pencarian, dan badge kotak: membulat lembut (`10px` hingga `12px`).
  - Kartu konten, panel drawer, dan tray mengambang: membulat sedang (`14px` hingga `16px`).
  - Modal dialog: membulat lebar (`16px` hingga `20px`).
  - Pill (`9999px`): **khusus** untuk chip status singkat (*"Sangat Direkomendasikan"*, *"Kota Solo"*) dan tombol segmen di dalam grup kecil. Jangan membuat semua tombol, input, dan kartu berbentuk kapsul.
- **Disiplin Elevasi & Blur:**
  - Navbar, drawer samping, dan kartu di halaman landing memakai permukaan solid dengan border `1px` yang tegas (tanpa efek kaca buram berlebihan).
  - Efek `backdrop-blur` dibatasi maksimal pada **2 overlay peta mengambang** (tooltip hover heksagon dan kotak legenda peta).
  - Bayangan lembut (*soft shadow*) hanya untuk elemen yang memang mengambang di atas peta (tooltip, legenda, tray perbandingan) dan modal.

---

## 6. MVP 1 Information Architecture & Page Composition

Aplikasi SPA memiliki **2 rute utama** (langsung didukung oleh fallback `serve_spa` FastAPI):
- `/` : **Landing Page LokaPas** (membangun kepercayaan dan langsung membawa pengguna masuk ke titik incarannya).
- `/cek-lokasi` : **Workspace Peta Interaktif** (peta Solo, pencarian patokan, inspeksi detail, rekomendasi geser, perbandingan 2 hingga 3 lokasi, dan salin ringkasan WhatsApp).

### A. Blueprint Landing Page (`/`)
Susunan bagian dibuat bervariasi secara ritmis sesuai konteks bisnis:

1. **Navbar Minimalis:**
   - Kiri: Logo **LokaPas** + chip **Kota Solo**.
   - Tengah: 3 tautan jangkar yang benar-benar ada di halaman (`Cara Kerja`, `Contoh Solo`, `Pertanyaan`).
   - Kanan: Tombol ganti tema Terang/Gelap + CTA utama **`Buka Peta Solo`** (langsung ke `/cek-lokasi`).
2. **Hero Split Asimetris + Instant Entry Bar:**
   - **Kolom Kiri:** Headline *"Cek keramaian dan saingan sebelum teken sewa tempat di Solo."*, subheadline 2 baris tentang mengukur potensi ramai dan mencari titik geser kurang dari 1 km, diikuti **Widget Cek Cepat**:
     - Pilihan jenis usaha (`Kedai Kopi`, `Laundry`, `Minimarket`).
     - Pilihan/input area atau patokan populer di Solo (misal *Koridor Slamet Riyadi*, *Kawasan UNS Kentingan*, *Manahan & Banjarsari*, *Pasar Gede & Balapan*, atau ketik patokan seperti *"UNS"*, *"Paragon"*).
     - Tombol primer **`Cek Lokasi Sekarang`** yang langsung membawa ke `/cek-lokasi` dalam keadaan sudah fokus ke titik tersebut.
     - Strip fakta jujur di bawah form: *"Gratis tanpa daftar · 469 area Kota Surakarta · 349.006 data bangunan nyata"*.
   - **Kolom Kanan:** Kartu **Simulasi Nyata Kota Solo** (menampilkan perbandingan nyata 1 titik ramai yang terlalu padat vs 1 titik geser yang lebih lega dari data API/DuckDB, lengkap dengan tombol *"Lihat di Peta"*). Bukan gambar ilustrasi generik atau skeleton abu-abu.
3. **Bagian 2: Kontras Editorial ("Buka Pakai Feeling vs Buka Pakai Data"):**
   - Dua kolom kontras tipis (bukan grid 3 kartu identik) membandingkan risiko survei tebak-tebakan (salah pilih sisi jalan 500 m, saingan menumpuk dalam radius 1 km, uang sewa ruko tertahan) melawan langkah konkret LokaPas (cek porsi pasar +1 gerai, pahami pendorong keramaian, temukan alternatif geser < 1 km).
4. **Bagian 3: Showcase Kasus Nyata Kota Solo (`#contoh-solo`):**
   - Tab kategori (`Kedai Kopi`, `Laundry`, `Minimarket`) yang mengambil data langsung dari API `/api/v1/hexgrid` untuk menampilkan perbandingan side-by-side 2 area nyata di Solo: **Area Padat Saingan** vs **Area Peluang Terbaik**, dengan satu klik untuk langsung membukanya di `/cek-lokasi`.
5. **Bagian 4: Pertanyaan Umum Calon Pebisnis (`#pertanyaan`):**
   - Akordeon 5 pertanyaan relevan produk:
     1. *Apakah LokaPas gratis dan perlu membuat akun?*
     2. *Dari mana data bangunan, jalan, dan tempat usaha Solo berasal?*
     3. *Apakah skor tinggi berarti usaha saya pasti langsung ramai?*
     4. *Bagaimana cara membandingkan 2 atau 3 calon ruko sekaligus?*
     5. *Kenapa cakupannya baru tersedia untuk Kota Solo?*
6. **Bagian 5: Penutup Terfokus & Footer Ringkas 1 Baris:**
   - Ajakan menutup yang jelas (**`Buka Peta Interaktif Solo`**) dan footer ringkas 1 baris (nama brand, cakupan Kota Surakarta, tombol pembuka modal **Tentang Data & Validasi**). Tanpa footer 4 kolom palsu.

### B. Blueprint Workspace Peta (`/cek-lokasi`)
1. **Top Control Bar:**
   - Logo **LokaPas** (klik untuk kembali ke beranda `/`).
   - Switcher kategori (`Kedai Kopi`, `Laundry`, `Minimarket`).
   - **Pencarian Patokan / Kawasan Solo:** Input pencarian cepat (`GET /api/v1/search?q=...` di tabel `poi_entities` & `h3_cells`) dengan dropdown hasil (nama tempat/kawasan + jarak/area) yang langsung menyeleksi dan `flyTo` ke sel H3 terkait.
   - Filter kepadatan (`Semua`, `Lega`, `Sedang`, `Padat`), toggle `3D`, toggle `Sekitar`, tombol tema Terang/Gelap, tombol `Sumber Data`, dan tombol `Contoh Area Padat`.
2. **Kanvas Peta (`SoloHexMap`):**
   - Basemap terang Carto Voyager (atau Dark Matter saat mode gelap), garis batas resmi Kota Surakarta, heksagon 3D, busur relokasi `< 1 km`, tooltip hover yang terjepit aman di dalam area peta, dan legenda ringkas.
   - **Floating Compare Tray (Bawah-Tengah Peta):** Muncul hanya saat user menyimpan minimal 1 lokasi (`localStorage`), menampilkan jumlah kandidat (`1–3 lokasi disimpan`) dan tombol **`Bandingkan Lokasi`** serta tombol hapus cepat.
3. **Inspector Drawer (Kanan, 420px desktop / penuh di mobile saat aktif):**
   - **Empty state:** Panduan singkat 3 langkah + tombol **`Lihat Peluang Terbaik`** & **`Contoh Area Padat`**.
   - **Loading state:** Spinner + pesan jelas *"Memuat profil area & hitungan saingan..."*.
   - **Error state:** Banner merah lembut dengan tombol **`Coba Lagi`**.
   - **Selected state:**
     - Header kawasan + kesimpulan lokasi + 3 skor utama (*Skor Lokasi*, *Potensi Ramai*, *Tingkat Saingan*) + *Estimasi Porsi Pasar (+1 Gerai)*.
     - CTA utama **`Carikan Lokasi Lebih Lega (< 1 km)`** -> menampilkan kartu perbandingan Sebelum vs Sesudah + perubahan faktor utama.
     - Baris aksi bisnis: **`Simpan Bandingkan`** (maks 3 sel), **`Salin Ringkasan WA`** (format teks rapi berisi nama kawasan, skor, saingan, rekomendasi geser jika ada, dan tautan koordinat Google Maps), serta **`Cetak`** (`window.print()` / ringkasan bersih).
     - Kartu konteks bisnis (Saingan Sejenis, Rumah & Bangunan, Akses Jalan, Pusat Keramaian), rincian faktor (*Kenapa Skor Lokasi Ini Segini?*), dan daftar tempat & saingan terdekat.
4. **Modal Bandingkan Lokasi (2 hingga 3 Kandidat):**
   - Tabel perbandingan berdampingan untuk 2 hingga 3 lokasi yang disimpan, menyorot nilai terbaik di tiap baris (Skor Lokasi tertinggi, Tingkat Saingan terendah, Porsi Pasar tertinggi, Saingan 1 km paling sedikit, Rumah/Kos terbanyak), tombol **`Fokus di Peta`**, **`Hapus`**, dan **`Salin Perbandingan WA`**.
5. **Modal Tentang Data & Cara Kerja (`BenchmarkModal`):**
   - Bagian atas ramah end-user (3 kartu penjelasan sumber data nyata Solo, simulasi porsi pasar +1 gerai, dan transparansi alasan).
   - Bagian bawah akordeon tertutup default: **"Lihat Detail Validasi Model (Untuk Analis & Akademik)"** berisi tabel evaluasi 5-Fold Spatial Block CV dan ablasi fitur untuk sidang TA.

---

## 7. Responsiveness, Accessibility & Resilience Checklist

- **Responsif & Target Sentuh:**
  - Seluruh breakpoint (`375px` mobile, `768px` tablet, `1280px+` desktop) bebas *horizontal overflow*.
  - Semua tombol dan kontrol interaktif di mobile memenuhi ukuran sentuh minimal `44px`.
  - Di mobile (`< 768px`), `InspectorDrawer` tampil rapi sebagai panel penuh / overlay dengan tombol tutup yang jelas agar peta tetap bisa diakses kembali.
- **Aksesibilitas Keyboard & Kontras:**
  - Seluruh elemen interaktif menggunakan tag semantik (`<button>`, `<a href>`, `<label>`) dengan `cursor: pointer`, ring fokus terlihat (`focus-visible:ring-2 focus-visible:ring-teal-600`), serta modal/dropdown dapat ditutup dengan tombol `Escape`.
  - Kontras teks di mode terang maupun gelap wajib memenuhi WCAG AA (≥4.5:1 untuk teks normal, ≥3:1 untuk teks besar).
- **Resilience UI States:**
  - Setiap komponen pemuat data memiliki 3 state wajib: **Loading**, **Empty**, dan **Error** (beserta penanganan pembatalan request `AbortController`).
- **Verifikasi Lintas Mode:**
  - Kedua tema (**Light** dan **Dark**) dan seluruh rute (`/` dan `/cek-lokasi`) wajib diuji klik satu per satu sebelum dinyatakan selesai.

---

## 8. Decision Rationale Ledger

| Keputusan | Alasan Satu Baris |
| :--- | :--- |
| **Light-first + Carto Voyager default** | Pebisnis Indonesia membaca patokan jalan dan kawasan Solo paling cepat di peta terang yang familier, sambil tetap menyediakan mode gelap bagi pengguna malam hari. |
| **Deep Solo Teal (`#0F766E`) + Amber (`#D97706`)** | Menggantikan neon cyberpunk dengan palet yang memberi rasa aman finansial sekaligus kehangatan sektor UMKM lokal. |
| **Font `Plus Jakarta Sans`** | Huruf modern buatan desainer Indonesia yang sangat nyaman dibaca untuk copywriting bahasa Indonesia dan angka skor bisnis. |
| **Landing page dengan Instant Entry Bar** | Pengunjung baru paham nilai produk dalam 10 detik dan langsung melompat ke titik incarannya di peta tanpa kebingungan menghadapi 469 poligon kosong. |
| **Kamus end-user + validasi di akordeon tertutup** | Pemilik usaha mendapat kejelasan keputusan tanpa jargon statistik, sementara dosen/analis tetap bisa membuka bukti Spatial CV kapan saja. |
| **Simpan/Bandingkan + Salin Ringkasan WA** | Menjawab kebiasaan nyata pembuka usaha di Indonesia yang membandingkan 2 sampai 3 ruko lalu berdiskusi dengan partner lewat WhatsApp sebelum menyewa. |
