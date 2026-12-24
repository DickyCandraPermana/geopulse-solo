import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Coffee,
  Compass,
  Info,
  MapPin,
  Moon,
  Search,
  Shirt,
  Store,
  Sun,
  TrendingUp,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../config/categories";
import { fetchHexgrid, searchLocations } from "../lib/api";
import type {
  CategoryMetrics,
  CategoryType,
  HexCellSummary,
  SearchResultItem,
} from "../types/geopulse";

interface Props {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  categories: CategoryMetrics[];
  onOpenWorkspace: (opts?: { category?: CategoryType; h3Id?: string }) => void;
  onOpenDataModal: () => void;
}

const CATEGORY_ICONS: Record<CategoryType, typeof Coffee> = {
  coffee_shop: Coffee,
  laundry: Shirt,
  minimarket: Store,
};

const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: "Apakah LokaPas gratis dan perlu membuat akun?",
    a: "Gratis dan langsung bisa dipakai tanpa akun. Kamu bisa memilih jenis usaha, mencari patokan di Solo, membandingkan kandidat ruko, lalu menyalin ringkasannya ke WhatsApp.",
  },
  {
    q: "Dari mana data bangunan, jalan, dan tempat usaha Solo berasal?",
    a: "Seluruh peta memadukan data terbuka Overture Maps (rilis November 2026), Foursquare Open Source Places (rilis November 2026, Apache 2.0), OpenStreetMap Overpass, dan Geoportal WFS Pemkot Surakarta. Gabungan itu memuat 349.006 tapak bangunan, 15.875 tempat usaha serta fasilitas umum di area inti, dan batas resmi Kota Surakarta seluas 46,5 km².",
  },
  {
    q: "Apakah skor tinggi berarti usaha saya pasti langsung ramai?",
    a: "Skor lokasi dihitung dari kondisi sekitar seperti jumlah rumah, kos, sekolah, dan usaha lain, lalu dibandingkan dengan jumlah saingan di radius 1 km. Hasil ini dipakai sebagai saringan awal sebelum kamu mengecek fisik ruko, parkir, dan harga sewanya.",
  },
  {
    q: "Bagaimana cara membandingkan 2 atau 3 calon ruko sekaligus?",
    a: "Klik area incaran di peta, lalu tekan tombol Bandingkan. Daftar kandidat tersimpan di browser hingga 3 lokasi dan bisa dibuka berdampingan dari tombol Bandingkan di bagian bawah peta.",
  },
  {
    q: "Kenapa cakupannya baru tersedia untuk Kota Solo?",
    a: "Untuk tahap awal, data dikhususkan bagi 469 area di dalam batas resmi Kota Surakarta agar hitungannya sesuai dengan pola kota Solo dan tidak tercampur wilayah kabupaten sekitar.",
  },
];

