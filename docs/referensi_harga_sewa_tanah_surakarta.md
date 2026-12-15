# Referensi Pasar Sewa Ruko & Harga Tanah Kota Surakarta (Indikatif Web Search)

> **Catatan Metodologis Penting:**
> - Data di bawah ini adalah **referensi pasar indikatif** yang dirangkum dari hasil pencarian web publik yang terindeks (`Rumah123`, `99.co`, `OLX`, `Pinhome`, `Lamudi`, `Brighton`) pada **13 Desember 2026**.
> - **Mengapa tidak dilakukan scraping otomatis ke Facebook Marketplace atau portal properti?** Facebook Marketplace berada di balik *login wall* & proteksi anti-bot, portal properti melarang scraping massal dalam ToS-nya, dan banyak listing iklan mengandung duplikasi agen, judul tidak terstruktur, atau status unit yang sudah terisi.
> - **Cara pakai untuk Tugas Akhir:** Gunakan angka di bawah hanya sebagai referensi awal / *sanity check*, lalu kumpulkan 40–80 sampel listing aktif terverifikasi secara berstrata (**Zona A–D Perwali 24/2024**) menggunakan [template_kalibrasi_sewa_surakarta.csv](file:///d:/semester%206/ta-ideas-plans/geopulse-solo/docs/template_kalibrasi_sewa_surakarta.csv) sebelum memasukkan estimasi biaya sewa ke model atau laporan akhir.

---

## 1. Kisaran Penawaran Sewa Ruko / Ruang Usaha Kota Surakarta (Per Tahun)

| Koridor / Kecamatan | Perkiraan Zona Perwali 24/2024 | Kisaran Penawaran Sewa / Tahun | Contoh Spesifikasi yang Ditemukan di Portal Publik |
| :--- | :---: | :---: | :--- |
| **Jl. Slamet Riyadi / Koridor Utama Kota** | **Zona A** | **Rp 60 – 400 jt/thn** | Ruang usaha/ruko koridor utama s.d. 462 m² (Rp 400 jt/thn); ruko medium 1 lt di sekitar Slamet Riyadi/Laweyan Rp 60–95 jt/thn |
| **Laweyan (Solo Square / Purwosari / Koridor Besar)** | **Zona A–B** | **Rp 60 – 135 jt/thn** | Ruko 2 lantai area Solo Square (LT 330 m², LB 450 m²) ± Rp 135 jt/thn; ruko standar Laweyan Rp 60–95 jt/thn |
| **Pasar Kliwon & Pasar Gede (Veteran, Coyudan, Kauman)** | **Zona A–B** | **Rp 22 – 350 jt/thn** | Unit kecil/kios Pasar Kliwon Rp 22–35 jt/thn; ruko 2–3 lt Jl. Veteran/Gajahan Rp 90–100 jt/thn; ruko besar 3 lt dekat koridor utama Rp 250–350 jt/thn |
| **Manahan & Banjarsari (Adi Sumarmo, Gajah Mada)** | **Zona B–C** | **Rp 50 – 135 jt/thn** (ruko besar hingga **Rp 250+ jt/thn**) | Ruko 2 lt dekat Manahan (LT 116 m², LB 125 m²) ± Rp 53 jt/thn; ruko 1–1,5 lt Banjarsari/Purwosari Rp 50–60 jt/thn |
| **Serengan (Bhayangkara / Singosaren / Danukusuman)** | **Zona B–C** | **Rp 30 – 110+ jt/thn** | Ruko 2–3 lantai area komersial padat Serengan/Singosaren |
| **Jebres & Mojosongo (RE Martadinata, Jagalan, Jalan Raya)** | **Zona B–D** | **Rp 39 – 65 jt/thn** (ruko besar hingga **Rp 250 jt/thn**) | Ruko tepi jalan raya Mojosongo/Jebres ±180–200 m² Rp 39–65 jt/thn; ruko 2 lt Jl. RE Martadinata/Jagalan (LB ±117 m²) ± Rp 55 jt/thn; ruko komersial besar Mojosongo (LB 502 m²) ± Rp 250 jt/thn |

---

## 2. Kisaran Penawaran Harga Tanah Dijual Kota Surakarta (Per m²)

| Kecamatan | Kisaran Umum Penawaran | Contoh Kawasan / Segmen yang Tercatat |
| :--- | :---: | :--- |
| **Banjarsari** | **Rp 1,7 – 10+ jt/m²** | Kadipiro / Ngipang (± Rp 1,7–2,75 jt/m²); Sumber / Manahan / Mangkubumen (Rp 5–10+ jt/m²) |
| **Jebres** | **Rp 2,95 – 10+ jt/m²** | Sekitar kampus UNS / Pucangsawit untuk area kos/komersial (Rp 5–10 jt/m²) |
| **Laweyan** | **Rp 3,2 – 17+ jt/m²** | Area dalam Kerten/Purwosari/Penumping (Rp 5–7,5 jt/m²); titik komersial dekat Slamet Riyadi lebih tinggi |
| **Serengan** | **Rp 4,0 – 20+ jt/m²** | Danukusuman / permukiman dalam (± Rp 5 jt/m²); titik komersial padat hingga Rp 20 jt/m² |
| **Pasar Kliwon** | **Rp 3,2 – 25+ jt/m²** | Segmen pinggir kawasan (Rp 3,2–4 jt/m²); koridor komersial pusat (Kapten Mulyadi / Mayor Sunaryo) belasan–25+ jt/m² |

---

## 3. Langkah Kalibrasi di Template CSV

1. Buka [template_kalibrasi_sewa_surakarta.csv](file:///d:/semester%206/ta-ideas-plans/geopulse-solo/docs/template_kalibrasi_sewa_surakarta.csv).
2. Baris awal (`REF-01` s.d. `REF-10`) berstatus `web_ref_indikatif` (berasal dari ringkasan hasil pencarian web publik di atas, **bukan** data lapangan terverifikasi).
3. Tambahkan minimal **10–15 sampel aktif per zona (`Zona A`, `Zona B`, `Zona C`, `Zona D`)** dengan mencatat tautan/sumber dan tanggal pengecekan serta mengubah `status_verifikasi` menjadi `terverifikasi_manual`.
4. Hitung **median & P25–P75 harga sewa per m² atau per unit standar ruko** per zona untuk menjadi dasar rentang biaya sewa resmi di laporan TA maupun UI LokaPas.
