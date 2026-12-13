import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { cellToBoundary } from "h3-js";
import { Box, Eye, Flame, Globe, Layers, Route, Scale, X } from "lucide-react";
import { BRAND, formatPoiSource } from "../config/brand";
import type {
  CounterfactualResponse,
  HexCellSummary,
  MapModeType,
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
  roadsGeoJson: Record<string, unknown> | null;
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

function roadAccessToRgba(
  isSelected: boolean,
  isTarget: boolean,
  isDark: boolean,
  opacityPct: number
): [number, number, number, number] {
  const factor = Math.max(0, Math.min(100, opacityPct)) / 100;
  const accentAlpha = factor === 0 ? 0 : Math.max(85, Math.round(160 * factor));
  if (isTarget) return isDark ? [16, 185, 129, accentAlpha] : [5, 150, 105, accentAlpha];
  if (isSelected) return isDark ? [45, 212, 191, accentAlpha] : [13, 148, 136, accentAlpha];
  return [0, 0, 0, 0];
}

function buildRoadHeatmapGeoJson(
  cells: HexCellSummary[],
  roadsGeoJson: Record<string, unknown> | null
) {
  const features: {
    type: "Feature";
    properties: { weight: number };
    geometry: { type: "Point"; coordinates: [number, number] };
  }[] = [];

  const rawFeatures = (roadsGeoJson as {
    features?: {
      properties?: { tier?: string };
      geometry?: { type?: string; coordinates?: [number, number][] };
    }[];
  } | null)?.features;

  if (Array.isArray(rawFeatures)) {
    const stepDeg = 0.00065;
    for (const f of rawFeatures) {
      if (f.geometry?.type !== "LineString" || !Array.isArray(f.geometry.coordinates)) continue;
      const tier = f.properties?.tier;
      const w = tier === "arteri" ? 1.0 : tier === "kolektor" ? 0.58 : 0.24;
      const coords = f.geometry.coordinates;
      if (coords.length === 0) continue;
      features.push({
        type: "Feature",
        properties: { weight: w },
        geometry: { type: "Point", coordinates: [coords[0][0], coords[0][1]] },
      });
      for (let i = 0; i < coords.length - 1; i++) {
        const [x0, y0] = coords[i];
        const [x1, y1] = coords[i + 1];
        const dist = Math.hypot(x1 - x0, y1 - y0);
        const steps = Math.min(25, Math.max(1, Math.ceil(dist / stepDeg)));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          features.push({
            type: "Feature",
            properties: { weight: w },
            geometry: { type: "Point", coordinates: [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t] },
          });
        }
      }
    }
  }

  for (const c of cells) {
    if (c.road_access_score >= 40) {
      features.push({
        type: "Feature",
        properties: { weight: 0.22 + 0.45 * (c.road_access_score / 100) },
        geometry: { type: "Point", coordinates: [c.lon, c.lat] },
      });
    }
  }

  return {
    type: "FeatureCollection" as const,
    features,
  };
}

