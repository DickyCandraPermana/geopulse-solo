import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, ScatterplotLayer } from "@deck.gl/layers";
import type {
  CounterfactualResponse,
  HexCellSummary,
  NearbyPoi,
} from "../types/geopulse";

interface Props {
  cells: HexCellSummary[];
  selectedCellId: string | null;
  onSelectCell: (h3Id: string) => void;
  extruded: boolean;
  showPois: boolean;
  nearbyPois: NearbyPoi[];
  counterfactual: CounterfactualResponse | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
}

const DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

function riskToRgba(risk: number, isSelected: boolean, isTarget: boolean): [number, number, number, number] {
  if (isTarget) return [16, 185, 129, 245];
  if (isSelected) return [34, 211, 238, 245];
  if (risk >= 65) return [244, 63, 94, 195]; // Crimson
  if (risk >= 35) return [245, 158, 11, 185]; // Amber
  return [16, 185, 129, 175]; // Emerald
}

export function SoloHexMap({
  cells,
  selectedCellId,
  onSelectCell,
  extruded,
  showPois,
  nearbyPois,
  counterfactual,
  focusTarget,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const onSelectRef = useRef(onSelectCell);
  onSelectRef.current = onSelectCell;

  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    cell: HexCellSummary;
  } | null>(null);

  // Initialize MapLibre + Deck.gl MapboxOverlay once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE,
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

    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Fly to focus target when user triggers Demo or Jump
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [focusTarget.lon, focusTarget.lat],
      zoom: 13.8,
      pitch: 50,
      duration: 900,
    });
  }, [focusTarget]);

  // Update Deck.gl layers whenever data or selection changes
  useEffect(() => {
    if (!overlayRef.current) return;

    const targetCellId = counterfactual?.recommended_shift.h3_id ?? null;

    const hexLayer = new H3HexagonLayer<HexCellSummary>({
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
        riskToRgba(d.cannibalization_risk, d.h3_id === selectedCellId, d.h3_id === targetCellId),
      getLineColor: (d) => {
        if (d.h3_id === selectedCellId) return [34, 211, 238, 255];
        if (d.h3_id === targetCellId) return [52, 211, 153, 255];
        return [148, 163, 184, 70];
      },
      lineWidthMinPixels: 1,
      updateTriggers: {
        getFillColor: [selectedCellId, targetCellId],
        getLineColor: [selectedCellId, targetCellId],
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
    });

    const layers: unknown[] = [hexLayer];

    if (showPois && nearbyPois.length > 0) {
      layers.push(
        new ScatterplotLayer<NearbyPoi>({
          id: "nearby-pois-layer",
          data: nearbyPois,
          pickable: false,
          radiusMinPixels: 4,
          radiusMaxPixels: 9,
          getPosition: (d) => [d.lon, d.lat, 35],
          getFillColor: (d) => (d.role === "COMPETITOR" ? [251, 113, 133, 230] : [56, 189, 248, 220]),
          getLineColor: [15, 23, 42, 255],
          stroked: true,
          lineWidthMinPixels: 1,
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
          getSourceColor: [244, 63, 94, 255],
          getTargetColor: [16, 185, 129, 255],
        })
      );
    }

    overlayRef.current.setProps({ layers: layers as never[] });
  }, [cells, selectedCellId, extruded, showPois, nearbyPois, counterfactual]);

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          className="pointer-events-none absolute z-30 w-60 rounded-xl border border-slate-700/80 bg-slate-950/95 p-2.5 shadow-2xl backdrop-blur-md"
          style={{
            left: Math.min(hoverInfo.x + 14, window.innerWidth - 260),
            top: Math.max(12, hoverInfo.y - 14),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-semibold text-white">{hoverInfo.cell.zone_name}</span>
            <span className="font-mono text-[10px] text-slate-400">{hoverInfo.cell.h3_id.slice(-7)}</span>
          </div>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5 font-mono text-[11px] tabular-nums">
            <div>
              <div className="text-[9px] text-slate-400">SUIT</div>
              <div className="font-semibold text-cyan-300">{hoverInfo.cell.suitability_score.toFixed(1)}%</div>
            </div>
            <div>
              <div className="text-[9px] text-slate-400">RISK</div>
              <div
                className={`font-semibold ${
                  hoverInfo.cell.cannibalization_risk >= 65
                    ? "text-rose-400"
                    : hoverInfo.cell.cannibalization_risk >= 35
                    ? "text-amber-300"
                    : "text-emerald-400"
                }`}
              >
                {hoverInfo.cell.cannibalization_risk.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-[9px] text-slate-400">EXISTING</div>
              <div className="font-semibold text-slate-200">{hoverInfo.cell.target_count} gerai</div>
            </div>
          </div>
          <div className="mt-1.5 text-[10px] text-slate-400">Klik sel untuk inspeksi TreeSHAP</div>
        </div>
      )}

      {/* Compact Legend */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-10 rounded-xl border border-slate-800/90 bg-slate-950/85 px-3.5 py-2.5 text-[11px] backdrop-blur-md">
        <div className="font-semibold text-slate-200 mb-1.5">Encoding Heksagon 3D</div>
        <div className="space-y-1 text-slate-300">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            <span>Risiko &lt;35% (Aman / Celah Pasar)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
            <span>Risiko 35–65% (Waspada Kompetisi)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
            <span>Risiko &gt;65% (Oversaturated)</span>
          </div>
          <div className="pt-1 text-[10px] text-slate-400">
            Tinggi kolom = Suitability Score (0–100)
          </div>
        </div>
      </div>
    </div>
  );
}
