import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { formatPoiSource } from "../config/brand";
import type {
  CounterfactualResponse,
  HexCellSummary,
  MapModeType,
  NearbyPoi,
  RiskFilterType,
} from "../types/geopulse";
import { MapAreaListDrawer } from "./map/MapAreaListDrawer";
import { MapCompareTray } from "./map/MapCompareTray";
import { MapHudControls } from "./map/MapHudControls";
import { MapLegend } from "./map/MapLegend";
import {
  buildFocusHexGeoJson,
  buildRoadHeatmapGeoJson,
  formatRoadClass,
  getActiveMapStyle,
  getInitialHexOpacity,
  getRoadHeatmapColorExpression,
  riskToRgba,
  roadAccessToRgba,
  saveHexOpacity,
} from "./map/MapStyleConfig";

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
  loadingCells?: boolean;
  cellsError?: string | null;
  onRetryCells?: () => void;
  totalCellCount?: number;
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
  loadingCells = false,
  cellsError = null,
  onRetryCells,
  totalCellCount,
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
  const [areaListOpen, setAreaListOpen] = useState(false);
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

  const heatmapStateRef = useRef({ cells, roadsGeoJson, mapMode, hexOpacity, theme });
  heatmapStateRef.current = { cells, roadsGeoJson, mapMode, hexOpacity, theme };

  const syncRoadHeatmap = () => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const {
      cells: curCells,
      roadsGeoJson: curRoads,
      mapMode: curMode,
      hexOpacity: curOpacity,
      theme: curTheme,
    } = heatmapStateRef.current;
    const data = buildRoadHeatmapGeoJson(curCells, curRoads);
    const existingSource = map.getSource("road-access-points") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (existingSource) {
      existingSource.setData(data as never);
    } else {
      map.addSource("road-access-points", { type: "geojson", data: data as never });
    }

    const vis = curMode === "roads" ? "visible" : "none";
    const hmOpacity = curMode === "roads" ? Math.max(0.28, (curOpacity / 100) * 0.85) : 0;
    const colorExpr = getRoadHeatmapColorExpression(curTheme === "dark");

    if (!map.getLayer("road-access-heatmap")) {
      map.addLayer({
        id: "road-access-heatmap",
        type: "heatmap",
        source: "road-access-points",
        layout: { visibility: vis },
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 11, 0.55, 13, 0.9, 15, 1.25],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 11, 18, 13, 30, 15, 48],
          "heatmap-color": colorExpr,
          "heatmap-opacity": hmOpacity,
        },
      });
    } else {
      map.setLayoutProperty("road-access-heatmap", "visibility", vis);
      map.setPaintProperty("road-access-heatmap", "heatmap-color", colorExpr);
      map.setPaintProperty("road-access-heatmap", "heatmap-opacity", hmOpacity);
    }
  };

  useEffect(() => {
    saveHexOpacity(hexOpacity);
  }, [hexOpacity]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = new maplibregl.Map({
      container: el,
      style: getActiveMapStyle(theme, basemap),
      center: [110.821, -7.565],
      zoom: 12.6,
      pitch: 44,
      bearing: -10,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay);
    map.on("load", syncRoadHeatmap);
    map.on("style.load", syncRoadHeatmap);

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(el);

    mapRef.current = map;
    overlayRef.current = overlay;
    lastStyleKeyRef.current = `${theme}-${basemap}`;

    return () => {
      resizeObserver.disconnect();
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
  }, [cells, roadsGeoJson, mapMode, hexOpacity, theme]);

  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    const isMobile = window.innerWidth < 768;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const padding = selectedCellId
      ? isMobile
        ? { top: 64, bottom: 240, left: 24, right: 24 }
        : { top: 48, bottom: 48, left: 24, right: 380 }
      : { top: 48, bottom: 48, left: 24, right: 24 };

    mapRef.current.flyTo({
      center: [focusTarget.lon, focusTarget.lat],
      zoom: 13.8,
      pitch: 48,
      padding,
      duration: reducedMotion ? 0 : 550,
    });
  }, [focusTarget, selectedCellId]);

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
          getLineColor: isDark ? [45, 212, 191, 160] : [11, 93, 86, 180],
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
            ? roadAccessToRgba(d.h3_id === selectedCellId, d.h3_id === targetCellId, isDark, hexOpacity)
            : riskToRgba(d.cannibalization_risk, d.h3_id === selectedCellId, d.h3_id === targetCellId, isDark, hexOpacity),
        getLineColor: (d) => {
          if (d.h3_id === selectedCellId) return isDark ? [45, 212, 191, 255] : [11, 93, 86, 255];
          if (d.h3_id === targetCellId) return isDark ? [52, 211, 153, 255] : [4, 120, 87, 255];
          return isDark ? [163, 181, 175, 58] : [74, 85, 82, 72];
        },
        lineWidthMinPixels: 1,
        updateTriggers: {
          getFillColor: [selectedCellId, targetCellId, isDark, hexOpacity, mapMode],
          getLineColor: [selectedCellId, targetCellId, isDark, mapMode],
          getElevation: [extruded, hexOpacity > 0, mapMode],
        },
        onHover: (info) => {
          setRoadHoverInfo(null);
          setHoverInfo(info.object ? { x: info.x, y: info.y, cell: info.object as HexCellSummary } : null);
        },
        onClick: (info) => {
          if (info.object) onSelectRef.current((info.object as HexCellSummary).h3_id);
        },
      })
    );

    if (showRoadCorridors && roadsGeoJson) {
      const brightMode = isDark || basemap === "satellite";
      layers.push(
        new GeoJsonLayer({
          id: "official-roads-core-layer",
          data: roadsGeoJson as never,
          pickable: true,
          stroked: true,
          filled: false,
          lineCapRounded: true,
          lineJointRounded: true,
          lineWidthUnits: "pixels",
          getLineWidth: (f: { properties?: { tier?: string } }) =>
            f.properties?.tier === "arteri" ? 3.5 : f.properties?.tier === "kolektor" ? 2.4 : 1.8,
          getLineColor: (f: { properties?: { tier?: string } }) => {
            if (f.properties?.tier === "arteri") return brightMode ? [245, 158, 11, 240] : [180, 83, 9, 230];
            if (f.properties?.tier === "kolektor") return brightMode ? [45, 212, 191, 225] : [11, 93, 86, 215];
            return brightMode ? [163, 181, 175, 180] : [89, 102, 98, 190];
          },
          updateTriggers: { getLineColor: [isDark, basemap] },
          onHover: (info) => {
            const feat = info.object as { properties?: { name?: string; road_class?: string } } | undefined;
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
              ? isDark || basemap === "satellite" ? [52, 211, 153, 255] : [4, 120, 87, 255]
              : isDark || basemap === "satellite" ? [45, 212, 191, 255] : [11, 93, 86, 255],
          lineWidthMinPixels: 3,
          updateTriggers: { getLineColor: [isDark, basemap] },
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
          getFillColor: (d) =>
            d.role === "COMPETITOR" ? [190, 18, 60, 235] : [11, 93, 86, 235],
          getLineColor: isDark ? [12, 19, 18, 255] : [255, 255, 255, 255],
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
          getTargetPosition: (d) => [d.recommended_shift.lon, d.recommended_shift.lat, d.recommended_shift.suitability_score * (extruded ? 6.5 : 0)],
          getSourceColor: [190, 18, 60, 255],
          getTargetColor: [4, 120, 87, 255],
        })
      );
    }

    overlayRef.current.setProps({ layers: layers as never[] });
  }, [theme, basemap, mapMode, showRoadCorridors, cells, selectedCellId, extruded, showPois, nearbyPois, counterfactual, boundaryGeoJson, roadsGeoJson, hexOpacity]);

  const mapWidth = containerRef.current?.clientWidth ?? 800;
  const mapHeight = containerRef.current?.clientHeight ?? 600;

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden bg-canvas">
      <div ref={containerRef} className="h-full w-full" />

      {/* Loading / Error / Empty states */}
      {loadingCells && (
        <div
          role="status"
          className="absolute inset-0 z-20 flex items-center justify-center bg-canvas/75"
        >
          <div className="inline-flex items-center gap-2 rounded-[14px] border border-line bg-surface px-4 py-3 text-[13px] font-medium text-fg shadow-lg">
            <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
            Memuat data area Kota Solo...
          </div>
        </div>
      )}

      {!loadingCells && cellsError && (
        <div
          role="alert"
          className="absolute inset-0 z-20 flex items-center justify-center bg-canvas/80 p-4"
        >
          <div className="max-w-sm rounded-[14px] border border-status-danger/40 bg-surface p-4 text-center shadow-xl">
            <AlertCircle className="mx-auto h-6 w-6 text-status-danger" aria-hidden="true" />
            <p className="mt-2 text-[13px] font-semibold text-fg">
              Gagal memuat peta area Solo
            </p>
            <p className="mt-1 text-xs text-fg-secondary">{cellsError}</p>
            {onRetryCells && (
              <button
                type="button"
                onClick={onRetryCells}
                className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-brand px-4 text-xs font-semibold text-brand-fg hover:bg-brand-hover"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Coba Lagi
              </button>
            )}
          </div>
        </div>
      )}

      {!loadingCells && !cellsError && cells.length === 0 && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 top-20 z-10 flex justify-center px-4"
        >
          <div className="pointer-events-auto rounded-[14px] border border-line bg-surface px-4 py-3 text-center shadow-lg">
            <p className="text-[13px] font-semibold text-fg">
              Tidak ada area pada filter ini
            </p>
            {riskFilter !== "all" && (
              <button
                type="button"
                onClick={() => onChangeRiskFilter("all")}
                className="mt-2 min-h-[36px] rounded-[8px] bg-brand px-3 text-xs font-semibold text-brand-fg hover:bg-brand-hover"
              >
                Tampilkan Semua Area
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact 1-row HUD Controls */}
      <MapHudControls
        riskFilter={riskFilter}
        onChangeRiskFilter={onChangeRiskFilter}
        mapMode={mapMode}
        onChangeMapMode={(mode) => {
          setMapMode(mode);
          if (mode === "roads") setShowRoadCorridors(true);
        }}
        showRoadCorridors={showRoadCorridors}
        onToggleRoadCorridors={() => setShowRoadCorridors((v) => !v)}
        extruded={extruded}
        onToggleExtruded={onToggleExtruded}
        basemap={basemap}
        onToggleBasemap={() => setBasemap((b) => (b === "map" ? "satellite" : "map"))}
        showPois={showPois}
        onToggleShowPois={onToggleShowPois}
        hexOpacity={hexOpacity}
        onChangeHexOpacity={setHexOpacity}
        visibleCellCount={cells.length}
        totalCellCount={totalCellCount}
        onOpenAreaList={() => setAreaListOpen(true)}
      />

      {/* Keyboard & SR Area List Drawer */}
      <MapAreaListDrawer
        open={areaListOpen}
        onClose={() => setAreaListOpen(false)}
        cells={cells}
        selectedCellId={selectedCellId}
        onSelectCell={onSelectCell}
      />

      {/* Bottom-left stacked Legend + Compare Tray (zero overlap on tablet/mobile) */}
      <div className="pointer-events-none absolute bottom-4 left-3 right-14 sm:right-auto z-10 flex flex-col-reverse items-start gap-2">
        <MapLegend
          theme={theme}
          mapMode={mapMode}
          showRoadCorridors={showRoadCorridors}
          hexOpacity={hexOpacity}
        />
        <div className="pointer-events-auto lg:hidden">
          <MapCompareTray
            savedCount={savedCount}
            onOpenCompare={onOpenCompare}
            onClearSaved={onClearSaved}
          />
        </div>
      </div>

      {/* Desktop centered Compare Tray */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 hidden -translate-x-1/2 z-10 lg:block">
        <div className="pointer-events-auto">
          <MapCompareTray
            savedCount={savedCount}
            onOpenCompare={onOpenCompare}
            onClearSaved={onClearSaved}
          />
        </div>
      </div>

      {/* POI Tooltip */}
      {poiHoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-64 rounded-[12px] border border-line bg-surface/96 p-3 shadow-xl"
          style={{
            left: Math.max(12, Math.min(poiHoverInfo.x + 14, mapWidth - 268)),
            top: Math.max(12, Math.min(poiHoverInfo.y - 14, mapHeight - 135)),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[13px] font-semibold text-fg">{poiHoverInfo.poi.name}</span>
            <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
              {poiHoverInfo.poi.distance_m.toFixed(0)} m
            </span>
          </div>
          <div className="mt-1 text-xs font-medium text-brand">
            {poiHoverInfo.poi.role === "COMPETITOR" ? "Saingan sejenis" : "Pendukung ramai"} · {poiHoverInfo.poi.sub_category}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            Sumber: {formatPoiSource(poiHoverInfo.poi.source)}
          </div>
        </div>
      )}

      {/* Road Corridor Tooltip */}
      {!poiHoverInfo && roadHoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-60 rounded-[12px] border border-line bg-surface/96 p-3 shadow-xl"
          style={{
            left: Math.max(12, Math.min(roadHoverInfo.x + 14, mapWidth - 252)),
            top: Math.max(12, Math.min(roadHoverInfo.y - 14, mapHeight - 105)),
          }}
        >
          <div className="truncate text-[13px] font-semibold text-fg">{roadHoverInfo.name}</div>
          <div className="mt-1 text-xs font-medium text-accent">Kelas: {roadHoverInfo.roadClass}</div>
          <div className="mt-1 text-xs text-fg-muted">Dinas Bina Marga Surakarta</div>
        </div>
      )}

      {/* Hex Cell Tooltip (blur overlay #2 of max 2) */}
      {!poiHoverInfo && !roadHoverInfo && hoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-64 rounded-[12px] border border-line bg-surface/92 p-3 shadow-xl backdrop-blur-md"
          style={{
            left: Math.max(12, Math.min(hoverInfo.x + 14, mapWidth - 268)),
            top: Math.max(12, Math.min(hoverInfo.y - 14, mapHeight - 140)),
          }}
        >
          <div className="truncate text-[13px] font-semibold text-fg">
            {hoverInfo.cell.zone_name}
          </div>
          {mapMode === "roads" ? (
            <div className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
              <MetricCell label="Akses" value={`${hoverInfo.cell.road_access_score.toFixed(0)}/100`} tone="text-accent" />
              <MetricCell label="Utama" value={`${hoverInfo.cell.major_roads} ruas`} tone="text-brand" />
              <MetricCell label="Halte" value={`${hoverInfo.cell.bst_stops_500m} titik`} tone="text-fg" />
            </div>
          ) : (
            <div className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
              <MetricCell label="Potensi" value={`${hoverInfo.cell.suitability_score.toFixed(0)}/100`} tone="text-brand" />
              <MetricCell
                label="Saingan"
                value={`${hoverInfo.cell.cannibalization_risk.toFixed(0)}%`}
                tone={
                  hoverInfo.cell.cannibalization_risk >= 65
                    ? "text-status-danger"
                    : hoverInfo.cell.cannibalization_risk >= 35
                    ? "text-status-warn"
                    : "text-status-safe"
                }
              />
              <MetricCell label="Porsi +1" value={`${hoverInfo.cell.post_entry_market_share.toFixed(0)}%`} tone="text-fg" />
            </div>
          )}
          <div className="mt-2 flex items-center justify-between border-t border-line pt-1.5 text-xs text-fg-muted">
            <span className="tabular-nums">
              {mapMode === "roads"
                ? `${hoverInfo.cell.road_segments} segmen`
                : `${hoverInfo.cell.target_count} gerai sejenis`}
            </span>
            <span className="font-semibold text-brand">Klik detail</span>
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCell({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={`text-xs font-semibold ${tone}`}>{value}</div>
    </div>
  );
}
