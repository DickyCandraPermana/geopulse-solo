# Draft Surat Permohonan Data NJOP / ZNT ke Bapenda Kota Surakarta & Bahan Konsultasi Dosen Pembimbing

> **Cara Pakai:**
> 1. Konsultasikan terlebih dahulu **Bagian B (Catatan untuk Dosen Pembimbing)** di bawah sebelum mengirim surat.
> 2. Salin **Bagian A** ke template berkop resmi Fakultas/Program Studi kampus, lengkapi bagian bertanda `[...]`, lalu mintakan tanda tangan Pembimbing / Kaprodi / Wakil Dekan Bidang Akademik.
> 3. Ajukan melalui alur resmi penelitian Kota Surakarta: **E-Litbang BRIDA & Kesbangpol Kota Surakarta** (Izin Permohonan Data) -> **Bapenda Kota Surakarta (Komplek Balai Kota Surakarta)**, atau secara daring melalui portal **PPID Kota Surakarta** (`https://ppid.surakarta.go.id/`).

---

## Bagian A — Draft Surat Resmi Permohonan Data Penelitian

```text
[KOP SURAT FAKULTAS / PROGRAM STUDI / UNIVERSITAS]
===============================================================================

Nomor    : [...]/UN[...]/[...]/2026                          Surakarta, [Tanggal Bulan Tahun]
Lampiran : 1 (satu) berkas Proposal Ringkas Penelitian
Hal      : Permohonan Salinan Lampiran I–V Keputusan Wali Kota Surakarta
           Nomor 900 / 1 Tahun 2026 (NJOP Bumi) / Peta ZNT (Non-Data Pribadi)
           untuk Keperluan Penelitian Tugas Akhir

Yth. Kepala Badan Pendapatan Daerah (Bapenda) Kota Surakarta
u.p. Bidang Pendataan, Penilaian, dan Penetapan / PPID Pembantu Bapenda
Komplek Balai Kota Surakarta
Jl. Jenderal Sudirman No. 2, Kampung Baru, Kec. Pasar Kliwon
Kota Surakarta, Jawa Tengah 57111

Dengan hormat,

Sehubungan dengan penyusunan Tugas Akhir mahasiswa Program Studi D3 Teknik Informatika,
Sekolah Vokasi, Universitas Sebelas Maret:

    Nama Mahasiswa    : Dicky Candra Permana
    NIM               : V3424022
    Program Studi     : D3 Teknik Informatika (Sekolah Vokasi)
    Judul Penelitian  : [Judul Tugas Akhir — misal: Analisis Kelayakan Lokasi UMKM dan
                         Simulasi Kanibalisasi Spasial Berbasis Uber H3 di Kota Surakarta]
    Dosen Pembimbing  : Eko Harry [Gelar Lengkap Dosen Pembimbing]
    Kontak / Email    : [Nomor HP/WhatsApp] / [Email Mahasiswa]

dengan ini kami mengajukan permohonan izin dan bantuan akses data publik berupa data
agregat/zonasi Nilai Jual Objek Pajak (NJOP) Bumi di wilayah Kota Surakarta untuk
digunakan secara eksklusif sebagai variabel kovariat spasial dalam pemodelan akademik.

Adapun rincian data yang kami mohonkan (bersifat agregat/zonasi dan TIDAK mengandung
data pribadi Wajib Pajak) adalah sebagai berikut:

1. Salinan **Lampiran I s.d. Lampiran V Keputusan Wali Kota Surakarta Nomor 900 / 1 Tahun 2026**
   tentang Nilai Jual Objek Pajak Bumi dan Bangunan Perdesaan dan Perkotaan Kota Surakarta Tahun
   2026 (Klasifikasi dan Besarnya NJOP Permukaan Bumi Berupa Tanah Tahun 2026 untuk Kecamatan
   Laweyan, Serengan, Pasarkliwon, Jebres, dan Banjarsari — dalam format digital `.xlsx`, `.csv`,
   atau `.pdf`).
2. Peta Digital Batas Zona Nilai Tanah (ZNT) / Peta Blok PBB-P2 Kota Surakarta (apabila
   tersedia dalam format .shp, .gpkg, atau .geojson) dengan atribut terbatas pada:
   - Kode Zona / Kode Blok (KODE_ZNT / ID_BLOK)
   - Nama Kecamatan dan Kelurahan
   - Nilai Indikasi Rata-rata (NIR) dan/atau Klasifikasi NJOP Bumi per m²
   - Tahun Penetapan

Sebagai bentuk komitmen kami terhadap ketentuan Undang-Undang Nomor 14 Tahun 2008 tentang
Keterbukaan Informasi Publik serta Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan
Data Pribadi (UU PDP), kami menegaskan bahwa:
a. Penelitian ini TIDAK membutuhkan dan TIDAK meminta data individu/pribadi seperti
   Nomor Objek Pajak (NOP) perorangan, nama Wajib Pajak, NIK, alamat detail objek pajak
   perorangan, maupun status pembayaran/tunggakan SPPT PBB-P2.
b. Data yang diperoleh akan diagregasikan ke dalam sel heksagonal spasial Uber H3 Resolusi 9
   (luas ±0,105 km² per sel, total 469 sel di Kota Surakarta), sehingga tidak dapat
   diidentifikasi kembali ke bidang tanah perorangan.
c. Data hanya digunakan untuk kepentingan penelitian akademik, mencantumkan atribusi resmi
   Bapenda Kota Surakarta, tidak diperjualbelikan, dan kami bersedia menyampaikan salinan
   hasil penelitian (executive summary / laporan akhir) kepada Bapenda Kota Surakarta apabila
   diperlukan.

Sebagai bahan pertimbangan, bersama surat ini kami lampirkan ringkasan proposal penelitian
dan fotokopi Kartu Tanda Mahasiswa (KTM).

Demikian surat permohonan ini kami sampaikan. Atas perhatian, dukungan, dan kerja sama
Bapak/Ibu, kami mengucapkan terima kasih.

Hormat kami,

Mengetahui,                                         Hormat saya,
[Ketua Program Studi / Wakil Dekan /                Mahasiswa Peneliti,
 Dosen Pembimbing Tugas Akhir]


(tanda tangan & stempel)                            (tanda tangan)


[Nama Lengkap & Gelar]                              Dicky Candra Permana
NIP. [NIP]                                          NIM. V3424022
```

