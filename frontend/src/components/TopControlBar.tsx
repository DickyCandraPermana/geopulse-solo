import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Coffee,
  Info,
  LogOut,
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
import { countUnreadAlerts } from "../lib/monitors";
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
  totalCellCount?: number;
  user: UserResponse | null;
  projectCount: number;
  onOpenProjects: () => void;
  onOpenAuth?: () => void;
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

function getInitials(user: UserResponse): string {
  const source = (user.full_name || user.email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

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
  totalCellCount,
  user,
  projectCount,
  onOpenProjects,
  onOpenAuth,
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
  const [acctOpen, setAcctOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const acctWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (acctWrapRef.current && !acctWrapRef.current.contains(e.target as Node)) {
        setAcctOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setAcctOpen(false);
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        const isEditing =
          tag === "input" ||
          tag === "textarea" ||
          tag === "select" ||
          target?.isContentEditable;
        if (!isEditing) {
          e.preventDefault();
          searchInputRef.current?.focus();
          setSearchOpen(true);
        }
      }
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
  const unreadCount = countUnreadAlerts(alerts);
  const isFiltered =
    typeof totalCellCount === "number" &&
    totalCellCount > 0 &&
    cellCount !== totalCellCount;

  const areaCountLabel = isFiltered
    ? `${cellCount} dari ${totalCellCount} area`
    : `${cellCount} area`;

  return (
    <header className="z-30 flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5 sm:min-h-[56px] sm:flex-nowrap sm:gap-3 sm:px-5 sm:py-0">
      <h1 className="sr-only">
        Peta Analisis Lokasi {CATEGORY_UI[selectedCategory].label} {BRAND.city}
      </h1>

      {/* Left: Brand mark + unified route tabs */}
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
        <button
          type="button"
          onClick={onGoHome}
          className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] pr-1 text-left transition hover:opacity-85"
          title="Kembali ke beranda LokaPas"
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
          <span className="font-display text-[17px] font-extrabold tracking-tight text-fg">
            {BRAND.name}
          </span>
          <span
            className="hidden h-3.5 w-px bg-line md:inline-block"
            aria-hidden="true"
          />
          <span className="hidden text-xs font-medium text-fg-muted md:inline">
            {BRAND.city}
          </span>
        </button>

        <nav
          className="flex items-center gap-0.5 sm:gap-1"
          aria-label="Navigasi ruang kerja"
        >
          <span
            aria-current="page"
            className="relative inline-flex h-9 items-center px-2 text-xs font-semibold text-brand sm:px-2.5 sm:text-[13px]"
          >
            Peta Lokasi
            <span
              className="absolute right-2 -bottom-[9px] left-2 h-[2px] bg-brand sm:-bottom-[10px]"
              aria-hidden="true"
            />
          </span>
          <button
            type="button"
            onClick={onOpenProjects}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2 text-xs font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg sm:px-2.5 sm:text-[13px]"
            title={
              user
                ? `Kelola proyek survei & radar (${user.full_name || user.email})`
                : "Masuk untuk membuka proyek survei & radar"
            }
          >
            <span className="whitespace-nowrap">Proyek &amp; Radar</span>
            {user && unreadCount > 0 ? (
              <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-danger px-1.5 py-0.5 text-xs font-bold leading-none text-white tabular-nums dark:text-brand-fg">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : user && projectCount > 0 ? (
              <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-brand-soft px-1.5 py-0.5 text-xs font-bold leading-none text-brand tabular-nums">
                {projectCount}
              </span>
            ) : null}
          </button>
        </nav>
      </div>

      {/* Center: Landmark Search (desktop inline; mobile full-width row) */}
      <div
        ref={searchWrapRef}
        className="relative order-3 w-full sm:order-none sm:max-w-[320px] sm:flex-1"
        role="combobox"
        aria-expanded={searchOpen && searchResults.length > 0}
        aria-haspopup="listbox"
        aria-owns="topbar-search-listbox"
      >
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
          aria-hidden="true"
        />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onFocus={() => setSearchOpen(true)}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchOpen(true);
          }}
          placeholder="Cari kawasan / patokan Solo..."
          aria-label="Cari kawasan atau patokan Solo"
          className="h-9 w-full rounded-[10px] border border-transparent bg-elevated pl-9 pr-9 text-[13px] text-fg placeholder:text-fg-muted transition focus:border-brand focus:bg-surface focus:outline-hidden"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSearchOpen(true);
              searchInputRef.current?.focus();
            }}
            className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-[8px] text-fg-muted transition hover:bg-surface hover:text-fg"
            aria-label="Hapus pencarian"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-none text-fg-muted sm:inline-block"
          >
            /
          </kbd>
        )}

        {searchOpen && searchResults.length > 0 && (
          <div
            id="topbar-search-listbox"
            role="listbox"
            className="absolute left-0 right-0 z-50 mt-1.5 max-h-64 overflow-y-auto rounded-[12px] border border-line bg-surface p-1 shadow-lg"
          >
            {searchResults.map((item) => (
              <button
                key={`${item.kind}-${item.h3_id}-${item.label}`}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  setSearchQuery(item.label);
                  setSearchOpen(false);
                  onSelectSearchResult(item);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] transition hover:bg-elevated"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-fg">{item.label}</div>
                  <div className="truncate text-xs text-fg-muted">{item.sublabel}</div>
                </div>
                <span className="shrink-0 text-xs font-semibold text-brand">Buka</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: Category scope, area count, Sumber Data, Alerts/Account */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <span className="hidden text-xs font-medium text-fg-muted tabular-nums xl:inline">
          {areaCountLabel}
        </span>

        {singleCategoryMode ? (
          (() => {
            const cat = categoryList[0] ?? "coffee_shop";
            const Icon = CATEGORY_ICONS[cat];
            const ui = CATEGORY_UI[cat];
            return (
              <div
                className="hidden items-center gap-1.5 rounded-full bg-elevated px-2.5 py-1 text-xs font-semibold text-fg-secondary lg:inline-flex"
                title={ui.shortDesc}
              >
                <Icon className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                <span>{ui.label}</span>
              </div>
            );
          })()
        ) : (
          <div
            className="hidden items-center gap-0.5 rounded-[10px] bg-elevated p-0.5 lg:flex"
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
                  className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-xs font-semibold transition ${
                    active
                      ? "bg-brand text-brand-fg shadow-xs"
                      : "text-fg-secondary hover:text-fg"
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

        <button
          type="button"
          onClick={onOpenBenchmarks}
          aria-label="Sumber Data"
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2 text-xs font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg sm:px-2.5 sm:text-[13px]"
          title="Pelajari sumber data dan cara kerja analisis"
        >
          <Info className="h-4 w-4 text-brand" aria-hidden="true" />
          <span className="hidden md:inline">Sumber Data</span>
        </button>

        {user ? (
          <>
            <AlertsBell
              alerts={alerts}
              loading={loadingAlerts}
              error={alertsError}
              onRefresh={onRefreshAlerts}
              onAlertRead={onAlertRead}
              onJumpToMonitor={onJumpToMonitor}
            />

            <div ref={acctWrapRef} className="relative">
              <button
                type="button"
                onClick={() => setAcctOpen((v) => !v)}
                aria-expanded={acctOpen}
                aria-haspopup="menu"
                aria-label={`Menu akun ${user.full_name || user.email}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line bg-surface pl-1.5 pr-2 text-[13px] font-semibold text-fg transition hover:bg-elevated"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-fg">
                  {getInitials(user)}
                </span>
                <span className="hidden max-w-[90px] truncate md:inline">
                  {user.full_name?.split(" ")[0] || "Akun"}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
              </button>

              {acctOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-1.5 w-56 rounded-[14px] border border-line bg-surface p-1.5 shadow-xl"
                >
                  <div className="mb-1 border-b border-line px-2.5 py-2">
                    <div className="truncate text-[13px] font-bold text-fg">
                      {user.full_name || "Pengguna LokaPas"}
                    </div>
                    <div className="truncate text-xs text-fg-muted">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAcctOpen(false);
                      onToggleTheme();
                    }}
                    className="flex min-h-[38px] w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-[13px] text-fg-secondary transition hover:bg-elevated hover:text-fg"
                  >
                    <span>Tema: {theme === "light" ? "Terang" : "Gelap"}</span>
                    {theme === "light" ? (
                      <Moon className="h-4 w-4 text-fg-muted" aria-hidden="true" />
                    ) : (
                      <Sun className="h-4 w-4 text-fg-muted" aria-hidden="true" />
                    )}
                  </button>
                  <div className="my-1 h-px bg-line" aria-hidden="true" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAcctOpen(false);
                      onLogout();
                    }}
                    className="flex min-h-[38px] w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] font-semibold text-status-danger transition hover:bg-status-danger-soft"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Keluar</span>
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-fg-secondary transition hover:bg-elevated hover:text-fg"
              title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
              aria-label="Ganti tema tampilan"
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenAuth ?? onOpenProjects}
              className="inline-flex h-9 items-center rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-fg transition hover:bg-elevated sm:text-[13px]"
            >
              Masuk
            </button>
          </>
        )}
      </div>
    </header>
  );
}
