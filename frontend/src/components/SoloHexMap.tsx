import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { cellToBoundary } from "h3-js";
import { Box, Eye, Globe, Layers, Scale, X } from "lucide-react";
import { BRAND, formatPoiSource } from "../config/brand";
import type {
  CounterfactualResponse,
  HexCellSummary,
  NearbyPoi,
  RiskFilterType,
} from "../types/geopulse";

interface Props {
  theme: "light" | "dark";
  cells: HexCellSummary[];
  selectedCellId: string | null;
  onSelectCell: (h3Id: string) => void;
  riskFilter: RiskFilterType;
  onChangeRiskFilter: (rf: RiskFilterType) => void;
  extruded: boolean;
  onToggleExtruded: () => void;
  showPois: boolean;
  onToggleShowPois: () => void;
  nearbyPois: NearbyPoi[];
  counterfactual: CounterfactualResponse | null;
  boundaryGeoJson: Record<string, unknown> | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  savedCount: number;
  onOpenCompare: () => void;
  onClearSaved: () => void;
}

const RISK_OPTIONS: { value: RiskFilterType; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "low", label: "Lega" },
  { value: "moderate", label: "Sedang" },
  { value: "high", label: "Padat" },
];

const LIGHT_STYLE = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";
const DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

const SATELLITE_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    "esri-satellite": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
    "carto-labels": {
      type: "raster",
      tiles: [
        "https://a.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}@2x.png",
        "https://b.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}@2x.png",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: "esri-satellite-layer", type: "raster", source: "esri-satellite" },
    { id: "carto-labels-layer", type: "raster", source: "carto-labels" },
  ],
};

function getActiveMapStyle(
  theme: "light" | "dark",
  basemap: "map" | "satellite"
): string | maplibregl.StyleSpecification {
  if (basemap === "satellite") return SATELLITE_STYLE;
  return theme === "dark" ? DARK_STYLE : LIGHT_STYLE;
}

function buildFocusHexGeoJson(selectedId: string | null, targetId: string | null) {
  const features: {
    type: "Feature";
    properties: { kind: "selected" | "target" };
    geometry: { type: "Polygon"; coordinates: [number, number][][] };
  }[] = [];

  const addHex = (h3Id: string | null, kind: "selected" | "target") => {
    if (!h3Id) return;
    const ring = cellToBoundary(h3Id, true) as [number, number][];
    if (ring.length === 0) return;
    features.push({
      type: "Feature",
      properties: { kind },
      geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
    });
  };

  addHex(selectedId, "selected");
  if (targetId && targetId !== selectedId) {
    addHex(targetId, "target");
  }
  return { type: "FeatureCollection", features };
}

const HEX_OPACITY_STORAGE_KEY = "lokapas-hex-opacity";

function getInitialHexOpacity(): number {
  try {
    const raw = localStorage.getItem(HEX_OPACITY_STORAGE_KEY);
    if (raw === null) return 70;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 70;
    return Math.max(0, Math.min(100, Math.round(parsed)));
  } catch {
    return 70;
  }
}

function riskToRgba(
  risk: number,
  isSelected: boolean,
  isTarget: boolean,
  isDark: boolean,
  opacityPct: number
): [number, number, number, number] {
  const factor = Math.max(0, Math.min(100, opacityPct)) / 100;
  const fillAlpha = Math.round(255 * factor);
  const accentAlpha = factor === 0 ? 0 : Math.max(95, Math.round(245 * factor));
  if (isTarget) return isDark ? [16, 185, 129, accentAlpha] : [5, 150, 105, accentAlpha];
  if (isSelected) return isDark ? [45, 212, 191, accentAlpha] : [13, 148, 136, accentAlpha];
  if (risk >= 65) return isDark ? [244, 63, 94, fillAlpha] : [225, 29, 72, fillAlpha];
  if (risk >= 35) return isDark ? [245, 158, 11, fillAlpha] : [217, 119, 6, fillAlpha];
  return [16, 185, 129, fillAlpha];
}