function formatRoadClass(rc: string): string {
  switch (rc) {
    case "arteri_primer":
      return "Arteri Primer";
    case "arteri_sekunder":
      return "Arteri Sekunder";
    case "kolektor_primer":
      return "Kolektor Primer";
    case "kolektor_sekunder":
      return "Kolektor Sekunder";
    case "lokal_primer":
      return "Lokal Primer";
    case "lokal_sekunder":
      return "Lokal Sekunder";
    default:
      return "Jalan Resmi";
  }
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
  roadsGeoJson,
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
  const [mapMode, setMapMode] = useState<MapModeType>("risk");
  const [showRoadCorridors, setShowRoadCorridors] = useState(false);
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
  const [roadHoverInfo, setRoadHoverInfo] = useState<{
    x: number;
    y: number;
    name: string;
    roadClass: string;
  } | null>(null);

  const heatmapStateRef = useRef({ cells, roadsGeoJson, mapMode, hexOpacity });
  heatmapStateRef.current = { cells, roadsGeoJson, mapMode, hexOpacity };

  const syncRoadHeatmap = () => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const {
      cells: curCells,
      roadsGeoJson: curRoads,
      mapMode: curMode,
      hexOpacity: curOpacity,
    } = heatmapStateRef.current;
    const data = buildRoadHeatmapGeoJson(curCells, curRoads);
    const existingSource = map.getSource("road-access-points") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (existingSource) {
      existingSource.setData(data as never);
    } else {
      map.addSource("road-access-points", {
        type: "geojson",
        data: data as never,
      });
    }

    const vis = curMode === "roads" ? "visible" : "none";
    const hmOpacity = curMode === "roads" ? Math.max(0.25, (curOpacity / 100) * 0.88) : 0;
    if (!map.getLayer("road-access-heatmap")) {
      map.addLayer({
        id: "road-access-heatmap",
        type: "heatmap",
        source: "road-access-points",
        layout: { visibility: vis },
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 11, 0.55, 13, 0.9, 15, 1.25],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 11, 18, 13, 30, 15, 50],
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0,
            "rgba(0,0,0,0)",
            0.12,
            "rgba(56,189,248,0.45)",
            0.32,
            "#2dd4bf",
            0.55,
            "#facc15",
            0.78,
            "#f97316",
            1,
            "#dc2626",
          ],
          "heatmap-opacity": hmOpacity,
        },
      });
    } else {
      map.setLayoutProperty("road-access-heatmap", "visibility", vis);
      map.setPaintProperty("road-access-heatmap", "heatmap-opacity", hmOpacity);
    }
  };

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
    map.on("load", syncRoadHeatmap);
    map.on("style.load", syncRoadHeatmap);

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
    syncRoadHeatmap();
  }, [cells, roadsGeoJson, mapMode, hexOpacity]);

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

    const isRoadMode = mapMode === "roads";
    const showExtruded = extruded && hexOpacity > 0 && !isRoadMode;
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
          isRoadMode
            ? roadAccessToRgba(
                d.h3_id === selectedCellId,
                d.h3_id === targetCellId,
                isDark,
                hexOpacity
              )
            : riskToRgba(
                d.cannibalization_risk,
                d.h3_id === selectedCellId,
                d.h3_id === targetCellId,
                isDark,
                hexOpacity
              ),
        getLineColor: (d) => {
          if (d.h3_id === selectedCellId) return isDark ? [45, 212, 191, 255] : [13, 148, 136, 255];
          if (d.h3_id === targetCellId) return [16, 185, 129, 255];
          if (isRoadMode) return isDark ? [148, 163, 184, 55] : [71, 85, 105, 65];
          return isDark ? [148, 163, 184, 70] : [71, 85, 105, 85];
        },
        lineWidthMinPixels: 1,
        updateTriggers: {
          getFillColor: [selectedCellId, targetCellId, isDark, hexOpacity, mapMode],
          getLineColor: [selectedCellId, targetCellId, isDark, mapMode],
          getElevation: [extruded, hexOpacity > 0, mapMode],
        },
        onHover: (info) => {
          setRoadHoverInfo(null);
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

    if (showRoadCorridors && roadsGeoJson) {
      const brightMode = isDark || basemap === "satellite";
      layers.push(
        new GeoJsonLayer({
          id: "official-roads-glow-layer",
          data: roadsGeoJson as never,
          pickable: false,
          stroked: true,
          filled: false,
          lineCapRounded: true,
          lineJointRounded: true,
          lineWidthUnits: "pixels",
          getLineWidth: (f: { properties?: { tier?: string } }) => {
            if (f.properties?.tier === "arteri") return 7.0;
            if (f.properties?.tier === "kolektor") return 4.8;
            return 3.5;
          },
          getLineColor: (f: { properties?: { tier?: string } }) => {
            if (f.properties?.tier === "arteri") return [245, 158, 11, brightMode ? 95 : 70];
            if (f.properties?.tier === "kolektor") return [14, 165, 233, brightMode ? 80 : 55];
            return [100, 116, 139, brightMode ? 55 : 40];
          },
          updateTriggers: {
            getLineColor: [isDark, basemap],
          },
        }),
        new GeoJsonLayer({
          id: "official-roads-core-layer",
          data: roadsGeoJson as never,
          pickable: true,
          stroked: true,
          filled: false,
          lineCapRounded: true,
          lineJointRounded: true,
          lineWidthUnits: "pixels",
          getLineWidth: (f: { properties?: { tier?: string } }) => {
            if (f.properties?.tier === "arteri") return 3.6;
            if (f.properties?.tier === "kolektor") return 2.5;
            return 2.0;
          },
          getLineColor: (f: { properties?: { tier?: string } }) => {
            if (f.properties?.tier === "arteri") {
              return brightMode ? [251, 191, 36, 245] : [217, 119, 6, 235];
            }
            if (f.properties?.tier === "kolektor") {
              return brightMode ? [56, 189, 248, 225] : [2, 132, 199, 215];
            }
            return brightMode ? [203, 213, 225, 205] : [71, 85, 105, 215];
          },
          updateTriggers: {
            getLineColor: [isDark, basemap],
          },
          onHover: (info) => {
            const feat = info.object as
              | { properties?: { name?: string; road_class?: string } }
              | undefined;
            if (feat?.properties) {
              setHoverInfo(null);
              setPoiHoverInfo(null);
              setRoadHoverInfo({
                x: info.x,
                y: info.y,
                name: feat.properties.name || "Koridor Jalan Resmi",
                roadClass: formatRoadClass(feat.properties.road_class || ""),
              });
            } else {
              setRoadHoverInfo(null);
            }
          },
        })
      );
    }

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
  }, [
    theme,
    basemap,
    mapMode,
    showRoadCorridors,
    cells,
    selectedCellId,
    extruded,
    showPois,
    nearbyPois,
    counterfactual,
    boundaryGeoJson,
    roadsGeoJson,
    hexOpacity,
  ]);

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

      {/* Road Corridor Hover Tooltip */}
      {!poiHoverInfo && roadHoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-60 rounded-xl border border-amber-200 bg-white/95 p-3 shadow-xl dark:border-amber-500/40 dark:bg-slate-900/95"
          style={{
            left: Math.max(12, Math.min(roadHoverInfo.x + 14, mapWidth - 252)),
            top: Math.max(12, Math.min(roadHoverInfo.y - 14, mapHeight - 105)),
          }}
        >
          <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
            {roadHoverInfo.name}
          </div>
          <div className="mt-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
            Kelas: {roadHoverInfo.roadClass}
          </div>
          <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
            Sumber: Dinas Bina Marga Surakarta
          </div>
        </div>
      )}

      {/* Hover Tooltip */}
      {!poiHoverInfo && !roadHoverInfo && hoverInfo && (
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
          {mapMode === "roads" ? (
            <>
              <div className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Skor Akses</div>
                  <div className="text-xs font-bold text-amber-600 dark:text-amber-300">
                    {hoverInfo.cell.road_access_score.toFixed(0)}/100
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Jalan Utama</div>
                  <div className="text-xs font-bold text-teal-700 dark:text-teal-300">
                    {hoverInfo.cell.major_roads} ruas
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Halte BST</div>
                  <div className="text-xs font-bold text-sky-700 dark:text-sky-300">
                    {hoverInfo.cell.bst_stops_500m} titik
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span>
                  {hoverInfo.cell.road_segments} segmen ·{" "}
                  {Math.round(hoverInfo.cell.restricted_road_ratio * 100)}% jalan sempit
                </span>
                <span className="font-medium text-teal-700 dark:text-teal-300">Klik detail</span>
              </div>
            </>
          ) : (
            <>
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
                <span>
                  {showRoadCorridors
                    ? `Akses jalan ${hoverInfo.cell.road_access_score.toFixed(0)}/100`
                    : `Ada ${hoverInfo.cell.target_count} gerai sejenis`}
                </span>
                <span className="font-medium text-teal-700 dark:text-teal-300">Klik untuk detail</span>
              </div>
            </>
          )}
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

        <div
          className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-md dark:border-slate-800 dark:bg-slate-900/95"
          role="group"
          aria-label="Mode warna peta"
        >
          <button
            type="button"
            onClick={() => setMapMode("risk")}
            aria-pressed={mapMode === "risk"}
            className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              mapMode === "risk"
                ? "bg-teal-600 text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
          >
            Risiko
          </button>
          <button
            type="button"
            onClick={() => {
              setMapMode("roads");
              setShowRoadCorridors(true);
            }}
            aria-pressed={mapMode === "roads"}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              mapMode === "roads"
                ? "bg-amber-500 text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
            title="Tampilkan heatmap kepadatan dan akses jalan utama"
          >
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Akses Jalan</span>
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-md dark:border-slate-800 dark:bg-slate-900/95">
          <button
            type="button"
            onClick={() => setShowRoadCorridors((v) => !v)}
            aria-pressed={showRoadCorridors}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              showRoadCorridors
                ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-500/40"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            }`}
            title="Tampilkan garis jalan arteri dan kolektor resmi Dinas Bina Marga"
          >
            <Route className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Koridor</span>
          </button>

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
      <div className="pointer-events-auto no-print hidden sm:block absolute bottom-4 left-4 z-10 w-60 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 text-[11px] shadow-md backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/90">
        <div className="font-bold text-slate-800 dark:text-slate-100 mb-1.5">
          {mapMode === "roads"
            ? `Heatmap Akses Jalan (${BRAND.city})`
            : `Panduan Warna Peta (${BRAND.city})`}
        </div>
        {mapMode === "roads" ? (
          <div className="space-y-1.5 text-slate-600 dark:text-slate-300">
            <div className="h-2.5 w-full rounded-full bg-gradient-to-r from-sky-400 via-amber-400 to-rose-500" />
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span>Akses Rendah</span>
              <span>Sedang</span>
              <span>Ramai / Utama</span>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Panas mengikuti jaringan jalan utama, kolektor, lokal, dan simpul halte BST.
            </div>
          </div>
        ) : (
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
        )}

        {showRoadCorridors && (
          <div className="mt-2 border-t border-slate-200/80 pt-2 space-y-1 text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
              Koridor Resmi (Bina Marga):
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 rounded-full bg-amber-500" />
                Arteri
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 rounded-full bg-sky-500" />
                Kolektor
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 rounded-full bg-slate-400" />
                Lokal
              </span>
            </div>
          </div>
        )}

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
