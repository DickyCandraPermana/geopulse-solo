import { useEffect, useRef, useState } from "react";
import {
  Coffee,
  FolderKanban,
  Info,
  LogOut,
  MapPin,
  Moon,
  Search,
  Shirt,
  Store,
  Sun,
  X,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../config/categories";
import { searchLocations } from "../lib/api";
import type {
  CategoryMetrics,
  CategoryType,
  RadarAlertResponse,
  SearchResultItem,
  UserResponse,
} from "../types/geopulse";
import { AlertsBell } from "./AlertsBell";

interface Props {
  categories: CategoryMetrics[];
  selectedCategory: CategoryType;
  onSelectCategory: (cat: CategoryType) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenBenchmarks: () => void;
  onGoHome: () => void;
  onSelectSearchResult: (item: SearchResultItem) => void;
  cellCount: number;
  user: UserResponse | null;
  projectCount: number;
  onOpenProjects: () => void;
  onLogout: () => void;
  alerts: RadarAlertResponse[];
  loadingAlerts?: boolean;
  alertsError?: string | null;
  onRefreshAlerts?: () => void;
  onAlertRead: (updated: RadarAlertResponse) => void;
  onJumpToMonitor: (alert: RadarAlertResponse) => void;
}

const CATEGORY_ICONS: Record<CategoryType, typeof Coffee> = {
  coffee_shop: Coffee,
  laundry: Shirt,
  minimarket: Store,
};

export function TopControlBar({
  categories,
  selectedCategory,
  onSelectCategory,
  theme,
  onToggleTheme,
  onOpenBenchmarks,
  onGoHome,
  onSelectSearchResult,
  cellCount,
  user,
  projectCount,
  onOpenProjects,
  onLogout,
  alerts,
  loadingAlerts,
  alertsError,
  onRefreshAlerts,
  onAlertRead,
  onJumpToMonitor,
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
      : ENABLED_CATEGORIES;
  const singleCategoryMode = isSingleCategoryMode(categoryList);

  return (
    <header className="z-30 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white/95 px-4 py-2.5 shadow-xs dark:border-slate-800/90 dark:bg-slate-900/95">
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

      {/* Solo Landmark / Zone Search + Category Switcher */}
      <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:flex-nowrap">
        <div ref={searchWrapRef} className="relative flex-1 min-w-[200px] sm:w-64 lg:w-72">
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
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-teal-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSearchOpen(true);
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Hapus pencarian"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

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

        {/* Business Category Switcher / Single-Category Badge */}
        {singleCategoryMode ? (
          (() => {
            const cat = categoryList[0] ?? "coffee_shop";
            const Icon = CATEGORY_ICONS[cat];
            const ui = CATEGORY_UI[cat];
            return (
              <div
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30"
                title={ui.shortDesc}
              >
                <Icon className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <span>{ui.label}</span>
              </div>
            );
          })()
        ) : (
          <div
            className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 ring-1 ring-slate-200/80 dark:bg-slate-800/80 dark:ring-slate-700/80"
            role="group"
            aria-label="Pilih kategori usaha"
          >
            {categoryList.map((cat) => {
              const active = cat === selectedCategory;
              const Icon = CATEGORY_ICONS[cat];
              const ui = CATEGORY_UI[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => onSelectCategory(cat)}
                  aria-pressed={active}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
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
        )}
      </div>

      {/* Proyek, Data Info & Theme Controls */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpenProjects}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-50 px-2.5 py-1.5 text-xs font-bold text-teal-800 ring-1 ring-teal-200 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30 dark:hover:bg-teal-500/25 transition"
          title={
            user
              ? `Kelola proyek survei (${user.full_name || user.email})`
              : "Masuk untuk melihat proyek survei"
          }
        >
          <FolderKanban className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <span>Proyek Saya</span>
          {user && projectCount > 0 && (
            <span className="rounded-full bg-teal-600 px-1.5 py-0.2 text-[10px] font-bold text-white tabular-nums">
              {projectCount}
            </span>
          )}
        </button>

        {user && (
          <AlertsBell
            alerts={alerts}
            loading={loadingAlerts}
            error={alertsError}
            onRefresh={onRefreshAlerts}
            onAlertRead={onAlertRead}
            onJumpToMonitor={onJumpToMonitor}
          />
        )}

        {user && (
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-rose-50 hover:text-rose-700 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 transition"
            title={`Keluar (${user.email})`}
            aria-label="Keluar dari akun"
          >
            <LogOut className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenBenchmarks}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-800 dark:hover:bg-slate-800 transition"
          title="Pelajari sumber data dan cara kerja analisis"
        >
          <Info className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <span className="hidden sm:inline">Sumber Data</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:text-white transition"
          title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
          aria-label="Ganti tema tampilan"
        >
          {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
}
