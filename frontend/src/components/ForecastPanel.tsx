import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import {
  buildForecastChartGeometry,
  fetchCellForecast,
  formatMetricValue,
  formatSnapshotShortDate,
  getForecastBannerCopy,
  isForecastAbortError,
  type ForecastMetric,
} from "../lib/forecast";
import type { CategoryType, ForecastResponse } from "../types/geopulse";

interface Props {
  h3Id: string;
  category: CategoryType;
}

export function ForecastPanel({ h3Id, category }: Props) {
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metric, setMetric] = useState<ForecastMetric>("share");

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const retryControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      retryControllerRef.current?.abort();
      retryControllerRef.current = null;
    };
  }, []);

  const loadForecast = useCallback(
    async (signal?: AbortSignal) => {
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchCellForecast(h3Id, category, signal);
        if (!mountedRef.current || signal?.aborted || reqId !== requestSeqRef.current) {
          return;
        }
        setData(res);
      } catch (err) {
        if (isForecastAbortError(err) || signal?.aborted) {
          return;
        }
        if (!mountedRef.current || reqId !== requestSeqRef.current) {
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : "Gagal memuat proyeksi area ini."
        );
      } finally {
        if (mountedRef.current && reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [h3Id, category]
  );

  useEffect(() => {
    retryControllerRef.current?.abort();
    retryControllerRef.current = null;
    const ctrl = new AbortController();
    void loadForecast(ctrl.signal);
    return () => {
      ctrl.abort();
      retryControllerRef.current?.abort();
      retryControllerRef.current = null;
    };
  }, [loadForecast]);

  const handleRetry = useCallback(() => {
    retryControllerRef.current?.abort();
    const ctrl = new AbortController();
    retryControllerRef.current = ctrl;
    void loadForecast(ctrl.signal);
  }, [loadForecast]);

  const banner = useMemo(
    () => (data ? getForecastBannerCopy(data) : null),
    [data]
  );

  const sortedHistory = useMemo(
    () =>
      data
        ? [...data.history].sort((a, b) =>
            a.snapshot_date.localeCompare(b.snapshot_date)
          )
        : [],
    [data]
  );

  const sortedHorizons = useMemo(
    () =>
      data
        ? [...data.horizons].sort((a, b) => a.horizon_months - b.horizon_months)
        : [],
    [data]
  );

  const geometry = useMemo(() => {
    if (!data || !banner?.showChart) return null;
    return buildForecastChartGeometry(sortedHistory, sortedHorizons, metric);
  }, [data, banner?.showChart, sortedHistory, sortedHorizons, metric]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
          <Loader2
            className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400"
            aria-hidden="true"
          />
          <span>Memuat histori dan proyeksi 3-12 bulan...</span>
        </div>
      </div>
    );
  }

  if (error || !data || !banner) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2.5 dark:border-rose-500/30 dark:bg-rose-950/30">
        <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-bold">Data proyeksi belum berhasil dimuat</div>
            <p className="mt-0.5 text-[11px] opacity-90">
              {error ?? "Terjadi kendala saat mengambil proyeksi area ini."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRetry}
          className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-slate-800 transition"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Coba Lagi</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Header & Status Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
            <TrendingUp
              className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400"
              aria-hidden="true"
            />
            <span>Proyeksi 3-12 Bulan</span>
          </h4>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${
              banner.showChart
                ? "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30"
                : "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30"
            }`}
          >
            {banner.showChart ? (
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            <span>{banner.badgeText}</span>
          </span>
        </div>

        <div
          className={`rounded-lg border p-2.5 text-[11px] leading-relaxed ${
            banner.showChart
              ? "border-teal-200/80 bg-teal-50/50 text-teal-900 dark:border-teal-500/30 dark:bg-teal-950/30 dark:text-teal-100"
              : "border-amber-200/80 bg-amber-50/60 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100"
          }`}
        >
          <div className="font-bold">{banner.title}</div>
          <p className="mt-0.5 text-[11px] opacity-90">{banner.message}</p>
        </div>

        {/* Metric Switcher (when validated chart is active) */}
        {banner.showChart && geometry && (
          <>
            <div
              className="no-print grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950"
              role="group"
              aria-label="Pilih metrik proyeksi"
            >
              <button
                type="button"
                aria-pressed={metric === "share"}
                onClick={() => setMetric("share")}
                className={`min-h-[44px] sm:min-h-[34px] cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  metric === "share"
                    ? "bg-white text-teal-800 shadow-2xs ring-1 ring-teal-200 dark:bg-slate-800 dark:text-teal-300 dark:ring-teal-500/30"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                Estimasi Porsi Pasar (%)
              </button>
              <button
                type="button"
                aria-pressed={metric === "competitors"}
                onClick={() => setMetric("competitors")}
                className={`min-h-[44px] sm:min-h-[34px] cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  metric === "competitors"
                    ? "bg-white text-teal-800 shadow-2xs ring-1 ring-teal-200 dark:bg-slate-800 dark:text-teal-300 dark:ring-teal-500/30"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                Jumlah Kompetitor
              </button>
            </div>

            {/* Lightweight SVG Fan Chart */}
            <div className="rounded-xl border border-slate-200/80 bg-stone-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/70">
              <svg
                viewBox={`0 0 ${geometry.width} ${geometry.height}`}
                className="w-full h-auto overflow-visible"
                role="img"
                aria-label={`Grafik proyeksi 3 hingga 12 bulan untuk ${
                  metric === "share"
                    ? "estimasi porsi pasar"
                    : "jumlah kompetitor"
                }`}
              >
                {/* Horizontal gridlines + Y ticks */}
                {geometry.yTicks.map((tick) => (
                  <g key={tick.y}>
                    <line
                      x1={geometry.plotLeft}
                      y1={tick.y}
                      x2={geometry.plotRight}
                      y2={tick.y}
                      stroke="currentColor"
                      strokeDasharray="2 3"
                      className="text-slate-200 dark:text-slate-800"
                      strokeWidth={1}
                    />
                    <text
                      x={geometry.plotLeft - 5}
                      y={tick.y + 3}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-[9px] tabular-nums"
                    >
                      {tick.label}
                    </text>
                  </g>
                ))}

                {/* Divider between historical observations and forecast horizons */}
                {geometry.dividerX !== null && (
                  <g>
                    <line
                      x1={geometry.dividerX}
                      y1={geometry.plotTop}
                      x2={geometry.dividerX}
                      y2={geometry.plotBottom}
                      stroke="currentColor"
                      strokeDasharray="3 3"
                      className="text-slate-300 dark:text-slate-700"
                      strokeWidth={1}
                    />
                    <text
                      x={geometry.dividerX + 4}
                      y={geometry.plotTop + 8}
                      className="fill-teal-700 dark:fill-teal-400 text-[8px] font-semibold"
                    >
                      Proyeksi
                    </text>
                  </g>
                )}

                {/* P10..P90 uncertainty band */}
                {geometry.bandPolygon && (
                  <polygon
                    points={geometry.bandPolygon}
                    className="fill-teal-500/15 dark:fill-teal-400/20"
                  />
                )}

                {/* Solid historical trajectory */}
                {geometry.historyPolyline && (
                  <polyline
                    fill="none"
                    points={geometry.historyPolyline}
                    stroke="#0F766E"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="dark:stroke-teal-400"
                  />
                )}

                {/* Dashed P50 baseline forecast */}
                {geometry.p50Polyline && (
                  <polyline
                    fill="none"
                    points={geometry.p50Polyline}
                    stroke="#0F766E"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="dark:stroke-teal-300"
                  />
                )}

                {/* History data points */}
                {geometry.historyPoints.map((pt, idx) => (
                  <circle
                    key={`hist-${idx}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={2.8}
                    className="fill-teal-700 stroke-white dark:fill-teal-400 dark:stroke-slate-950"
                    strokeWidth={1.2}
                  >
                    <title>{`${pt.label}: ${formatMetricValue(pt.value, metric)}`}</title>
                  </circle>
                ))}

                {/* P50 forecast data points */}
                {geometry.p50Points.map((pt) => (
                  <circle
                    key={`p50-${pt.label}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={3.2}
                    className="fill-white stroke-teal-700 dark:fill-slate-950 dark:stroke-teal-300"
                    strokeWidth={1.8}
                  >
                    <title>{`${pt.label}: ${formatMetricValue(pt.value, metric)}`}</title>
                  </circle>
                ))}

                {/* X-axis labels */}
                {geometry.labels.map((lbl, idx) => (
                  <text
                    key={`${lbl.text}-${idx}`}
                    x={lbl.x}
                    y={geometry.height - 6}
                    textAnchor="middle"
                    className={`text-[9px] tabular-nums ${
                      lbl.kind === "horizon"
                        ? "fill-teal-700 font-semibold dark:fill-teal-300"
                        : "fill-slate-500 dark:fill-slate-400"
                    }`}
                  >
                    {lbl.text}
                  </text>
                ))}
              </svg>

              {/* Chart Legend */}
              <div className="mt-1.5 flex flex-wrap items-center gap-3 border-t border-slate-200/70 pt-2 text-[10px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-3.5 bg-teal-700 dark:bg-teal-400" />
                  <span>Histori terukur</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-teal-700 dark:border-teal-300" />
                  <span>Skenario dasar (P50)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-3.5 rounded-xs bg-teal-500/20 ring-1 ring-teal-500/30 dark:bg-teal-400/25" />
                  <span>Rentang P10 - P90</span>
                </span>
              </div>
            </div>

            {/* Compact Horizon Summary Table */}
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-[11px] tabular-nums">
                <thead className="bg-slate-50 text-[10px] font-semibold text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                  <tr>
                    <th className="px-2.5 py-2">Horizon</th>
                    <th className="px-2.5 py-2">Skenario Dasar P50</th>
                    <th className="px-2.5 py-2 text-right">Rentang P10 - P90</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                  {sortedHorizons.map((h) => {
                    const p50 =
                      metric === "share" ? h.share_p50 : h.target_count_p50;
                    const p10 =
                      metric === "share" ? h.share_p10 : h.target_count_p10;
                    const p90 =
                      metric === "share" ? h.share_p90 : h.target_count_p90;
                    const unitSuffix = metric === "competitors" ? " gerai" : "";
                    return (
                      <tr key={h.horizon_months}>
                        <td className="px-2.5 py-2 font-semibold text-slate-800 dark:text-slate-200">
                          +{h.horizon_months} bulan
                        </td>
                        <td className="px-2.5 py-2 font-bold text-teal-700 dark:text-teal-300">
                          {formatMetricValue(p50, metric)}
                          {unitSuffix}
                        </td>
                        <td className="px-2.5 py-2 text-right text-slate-600 dark:text-slate-400">
                          {formatMetricValue(p10, metric)} -{" "}
                          {formatMetricValue(p90, metric)}
                          {unitSuffix}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Validation / Backtest Accuracy Note */}
            {data.validation && (
              <div className="rounded-lg border border-slate-200/80 bg-stone-50/70 px-3 py-2 text-[10px] text-slate-600 space-y-1 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  <span>
                    Akurasi uji historis: SMAPE{" "}
                    {formatMetricValue(data.validation.backtest_smape, "share")} vs patokan tetap{" "}
                    {formatMetricValue(data.validation.naive_smape, "share")}
                  </span>
                  <span>
                    Arah tepat{" "}
                    {formatMetricValue(data.validation.directional_accuracy * 100, "share", 0)}
                  </span>
                </div>
                <p className="leading-relaxed">
                  Model {data.validation.model_name} dievaluasi pada{" "}
                  {data.validation.n_periods} periode snapshot. Proyeksi ini
                  mengukur tren porsi pasar dan jumlah kompetitor area, bukan
                  perkiraan omzet rupiah.
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Recorded Historical Snapshot Table (shown transparently when unavailable or as detail) */}
      {!banner.showChart && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
              Rekaman Snapshot Historis ({sortedHistory.length})
            </h5>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Data terukur tanpa ekstrapolasi
            </span>
          </div>

          {sortedHistory.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Belum ada snapshot historis yang tercatat untuk area ini.
            </p>
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-[11px] tabular-nums">
                <thead className="bg-slate-50 text-[10px] font-semibold text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                  <tr>
                    <th className="px-2.5 py-1.5">Periode</th>
                    <th className="px-2.5 py-1.5">Porsi Pasar</th>
                    <th className="px-2.5 py-1.5 text-right">Kompetitor</th>
                    <th className="px-2.5 py-1.5 text-right">Skor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                  {sortedHistory.map((pt) => (
                    <tr key={pt.snapshot_id}>
                      <td className="px-2.5 py-1.5 font-medium text-slate-800 dark:text-slate-200">
                        {formatSnapshotShortDate(pt.snapshot_date)}
                      </td>
                      <td className="px-2.5 py-1.5 text-teal-700 font-semibold dark:text-teal-300">
                        {formatMetricValue(pt.post_entry_market_share, "share")}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-700 dark:text-slate-300">
                        {pt.target_count}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-700 dark:text-slate-300">
                        {!Number.isFinite(pt.net_feasibility) ||
                        (pt.suitability_score <= 0 && pt.net_feasibility <= 0)
                          ? "-"
                          : `${pt.net_feasibility.toFixed(0)}/100`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
