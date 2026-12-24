import { useEffect, useRef, useState } from "react";
import {
  Box,
  Eye,
  Globe,
  List,
  MapPin,
  Route,
  SlidersHorizontal,
} from "lucide-react";
import type { MapModeType, RiskFilterType } from "../../types/geopulse";
import { RISK_OPTIONS } from "./MapStyleConfig";

interface Props {
  riskFilter: RiskFilterType;
  onChangeRiskFilter: (rf: RiskFilterType) => void;
  mapMode: MapModeType;
  onChangeMapMode: (mode: MapModeType) => void;
  showRoadCorridors: boolean;
  onToggleRoadCorridors: () => void;
  extruded: boolean;
  onToggleExtruded: () => void;
  basemap: "map" | "satellite";
  onToggleBasemap: () => void;
  showPois: boolean;
  onToggleShowPois: () => void;
  hexOpacity: number;
  onChangeHexOpacity: (val: number) => void;
  visibleCellCount: number;
  totalCellCount?: number;
  onOpenAreaList: () => void;
}

const OPACITY_PRESETS = [0, 35, 55, 80] as const;

export function MapHudControls({
  riskFilter,
  onChangeRiskFilter,
  mapMode,
  onChangeMapMode,
  showRoadCorridors,
  onToggleRoadCorridors,
  extruded,
  onToggleExtruded,
  basemap,
  onToggleBasemap,
  showPois,
  onToggleShowPois,
  hexOpacity,
  onChangeHexOpacity,
  visibleCellCount,
  totalCellCount,
  onOpenAreaList,
}: Props) {
  const [layerOpen, setLayerOpen] = useState(false);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layerOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLayerOpen(false);
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverWrapRef.current &&
        !popoverWrapRef.current.contains(e.target as Node)
      ) {
        setLayerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClickOutside);
    };
  }, [layerOpen]);

  const countLabel =
    totalCellCount && totalCellCount !== visibleCellCount
      ? `${visibleCellCount} / ${totalCellCount}`
      : `${visibleCellCount} area`;

  return (
    <div className="no-print absolute top-3 left-3 right-3 md:right-auto z-20 flex items-center gap-1.5">
      {/* Compact 1-row density filter bar (scrollable on narrow mobile) */}
      <div
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-surface p-1 shadow-md"
        role="group"
        aria-label="Filter Tingkat Saingan"
      >
        {RISK_OPTIONS.map((opt) => {
          const active = riskFilter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChangeRiskFilter(opt.value)}
              aria-pressed={active}
              className={`min-h-[34px] shrink-0 rounded-[8px] px-2.5 text-xs font-semibold transition active:scale-[0.97] ${
                active
                  ? "bg-brand text-brand-fg shadow-xs"
                  : "text-fg-secondary hover:bg-elevated hover:text-fg"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Single Layer popover trigger */}
      <div ref={popoverWrapRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setLayerOpen((v) => !v)}
          aria-expanded={layerOpen}
          aria-haspopup="dialog"
          aria-label="Pengaturan Layer Peta"
          className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold shadow-md transition active:scale-[0.97] ${
            layerOpen || mapMode === "roads"
              ? "border-accent bg-accent text-accent-fg"
              : "border-line bg-surface text-fg hover:bg-elevated"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Layer</span>
        </button>

        {layerOpen && (
          <div
            role="dialog"
            aria-label="Pengaturan Layer Peta"
            className="absolute left-0 sm:left-0 right-auto mt-2 w-72 max-w-[calc(100vw-24px)] origin-top-left rounded-[14px] border border-line bg-surface p-3.5 shadow-xl"
          >
            <div className="space-y-3">
              {/* Mode warna peta */}
              <div>
                <div className="mb-1.5 text-xs font-semibold text-fg-secondary">
                  Mode Warna Peta
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-elevated p-1">
                  <button
                    type="button"
                    onClick={() => onChangeMapMode("risk")}
                    aria-pressed={mapMode === "risk"}
                    className={`min-h-[36px] rounded-[8px] px-2 text-xs font-semibold transition ${
                      mapMode === "risk"
                        ? "bg-brand text-brand-fg shadow-xs"
                        : "text-fg-secondary hover:text-fg"
                    }`}
                  >
                    Tingkat Saingan
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMapMode("roads")}
                    aria-pressed={mapMode === "roads"}
                    className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-[8px] px-2 text-xs font-semibold transition ${
                      mapMode === "roads"
                        ? "bg-accent text-accent-fg shadow-xs"
                        : "text-fg-secondary hover:text-fg"
                    }`}
                  >
                    <Route className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Akses Jalan</span>
                  </button>
                </div>
              </div>

              {/* Layer toggles */}
              <div className="border-t border-line pt-2.5 grid grid-cols-2 gap-1.5">
                <ToggleChip
                  active={showRoadCorridors}
                  onClick={onToggleRoadCorridors}
                  icon={<Route className="h-3.5 w-3.5" aria-hidden="true" />}
                  label="Koridor Jalan"
                />
                <ToggleChip
                  active={extruded}
                  onClick={onToggleExtruded}
                  icon={<Box className="h-3.5 w-3.5" aria-hidden="true" />}
                  label="Balok 3D"
                />
                <ToggleChip
                  active={basemap === "satellite"}
                  onClick={onToggleBasemap}
                  icon={<Globe className="h-3.5 w-3.5" aria-hidden="true" />}
                  label="Satelit"
                />
                <ToggleChip
                  active={showPois}
                  onClick={onToggleShowPois}
                  icon={<MapPin className="h-3.5 w-3.5" aria-hidden="true" />}
                  label="Titik Sekitar"
                />
              </div>

              {/* Opacity slider */}
              <div className="border-t border-line pt-2.5">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-fg-secondary">
                    <Eye className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                    Opasitas Warna
                  </span>
                  <span className="font-semibold text-fg tabular-nums">
                    {hexOpacity}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={hexOpacity}
                  onChange={(e) => onChangeHexOpacity(Number(e.target.value))}
                  aria-label="Atur opasitas warna peta"
                  className="h-2 w-full cursor-pointer accent-brand"
                />
                <div className="mt-2 grid grid-cols-4 gap-1">
                  {OPACITY_PRESETS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onChangeHexOpacity(val)}
                      className={`min-h-[30px] rounded-[6px] text-xs font-semibold tabular-nums transition ${
                        hexOpacity === val
                          ? "bg-brand text-brand-fg"
                          : "bg-elevated text-fg-secondary hover:text-fg"
                      }`}
                    >
                      {val}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Keyboard & SR Area List Drawer Trigger */}
      <button
        type="button"
        onClick={onOpenAreaList}
        className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-fg shadow-md transition hover:bg-elevated active:scale-[0.97]"
        aria-label={`Buka Daftar Area (${countLabel})`}
      >
        <List className="h-3.5 w-3.5 text-brand shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Daftar Area</span>
        <span className="text-fg-muted tabular-nums">{countLabel}</span>
      </button>
    </div>
  );
}

function ToggleChip({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-semibold transition ${
        active
          ? "border-brand bg-brand-soft text-brand"
          : "border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
      }`}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );
}
