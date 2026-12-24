import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Search, X } from "lucide-react";
import type { HexCellSummary } from "../../types/geopulse";

type SortKey = "score" | "risk" | "kelurahan";

interface Props {
  open: boolean;
  onClose: () => void;
  cells: HexCellSummary[];
  selectedCellId: string | null;
  onSelectCell: (h3Id: string) => void;
}

export function MapAreaListDrawer({
  open,
  onClose,
  cells,
  selectedCellId,
  onSelectCell,
}: Props) {
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("score");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    searchInputRef.current?.focus();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const sortedCells = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? cells.filter(
          (c) =>
            c.zone_name.toLowerCase().includes(q) ||
            c.kelurahan_name.toLowerCase().includes(q)
        )
      : cells;

    return [...filtered].sort((a, b) => {
      if (sortBy === "score") return b.net_feasibility - a.net_feasibility;
      if (sortBy === "risk") return a.cannibalization_risk - b.cannibalization_risk;
      return (a.kelurahan_name || a.zone_name).localeCompare(
        b.kelurahan_name || b.zone_name,
        "id-ID"
      );
    });
  }, [cells, query, sortBy]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Daftar Area Kota Solo"
      className="no-print absolute top-3 bottom-3 left-3 z-30 flex w-[calc(100vw-24px)] max-w-sm flex-col overflow-hidden rounded-[14px] border border-line bg-surface shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-display text-base font-bold text-fg">
            Daftar Area Solo
          </h2>
          <p className="text-xs text-fg-muted tabular-nums">
            {sortedCells.length} dari {cells.length} area ditampilkan
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup daftar area"
          className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] text-fg-muted transition hover:bg-elevated hover:text-fg"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Filter & Sort */}
      <div className="space-y-2 border-b border-line px-4 py-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-muted"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari kelurahan atau zona..."
            aria-label="Saring daftar kelurahan atau zona"
            className="h-10 w-full rounded-[10px] border border-line bg-elevated pl-9 pr-3 text-[13px] text-fg placeholder:text-fg-muted"
          />
        </div>

        <div
          className="flex items-center gap-1"
          role="group"
          aria-label="Urutkan daftar area"
        >
          <ArrowUpDown className="mr-1 h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          {(
            [
              { id: "score", label: "Skor" },
              { id: "risk", label: "Tingkat Saingan" },
              { id: "kelurahan", label: "Kelurahan" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSortBy(opt.id)}
              aria-pressed={sortBy === opt.id}
              className={`min-h-[32px] rounded-[8px] px-2.5 text-xs font-semibold transition ${
                sortBy === opt.id
                  ? "bg-brand text-brand-fg"
                  : "bg-elevated text-fg-secondary hover:text-fg"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-line">
        {sortedCells.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-fg-muted">
            Tidak ada area yang cocok dengan pencarianmu.
          </div>
        ) : (
          sortedCells.map((cell) => {
            const isSelected = cell.h3_id === selectedCellId;
            const riskTone =
              cell.cannibalization_risk >= 65
                ? "text-status-danger"
                : cell.cannibalization_risk >= 35
                ? "text-status-warn"
                : "text-status-safe";

            return (
              <button
                key={cell.h3_id}
                type="button"
                onClick={() => {
                  onSelectCell(cell.h3_id);
                  if (window.innerWidth < 768) onClose();
                }}
                aria-current={isSelected ? "true" : undefined}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition ${
                  isSelected ? "bg-brand-soft" : "hover:bg-elevated"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-fg">
                    {cell.zone_name}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {cell.kelurahan_name || "Kota Surakarta"} ·{" "}
                    <span className={`font-medium tabular-nums ${riskTone}`}>
                      Saingan {cell.cannibalization_risk.toFixed(0)}%
                    </span>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div className="font-display text-base font-bold text-fg">
                    {cell.net_feasibility.toFixed(0)}
                  </div>
                  <div className="text-xs text-fg-muted">skor</div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