export function SoloHexMap({
  theme,
  cells,
  selectedCellId,
  onSelectCell,
  riskFilter,
  onChangeRiskFilter,
  extruded,
  onToggleExtruded,
  showPois,
  onToggleShowPois,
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
  const lastStyleKeyRef = useRef<string>(`${theme}-map`);
  const onSelectRef = useRef(onSelectCell);
  onSelectRef.current = onSelectCell;

  const [basemap, setBasemap] = useState<"map" | "satellite">("map");
  const [hexOpacity, setHexOpacity] = useState<number>(getInitialHexOpacity);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    cell: HexCellSummary;
  } | null>(null);
  const [poiHoverInfo, setPoiHoverInfo] = useState<{
    x: number;
    y: number;
    poi: NearbyPoi;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(HEX_OPACITY_STORAGE_KEY, String(hexOpacity));
    } catch {
      /* ignore storage restriction */
    }
  }, [hexOpacity]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: getActiveMapStyle(theme, basemap),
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
    lastStyleKeyRef.current = `${theme}-${basemap}`;

    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    const nextKey = `${theme}-${basemap}`;
    if (!mapRef.current || lastStyleKeyRef.current === nextKey) return;
    lastStyleKeyRef.current = nextKey;
    mapRef.current.setStyle(getActiveMapStyle(theme, basemap));
  }, [theme, basemap]);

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

    const showExtruded = extruded && hexOpacity > 0;
    layers.push(
      new H3HexagonLayer<HexCellSummary>({
        id: "solo-h3-layer",
        data: cells,
        pickable: true,
        wireframe: true,
        filled: true,
        extruded: showExtruded,
        elevationScale: showExtruded ? 6.5 : 0,
        getHexagon: (d) => d.h3_id,
        getElevation: (d) => d.suitability_score,
        getFillColor: (d) =>
          riskToRgba(
            d.cannibalization_risk,
            d.h3_id === selectedCellId,
            d.h3_id === targetCellId,
            isDark,
            hexOpacity
          ),
        getLineColor: (d) => {
          if (d.h3_id === selectedCellId) return isDark ? [45, 212, 191, 255] : [13, 148, 136, 255];
          if (d.h3_id === targetCellId) return [16, 185, 129, 255];
          return isDark ? [148, 163, 184, 70] : [71, 85, 105, 85];
        },
        lineWidthMinPixels: 1,
        updateTriggers: {
          getFillColor: [selectedCellId, targetCellId, isDark, hexOpacity],
          getLineColor: [selectedCellId, targetCellId, isDark],
          getElevation: [extruded, hexOpacity > 0],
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

    if (selectedCellId || targetCellId) {
      const focusGeoJson = buildFocusHexGeoJson(selectedCellId, targetCellId);
      layers.push(
        new GeoJsonLayer({
          id: "selected-hex-boundary-layer",
          data: focusGeoJson as never,
          pickable: false,
          stroked: true,
          filled: false,
          getLineColor: (f: { properties?: { kind?: string } }) =>
            f.properties?.kind === "target"
              ? basemap === "satellite" || isDark
                ? [52, 211, 153, 255]
                : [5, 150, 105, 255]
              : basemap === "satellite" || isDark
              ? [45, 212, 191, 255]
              : [15, 118, 110, 255],
          lineWidthMinPixels: 3,
          updateTriggers: {
            getLineColor: [isDark, basemap],
          },
        })
      );
    }

    if (showPois && nearbyPois.length > 0) {
      layers.push(
        new ScatterplotLayer<NearbyPoi>({
          id: "nearby-pois-layer",
          data: nearbyPois,
          pickable: true,
          radiusMinPixels: 5,
          radiusMaxPixels: 10,
          getPosition: (d) => [d.lon, d.lat, 35],
          getFillColor: (d) => (d.role === "COMPETITOR" ? [244, 63, 94, 230] : [13, 148, 136, 230]),
          getLineColor: isDark ? [15, 23, 42, 255] : [255, 255, 255, 255],
          stroked: true,
          lineWidthMinPixels: 1.5,
          onHover: (info) => {
            if (info.object) {
              setHoverInfo(null);
              setPoiHoverInfo({ x: info.x, y: info.y, poi: info.object as NearbyPoi });
            } else {
              setPoiHoverInfo(null);
            }
          },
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
  }, [theme, basemap, cells, selectedCellId, extruded, showPois, nearbyPois, counterfactual, boundaryGeoJson, hexOpacity]);

  const mapWidth = containerRef.current?.clientWidth ?? 800;
  const mapHeight = containerRef.current?.clientHeight ?? 600;

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {/* POI Dot Hover Tooltip */}
      {poiHoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-64 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-xl dark:border-slate-700/80 dark:bg-slate-900/95"
          style={{
            left: Math.max(12, Math.min(poiHoverInfo.x + 14, mapWidth - 268)),
            top: Math.max(12, Math.min(poiHoverInfo.y - 14, mapHeight - 135)),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
              {poiHoverInfo.poi.name}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {poiHoverInfo.poi.distance_m.toFixed(0)} m
            </span>
          </div>
          <div className="mt-1 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
            {poiHoverInfo.poi.role === "COMPETITOR" ? "Saingan sejenis" : "Pendukung ramai"} ·{" "}
            {poiHoverInfo.poi.sub_category}
          </div>
          {poiHoverInfo.poi.address && (
            <p className="mt-1 line-clamp-2 text-[10px] text-slate-600 dark:text-slate-300">
              {poiHoverInfo.poi.address}
            </p>
          )}
          <div className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
            Sumber: {formatPoiSource(poiHoverInfo.poi.source)}
          </div>
        </div>
      )}

      {/* Hover Tooltip */}
      {!poiHoverInfo && hoverInfo && (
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

      {/* Floating Map View Bar (Filter Kepadatan + 3D + Sekitar) */}
      <div className="no-print absolute top-3 left-3 right-3 sm:right-auto z-10 flex flex-wrap items-center gap-1.5">
        <div
          className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-md dark:border-slate-800 dark:bg-slate-900/95"
          role="group"
          aria-label="Filter kepadatan saingan"
        >
          {RISK_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChangeRiskFilter(opt.value)}
              aria-pressed={riskFilter === opt.value}
              className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                riskFilter === opt.value
                  ? "bg-teal-600 text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-md dark:border-slate-800 dark:bg-slate-900/95">
          <button
            type="button"
            onClick={onToggleExtruded}
            aria-pressed={extruded}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              extruded
                ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-teal-500/40"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
            title="Ubah tampilan peta 3D / datar"
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>3D</span>
          </button>

          <button
            type="button"
            onClick={() => setBasemap((b) => (b === "map" ? "satellite" : "map"))}
            aria-pressed={basemap === "satellite"}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              basemap === "satellite"
                ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-teal-500/40"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
            title="Tampilkan citra satelit untuk melihat atap bangunan dan jalan"
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Satelit</span>
          </button>

          <button
            type="button"
            onClick={onToggleShowPois}
            aria-pressed={showPois}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              showPois
                ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-teal-500/40"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
            title="Tampilkan tempat & saingan di sekitar lokasi terpilih"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sekitar</span>
          </button>
        </div>
      </div>

      {/* Mobile Compact Opacity Pill */}
      <div
        className={`sm:hidden no-print absolute left-3 z-10 flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-md dark:border-slate-800/90 dark:bg-slate-900/95 ${
          savedCount > 0 ? "bottom-16" : "bottom-4"
        }`}
      >
        <Eye className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={hexOpacity}
          onChange={(e) => setHexOpacity(Number(e.target.value))}
          aria-label="Atur opasitas warna peta"
          className="w-24 accent-teal-600 cursor-pointer h-1.5"
        />
        <span className="w-8 text-right font-semibold tabular-nums text-slate-700 dark:text-slate-200">
          {hexOpacity}%
        </span>
      </div>

      {/* Compact Map Legend & Opacity Control */}
      <div className="pointer-events-auto no-print hidden sm:block absolute bottom-4 left-4 z-10 w-56 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 text-[11px] shadow-md backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/90">
        <div className="font-bold text-slate-800 dark:text-slate-100 mb-1.5">
          Panduan Warna Peta ({BRAND.city})
        </div>
        <div className="space-y-1 text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-emerald-500 transition-opacity"
              style={{ opacity: Math.max(0.15, hexOpacity / 100) }}
            />
            <span>Persaingan Lega (&lt;35%)</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-amber-500 transition-opacity"
              style={{ opacity: Math.max(0.15, hexOpacity / 100) }}
            />
            <span>Persaingan Sedang (35 sampai 65%)</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-rose-500 transition-opacity"
              style={{ opacity: Math.max(0.15, hexOpacity / 100) }}
            />
            <span>Terlalu Padat (≥65%)</span>
          </div>
          <div className="pt-1 text-[10px] text-slate-500 dark:text-slate-400">
            Tinggi balok 3D = potensi keramaian pembeli
          </div>
        </div>

        <div className="mt-2.5 border-t border-slate-200/80 pt-2 dark:border-slate-800">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
            <span className="inline-flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              Opasitas Warna
            </span>
            <span className="tabular-nums text-teal-700 dark:text-teal-300">{hexOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={hexOpacity}
            onChange={(e) => setHexOpacity(Number(e.target.value))}
            aria-label="Atur opasitas warna peta"
            className="w-full accent-teal-600 cursor-pointer h-1.5"
          />
          <div className="mt-1.5 grid grid-cols-3 gap-1">
            {[
              { val: 0, label: "0%" },
              { val: 35, label: "35%" },
              { val: 70, label: "70%" },
            ].map((preset) => (
              <button
                key={preset.val}
                type="button"
                onClick={() => setHexOpacity(preset.val)}
                className={`rounded-md py-0.5 text-[10px] font-semibold transition cursor-pointer ${
                  hexOpacity === preset.val
                    ? "bg-teal-600 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
