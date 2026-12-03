import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { Scale, X } from "lucide-react";
import { BRAND } from "../config/brand";
import type {
  CounterfactualResponse,
  HexCellSummary,
  NearbyPoi,
} from "../types/geopulse";

interface Props {
  theme: "light" | "dark";
  cells: HexCellSummary[];
  selectedCellId: string | null;
  onSelectCell: (h3Id: string) => void;
  extruded: boolean;
  showPois: boolean;
  nearbyPois: NearbyPoi[];
  counterfactual: CounterfactualResponse | null;
  boundaryGeoJson: Record<string, unknown> | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  savedCount: number;
  onOpenCompare: () => void;
  onClearSaved: () => void;
}

const LIGHT_STYLE = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";
const DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

function riskToRgba(
  risk: number,
  isSelected: boolean,
  isTarget: boolean,
  isDark: boolean
): [number, number, number, number] {
  if (isTarget) return isDark ? [16, 185, 129, 240] : [5, 150, 105, 225];
  if (isSelected) return isDark ? [45, 212, 191, 240] : [13, 148, 136, 235];
  if (risk >= 65) return isDark ? [244, 63, 94, 195] : [225, 29, 72, 170];
  if (risk >= 35) return isDark ? [245, 158, 11, 185] : [217, 119, 6, 160];
  return isDark ? [16, 185, 129, 175] : [16, 185, 129, 155];
}