---

### Lampiran Singkat Surat — Spesifikasi Kolom Minimal (Aman & Bebas PII)

Agar petugas teknis Bapenda mudah mengekspor data dari sistem SISMIOP/PBB tanpa khawatir melanggar kerahasiaan wajib pajak, lampirkan tabel spesifikasi berikut:

| No | Dataset | Format Harapan | Kolom yang Diminta | Kolom yang **TIDAK** Diminta (PII) |
| :-: | :--- | :--- | :--- | :--- |
| 1 | Lampiran I–V Kepwali Surakarta No. 900/1 Tahun 2026 (NJOP Bumi per ZNT / Jalan) | `.xlsx` / `.csv` / `.pdf` | `KECAMATAN`, `KELURAHAN`, `KODE_ZNT`, `NAMA_JALAN` (opsional), `KELAS_BUMI`, `NJOP_BUMI_PER_M2`, `TAHUN` | ~~`NOP`~~, ~~`NAMA_WP`~~, ~~`NIK`~~, ~~`ALAMAT_WP`~~, ~~`PBB_TERUTANG`~~ |
| 2 | Peta Poligon ZNT / Blok (opsional jika tersedia) | `.shp` / `.gpkg` / `.geojson` | `KODE_ZNT`, `KELURAHAN`, `KECAMATAN`, `NIR` / `NJOP_M2`, `GEOMETRY` | ~~Data kepemilikan / bidang perorangan~~ |

---

### Opsi Surat Pendamping ke Kantor Pertanahan (ATR/BPN) Kota Surakarta

> Apabila Dosen Pembimbing juga menyarankan pembanding **nilai pasar tanah** (bukan hanya nilai fiskal NJOP), surat dengan format yang sama dapat dikirimkan ke:
> - **Tujuan:** Kepala Kantor Pertanahan (ATR/BPN) Kota Surakarta, Jl. Ki Hajar Dewantara No. 29, Jebres, Kota Surakarta (atau via `https://ppid.atrbpn.go.id/`).
> - **Data yang dimohonkan:** Peta Digital **Zona Nilai Tanah (ZNT)** Kota Surakarta (`.shp` / `.gpkg`, proyeksi WGS84/TM-3) dengan atribut `NOMORZONE`, `RANGENILAI`, `KELASNILAI`, `TAHUNDIBUAT` (tanpa data sertifikat/pemegang hak).

---

## Bagian B — Catatan Konsultasi untuk Dosen Pembimbing (Dospen)

Ringkasan ini disiapkan agar diskusi dengan Dosen Pembimbing langsung fokus pada keputusan metodologi dan *timeline* Tugas Akhir:

