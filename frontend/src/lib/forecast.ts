import type {
  CategoryType,
  ForecastHistoryPoint,
  ForecastHorizonPoint,
  ForecastResponse,
} from "../types/geopulse";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

export type ForecastMetric = "share" | "competitors";

export interface ForecastBannerCopy {
  showChart: boolean;
  title: string;
  message: string;
  badgeText: string;
}

export interface ForecastChartPoint {
  x: number;
  y: number;
  value: number;
  label: string;
}

export interface ForecastAxisLabel {
  x: number;
  text: string;
  kind: "history" | "horizon";
}

export interface ForecastYTick {
  y: number;
  value: number;
  label: string;
}

export interface ForecastChartGeometry {
  width: number;
  height: number;
  plotTop: number;
  plotBottom: number;
  plotLeft: number;
  plotRight: number;
  minVal: number;
  maxVal: number;
  dividerX: number | null;
  historyPoints: ForecastChartPoint[];
  p10Points: ForecastChartPoint[];
  p50Points: ForecastChartPoint[];
  p90Points: ForecastChartPoint[];
  bandPolygonPoints: Array<{ x: number; y: number }>;
  historyPolyline: string;
  p50Polyline: string;
  bandPolygon: string;
  labels: ForecastAxisLabel[];
  yTicks: ForecastYTick[];
}

const SHORT_MONTHS_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

function stripEmDash(text: string): string {
  return text.replace(/\u2014/g, ", ");
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toSvgPointsString(points: Array<{ x: number; y: number }>): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

export function formatSnapshotShortDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return dateStr;
  const year = match[1].slice(2);
  const monthIdx = Number(match[2]) - 1;
  const monthLabel = SHORT_MONTHS_ID[monthIdx];
  if (!monthLabel) return dateStr;
  return `${monthLabel} ${year}`;
}

export function formatMetricValue(
  value: number,
  metric: ForecastMetric,
  decimals = 1
): string {
  if (!Number.isFinite(value)) return "-";
  if (metric === "share") {
    return `${value.toFixed(decimals).replace(".", ",")}%`;
  }
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded)
    ? `${rounded}`
    : rounded.toFixed(1).replace(".", ",");
}

export function isForecastAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") {
    return true;
  }
  return Boolean(err && typeof err === "object" && (err as { name?: string }).name === "AbortError");
}

async function parseForecastErrorDetail(res: Response): Promise<string> {
  const fallback = `Permintaan gagal (${res.status})`;
  try {
    const raw = typeof res.text === "function" ? (await res.text()).trim() : "";
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as {
        detail?: string | Array<{ msg?: string }>;
      };
      if (typeof parsed?.detail === "string" && parsed.detail.trim()) {
        return parsed.detail.trim();
      }
      if (Array.isArray(parsed?.detail) && parsed.detail.length > 0) {
        const msgs = parsed.detail
          .map((item) =>
            item && typeof item === "object" && typeof item.msg === "string"
              ? item.msg.trim()
              : ""
          )
          .filter(Boolean);
        if (msgs.length > 0) {
          return msgs.join("; ");
        }
      }
    } catch {
      // Non-JSON response body: fall back to clean excerpt below.
    }
    return `API ${res.status}: ${raw.slice(0, 200)}`;
  } catch {
    return fallback;
  }
}