export function SoloHexMap({
  theme,
  cells,
  selectedCellId,
  onSelectCell,
  extruded,
  showPois,
  nearbyPois,
  counterfactual,
  boundaryGeoJson,
  focusTarget,
  savedCount,
  onOpenCompare,
  onClearSaved,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const lastThemeRef = useRef<"light" | "dark">(theme);
  const onSelectRef = useRef(onSelectCell);
  onSelectRef.current = onSelectCell;

  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    cell: HexCellSummary;
  } | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: theme === "dark" ? DARK_STYLE : LIGHT_STYLE,
      center: [110.821, -7.565],
      zoom: 12.6,
      pitch: 46,
      bearing: -12,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

    const overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
    });
    map.addControl(overlay);

    mapRef.current = map;
    overlayRef.current = overlay;
    lastThemeRef.current = theme;

    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || lastThemeRef.current === theme) return;
    lastThemeRef.current = theme;
    mapRef.current.setStyle(theme === "dark" ? DARK_STYLE : LIGHT_STYLE);
  }, [theme]);

  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [focusTarget.lon, focusTarget.lat],
      zoom: 13.8,
      pitch: 50,
      duration: 900,
    });
  }, [focusTarget]);

  useEffect(() => {
    if (!overlayRef.current) return;

    const isDark = theme === "dark";
    const targetCellId = counterfactual?.recommended_shift.h3_id ?? null;
    const layers: unknown[] = [];

    if (boundaryGeoJson) {
      layers.push(
        new GeoJsonLayer({
          id: "surakarta-boundary-layer",
          data: boundaryGeoJson as never,
          pickable: false,
          stroked: true,
          filled: false,
          getLineColor: isDark ? [45, 212, 191, 150] : [15, 118, 110, 175],
          lineWidthMinPixels: 1.5,
        })
      );
    }

    layers.push(
      new H3HexagonLayer<HexCellSummary>({
        id: "solo-h3-layer",
        data: cells,
        pickable: true,
        wireframe: true,
        filled: true,
        extruded,
        elevationScale: extruded ? 6.5 : 0,
        getHexagon: (d) => d.h3_id,
        getElevation: (d) => d.suitability_score,
        getFillColor: (d) =>
          riskToRgba(d.cannibalization_risk, d.h3_id === selectedCellId, d.h3_id === targetCellId, isDark),
        getLineColor: (d) => {
          if (d.h3_id === selectedCellId) return isDark ? [45, 212, 191, 255] : [13, 148, 136, 255];
          if (d.h3_id === targetCellId) return [16, 185, 129, 255];
          return isDark ? [148, 163, 184, 70] : [71, 85, 105, 85];
        },
        lineWidthMinPixels: 1,
        updateTriggers: {
          getFillColor: [selectedCellId, targetCellId, isDark],
          getLineColor: [selectedCellId, targetCellId, isDark],
          getElevation: [extruded],
        },
        onHover: (info) => {
          if (info.object) {
            setHoverInfo({ x: info.x, y: info.y, cell: info.object as HexCellSummary });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info) => {
          if (info.object) {
            onSelectRef.current((info.object as HexCellSummary).h3_id);
          }
        },
      })
    );

    if (showPois && nearbyPois.length > 0) {
      layers.push(
        new ScatterplotLayer<NearbyPoi>({
          id: "nearby-pois-layer",
          data: nearbyPois,
          pickable: false,
          radiusMinPixels: 4,
          radiusMaxPixels: 9,
          getPosition: (d) => [d.lon, d.lat, 35],
          getFillColor: (d) => (d.role === "COMPETITOR" ? [244, 63, 94, 230] : [13, 148, 136, 230]),
          getLineColor: isDark ? [15, 23, 42, 255] : [255, 255, 255, 255],
          stroked: true,
          lineWidthMinPixels: 1.5,
        })
      );
    }

    if (counterfactual) {
      layers.push(
        new ArcLayer<CounterfactualResponse>({
          id: "counterfactual-arc-layer",
          data: [counterfactual],
          pickable: false,
          getWidth: 5,
          getHeight: 0.45,
          getSourcePosition: (d) => [d.origin.lon, d.origin.lat, d.origin.suitability_score * (extruded ? 6.5 : 0)],
          getTargetPosition: (d) => [
            d.recommended_shift.lon,
            d.recommended_shift.lat,
            d.recommended_shift.suitability_score * (extruded ? 6.5 : 0),
          ],
          getSourceColor: [225, 29, 72, 255],
          getTargetColor: [13, 148, 136, 255],
        })
      );
    }

    overlayRef.current.setProps({ layers: layers as never[] });
  }, [theme, cells, selectedCellId, extruded, showPois, nearbyPois, counterfactual, boundaryGeoJson]);

  const mapWidth = containerRef.current?.clientWidth ?? 800;
  const mapHeight = containerRef.current?.clientHeight ?? 600;

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-64 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/95"
          style={{
            left: Math.max(12, Math.min(hoverInfo.x + 14, mapWidth - 268)),
            top: Math.max(12, Math.min(hoverInfo.y - 14, mapHeight - 135)),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
              {hoverInfo.cell.zone_name}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Potensi Ramai</div>
              <div className="text-xs font-bold text-teal-700 dark:text-teal-300">
                {hoverInfo.cell.suitability_score.toFixed(0)}/100
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Saingan</div>
              <div
                className={`text-xs font-bold ${
                  hoverInfo.cell.cannibalization_risk >= 65
                    ? "text-rose-600 dark:text-rose-400"
                    : hoverInfo.cell.cannibalization_risk >= 35
                    ? "text-amber-600 dark:text-amber-300"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {hoverInfo.cell.cannibalization_risk.toFixed(0)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Porsi Pasar</div>
              <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                {hoverInfo.cell.post_entry_market_share.toFixed(0)}%
              </div>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>Ada {hoverInfo.cell.target_count} gerai sejenis</span>
            <span className="font-medium text-teal-700 dark:text-teal-300">Klik untuk detail</span>
          </div>
        </div>
      )}

      {/* Floating Compare Tray */}
      {savedCount > 0 && (
        <div className="no-print absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-teal-200 bg-white px-3.5 py-2 shadow-xl dark:border-teal-500/40 dark:bg-slate-900">
          <Scale className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
            {savedCount} lokasi disimpan
          </span>
          <button
            type="button"
            onClick={onOpenCompare}
            className="rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-500 transition whitespace-nowrap"
          >
            Bandingkan
          </button>
          <button
            type="button"
            onClick={onClearSaved}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            aria-label="Hapus daftar perbandingan"
            title="Hapus daftar perbandingan"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact Map Legend */}
      <div className="pointer-events-none hidden sm:block absolute bottom-4 left-4 z-10 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 text-[11px] shadow-md backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/90">
        <div className="font-bold text-slate-800 dark:text-slate-100 mb-1.5">
          Panduan Warna Peta ({BRAND.city})
        </div>
        <div className="space-y-1 text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            <span>Persaingan Lega (&lt;35%)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
            <span>Persaingan Sedang (35–65%)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
            <span>Terlalu Padat (≥65%)</span>
          </div>
          <div className="pt-1 text-[10px] text-slate-500 dark:text-slate-400">
            Tinggi balok 3D = potensi keramaian pembeli
          </div>
        </div>
      </div>
    </div>
  );
}
