import { useState } from "react";
import { HelpCircle, X } from "lucide-react";
import { BRAND } from "../../config/brand";
import type { MapModeType } from "../../types/geopulse";
import { COMPETITION_RAMP, getRoadRampCssGradient } from "./MapStyleConfig";

interface Props {
  theme: "light" | "dark";
  mapMode: MapModeType;
  showRoadCorridors: boolean;
  hexOpacity: number;
}

export function MapLegend({
  theme,
  mapMode,
  showRoadCorridors,
  hexOpacity,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const isDark = theme === "dark";
  const comp = isDark ? COMPETITION_RAMP.dark : COMPETITION_RAMP.light;
  const roadGradient = getRoadRampCssGradient(isDark);
  const swatchOpacity = Math.max(0.25, hexOpacity / 100);

  const legendBody = (
    <div className="space-y-2 text-xs text-fg-secondary">
      {mapMode === "roads" ? (
        <div className="space-y-1.5">
          <div
            className="h-2.5 w-full rounded-full"
            style={{ background: roadGradient }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>Lokal</span>
            <span>Kolektor</span>
            <span>Arteri Utama</span>
          </div>
          <p className="text-xs leading-snug text-fg-muted">
            Gradasi netral ke pekat mengikuti kepadatan jaringan jalan resmi dan halte BST.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <LegendRow color={comp.low} opacity={swatchOpacity} label="Lega (<35% saingan)" />
          <LegendRow
            color={comp.moderate}
            opacity={swatchOpacity}
            label="Sedang (35 sampai 65%)"
          />
          <LegendRow color={comp.high} opacity={swatchOpacity} label="Padat (>=65% saingan)" />
          <p className="pt-0.5 text-xs text-fg-muted">
            Tinggi balok 3D menunjukkan potensi ramai pembeli.
          </p>
        </div>
      )}

      {showRoadCorridors && (
        <div className="border-t border-line pt-2">
          <div className="mb-1 text-xs font-semibold text-fg">
            Koridor Bina Marga
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-accent" aria-hidden="true" />
              Arteri
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-brand" aria-hidden="true" />
              Kolektor
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-fg-muted" aria-hidden="true" />
              Lokal
            </span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-line pt-1.5 text-xs text-fg-muted">
        <span>Opasitas warna</span>
        <span className="font-semibold text-fg tabular-nums">{hexOpacity}%</span>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop legend (blur overlay #1 of max 2) */}
      <div className="no-print hidden sm:block w-60 rounded-[14px] border border-line bg-surface/92 px-3.5 py-3 shadow-md backdrop-blur-md">
        <div className="mb-2 text-xs font-semibold text-fg">
          {mapMode === "roads"
            ? `Akses Jalan (${BRAND.city})`
            : `Tingkat Saingan (${BRAND.city})`}
        </div>
        {legendBody}
      </div>

      {/* Mobile compact "? Legenda" chip + expandable card */}
      <div className="no-print sm:hidden relative">
        {mobileOpen && (
          <div
            role="dialog"
            aria-label="Legenda peta"
            className="mb-2 w-60 max-w-[calc(100vw-88px)] rounded-[14px] border border-line bg-surface p-3 shadow-xl"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fg">
                {mapMode === "roads" ? "Akses Jalan" : "Tingkat Saingan"}
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Tutup legenda"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-fg-muted hover:bg-elevated hover:text-fg"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {legendBody}
          </div>
        )}

        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-fg shadow-md active:scale-[0.97]"
        >
          <HelpCircle className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
          <span>Legenda</span>
        </button>
      </div>
    </>
  );
}

function LegendRow({
  color,
  opacity,
  label,
}: {
  color: string;
  opacity: number;
  label: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
        style={{ backgroundColor: color, opacity }}
        aria-hidden="true"
      />
      <span className="text-fg-secondary">{label}</span>
    </div>
  );
}