export function LandingPage({
  theme,
  onToggleTheme,
  categories,
  onOpenWorkspace,
  onOpenDataModal,
}: Props) {
  const [heroCategory, setHeroCategory] = useState<CategoryType>(ENABLED_CATEGORIES[0]);
  const [showcaseCategory, setShowcaseCategory] = useState<CategoryType>(ENABLED_CATEGORIES[0]);

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [selectedSpot, setSelectedSpot] = useState<SearchResultItem | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const [previewCells, setPreviewCells] = useState<HexCellSummary[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [showcaseCells, setShowcaseCells] = useState<HexCellSummary[]>([]);
  const [loadingShowcase, setLoadingShowcase] = useState(true);

  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Close search dropdown on outside click or Escape
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Debounced search against Solo zones & POIs
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      searchLocations(query, 7, ctrl.signal)
        .then(setSearchResults)
        .catch(() => {
          /* ignore aborted search */
        });
    }, 160);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  // Live Solo comparison preview for Hero card
  useEffect(() => {
    const ctrl = new AbortController();
    setLoadingPreview(true);
    setPreviewError(null);
    fetchHexgrid(heroCategory, "all", ctrl.signal)
      .then((res) => setPreviewCells(res.cells))
      .catch((err) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          setPreviewError("Data contoh Solo belum termuat.");
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingPreview(false);
      });
    return () => ctrl.abort();
  }, [heroCategory]);

  // Live Solo case showcase for Section 3
  useEffect(() => {
    const ctrl = new AbortController();
    setLoadingShowcase(true);
    fetchHexgrid(showcaseCategory, "all", ctrl.signal)
      .then((res) => setShowcaseCells(res.cells))
      .catch(() => {
        /* fallback handled in UI */
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingShowcase(false);
      });
    return () => ctrl.abort();
  }, [showcaseCategory]);

  const pickContrastPair = (list: HexCellSummary[]) => {
    if (list.length === 0) return { crowded: null, best: null };
    const crowded = [...list].sort((a, b) => b.cannibalization_risk - a.cannibalization_risk)[0];
    const safePool = list.filter((c) => c.cannibalization_risk < 45);
    const best = [...(safePool.length > 0 ? safePool : list)].sort(
      (a, b) => b.net_feasibility - a.net_feasibility
    )[0];
    return { crowded, best };
  };

  const heroPair = pickContrastPair(previewCells);
  const showcasePair = pickContrastPair(showcaseCells);
  const categoryList: CategoryType[] =
    categories.length > 0
      ? categories.map((c) => c.category)
      : ENABLED_CATEGORIES;
  const categoryKey = categoryList.join(",");
  const singleCategoryMode = isSingleCategoryMode(categoryList);

  useEffect(() => {
    const allowed = categoryKey.split(",") as CategoryType[];
    const fallback = allowed[0];
    if (!fallback) return;
    setHeroCategory((prev) => (allowed.includes(prev) ? prev : fallback));
    setShowcaseCategory((prev) => (allowed.includes(prev) ? prev : fallback));
  }, [categoryKey]);

  const handleInstantSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = selectedSpot ?? searchResults[0];
    onOpenWorkspace({
      category: heroCategory,
      h3Id: chosen?.h3_id,
    });
  };

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Minimal Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-xs">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                {BRAND.name}
              </span>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
                {BRAND.city}
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#cara-kerja" className="hover:text-teal-700 dark:hover:text-teal-300 transition">
              Cara Kerja
            </a>
            <a href="#contoh-solo" className="hover:text-teal-700 dark:hover:text-teal-300 transition">
              Contoh Solo
            </a>
            <a href="#pertanyaan" className="hover:text-teal-700 dark:hover:text-teal-300 transition">
              Pertanyaan
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white transition"
              aria-label="Ganti tema tampilan"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onOpenWorkspace({ category: heroCategory })}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-teal-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 transition"
            >
              Buka Peta Solo
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Section 1: Asymmetric Split Hero + Instant Entry */}
        <section className="mx-auto max-w-6xl px-4 pt-10 pb-14 sm:px-6 lg:pt-14 lg:pb-20">
          <div className="grid items-start gap-10 lg:grid-cols-12">
            {/* Left Column: Value Prop + Instant Entry Form */}
            <div className="lg:col-span-7 space-y-6">
              <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl sm:leading-[1.12] dark:text-white">
                Cek keramaian dan saingan sebelum teken sewa tempat di Solo.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
                Sebelum membayar sewa ruko untuk satu atau dua tahun, cek dulu seberapa ramai
                pembelinya dan seberapa padat saingannya. Jika titik incaran sudah terlalu sesak,
                kamu bisa melihat saran blok tetangga yang lebih lega dalam jarak di bawah 1 km.
              </p>

              {/* Instant Entry Form */}
              <form
                onSubmit={handleInstantSubmit}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {singleCategoryMode
                      ? "1. Jenis usaha yang dianalisis"
                      : "1. Pilih jenis usaha yang ingin dibuka"}
                  </div>
                  {singleCategoryMode ? (
                    (() => {
                      const cat = categoryList[0] ?? "coffee_shop";
                      const Icon = CATEGORY_ICONS[cat];
                      return (
                        <div className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                          <span>{CATEGORY_UI[cat].label}</span>
                          <span className="text-[11px] font-normal text-teal-700/80 dark:text-teal-300/80">
                            · {CATEGORY_UI[cat].shortDesc}
                          </span>
                        </div>
                      );
                    })()
                  ) : (
                    <div
                      className={`grid gap-2 ${
                        categoryList.length === 2 ? "grid-cols-2" : "grid-cols-3"
                      }`}
                    >
                      {categoryList.map((cat) => {
                        const active = heroCategory === cat;
                        const Icon = CATEGORY_ICONS[cat];
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setHeroCategory(cat)}
                            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                              active
                                ? "bg-teal-600 text-white shadow-xs"
                                : "border border-slate-200 bg-stone-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{CATEGORY_UI[cat].label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div ref={searchWrapRef} className="relative">
                  <label
                    htmlFor="landing-solo-search"
                    className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    2. Ketik kawasan atau patokan Solo incaranmu (opsional)
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        id="landing-solo-search"
                        type="text"
                        value={query}
                        onFocus={() => setDropdownOpen(true)}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setSelectedSpot(null);
                          setDropdownOpen(true);
                        }}
                        placeholder="Misal: Slamet Riyadi, UNS, Manahan..."
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-stone-50/70 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-teal-400"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-500 transition"
                    >
                      Cek Lokasi Sekarang
                    </button>
                  </div>

                  {dropdownOpen && searchResults.length > 0 && (
                    <div className="absolute left-0 right-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                      {searchResults.map((item) => (
                        <button
                          key={`${item.kind}-${item.h3_id}-${item.label}`}
                          type="button"
                          onClick={() => {
                            setSelectedSpot(item);
                            setQuery(item.label);
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-teal-50 dark:hover:bg-slate-800 transition"
                        >
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.sublabel}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                            Pilih
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                    Gratis tanpa daftar
                  </span>
                  <span>469 area resmi Kota Surakarta</span>
                  <span>349.006 data bangunan nyata</span>
                </div>
              </form>
            </div>

            {/* Right Column: Real Solo Comparison Preview Card */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                      Data Nyata Solo
                    </div>
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                      Perbandingan 2 Titik di Solo ({CATEGORY_UI[heroCategory].label})
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenDataModal}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <Info className="h-3 w-3 text-teal-600 dark:text-teal-400" />
                    Sumber Data
                  </button>
                </div>

                {loadingPreview ? (
                  <div className="space-y-3 py-4">
                    <div className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                    <div className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                  </div>
                ) : previewError ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                    {previewError}
                  </div>
                ) : heroPair.crowded && heroPair.best ? (
                  <div className="space-y-3">
                    {/* Crowded Spot */}
                    <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5 dark:border-rose-500/30 dark:bg-rose-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                          Terlalu Padat Saingan
                        </span>
                        <span className="text-xs font-bold tabular-nums text-rose-700 dark:text-rose-300">
                          Saingan {heroPair.crowded.cannibalization_risk.toFixed(0)}%
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
                        {heroPair.crowded.zone_name}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <span>
                          {heroPair.crowded.target_count} gerai sejenis di sel ini · Porsi +1:{" "}
                          <strong>{heroPair.crowded.post_entry_market_share.toFixed(0)}%</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWorkspace({
                              category: heroCategory,
                              h3Id: heroPair.crowded?.h3_id,
                            })
                          }
                          className="font-semibold text-teal-700 hover:underline dark:text-teal-300"
                        >
                          Cek di peta
                        </button>
                      </div>
                    </div>

                    {/* Recommended Open Spot */}
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                          Peluang Lebih Lega
                        </span>
                        <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                          Skor Lokasi {heroPair.best.net_feasibility.toFixed(0)}/100
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
                        {heroPair.best.zone_name}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <span>
                          Saingan {heroPair.best.cannibalization_risk.toFixed(0)}% · Porsi +1:{" "}
                          <strong>{heroPair.best.post_entry_market_share.toFixed(0)}%</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWorkspace({
                              category: heroCategory,
                              h3Id: heroPair.best?.h3_id,
                            })
                          }
                          className="font-semibold text-teal-700 hover:underline dark:text-teal-300"
                        >
                          Buka titik ini
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Editorial Contrast (Varied Rhythm) */}
        <section
          id="cara-kerja"
          className="border-y border-slate-200/80 bg-white py-14 dark:border-slate-800 dark:bg-slate-900/50"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                Beda tipis di peta, beda jauh nasib omzet bulanan.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Sering kali usaha sepi padahal produknya enak, sebab ruko yang disewa terlalu dekat
                dengan banyak saingan atau jauh dari permukiman pembeli.
              </p>
            </div>

            <div className="mt-8 grid gap-6 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-stone-50 p-6 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  Kebiasaan Lama: Survei Tebak-Tebakan
                </div>
                <ul className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300">
                  <li>Mengira jalan ramai pasti cocok, padahal dalam 1 km sudah ada belasan kompetitor.</li>
                  <li>Sulit menghitung seberapa padat rumah, kos, dan kampus di balik deretan ruko.</li>
                  <li>Baru sadar lokasi kurang pas setelah kontrak sewa 1 sampai 2 tahun terlanjur dibayar.</li>
                </ul>
              </div>

              <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-6 dark:border-teal-500/30 dark:bg-teal-950/20">
                <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                  Dengan LokaPas: Saring Sebelum Sewa
                </div>
                <ul className="mt-4 space-y-3 text-sm text-slate-700 dark:text-slate-200">
                  <li className="flex items-start gap-2.5">
                    <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                    <span>
                      <strong>Ukur porsi pembeli (+1 gerai):</strong> hitung perkiraan porsi pasar
                      yang realistis jika kamu membuka 1 gerai baru di titik tersebut.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Compass className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                    <span>
                      <strong>Cari lokasi geser &lt; 1 km:</strong> jika titik incaran terlalu
                      padat, lihat saran blok tetangga di bawah 1 km yang saingannya lebih sedikit.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Store className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                    <span>
                      <strong>Bandingkan 2 hingga 3 ruko &amp; kirim WA:</strong> simpan kandidat
                      ruko, lalu salin ringkasannya ke WhatsApp untuk dibahas bersama rekan usaha.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Interactive Live Showcase by Category */}
        <section id="contoh-solo" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                Lihat kondisi nyata di Kota Solo sekarang
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                Ganti jenis usaha untuk membandingkan titik paling padat dan titik peluang terbaik
                dari 469 area Kota Surakarta.
              </p>
            </div>

            {singleCategoryMode ? (
              (() => {
                const cat = categoryList[0] ?? "coffee_shop";
                const Icon = CATEGORY_ICONS[cat];
                return (
                  <div className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-50 px-3.5 py-1.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30">
                    <Icon className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                    <span>{CATEGORY_UI[cat].label}</span>
                  </div>
                );
              })()
            ) : (
              <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900">
                {categoryList.map((cat) => {
                  const active = showcaseCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setShowcaseCategory(cat)}
                      className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "bg-white text-slate-900 shadow-xs dark:bg-teal-600 dark:text-white"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                      }`}
                    >
                      {CATEGORY_UI[cat].label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-6 grid gap-5 md:grid-cols-2">
            {loadingShowcase || !showcasePair.crowded || !showcasePair.best ? (
              <>
                <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800" />
                <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800" />
              </>
            ) : (
              <>
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30">
                      Contoh Area Terlalu Padat
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
                      Saingan {showcasePair.crowded.cannibalization_risk.toFixed(0)}%
                    </span>
                  </div>
                  <h3 className="mt-3 text-lg font-extrabold text-slate-900 dark:text-white">
                    {showcasePair.crowded.zone_name}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Sudah ada {showcasePair.crowded.target_count} gerai sejenis di titik ini.
                    Potensi ramai {showcasePair.crowded.suitability_score.toFixed(0)}%, tetapi
                    estimasi porsi pasar tersisa sekitar{" "}
                    {showcasePair.crowded.post_entry_market_share.toFixed(0)}%.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenWorkspace({
                        category: showcaseCategory,
                        h3Id: showcasePair.crowded?.h3_id,
                      })
                    }
                    className="mt-4 inline-flex min-h-[40px] items-center rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 transition"
                  >
                    Cari titik geser dari sini
                  </button>
                </div>

                <div className="rounded-2xl border border-teal-200 bg-white p-6 shadow-2xs dark:border-teal-500/40 dark:bg-slate-900">
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                      Contoh Peluang Terbuka
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-teal-700 dark:text-teal-300">
                      Skor Lokasi {showcasePair.best.net_feasibility.toFixed(0)}/100
                    </span>
                  </div>
                  <h3 className="mt-3 text-lg font-extrabold text-slate-900 dark:text-white">
                    {showcasePair.best.zone_name}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Potensi ramai {showcasePair.best.suitability_score.toFixed(0)}% dengan tingkat
                    saingan lebih lega ({showcasePair.best.cannibalization_risk.toFixed(0)}%) dan
                    estimasi porsi pasar {showcasePair.best.post_entry_market_share.toFixed(0)}%.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenWorkspace({
                        category: showcaseCategory,
                        h3Id: showcasePair.best?.h3_id,
                      })
                    }
                    className="mt-4 inline-flex min-h-[40px] items-center rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-500 transition"
                  >
                    Lihat titik ini di peta
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Section 4: Product-Specific FAQ Accordion */}
        <section
          id="pertanyaan"
          className="border-t border-slate-200/80 bg-white py-14 dark:border-slate-800 dark:bg-slate-900/50"
        >
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Pertanyaan yang Sering Muncul
            </h2>
            <div className="mt-6 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-stone-50/50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/60">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left text-sm font-bold text-slate-900 hover:bg-slate-100/70 dark:text-white dark:hover:bg-slate-900 transition"
                    >
                      <span>{item.q}</span>
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                      )}
                    </button>
                    {isOpen && (
                      <p className="px-5 pb-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {item.a}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 5: Focused Closing CTA */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-teal-700 px-6 py-8 text-white sm:flex-row sm:items-center sm:px-8">
            <div>
              <h2 className="text-xl font-extrabold sm:text-2xl">
                Sudah punya 2 atau 3 kandidat ruko di Solo?
              </h2>
              <p className="mt-1 text-sm text-teal-100">
                Cek skornya dulu dan simpan perbandingannya sebagai bahan pertimbangan saat negosiasi sewa.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenWorkspace({ category: heroCategory })}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-teal-800 shadow-sm hover:bg-teal-50 transition"
            >
              Buka Peta Interaktif Solo
            </button>
          </div>
        </section>
      </main>

      {/* Compact Single-Row Footer */}
      <footer className="border-t border-slate-200 bg-white py-6 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:px-6 dark:text-slate-400">
          <div className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
            <span>{BRAND.name}</span>
            <span>·</span>
            <span>Panduan Lokasi Usaha {BRAND.cityFormal}</span>
          </div>
          <button
            type="button"
            onClick={onOpenDataModal}
            className="font-semibold text-teal-700 hover:underline dark:text-teal-300"
          >
            Tentang Data &amp; Validasi
          </button>
        </div>
      </footer>
    </div>
  );
}
