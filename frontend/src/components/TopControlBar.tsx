import { useEffect, useRef, useState } from "react";
import {
  Box,
  Coffee,
  Flame,
  Info,
  Layers,
  MapPin,
  Moon,
  Search,
  Shirt,
  Store,
  Sun,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import { searchLocations } from "../lib/api";
import type {
  CategoryMetrics,
  CategoryType,
  RiskFilterType,
  SearchResultItem,
} from "../types/geopulse";

interface Props {
  categories: CategoryMetrics[];
  selectedCategory: CategoryType;
  onSelectCategory: (cat: CategoryType) => void;
  riskFilter: RiskFilterType;
  onChangeRiskFilter: (rf: RiskFilterType) => void;
  extruded: boolean;
  onToggleExtruded: () => void;
  showPois: boolean;
  onToggleShowPois: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onDemoHighestRisk: () => void;
  onOpenBenchmarks: () => void;
  onGoHome: () => void;
  onSelectSearchResult: (item: SearchResultItem) => void;
  cellCount: number;
}

const RISK_OPTIONS: { value: RiskFilterType; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "low", label: "Lega" },
  { value: "moderate", label: "Sedang" },
  { value: "high", label: "Padat" },
];

const CATEGORY_ICONS: Record<CategoryType, typeof Coffee> = {
  coffee_shop: Coffee,
  laundry: Shirt,
  minimarket: Store,
};

export function TopControlBar({
  categories,
  selectedCategory,
  onSelectCategory,
  riskFilter,
  onChangeRiskFilter,
  extruded,
  onToggleExtruded,
  showPois,
  onToggleShowPois,
  theme,
  onToggleTheme,
  onDemoHighestRisk,
  onOpenBenchmarks,
  onGoHome,
  onSelectSearchResult,
  cellCount,
}: Props) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSearchOpen(false);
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
      searchLocations(searchQuery, 8, ctrl.signal)
        .then(setSearchResults)
        .catch(() => {
          /* ignore aborted search */
        });
    }, 180);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  const categoryList: CategoryType[] =
    categories.length > 0
      ? categories.map((c) => c.category)
      : ["coffee_shop", "laundry", "minimarket"];

  return (
    <header className="z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white/95 px-4 py-2.5 shadow-xs dark:border-slate-800/90 dark:bg-slate-900/95">
      {/* Brand Lockup (returns to Landing Page) */}
      <button
        type="button"
        onClick={onGoHome}
        className="flex items-center gap-2.5 text-left rounded-xl pr-2 hover:opacity-90 transition"
        title="Kembali ke beranda LokaPas"
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm">
          <MapPin className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
              {BRAND.name}
            </span>
            <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
              {BRAND.city}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {BRAND.tagline} · {cellCount} area
          </p>
        </div>
      </button>

      {/* Solo Landmark / Zone Search */}
      <div ref={searchWrapRef} className="relative w-full sm:w-64 lg:w-72">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
        <input
          type="text"
          value={searchQuery}
          onFocus={() => setSearchOpen(true)}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchOpen(true);
          }}
          placeholder="Cari kawasan / patokan Solo..."
          aria-label="Cari kawasan atau patokan Solo"
          className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-teal-400"
        />

        {searchOpen && searchResults.length > 0 && (
          <div className="absolute left-0 right-0 z-40 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            {searchResults.map((item) => (
              <button
                key={`${item.kind}-${item.h3_id}-${item.label}`}
                type="button"
                onClick={() => {
                  setSearchQuery(item.label);
                  setSearchOpen(false);
                  onSelectSearchResult(item);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-teal-50 dark:hover:bg-slate-800 transition"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-900 dark:text-white">
                    {item.label}
                  </div>
                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {item.sublabel}
                  </div>
                </div>
                <span className="shrink-0 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                  Buka
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Business Category Switcher */}
      <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 ring-1 ring-slate-200/80 dark:bg-slate-800/80 dark:ring-slate-700/80">
        {categoryList.map((cat) => {
          const active = cat === selectedCategory;
          const Icon = CATEGORY_ICONS[cat];
          const ui = CATEGORY_UI[cat];
          return (
            <button
              key={cat}
              type="button"
              onClick={() => onSelectCategory(cat)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                active
                  ? "bg-teal-600 text-white shadow-xs dark:bg-teal-500/20 dark:text-teal-200 dark:ring-1 dark:ring-teal-500/40"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
              title={ui.shortDesc}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{ui.label}</span>
            </button>
          );
        })}
      </div>

      {/* Filters, Toggles, Theme & Demo */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="hidden xl:flex items-center gap-1 rounded-xl bg-slate-100 p-1 ring-1 ring-slate-200/80 dark:bg-slate-800/80 dark:ring-slate-700/80">
          {RISK_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChangeRiskFilter(opt.value)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                riskFilter === opt.value
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleExtruded}
          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${
            extruded
              ? "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-teal-500/40"
              : "bg-white text-slate-600 ring-slate-200 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800 dark:hover:text-slate-200"
          }`}
          title="Ubah tampilan peta 3D / datar"
        >
          <Box className="h-3.5 w-3.5" aria-hidden="true" />
          3D
        </button>

        <button
          type="button"
          onClick={onToggleShowPois}
          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${
            showPois
              ? "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-teal-500/40"
              : "bg-white text-slate-600 ring-slate-200 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800 dark:hover:text-slate-200"
          }`}
          title="Tampilkan tempat & saingan di sekitar lokasi terpilih"
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          Sekitar
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:text-white transition"
          title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
          aria-label="Ganti tema tampilan"
        >
          {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onOpenBenchmarks}
          className="hidden lg:inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:bg-slate-800 transition"
          title="Pelajari sumber data dan cara kerja analisis"
        >
          <Info className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          Sumber Data
        </button>

        <button
          type="button"
          onClick={onDemoHighestRisk}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100 dark:bg-rose-500/20 dark:text-rose-200 dark:ring-rose-500/40 dark:hover:bg-rose-500/30 transition"
        >
          <Flame className="h-3.5 w-3.5 text-amber-600 dark:text-rose-400" aria-hidden="true" />
          Contoh Area Padat
        </button>
      </div>
    </header>
  );
}
