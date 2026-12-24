import type maplibregl from "maplibre-gl";
import { cellToBoundary } from "h3-js";
import type { HexCellSummary, RiskFilterType } from "../../types/geopulse";

export const RISK_OPTIONS: { value: RiskFilterType; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "low", label: "Lega" },
  { value: "moderate", label: "Sedang" },
  { value: "high", label: "Padat" },
];

export const LIGHT_STYLE =
  "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";
export const DARK_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export const SATELLITE_STYLE: maplibregl.StyleSpecification = {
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

// Default opacity 55% so Solo street names (Slamet Riyadi, UNS, Manahan) stay readable.
export const DEFAULT_HEX_OPACITY = 55;
export const HEX_OPACITY_STORAGE_KEY = "lokapas-hex-opacity";

export const COMPETITION_RAMP = {
  light: {
    low: "#047857",
    moderate: "#D97706",
    high: "#BE123C",
    lowRgb: [4, 120, 87] as [number, number, number],
    moderateRgb: [217, 119, 6] as [number, number, number],
    highRgb: [190, 18, 60] as [number, number, number],
    selectedRgb: [11, 93, 86] as [number, number, number],
    targetRgb: [4, 120, 87] as [number, number, number],
  },
  dark: {
    low: "#10B981",
    moderate: "#F59E0B",
    high: "#FB7185",
    lowRgb: [16, 185, 129] as [number, number, number],
    moderateRgb: [245, 158, 11] as [number, number, number],
    highRgb: [251, 113, 133] as [number, number, number],
    selectedRgb: [45, 212, 191] as [number, number, number],
    targetRgb: [52, 211, 153] as [number, number, number],
  },
};

// Non-red sequential heatmap ramp for Akses Jalan (avoids conflict with danger/crowded red).
export const ROAD_ACCESS_RAMP = {
  light: ["#CBD5CE", "#4B8B82", "#0B5D56", "#78350F"] as const,
  dark: ["#1E3532", "#2C7A72", "#2DD4BF", "#FBBF24"] as const,
};

export function getActiveMapStyle(
  theme: "light" | "dark",
  basemap: "map" | "satellite"
): string | maplibregl.StyleSpecification {
  if (basemap === "satellite") return SATELLITE_STYLE;
  return theme === "dark" ? DARK_STYLE : LIGHT_STYLE;
}

export function getRoadHeatmapColorExpression(
  isDark: boolean
): maplibregl.ExpressionSpecification {
  const stops = isDark ? ROAD_ACCESS_RAMP.dark : ROAD_ACCESS_RAMP.light;
  return [
    "interpolate",
    ["linear"],
    ["heatmap-density"],
    0,
    "rgba(0,0,0,0)",
    0.15,
    stops[0],
    0.42,
    stops[1],
    0.72,
    stops[2],
    1,
    stops[3],
  ];
}

export function getRoadRampCssGradient(isDark: boolean): string {
  const stops = isDark ? ROAD_ACCESS_RAMP.dark : ROAD_ACCESS_RAMP.light;
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

export function getInitialHexOpacity(): number {
  try {
    const raw = localStorage.getItem(HEX_OPACITY_STORAGE_KEY);
    if (raw === null) return DEFAULT_HEX_OPACITY;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_HEX_OPACITY;
    return Math.max(0, Math.min(100, Math.round(parsed)));
  } catch {
    return DEFAULT_HEX_OPACITY;
  }
}

export function saveHexOpacity(value: number): void {
  try {
    localStorage.setItem(HEX_OPACITY_STORAGE_KEY, String(value));
  } catch {
    /* ignore storage restriction */
  }
}

export function riskToRgba(
  risk: number,
  isSelected: boolean,
  isTarget: boolean,
  isDark: boolean,
  opacityPct: number
): [number, number, number, number] {
  const palette = isDark ? COMPETITION_RAMP.dark : COMPETITION_RAMP.light;
  const factor = Math.max(0, Math.min(100, opacityPct)) / 100;
  const fillAlpha = Math.round(255 * factor);
  const accentAlpha = factor === 0 ? 0 : Math.max(105, Math.round(240 * factor));

  if (isTarget) return [...palette.targetRgb, accentAlpha];
  if (isSelected) return [...palette.selectedRgb, accentAlpha];
  if (risk >= 65) return [...palette.highRgb, fillAlpha];
  if (risk >= 35) return [...palette.moderateRgb, fillAlpha];
  return [...palette.lowRgb, fillAlpha];
}

export function roadAccessToRgba(
  isSelected: boolean,
  isTarget: boolean,
  isDark: boolean,
  opacityPct: number
): [number, number, number, number] {
  const palette = isDark ? COMPETITION_RAMP.dark : COMPETITION_RAMP.light;
  const factor = Math.max(0, Math.min(100, opacityPct)) / 100;
  const accentAlpha = factor === 0 ? 0 : Math.max(90, Math.round(170 * factor));
  if (isTarget) return [...palette.targetRgb, accentAlpha];
  if (isSelected) return [...palette.selectedRgb, accentAlpha];
  return [0, 0, 0, 0];
}

export function buildFocusHexGeoJson(
  selectedId: string | null,
  targetId: string | null
) {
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
  return { type: "FeatureCollection" as const, features };
}

export function buildRoadHeatmapGeoJson(
  cells: HexCellSummary[],
  roadsGeoJson: Record<string, unknown> | null
) {
  const features: {
    type: "Feature";
    properties: { weight: number };
    geometry: { type: "Point"; coordinates: [number, number] };
  }[] = [];

  const rawFeatures = (
    roadsGeoJson as {
      features?: {
        properties?: { tier?: string };
        geometry?: { type?: string; coordinates?: [number, number][] };
      }[];
    } | null
  )?.features;

  if (Array.isArray(rawFeatures)) {
    const stepDeg = 0.00065;
    for (const f of rawFeatures) {
      if (
        f.geometry?.type !== "LineString" ||
        !Array.isArray(f.geometry.coordinates)
      ) {
        continue;
      }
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
            geometry: {
              type: "Point",
              coordinates: [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t],
            },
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

export function formatRoadClass(rc: string): string {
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