### 1. Kondisi Ketersediaan Data Publik Saat Ini (Hasil Audit Teknis)
- **NJOP Bumi Kota Surakarta:** Regulasi terbaru berupa **Keputusan Wali Kota Surakarta Nomor 900 / 1 Tahun 2026** (terbit 13 Januari 2026) tersedia di JDIH Provinsi Jawa Tengah (`https://jdih.jatengprov.go.id/datacenter/files/inventarisasi-hukum/35/2026keputusanwalikota-7239b8f30a83564547ba851ae4c1cc68.pdf`), di mana Diktum KETUJUH menegaskan NJOP 2026 disusun berdasarkan Zona Nilai Tanah (ZNT), harga transaksi jual beli tanah, dan nilai bangunan. Namun, PDF publik tersebut baru memuat 3 halaman batang tubuh; **Lampiran I–V** (tabel klasifikasi NJOP per kecamatan: Laweyan, Serengan, Pasarkliwon, Jebres, dan Banjarsari) tidak ikut terunggah di SoloData, Geoportal Surakarta, maupun JDIH Surakarta/Jateng.
- **Peta ZNT Kota Surakarta (ATR/BPN)** tampil secara interaktif (*view-only*) di `bhumi.atrbpn.go.id/peta`, namun endpoint GeoServer WFS/WMS publiknya tertutup (`404/Forbidden`) dan cakupan BIG SatuPeta ZNT publik (`kspservices.big.go.id`) belum mencakup Jawa Tengah.
- Oleh karena itu, perolehan salinan Lampiran I–V Kepwali 900/1 Tahun 2026 maupun Peta ZNT resmi memerlukan **permohonan izin data melalui E-Litbang BRIDA / PPID** (estimasi waktu proses birokrasi 10–17 hari kerja sesuai UU KIP).

### 2. Perbedaan Metodologis: NJOP Bapenda vs ZNT ATR/BPN vs Proksi Resmi Pemkot (Sudah Terintegrasi)

| Sumber Data | Representasi Ekonomi | Ketersediaan | Kelebihan & Batasan untuk TA |
| :--- | :--- | :--- | :--- |
| **Proksi Resmi Pemkot Surakarta (Opsi C — Sudah di-ingest)**<br>• **WFS RDTR Geoportal Surakarta** (`46_zona_perdagangan_dan_jasa`, `47_zona_perkantoran`, `44_zona_perumahan`, PPK/Sub-PPK, 675 Halte BST)<br>• **Perwali Surakarta No. 24/2024** (Lampiran I: 763 ruas jalan/pasar Zona A, B, C, D & tarif Nilai Sewa Reklame Rp 1,2–4,4 jt/m²/thn) | Hierarki kelas kawasan komersial & intensitas pemanfaatan ruang resmi Pemkot | **100% terbuka, resmi, dan sudah masuk pipeline DuckDB saat ini** | Reproducible 100% tanpa hambatan birokrasi, bebas target leakage, legalitas jelas (Perwali 24/2024 & RDTR 2023–2043). Batasan: merupakan **tier/indeks kawasan (Zona A–D + proporsi RDTR)**, bukan nominal Rp/m² harga tanah. |
| **NJOP Bumi (Bapenda Kota Surakarta)** | Nilai fiskal dasar PBB-P2 (Rp/m²) | Perlu surat PPID ke Bapenda | Sumber legal resmi perpajakan daerah. Batasan: kajian BRIDA Surakarta (2026) & Jurnal Geodesi Undip mencatat NJOP Solo memiliki *lag* / gap cukup besar dibanding harga pasar riil (pasca pencabutan penyesuaian NJOP 2023 melalui Perwali No. 3/2023). |
| **ZNT (Kantor Pertanahan ATR/BPN Kota Surakarta)** | Estimasi rentang nilai pasar tanah per zona (Rp/m²) | Perlu surat PPID ke BPN / BHUMI | Lebih mendekati harga pasar riil & biaya sewa ruko UMKM dibandingkan NJOP PBB. Sangat kuat jika disandingkan dengan fitur RDTR + Perwali 24/2024. |

### 3. Poin Pertanyaan Kunci untuk Ditanyakan ke Dospen
1. **Validitas Proksi Resmi (Opsi C):** Apakah penggunaan **RDTR Geoportal Surakarta + Klasifikasi Zona Jalan A–D Perwali No. 24/2024** sudah cukup diterima sebagai variabel kovariat nilai/kelas kawasan komersial (sambil menunggu respons surat PPID), agar pengembangan & eksperimen Bab 3–4 tidak terhenti?
2. **Prioritas Surat Permohonan:** Apakah cukup mengajukan surat ke **Bapenda Kota Surakarta (NJOP)** saja, atau sekalian paralel ke **Kantah ATR/BPN Kota Surakarta (Peta ZNT)** sebagai pembanding nilai pasar?
3. **Peran Variabel Nilai Lahan di Model:** Apakah NJOP/ZNT/Kelas Kawasan sebaiknya:
   - *(a)* dimasukkan langsung ke fitur eksogen model *suitability* + uji ablasi 5-Fold Spatial Block CV, **dan/atau**
   - *(b)* dipakai sebagai dimensi biaya/afordabilitas pada skor kelayakan bisnis & rekomendasi relokasi (*counterfactual*) agar pemilik UMKM bisa mencari titik ramai dengan kelas biaya sewa lebih terjangkau?