export async function fetchCellForecast(
  h3Id: string,
  category: CategoryType,
  signal?: AbortSignal
): Promise<ForecastResponse> {
  const url = `${API_BASE}/api/v1/forecast/${encodeURIComponent(h3Id)}?category=${encodeURIComponent(category)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(await parseForecastErrorDetail(res));
  }
  return res.json() as Promise<ForecastResponse>;
}

export function getForecastBannerCopy(data: ForecastResponse): ForecastBannerCopy {
  const showChart = Boolean(data.forecast_available && data.horizons.length > 0);
  const cleanReason = stripEmDash(data.reason.trim());

  if (showChart) {
    const badgeText = data.validation
      ? `Tervalidasi (${data.validation.n_periods} periode)`
      : "Tervalidasi";
    return {
      showChart: true,
      title: "Proyeksi 3-12 Bulan Tervalidasi",
      message:
        cleanReason ||
        "Proyeksi telah lolos uji akurasi historis dan mengungguli patokan tetap.",
      badgeText,
    };
  }

  return {
    showChart: false,
    title: "Proyeksi 3-12 Bulan Belum Tersedia",
    message:
      cleanReason ||
      "Data historis belum memenuhi syarat minimal 6 periode dan uji akurasi, sehingga hanya rekaman histori yang ditampilkan.",
    badgeText: "Belum Tervalidasi",
  };
}

export function buildForecastChartGeometry(
  history: ForecastHistoryPoint[],
  horizons: ForecastHorizonPoint[],
  metric: ForecastMetric
): ForecastChartGeometry {
  const width = 340;
  const height = 152;
  const plotLeft = 36;
  const plotRight = width - 16;
  const plotTop = 14;
  const plotBottom = height - 26;

  const sortedHistory = [...history].sort((a, b) =>
    a.snapshot_date.localeCompare(b.snapshot_date)
  );
  const sortedHorizons = [...horizons].sort(
    (a, b) => a.horizon_months - b.horizon_months
  );

  const finiteHistory = sortedHistory
    .map((pt) => ({
      pt,
      value: metric === "share" ? pt.post_entry_market_share : pt.target_count,
    }))
    .filter((entry) => Number.isFinite(entry.value));

  const finiteHorizons = sortedHorizons
    .map((h) =>
      metric === "share"
        ? { p10: h.share_p10, p50: h.share_p50, p90: h.share_p90, months: h.horizon_months }
        : {
            p10: h.target_count_p10,
            p50: h.target_count_p50,
            p90: h.target_count_p90,
            months: h.horizon_months,
          }
    )
    .filter(
      (h) =>
        Number.isFinite(h.months) &&
        Number.isFinite(h.p10) &&
        Number.isFinite(h.p50) &&
        Number.isFinite(h.p90)
    );

  const allValues = [
    ...finiteHistory.map((entry) => entry.value),
    ...finiteHorizons.flatMap((h) => [h.p10, h.p50, h.p90]),
  ];

  if (allValues.length === 0) {
    return {
      width,
      height,
      plotTop,
      plotBottom,
      plotLeft,
      plotRight,
      minVal: 0,
      maxVal: 0,
      dividerX: null,
      historyPoints: [],
      p10Points: [],
      p50Points: [],
      p90Points: [],
      bandPolygonPoints: [],
      historyPolyline: "",
      p50Polyline: "",
      bandPolygon: "",
      labels: [],
      yTicks: [],
    };
  }

  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = rawMax - rawMin;

  let minVal: number;
  let maxVal: number;
  if (metric === "share") {
    const pad = span < 4 ? 2.5 : span * 0.14;
    minVal = round2(Math.max(0, rawMin - pad));
    maxVal = round2(Math.min(100, rawMax + pad));
    if (maxVal <= minVal) {
      minVal = Math.max(0, round2(rawMin - 2));
      maxVal = Math.min(100, round2(minVal + 4));
    }
  } else {
    const pad = span < 2 ? 1 : span * 0.18;
    minVal = Math.max(0, Math.floor(rawMin - pad));
    maxVal = Math.max(minVal + 1, Math.ceil(rawMax + pad));
  }

  const histCount = finiteHistory.length;
  const horizonCount = finiteHorizons.length;
  const totalCount = histCount + horizonCount;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  const useSegmentedX = histCount > 4 && horizonCount > 0;
  const forecastReserveWidth = plotWidth * 0.38;
  const historySpanWidth = plotWidth - forecastReserveWidth;

  const xForHistoryIndex = (idx: number): number => {
    if (totalCount <= 1) return round2(plotLeft + plotWidth / 2);
    if (useSegmentedX) {
      return round2(plotLeft + (idx / (histCount - 1)) * historySpanWidth);
    }
    return round2(plotLeft + (idx / (totalCount - 1)) * plotWidth);
  };

  const xForHorizonIndex = (idx: number): number => {
    if (totalCount <= 1) return round2(plotLeft + plotWidth / 2);
    if (useSegmentedX) {
      const historyEndX = plotLeft + historySpanWidth;
      return round2(
        historyEndX + ((idx + 1) / horizonCount) * forecastReserveWidth
      );
    }
    return round2(plotLeft + ((histCount + idx) / (totalCount - 1)) * plotWidth);
  };

  const yForValue = (val: number): number => {
    if (
      !Number.isFinite(val) ||
      !Number.isFinite(minVal) ||
      !Number.isFinite(maxVal) ||
      maxVal <= minVal
    ) {
      return round2((plotTop + plotBottom) / 2);
    }
    const ratio = (val - minVal) / (maxVal - minVal);
    const clamped = Math.max(0, Math.min(1, ratio));
    return round2(plotBottom - clamped * plotHeight);
  };

  const historyPoints: ForecastChartPoint[] = finiteHistory.map(({ pt, value }, idx) => ({
    x: xForHistoryIndex(idx),
    y: yForValue(value),
    value,
    label: formatSnapshotShortDate(pt.snapshot_date),
  }));

  const p10Points: ForecastChartPoint[] = [];
  const p50Points: ForecastChartPoint[] = [];
  const p90Points: ForecastChartPoint[] = [];

  finiteHorizons.forEach((h, idx) => {
    const x = xForHorizonIndex(idx);
    const label = `+${h.months} bln`;
    p10Points.push({ x, y: yForValue(h.p10), value: h.p10, label });
    p50Points.push({ x, y: yForValue(h.p50), value: h.p50, label });
    p90Points.push({ x, y: yForValue(h.p90), value: h.p90, label });
  });

  const lastHistory =
    historyPoints.length > 0 ? historyPoints[historyPoints.length - 1] : null;

  const bandPolygonPoints: Array<{ x: number; y: number }> =
    p90Points.length > 0
      ? [
          ...(lastHistory ? [{ x: lastHistory.x, y: lastHistory.y }] : []),
          ...p90Points.map((p) => ({ x: p.x, y: p.y })),
          ...[...p10Points].reverse().map((p) => ({ x: p.x, y: p.y })),
        ]
      : [];

  const p50LineSequence =
    p50Points.length > 0
      ? [...(lastHistory ? [lastHistory] : []), ...p50Points]
      : [];

  const dividerX =
    lastHistory && p50Points.length > 0
      ? round2((lastHistory.x + p50Points[0].x) / 2)
      : null;

  const labels: ForecastAxisLabel[] = [];
  if (historyPoints.length === 1) {
    labels.push({
      x: historyPoints[0].x,
      text: historyPoints[0].label,
      kind: "history",
    });
  } else if (historyPoints.length > 1) {
    labels.push({
      x: historyPoints[0].x,
      text: historyPoints[0].label,
      kind: "history",
    });
    const lastHist = historyPoints[historyPoints.length - 1];
    const firstHorizonX = p50Points.length > 0 ? p50Points[0].x : null;
    const collidesWithStart = lastHist.x - historyPoints[0].x < 36;
    const collidesWithHorizon =
      firstHorizonX !== null && firstHorizonX - lastHist.x < 36;
    if (!collidesWithStart && !collidesWithHorizon) {
      labels.push({
        x: lastHist.x,
        text: lastHist.label,
        kind: "history",
      });
    }
  }
  for (const pt of p50Points) {
    labels.push({
      x: pt.x,
      text: pt.label,
      kind: "horizon",
    });
  }

  const midVal = round2((minVal + maxVal) / 2);
  const yTicks: ForecastYTick[] = [
    { y: yForValue(maxVal), value: maxVal, label: formatMetricValue(maxVal, metric) },
    { y: yForValue(midVal), value: midVal, label: formatMetricValue(midVal, metric) },
    { y: yForValue(minVal), value: minVal, label: formatMetricValue(minVal, metric) },
  ];

  return {
    width,
    height,
    plotTop,
    plotBottom,
    plotLeft,
    plotRight,
    minVal,
    maxVal,
    dividerX,
    historyPoints,
    p10Points,
    p50Points,
    p90Points,
    bandPolygonPoints,
    historyPolyline: toSvgPointsString(historyPoints),
    p50Polyline: toSvgPointsString(p50LineSequence),
    bandPolygon: toSvgPointsString(bandPolygonPoints),
    labels,
    yTicks,
  };
}
