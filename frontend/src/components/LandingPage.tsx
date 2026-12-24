import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Coffee,
  Moon,
  RefreshCw,
  Shirt,
  Store,
  Sun,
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
  UserResponse,
} from "../types/geopulse";

interface Props {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  categories: CategoryMetrics[];
  onOpenWorkspace: (opts?: { category?: CategoryType; h3Id?: string }) => void;
  onOpenDataModal: () => void;
  user?: UserResponse | null;
  projectCount?: number;
  onOpenProjects?: () => void;
  onOpenAuth?: () => void;
}

const CATEGORY_ICONS: Record<CategoryType, typeof Coffee> = {
  coffee_shop: Coffee,
  laundry: Shirt,
  minimarket: Store,
};

type CorridorKey = "slamet" | "uns" | "manahan";

const CORRIDOR_META: Record<
  CorridorKey,
  {
    label: string;
    title: string;
    keywords: string[];
    desc: string;
  }
> = {
  slamet: {
    label: "Slamet Riyadi",
    title: "Koridor Slamet Riyadi & Keprabon",
    keywords: ["keprabon", "slamet", "timuran", "kepatihan", "sriwedari", "purwosari"],
    desc: "Poros komersial utama Kota Surakarta dengan keramaian tinggi, namun sebagian blok sudah padat saingan. Geser tipis ke jalan penghubung sering memberi porsi pasar lebih lega.",
  },
  uns: {
    label: "UNS Kentingan",
    title: "Kawasan Kampus UNS Kentingan",
    keywords: ["kentingan", "jebres", "pucangsawit", "mojosongo", "ngoresan"],
    desc: "Basis mahasiswa dan kos aktif sepanjang hari. Perhatikan sebaran saingan di radius 1 km agar tidak berebut pasar pada satu ruas gerbang yang sama.",
  },
  manahan: {
    label: "Manahan",
    title: "Kawasan Manahan & Banjarsari",
    keywords: ["manahan", "banjarsari", "mangkubumen", "gilingan", "sumber"],
    desc: "Kawasan hunian menengah atas, olahraga, dan akses arteri lebar. Cocok untuk menguji keseimbangan antara biaya sewa koridor dan potensi pembeli tetap.",
  },
};

const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: "Apa yang gratis tanpa akun dan apa yang butuh masuk akun?",
    a: "Menjelajahi peta 469 area Solo, mengecek skor lokasi, mencari saran geser di bawah 1 km, membandingkan maksimal 3 titik di browser, serta menyalin ringkasan WhatsApp gratis tanpa akun. Jika ingin menyimpan lebih dari 3 ruko, mencatat harga sewa, dan memantau kompetitor baru melalui Radar Cabang, kamu perlu masuk akun.",
  },
  {
    q: "Dari mana sumber data bangunan, jalan, dan tempat usaha Solo?",
    a: "Seluruh peta memadukan data terbuka Overture Maps, Foursquare Open Source Places, OpenStreetMap Overpass, Kontur H3, dan Geoportal WFS Pemkot Surakarta (pola ruang RDTR, halte BST, dan kelas koridor Perwali Surakarta No. 24/2024).",
  },
  {
    q: "Apakah skor tinggi menjamin omzet ramai?",
    a: "Skor lokasi merangkum kondisi lingkungan sekitar seperti hunian, sekolah, keramaian usaha lain, dan kepadatan saingan radius 1 km. Gunakan sebagai saringan awal sebelum kamu mengecek kondisi fisik ruko, parkir, dan harga sewanya secara langsung.",
  },
  {
    q: "Seberapa akurat proyeksi 3 sampai 12 bulan ke depan?",
    a: "Proyeksi masa depan hanya ditampilkan ketika rekaman historis area memiliki cukup periode dan lulus uji validasi dibandingkan patokan tetap. Bila data historis masih sedikit, LokaPas akan menyatakannya secara terbuka tanpa mengarang angka proyeksi.",
  },
  {
    q: "Kenapa baru tersedia untuk Kota Surakarta?",
    a: "Tahap ini difokuskan pada 469 sel heksagon H3 di dalam batas resmi Kota Surakarta seluas 46,5 km² agar pemodelan kepadatan, regulasi RDTR, dan rekomendasi geser tetap presisi tanpa tercampur wilayah kabupaten sekitar.",
  },
];

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function getRiskColor(risk: number): string {
  if (risk < 35) return "var(--status-safe)";
  if (risk < 65) return "var(--accent)";
  return "var(--status-danger)";
}

