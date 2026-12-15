# Draft Surat Permohonan Data Spasial Zona Nilai Tanah (ZNT) ke Kantor Pertanahan (ATR/BPN) Kota Surakarta

> **Cara Pakai:**
> 1. Salin **Bagian A** ke template surat berkop resmi Fakultas/Program Studi kampus, lengkapi bagian bertanda `[...]`, dan mintakan tanda tangan Pembimbing / Kaprodi / Wakil Dekan Bidang Akademik.
> 2. Lampirkan ringkasan proposal penelitian dan fotokopi Kartu Tanda Mahasiswa (KTM).
> 3. Ajukan secara luring ke loket layanan/PPID **Kantor Pertanahan (ATR/BPN) Kota Surakarta** (Jl. Ki Hajar Dewantara No. 29, Jebres) atau secara daring melalui portal **PPID Kementerian ATR/BPN** (`https://ppid.atrbpn.go.id/`).

---

## Bagian A — Draft Surat Resmi Permohonan Data Peta ZNT

```text
[KOP SURAT FAKULTAS / PROGRAM STUDI / UNIVERSITAS]
===============================================================================

Nomor    : [...]/UN[...]/[...]/2026                          Surakarta, [Tanggal Bulan Tahun]
Lampiran : 1 (satu) berkas Proposal Ringkas Penelitian
Hal      : Permohonan Akses Data Spasial Peta Zona Nilai Tanah (ZNT)
           Kota Surakarta untuk Keperluan Penelitian Tugas Akhir

Yth. Kepala Kantor Pertanahan (ATR/BPN) Kota Surakarta
u.p. Seksi Pengadaan Tanah dan Pengembangan / PPID Pembantu
Jl. Ki Hajar Dewantara No. 29, Jebres, Kec. Jebres
Kota Surakarta, Jawa Tengah 57126

Dengan hormat,

Sehubungan dengan penyusunan Tugas Akhir / Skripsi mahasiswa Program Studi [Nama Program Studi],
Fakultas [Nama Fakultas], [Nama Universitas]:

    Nama Mahasiswa    : [Nama Lengkap Mahasiswa]
    NIM               : [NIM]
    Program Studi     : [Program Studi]
    Judul Penelitian  : [Judul Tugas Akhir — misal: Analisis Kelayakan Lokasi UMKM dan
                         Simulasi Kanibalisasi Spasial Berbasis Uber H3 di Kota Surakarta]
    Dosen Pembimbing  : [Nama Lengkap & Gelar Dosen Pembimbing]
    Kontak / Email    : [Nomor HP/WhatsApp] / [Email Mahasiswa]

dengan ini kami mengajukan permohonan bantuan akses data geospasial berupa Peta Zona
Nilai Tanah (ZNT) Kota Surakarta tahun terbaru untuk digunakan secara eksklusif sebagai
variabel kovariat nilai lahan dan pembanding kewajaran biaya lokasi dalam pemodelan akademik.

Adapun rincian data spasial yang kami mohonkan (bersifat agregat zona nilai pasar tanah
dan TIDAK mengandung data kepemilikan maupun bidang tanah perorangan) adalah sebagai berikut:

1. Peta Digital Poligon Zona Nilai Tanah (ZNT) Kota Surakarta tahun penetapan terbaru
   dalam format vektor (.shp, .gpkg, atau .geojson, proyeksi WGS 84 / TM-3) dengan
   atribut terbatas pada:
   - Nomor / Kode Zona (NOMORZONE / KODE_ZNT)
   - Rentang Nilai / Kelas Nilai Tanah per m² (RANGENILAI / KELASNILAI)
   - Nilai Indikasi Rata-rata / Nilai Bulat per m² (RPBULAT / NILAI_M2)
   - Nama Kecamatan dan Kelurahan
   - Tahun Pembuatan / Pemutakhiran ZNT
2. (Opsional apabila tersedia) Dokumen metadata atau pedoman klasifikasi zona nilai
   tanah yang berlaku di Kota Surakarta sebagai acuan interpretasi akademik.

Sebagai bentuk komitmen kami terhadap ketentuan Undang-Undang Nomor 14 Tahun 2008 tentang
Keterbukaan Informasi Publik serta Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan
Data Pribadi (UU PDP), kami menegaskan bahwa:
a. Penelitian ini TIDAK membutuhkan dan TIDAK meminta data hak atas tanah maupun data
   pribadi pemegang hak seperti Nomor Identifikasi Bidang (NIB), nomor sertipikat
   (SHM/HGB/HP), nama pemilik/pemegang hak, NIK, maupun data sengketa pertanahan.
b. Data poligon ZNT yang diperoleh akan diagregasikan secara tertimbang luas
   (area-weighted aggregation) ke dalam grid heksagonal spasial Uber H3 Resolusi 9
   (luas ±0,105 km² per sel, total 469 sel di Kota Surakarta), sehingga tidak
   menggambarkan atau merekonstruksi bidang persil milik perorangan.
c. Data hanya digunakan untuk kepentingan penelitian akademik non-komersial, mencantumkan
   atribut sumber resmi Kementerian ATR/BPN (Kantor Pertanahan Kota Surakarta), tidak
   disebarluaskan dalam bentuk mentah di luar kebutuhan verifikasi akademik, dan kami
   bersedia menyerahkan salinan ringkasan hasil penelitian apabila diperlukan.

Sebagai bahan pertimbangan, bersama surat ini kami lampirkan ringkasan proposal penelitian
dan fotokopi Kartu Tanda Mahasiswa (KTM).

Demikian surat permohonan ini kami sampaikan. Atas perhatian, dukungan, dan kerja sama
Bapak/Ibu, kami mengucapkan terima kasih.

Hormat kami,

Mengetahui,                                         Hormat saya,
[Ketua Program Studi / Wakil Dekan /                Mahasiswa Peneliti,
 Dosen Pembimbing Tugas Akhir]


(tanda tangan & stempel)                            (tanda tangan)


[Nama Lengkap & Gelar]                              [Nama Lengkap Mahasiswa]
NIP. [NIP]                                          NIM. [NIM]
```

---

## Bagian B — Spesifikasi Kolom Minimal (Bebas Data Kepemilikan / PII)

| No | Dataset | Format Harapan | Kolom yang Diminta | Kolom yang **TIDAK** Diminta (PII / Persil) |
| :-: | :--- | :--- | :--- | :--- |
| 1 | Peta Poligon Zona Nilai Tanah (ZNT) Kota Surakarta | `.shp` / `.gpkg` / `.geojson` | `NOMORZONE`, `RANGENILAI`, `KELASNILAI`, `RPBULAT`, `KELURAHAN`, `KECAMATAN`, `TAHUNDIBUAT`, `GEOMETRY` | ~~`NIB`~~, ~~`NO_SERTIPIKAT`~~, ~~`NAMA_PEMEGANG_HAK`~~, ~~`NIK`~~, ~~Batas persil perorangan~~ |
| 2 | Tabel Ringkas Rentang Nilai ZNT (opsional jika peta terbatas) | `.xlsx` / `.csv` | `KECAMATAN`, `KELURAHAN`, `NOMORZONE`, `RANGENILAI`, `RPBULAT`, `TAHUNDIBUAT` | ~~Identitas pemilik atau riwayat transaksi individu~~ |