export function LandingPage({
  theme,
  onToggleTheme,
  categories,
  onOpenWorkspace,
  onOpenDataModal,
  user,
  projectCount = 0,
  onOpenProjects,
  onOpenAuth,
}: Props) {
  const [heroCategory, setHeroCategory] = useState<CategoryType>(ENABLED_CATEGORIES[0]);
  const [activeCorridor, setActiveCorridor] = useState<CorridorKey>("slamet");

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [selectedSpot, setSelectedSpot] = useState<SearchResultItem | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const [cells, setCells] = useState<HexCellSummary[]>([]);
  const [loadingCells, setLoadingCells] = useState(true);
  const [cellsError, setCellsError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [openFaq, setOpenFaq] = useState<number | null>(0);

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
  }, [categoryKey]);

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

  useEffect(() => {
    const ctrl = new AbortController();
    setLoadingCells(true);
    setCellsError(null);
    fetchHexgrid(heroCategory, "all", ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setCells(res.cells);
      })
      .catch((err) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          setCellsError("Data peta Solo belum berhasil dimuat dari server.");
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingCells(false);
      });
    return () => ctrl.abort();
  }, [heroCategory, reloadTick]);

  const handleRetryCells = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const heroPair = useMemo(() => {
    if (cells.length === 0) return { crowded: null, best: null };
    const crowded = [...cells].sort((a, b) => b.cannibalization_risk - a.cannibalization_risk)[0];
    const safePool = cells.filter((c) => c.cannibalization_risk < 45);
    const best = [...(safePool.length > 0 ? safePool : cells)].sort(
      (a, b) => b.net_feasibility - a.net_feasibility
    )[0];
    return { crowded, best };
  }, [cells]);

  const projectedCells = useMemo(() => {
    if (cells.length === 0) return [];
    const lats = cells.map((c) => c.lat);
    const lons = cells.map((c) => c.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const spanLon = Math.max(maxLon - minLon, 0.001);
    const spanLat = Math.max(maxLat - minLat, 0.001);

    const padX = 52;
    const padY = 44;
    const width = 560 - padX * 2;
    const height = 440 - padY * 2;

    return cells.map((cell) => ({
      cell,
      x: padX + ((cell.lon - minLon) / spanLon) * width,
      y: padY + ((maxLat - cell.lat) / spanLat) * height,
    }));
  }, [cells]);

  const heroPinCoords = useMemo(() => {
    if (!heroPair.crowded || !heroPair.best) return null;
    const p1 = projectedCells.find((p) => p.cell.h3_id === heroPair.crowded?.h3_id);
    const p2 = projectedCells.find((p) => p.cell.h3_id === heroPair.best?.h3_id);
    if (!p1 || !p2) return null;
    return { p1, p2 };
  }, [projectedCells, heroPair]);

  const corridorData = useMemo(() => {
    const meta = CORRIDOR_META[activeCorridor];
    if (cells.length === 0) return null;

    const matching = cells.filter((c) => {
      const hay = `${c.kelurahan_name} ${c.zone_name}`.toLowerCase();
      return meta.keywords.some((kw) => hay.includes(kw));
    });
    const pool = matching.length > 0 ? matching : cells;
    const sortedBest = [...pool].sort((a, b) => b.net_feasibility - a.net_feasibility);
    const sortedDense = [...pool].sort((a, b) => b.cannibalization_risk - a.cannibalization_risk);
    const primary = sortedBest[0];
    const contrast =
      sortedDense.find((c) => c.h3_id !== primary.h3_id) ?? sortedDense[0];

    return { meta, primary, contrast, sampleCount: pool.length };
  }, [cells, activeCorridor]);

  const activeCategoryLabel = CATEGORY_UI[heroCategory].label;
  const activeMetric = categories.find((c) => c.category === heroCategory);
  const totalAreas = activeMetric?.n_cells ?? (cells.length > 0 ? cells.length : 469);

  const handleInstantSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = selectedSpot ?? searchResults[0];
    onOpenWorkspace({
      category: heroCategory,
      h3Id: chosen?.h3_id,
    });
  };

  return (
    <div className="min-h-dvh bg-canvas text-fg">
      {/* 56px Solid Navbar */}
      <header className="sticky top-0 z-30 h-14 border-b border-line bg-surface">
        <div className="mx-auto flex h-full max-w-[1160px] items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-left"
            aria-label={`${BRAND.name} ${BRAND.city} Beranda`}
          >
            <svg
              className="h-[22px] w-[22px] shrink-0"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <polygon
                points="12,1.5 21.5,7 21.5,17 12,22.5 2.5,17 2.5,7"
                fill="var(--brand)"
              />
              <polygon
                points="12,6.5 17,9.4 17,14.6 12,17.5 7,14.6 7,9.4"
                fill="var(--surface-panel)"
                opacity="0.92"
              />
              <circle cx="12" cy="12" r="2.2" fill="var(--accent)" />
            </svg>
            <span className="font-display text-[18px] font-extrabold tracking-tight text-fg">
              {BRAND.name}
            </span>
            <span className="hidden h-3.5 w-px bg-line sm:inline-block" aria-hidden="true" />
            <span className="hidden text-xs font-medium text-fg-muted sm:inline">
              {BRAND.city}
            </span>
          </button>

          <nav
            className="hidden items-center gap-6 text-[13px] font-medium text-fg-secondary md:flex"
            aria-label="Navigasi beranda"
          >
            <a href="#cara-kerja" className="transition hover:text-fg">
              Cara Kerja
            </a>
            <a href="#koridor-solo" className="transition hover:text-fg">
              Koridor Solo
            </a>
            <a href="#pertanyaan" className="transition hover:text-fg">
              Pertanyaan
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {user ? (
              <button
                type="button"
                onClick={onOpenProjects}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg"
              >
                <span className="whitespace-nowrap">Proyek &amp; Radar</span>
                {projectCount > 0 && (
                  <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-brand-soft px-1.5 py-0.5 text-xs font-bold leading-none text-brand tabular-nums">
                    {projectCount}
                  </span>
                )}
              </button>
            ) : (
              (onOpenAuth || onOpenProjects) && (
                <button
                  type="button"
                  onClick={onOpenAuth ?? onOpenProjects}
                  className="inline-flex h-9 items-center rounded-[10px] px-3 text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg"
                >
                  Masuk
                </button>
              )
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-fg-secondary transition hover:bg-elevated hover:text-fg"
              aria-label="Ganti tema terang atau gelap"
              title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onOpenWorkspace({ category: heroCategory })}
              className="inline-flex h-9 items-center rounded-[10px] bg-brand px-3.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
            >
              Buka Peta
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Section 1: Asymmetric Split Hero (48% / 52%) */}
        <section className="mx-auto max-w-[1160px] px-4 pt-10 pb-14 sm:px-6 lg:grid lg:grid-cols-[48%_52%] lg:items-center lg:gap-11 lg:pt-12 lg:pb-16">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 text-xs font-semibold text-brand">
              <span className="h-0.5 w-5 bg-brand" aria-hidden="true" />
              {singleCategoryMode
                ? `Analisis Lokasi ${activeCategoryLabel}`
                : "Analisis Lokasi Usaha Kota Solo"}
            </div>

            <h1 className="font-display text-[32px] font-extrabold leading-[1.08] tracking-[-0.03em] text-fg sm:text-[42px] lg:text-[46px]">
              {singleCategoryMode
                ? `Cek keramaian dan saingan sebelum sewa lokasi ${activeCategoryLabel.toLowerCase()} di Solo.`
                : "Cek keramaian dan saingan sebelum sewa lokasi usaha di Solo."}
            </h1>

            <p className="mt-4 max-w-[470px] text-[15px] leading-relaxed text-fg-secondary">
              Peta interaktif {totalAreas} area heksagon di Kota Surakarta. Lihat tingkat
              persaingan, estimasi porsi pasar gerai baru, dan titik geser kurang dari 1 km yang
              lebih lega.
            </p>

            {/* Category picker ONLY shown when multi-category mode is enabled */}
            {!singleCategoryMode && (
              <div
                className="mt-5 inline-flex flex-wrap items-center gap-1 rounded-[10px] bg-elevated p-1"
                role="group"
                aria-label="Pilih kategori usaha"
              >
                {categoryList.map((cat) => {
                  const active = heroCategory === cat;
                  const Icon = CATEGORY_ICONS[cat];
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setHeroCategory(cat)}
                      aria-pressed={active}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "bg-brand text-brand-fg shadow-xs"
                          : "text-fg-secondary hover:text-fg"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{CATEGORY_UI[cat].label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Instant Entry Bar */}
            <form onSubmit={handleInstantSubmit} className="mt-6 max-w-[500px]">
              <div ref={searchWrapRef} className="relative">
                <div className="flex flex-col gap-2 rounded-[14px] border border-line bg-surface p-1.5 sm:flex-row sm:items-center">
                  <label htmlFor="landing-solo-search" className="sr-only">
                    Cari patokan di Solo
                  </label>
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
                    placeholder="Ketik patokan: UNS, Slamet Riyadi, Manahan..."
                    className="min-h-[42px] min-w-0 flex-1 bg-transparent px-3 text-[14px] text-fg placeholder:text-fg-muted focus:outline-hidden"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
                  >
                    Cek Lokasi Sekarang
                  </button>
                </div>

                {dropdownOpen && searchResults.length > 0 && (
                  <div
                    role="listbox"
                    className="absolute left-0 right-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-[12px] border border-line bg-surface p-1 shadow-lg"
                  >
                    {searchResults.map((item) => (
                      <button
                        key={`${item.kind}-${item.h3_id}-${item.label}`}
                        type="button"
                        role="option"
                        aria-selected={selectedSpot?.h3_id === item.h3_id}
                        onClick={() => {
                          setSelectedSpot(item);
                          setQuery(item.label);
                          setDropdownOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] transition hover:bg-elevated"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-fg">{item.label}</div>
                          <div className="truncate text-xs text-fg-muted">{item.sublabel}</div>
                        </div>
                        <span className="shrink-0 text-xs font-semibold text-brand">Pilih</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </form>

            {/* Quick Jump Links */}
            <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
              <span>Coba langsung:</span>
              {heroPair.best && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenWorkspace({
                      category: heroCategory,
                      h3Id: heroPair.best?.h3_id,
                    })
                  }
                  className="border-b border-dashed border-line font-medium text-fg-secondary transition hover:border-brand hover:text-brand"
                >
                  {heroPair.best.kelurahan_name || heroPair.best.zone_name}
                </button>
              )}
              {heroPair.crowded && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenWorkspace({
                      category: heroCategory,
                      h3Id: heroPair.crowded?.h3_id,
                    })
                  }
                  className="border-b border-dashed border-line font-medium text-fg-secondary transition hover:border-brand hover:text-brand"
                >
                  {heroPair.crowded.kelurahan_name || heroPair.crowded.zone_name}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenWorkspace({ category: heroCategory })}
                className="border-b border-dashed border-line font-medium text-fg-secondary transition hover:border-brand hover:text-brand"
              >
                Semua {totalAreas} area
              </button>
            </div>

            <p className="mt-5 max-w-[470px] border-t border-line pt-4 text-[13px] text-fg-muted tabular-nums">
              <strong className="font-semibold text-fg">{totalAreas} area terukur</strong> di 5
              kecamatan Kota Surakarta. Data terbuka <strong>349.006 tapak bangunan</strong>.
              Jelajahi peta dan bandingkan 3 titik gratis tanpa akun.
            </p>
          </div>

          {/* Right Column: Interactive Stylized Surakarta SVG Hex Preview */}
          <div className="mt-8 lg:mt-0">
            <div
              className="relative aspect-[4/3.15] overflow-hidden rounded-[14px] border border-line"
              style={{ background: "var(--map-bg)" }}
              aria-label={`Pratinjau peta sebaran ${activeCategoryLabel} Kota Solo`}
            >
              <div className="absolute top-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-fg-secondary">
                <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
                Pratinjau Interaktif Solo
              </div>

              {loadingCells ? (
                <div className="flex h-full items-center justify-center p-6 text-[13px] text-fg-muted">
                  Memuat pratinjau sebaran Kota Surakarta...
                </div>
              ) : cellsError ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-6 w-6 text-status-danger" aria-hidden="true" />
                  <p className="max-w-xs text-[13px] text-fg-secondary">{cellsError}</p>
                  <button
                    type="button"
                    onClick={handleRetryCells}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-fg transition hover:bg-elevated"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Coba Lagi
                  </button>
                </div>
              ) : (
                <>
                  <svg
                    viewBox="0 0 560 440"
                    className="h-full w-full"
                    role="img"
                    aria-label="Peta skematis Kota Surakarta dengan perbandingan titik padat dan alternatif lebih lega"
                  >
                    <rect width="560" height="440" fill="var(--map-bg)" />
                    <path
                      d="M490,0 C510,110 470,220 530,330 C548,370 535,410 515,440"
                      stroke="var(--map-river)"
                      strokeWidth="32"
                      fill="none"
                      strokeLinecap="round"
                    />
                    <path
                      d="M36,255 C180,252 320,254 492,265"
                      stroke="var(--map-road-major)"
                      strokeWidth="6.5"
                      fill="none"
                    />
                    <path
                      d="M45,168 C190,156 345,156 515,178"
                      stroke="var(--map-road-major)"
                      strokeWidth="4.5"
                      fill="none"
                    />
                    <path
                      d="M286,20 C284,150 280,280 278,420"
                      stroke="var(--map-road-major)"
                      strokeWidth="4"
                      fill="none"
                    />

                    {projectedCells.map(({ cell, x, y }) => {
                      const isCrowded = cell.h3_id === heroPair.crowded?.h3_id;
                      const isBest = cell.h3_id === heroPair.best?.h3_id;
                      const highlighted = isCrowded || isBest;
                      return (
                        <polygon
                          key={cell.h3_id}
                          points={hexPoints(x, y, highlighted ? 13 : 9)}
                          fill={getRiskColor(cell.cannibalization_risk)}
                          opacity={highlighted ? 0.92 : 0.45}
                          stroke="var(--map-hex-stroke)"
                          strokeWidth={highlighted ? 2.2 : 0.8}
                          style={{ cursor: "pointer" }}
                          onClick={() =>
                            onOpenWorkspace({
                              category: heroCategory,
                              h3Id: cell.h3_id,
                            })
                          }
                        >
                          <title>
                            {cell.zone_name} · Skor {cell.net_feasibility.toFixed(0)}/100 · Saingan{" "}
                            {cell.cannibalization_risk.toFixed(0)}%
                          </title>
                        </polygon>
                      );
                    })}

                    {heroPinCoords && (
                      <>
                        <path
                          d={`M${heroPinCoords.p1.x.toFixed(1)},${heroPinCoords.p1.y.toFixed(1)} Q${((heroPinCoords.p1.x + heroPinCoords.p2.x) / 2).toFixed(1)},${(Math.min(heroPinCoords.p1.y, heroPinCoords.p2.y) - 42).toFixed(1)} ${heroPinCoords.p2.x.toFixed(1)},${heroPinCoords.p2.y.toFixed(1)}`}
                          fill="none"
                          stroke="var(--brand)"
                          strokeWidth="2.4"
                          strokeDasharray="6 4"
                        />
                        <circle
                          cx={heroPinCoords.p1.x}
                          cy={heroPinCoords.p1.y}
                          r="6"
                          fill="var(--status-danger)"
                          stroke="var(--surface-panel)"
                          strokeWidth="2"
                        />
                        <circle
                          cx={heroPinCoords.p2.x}
                          cy={heroPinCoords.p2.y}
                          r="6"
                          fill="var(--status-safe)"
                          stroke="var(--surface-panel)"
                          strokeWidth="2"
                        />
                      </>
                    )}

                    <text
                      x="110"
                      y="246"
                      fontSize="11"
                      fontWeight="600"
                      fill="var(--map-label)"
                      opacity="0.85"
                    >
                      Jl. Slamet Riyadi
                    </text>
                    <text
                      x="388"
                      y="338"
                      fontSize="11"
                      fontWeight="600"
                      fill="var(--map-label)"
                      opacity="0.75"
                    >
                      Bengawan Solo
                    </text>
                  </svg>

                  {heroPair.crowded && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenWorkspace({
                          category: heroCategory,
                          h3Id: heroPair.crowded?.h3_id,
                        })
                      }
                      className="absolute bottom-[68px] left-4 hidden max-w-[205px] rounded-[14px] border border-line bg-surface px-3 py-2.5 text-left shadow-lg transition hover:-translate-y-0.5 hover:border-brand sm:block"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold text-status-danger">
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-status-danger"
                          aria-hidden="true"
                        />
                        Titik Padat
                      </div>
                      <div className="mt-0.5 truncate text-[13px] font-bold text-fg">
                        {heroPair.crowded.zone_name}
                      </div>
                      <div className="text-xs text-fg-muted tabular-nums">
                        Saingan {heroPair.crowded.cannibalization_risk.toFixed(0)}% · Skor{" "}
                        {heroPair.crowded.net_feasibility.toFixed(0)}
                      </div>
                    </button>
                  )}

                  {heroPair.best && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenWorkspace({
                          category: heroCategory,
                          h3Id: heroPair.best?.h3_id,
                        })
                      }
                      className="absolute right-4 bottom-4 max-w-[220px] rounded-[14px] border border-line bg-surface px-3 py-2.5 text-left shadow-lg transition hover:-translate-y-0.5 hover:border-brand"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold text-status-safe">
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-status-safe"
                          aria-hidden="true"
                        />
                        Peluang Lebih Lega
                      </div>
                      <div className="mt-0.5 truncate text-[13px] font-bold text-fg">
                        {heroPair.best.zone_name}
                      </div>
                      <div className="text-xs text-fg-muted tabular-nums">
                        Saingan {heroPair.best.cannibalization_risk.toFixed(0)}% · Skor{" "}
                        {heroPair.best.net_feasibility.toFixed(0)}
                      </div>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: 2-Column Hairline Editorial Contrast (NO twin boxed cards) */}
        <section className="mx-auto max-w-[1160px] px-4 sm:px-6">
          <div className="grid border-y border-line md:grid-cols-2">
            <div className="py-8 md:py-9 md:pr-8">
              <div className="text-xs font-bold uppercase tracking-wider text-fg-muted">
                Cara Lama
              </div>
              <h2 className="mt-2 font-display text-[22px] font-bold tracking-tight text-fg">
                Menebak dari survei jalan kaki
              </h2>
              <ul className="mt-3.5 space-y-2.5 text-[14px] leading-relaxed text-fg-secondary">
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-danger" aria-hidden="true">
                    x
                  </span>
                  <span>
                    Terlihat ramai sore hari, padahal sudah banyak saingan dalam radius 1 km.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-danger" aria-hidden="true">
                    x
                  </span>
                  <span>
                    Sulit membandingkan penawaran sewa ruko antar kelurahan secara objektif.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-danger" aria-hidden="true">
                    x
                  </span>
                  <span>
                    Baru tahu ada kompetitor baru buka setelah terlanjur tanda tangan kontrak.
                  </span>
                </li>
              </ul>
            </div>

            <div className="border-t border-line py-8 md:border-t-0 md:border-l md:py-9 md:pl-8">
              <div className="text-xs font-bold uppercase tracking-wider text-brand">
                Dengan {BRAND.name} Solo
              </div>
              <h2 className="mt-2 font-display text-[22px] font-bold tracking-tight text-fg">
                Mengecek dengan peta &amp; hitungan porsi pasar
              </h2>
              <ul className="mt-3.5 space-y-2.5 text-[14px] leading-relaxed text-fg-secondary">
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-safe" aria-hidden="true">
                    +
                  </span>
                  <span>
                    Skor lokasi 0 sampai 100 dihitung dari warga sekitar, akses jalan, dan
                    kepadatan saingan.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-safe" aria-hidden="true">
                    +
                  </span>
                  <span>
                    Langsung diberi saran geser kurang dari 1 km yang lebih lega tanpa keluar dari
                    koridor utama.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 font-bold text-status-safe" aria-hidden="true">
                    +
                  </span>
                  <span>
                    Catat harga sewa terhadap kelas biaya kawasan dan pantau kompetitor baru lewat
                    Radar Cabang.
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Section 3: Interactive 3-Corridor Tabs */}
        <section id="koridor-solo" className="mx-auto max-w-[1160px] px-4 py-14 sm:px-6">
          <div className="mb-6">
            <h2 className="font-display text-[28px] font-bold leading-tight tracking-tight text-fg">
              Bandingkan tiga koridor nyata di Solo
            </h2>
            <p className="mt-1.5 text-[14px] text-fg-secondary">
              Pilih koridor untuk melihat beda skor, tingkat persaingan, dan peluang pergeseran
              berdasarkan data {activeCategoryLabel}.
            </p>
          </div>

          <div
            className="mb-7 flex gap-1 overflow-x-auto border-b border-line"
            role="tablist"
            aria-label="Pilih koridor Kota Solo"
          >
            {(Object.keys(CORRIDOR_META) as CorridorKey[]).map((key) => {
              const active = activeCorridor === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCorridor(key)}
                  className={`-mb-px min-h-[42px] whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[13px] font-semibold transition ${
                    active
                      ? "border-brand text-brand"
                      : "border-transparent text-fg-secondary hover:text-fg"
                  }`}
                >
                  {CORRIDOR_META[key].label}
                </button>
              );
            })}
          </div>

          {loadingCells ? (
            <div className="grid items-center gap-8 md:grid-cols-[1.05fr_0.95fr]">
              <div className="aspect-[16/10] animate-pulse rounded-[14px] border border-line bg-elevated" />
              <div className="space-y-3">
                <div className="h-7 w-2/3 animate-pulse rounded bg-elevated" />
                <div className="h-16 w-full animate-pulse rounded bg-elevated" />
                <div className="h-20 w-full animate-pulse rounded bg-elevated" />
              </div>
            </div>
          ) : cellsError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-status-danger/30 bg-status-danger-soft px-5 py-4 text-[13px] text-status-danger"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{cellsError}</span>
              </div>
              <button
                type="button"
                onClick={handleRetryCells}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-status-danger/40 bg-surface px-3.5 py-1.5 text-xs font-semibold text-fg transition hover:bg-elevated"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Coba Lagi
              </button>
            </div>
          ) : corridorData ? (
            <div className="grid items-center gap-8 md:grid-cols-[1.05fr_0.95fr]">
              <div
                className="relative aspect-[16/10] overflow-hidden rounded-[14px] border border-line"
                style={{ background: "var(--map-bg)" }}
              >
                <svg
                  viewBox="0 0 420 250"
                  className="h-full w-full"
                  role="img"
                  aria-label={`Peta ringkas ${corridorData.meta.title}`}
                >
                  <rect width="420" height="250" fill="var(--map-bg)" />
                  <path
                    d="M0,128 C120,122 280,118 420,132"
                    stroke="var(--map-road-major)"
                    strokeWidth="9"
                    fill="none"
                  />
                  <path
                    d="M195,0 L205,250"
                    stroke="var(--map-road-minor)"
                    strokeWidth="5"
                    fill="none"
                  />
                  <path
                    d="M126,120 Q210,56 294,126"
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth="2.4"
                    strokeDasharray="6 4"
                  />

                  <g
                    style={{ cursor: "pointer" }}
                    onClick={() =>
                      onOpenWorkspace({
                        category: heroCategory,
                        h3Id: corridorData.contrast.h3_id,
                      })
                    }
                  >
                    <polygon
                      points={hexPoints(126, 120, 28)}
                      fill={getRiskColor(corridorData.contrast.cannibalization_risk)}
                      opacity="0.82"
                      stroke="var(--surface-panel)"
                      strokeWidth="2"
                    />
                    <text
                      x="126"
                      y="166"
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--fg-primary)"
                    >
                      {(corridorData.contrast.kelurahan_name || corridorData.contrast.zone_name).slice(
                        0,
                        18
                      )}
                    </text>
                    <text
                      x="126"
                      y="182"
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--fg-secondary)"
                    >
                      Saingan {corridorData.contrast.cannibalization_risk.toFixed(0)}%
                    </text>
                  </g>

                  <g
                    style={{ cursor: "pointer" }}
                    onClick={() =>
                      onOpenWorkspace({
                        category: heroCategory,
                        h3Id: corridorData.primary.h3_id,
                      })
                    }
                  >
                    <polygon
                      points={hexPoints(294, 126, 28)}
                      fill={getRiskColor(corridorData.primary.cannibalization_risk)}
                      opacity="0.88"
                      stroke="var(--surface-panel)"
                      strokeWidth="2"
                    />
                    <text
                      x="294"
                      y="172"
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--fg-primary)"
                    >
                      {(corridorData.primary.kelurahan_name || corridorData.primary.zone_name).slice(
                        0,
                        18
                      )}
                    </text>
                    <text
                      x="294"
                      y="188"
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--fg-secondary)"
                    >
                      Skor {corridorData.primary.net_feasibility.toFixed(0)}/100
                    </text>
                  </g>
                </svg>
              </div>

              <div>
                <h3 className="font-display text-[22px] font-bold tracking-tight text-fg">
                  {corridorData.meta.title}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-fg-secondary">
                  {corridorData.meta.desc}
                </p>

                <div className="my-5 grid grid-cols-3 gap-4 border-y border-line py-4 tabular-nums">
                  <div>
                    <div className="text-xs text-fg-muted">Skor Terbaik</div>
                    <div className="mt-1 font-display text-[26px] font-bold leading-none text-fg">
                      {corridorData.primary.net_feasibility.toFixed(0)}
                      <span className="text-xs font-medium text-fg-muted">/100</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-fg-muted">Tingkat Saingan</div>
                    <div className="mt-1 font-display text-[26px] font-bold leading-none text-fg">
                      {corridorData.primary.cannibalization_risk.toFixed(0)}%
                    </div>
                    <div className="mt-1 text-xs text-fg-secondary">
                      {corridorData.primary.target_count} gerai di sel
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-fg-muted">Porsi +1 Gerai</div>
                    <div className="mt-1 font-display text-[26px] font-bold leading-none text-fg">
                      {corridorData.primary.post_entry_market_share.toFixed(0)}%
                    </div>
                    <div className="mt-1 text-xs text-fg-secondary">
                      {corridorData.primary.commercial_zone_tier}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onOpenWorkspace({
                      category: heroCategory,
                      h3Id: corridorData.primary.h3_id,
                    })
                  }
                  className="inline-flex min-h-[42px] items-center rounded-[10px] bg-brand px-4 py-2 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
                >
                  Buka Koridor Ini di Peta
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Section 4: 3-Stage Pra-Sewa -> Pasca-Buka Strip */}
        <section id="cara-kerja" className="mx-auto max-w-[1160px] px-4 py-6 sm:px-6">
          <div className="mb-6">
            <h2 className="font-display text-[28px] font-bold leading-tight tracking-tight text-fg">
              Satu alur dari survei awal sampai gerai berjalan
            </h2>
            <p className="mt-1.5 text-[14px] text-fg-secondary">
              Tidak berhenti di peta eksplorasi. Dipakai terus saat negosiasi sewa hingga memantau
              cabang.
            </p>
          </div>
          <div className="grid border-y border-line md:grid-cols-3">
            <div className="py-7 md:pr-6">
              <div className="font-mono text-xs font-medium text-accent">01 · PRA-SEWA</div>
              <h3 className="mt-2 font-display text-[17px] font-bold text-fg">
                Pilih titik &amp; bandingkan
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-fg-secondary">
                Cek skor lokasi, lihat titik geser kurang dari 1 km, dan simpan hingga 3 kandidat
                di Bandingkan Cepat tanpa login.
              </p>
            </div>
            <div className="border-t border-line py-7 md:border-t-0 md:border-l md:px-6">
              <div className="font-mono text-xs font-medium text-accent">02 · NEGOSIASI</div>
              <h3 className="mt-2 font-display text-[17px] font-bold text-fg">
                Catat sewa &amp; survei di Proyek
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-fg-secondary">
                Impor kandidat ke ruang Proyek Survei. Masukkan penawaran sewa per tahun untuk
                melihat beban per bulan dan kewajaran kawasan.
              </p>
            </div>
            <div className="border-t border-line py-7 md:border-t-0 md:border-l md:pl-6">
              <div className="font-mono text-xs font-medium text-accent">03 · PASCA-BUKA</div>
              <h3 className="mt-2 font-display text-[17px] font-bold text-fg">
                Pantau kompetitor baru lewat Radar
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-fg-secondary">
                Ubah status ruko menjadi Sudah Buka agar masuk Radar Cabang. Dapatkan sinyal saat
                ada kompetitor baru dalam radius 1 km.
              </p>
            </div>
          </div>
        </section>

        {/* Section 5: Honest 5-item v2 FAQ Accordion */}
        <section id="pertanyaan" className="mx-auto max-w-[1160px] px-4 py-14 sm:px-6">
          <div className="mb-6">
            <h2 className="font-display text-[28px] font-bold leading-tight tracking-tight text-fg">
              Pertanyaan yang sering diajukan
            </h2>
            <p className="mt-1.5 text-[14px] text-fg-secondary">
              Jawaban terbuka soal batasan data, biaya penggunaan, dan cakupan wilayah.
            </p>
          </div>

          <div className="divide-y divide-line border-y border-line">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex min-h-[54px] w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-semibold text-fg transition hover:text-brand"
                  >
                    <span>{item.q}</span>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                    )}
                  </button>
                  {isOpen && (
                    <p className="max-w-3xl pb-5 text-[14px] leading-relaxed text-fg-secondary">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mx-auto max-w-[1160px] px-4 pb-12 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-5 rounded-[14px] border border-line bg-surface p-6 sm:flex-row sm:items-center sm:p-8">
            <div>
              <h2 className="font-display text-[24px] font-bold tracking-tight text-fg">
                Siap cek lokasi incaranmu di Solo?
              </h2>
              <p className="mt-1 text-[14px] text-fg-secondary">
                Mulai dari patokan terdekat dan bandingkan maksimal 3 titik langsung di browser.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenWorkspace({ category: heroCategory })}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[10px] bg-brand px-5 py-2.5 text-[14px] font-semibold text-brand-fg transition hover:bg-brand-hover"
            >
              Buka Peta Solo
            </button>
          </div>
        </section>
      </main>

      {/* Compact Single-Row Footer */}
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-4 px-4 py-5 text-[13px] text-fg-muted sm:px-6">
          <div>
            <strong className="font-semibold text-fg">{BRAND.name}</strong> | Cakupan{" "}
            {BRAND.cityFormal}
            {singleCategoryMode ? `, khusus analisis ${activeCategoryLabel}.` : "."}
          </div>
          <button
            type="button"
            onClick={onOpenDataModal}
            className="font-semibold text-brand hover:underline"
          >
            Tentang Data &amp; Validasi
          </button>
        </div>
      </footer>
    </div>
  );
}
