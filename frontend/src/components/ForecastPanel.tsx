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
        if (!mountedRef.current || signal?.aborted || reqId !== requestSeqRef.current) return;
        setData(res);
      } catch (err) {
        if (isForecastAbortError(err) || signal?.aborted) return;
        if (!mountedRef.current || reqId !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "Gagal memuat proyeksi area ini.");
      } finally {
        if (mountedRef.current && reqId === requestSeqRef.current) setLoading(false);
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

  const banner = useMemo(() => (data ? getForecastBannerCopy(data) : null), [data]);

  const sortedHistory = useMemo(
    () =>
      data
        ? [...data.history].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date))
        : [],
    [data]
  );

  const sortedHorizons = useMemo(
    () => (data ? [...data.horizons].sort((a, b) => a.horizon_months - b.horizon_months) : []),
    [data]
  );

  const geometry = useMemo(() => {
    if (!data || !banner?.showChart) return null;
    return buildForecastChartGeometry(sortedHistory, sortedHorizons, metric);
  }, [data, banner?.showChart, sortedHistory, sortedHorizons, metric]);

  if (loading) {
    return (
      <div className="rounded-[14px] border border-line bg-surface p-4">
        <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-fg-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
          <span>Memuat histori dan proyeksi 3-12 bulan...</span>
        </div>
      </div>
    );
  }

  if (error || !data || !banner) {
    return (
      <div className="space-y-3 rounded-[14px] border border-status-danger bg-status-danger-soft p-4">
        <div className="flex items-start gap-2 text-[13px] text-status-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-bold">Data proyeksi belum berhasil dimuat</div>
            <p className="mt-0.5 text-xs">
              {error ?? "Terjadi kendala saat mengambil proyeksi area ini."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRetry}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-status-danger bg-surface px-3.5 text-[13px] font-semibold text-status-danger transition hover:bg-elevated"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Coba Lagi</span>
        </button>
      </div>
    );
  }

  return (
    <section className="overflow-hidden rounded-[14px] border border-line bg-surface">
      {/* Header & Honest Status */}
      <div className="space-y-3 border-b border-line px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 font-display text-[15px] font-bold text-fg">
            <TrendingUp className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Proyeksi 3-12 Bulan</span>
          </h4>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              banner.showChart
                ? "bg-brand-soft text-brand"
                : "bg-status-warn-soft text-status-warn"
            }`}
          >
            {banner.showChart ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{banner.badgeText}</span>
          </span>
        </div>

        <div
          className={`rounded-[10px] px-3.5 py-2.5 text-[13px] leading-relaxed ${
            banner.showChart
              ? "bg-brand-soft text-fg"
              : "bg-status-warn-soft text-status-warn"
          }`}
        >
          <div className="font-bold">{banner.title}</div>
          <p className="mt-0.5 text-xs leading-relaxed">{banner.message}</p>
        </div>
      </div>

      {/* Validated Chart & Horizon Table */}
      {banner.showChart && geometry ? (
        <div className="space-y-4 px-4 py-4">
          <div
            className="no-print grid grid-cols-2 gap-1 rounded-[10px] bg-elevated p-1"
            role="group"
            aria-label="Pilih metrik proyeksi"
          >
            <button
              type="button"
              aria-pressed={metric === "share"}
              onClick={() => setMetric("share")}
              className={`min-h-[44px] rounded-[8px] px-2.5 text-xs font-semibold transition ${
                metric === "share"
                  ? "bg-surface text-brand"
                  : "text-fg-secondary hover:text-fg"
              }`}
            >
              Estimasi Porsi Pasar (%)
            </button>
            <button
              type="button"
              aria-pressed={metric === "competitors"}
              onClick={() => setMetric("competitors")}
              className={`min-h-[44px] rounded-[8px] px-2.5 text-xs font-semibold transition ${
                metric === "competitors"
                  ? "bg-surface text-brand"
                  : "text-fg-secondary hover:text-fg"
              }`}
            >
              Jumlah Kompetitor
            </button>
          </div>

          <div className="bg-canvas px-3 py-3 rounded-[10px]">
            <svg
              viewBox={`0 0 ${geometry.width} ${geometry.height}`}
              className="h-auto w-full overflow-visible"
              role="img"
              aria-label={`Grafik proyeksi 3 hingga 12 bulan untuk ${
                metric === "share" ? "estimasi porsi pasar" : "jumlah kompetitor"
              }`}
            >
              {geometry.yTicks.map((tick) => (
                <g key={tick.y}>
                  <line
                    x1={geometry.plotLeft}
                    y1={tick.y}
                    x2={geometry.plotRight}
                    y2={tick.y}
                    stroke="currentColor"
                    strokeDasharray="2 3"
                    className="text-line"
                    strokeWidth={1}
                  />
                  <text
                    x={geometry.plotLeft - 5}
                    y={tick.y + 3}
                    textAnchor="end"
                    className="fill-fg-muted text-[9px] tabular-nums"
                  >
                    {tick.label}
                  </text>
                </g>
              ))}

              {geometry.dividerX !== null && (
                <g>
                  <line
                    x1={geometry.dividerX}
                    y1={geometry.plotTop}
                    x2={geometry.dividerX}
                    y2={geometry.plotBottom}
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    className="text-fg-muted"
                    strokeWidth={1}
                  />
                  <text
                    x={geometry.dividerX + 4}
                    y={geometry.plotTop + 8}
                    className="fill-brand text-[8px] font-semibold"
                  >
                    Proyeksi
                  </text>
                </g>
              )}

              {geometry.bandPolygon && (
                <polygon
                  points={geometry.bandPolygon}
                  className="fill-brand"
                  fillOpacity={0.14}
                />
              )}

              {geometry.historyPolyline && (
                <polyline
                  fill="none"
                  points={geometry.historyPolyline}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-brand"
                />
              )}

              {geometry.p50Polyline && (
                <polyline
                  fill="none"
                  points={geometry.p50Polyline}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-brand"
                />
              )}

              {geometry.historyPoints.map((pt, idx) => (
                <circle
                  key={`hist-${idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={2.8}
                  className="fill-brand stroke-surface"
                  strokeWidth={1.2}
                >
                  <title>{`${pt.label}: ${formatMetricValue(pt.value, metric)}`}</title>
                </circle>
              ))}

              {geometry.p50Points.map((pt) => (
                <circle
                  key={`p50-${pt.label}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={3.2}
                  className="fill-surface stroke-brand"
                  strokeWidth={1.8}
                >
                  <title>{`${pt.label}: ${formatMetricValue(pt.value, metric)}`}</title>
                </circle>
              ))}

              {geometry.labels.map((lbl, idx) => (
                <text
                  key={`${lbl.text}-${idx}`}
                  x={lbl.x}
                  y={geometry.height - 6}
                  textAnchor="middle"
                  className={`text-[9px] tabular-nums ${
                    lbl.kind === "horizon" ? "fill-brand font-semibold" : "fill-fg-muted"
                  }`}
                >
                  {lbl.text}
                </text>
              ))}
            </svg>

            <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-line pt-2 text-xs text-fg-secondary">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 bg-brand" />
                <span>Histori terukur</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-brand" />
                <span>Skenario dasar (P50)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-3.5 rounded-[2px] bg-brand-soft" />
                <span>Rentang P10 - P90</span>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto border-t border-line pt-1">
            <table className="w-full border-collapse text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-line text-xs font-semibold text-fg-muted">
                  <th className="py-2 pr-3">Horizon</th>
                  <th className="py-2 pr-3">Skenario Dasar P50</th>
                  <th className="py-2 text-right">Rentang P10 - P90</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sortedHorizons.map((h) => {
                  const p50 = metric === "share" ? h.share_p50 : h.target_count_p50;
                  const p10 = metric === "share" ? h.share_p10 : h.target_count_p10;
                  const p90 = metric === "share" ? h.share_p90 : h.target_count_p90;
                  const unitSuffix = metric === "competitors" ? " gerai" : "";
                  return (
                    <tr key={h.horizon_months}>
                      <td className="py-2.5 pr-3 font-semibold text-fg">
                        +{h.horizon_months} bulan
                      </td>
                      <td className="py-2.5 pr-3 font-bold text-brand">
                        {formatMetricValue(p50, metric)}
                        {unitSuffix}
                      </td>
                      <td className="py-2.5 text-right text-fg-secondary">
                        {formatMetricValue(p10, metric)} - {formatMetricValue(p90, metric)}
                        {unitSuffix}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data.validation && (
            <div className="space-y-1 border-t border-line pt-3 text-xs text-fg-secondary">
              <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-fg tabular-nums">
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
                Model <span className="font-mono text-fg">{data.validation.model_name}</span>{" "}
                dievaluasi pada {data.validation.n_periods} periode snapshot. Proyeksi ini
                mengukur tren porsi pasar dan jumlah kompetitor area, bukan perkiraan omzet rupiah.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-[13px] font-bold text-fg tabular-nums">
              Rekaman Snapshot Historis ({sortedHistory.length})
            </h5>
            <span className="text-xs text-fg-muted">Data terukur tanpa ekstrapolasi</span>
          </div>

          {sortedHistory.length === 0 ? (
            <p className="text-[13px] text-fg-secondary">
              Belum ada snapshot historis yang tercatat untuk area ini.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold text-fg-muted">
                    <th className="py-2 pr-3">Periode</th>
                    <th className="py-2 pr-3">Porsi Pasar</th>
                    <th className="py-2 pr-3 text-right">Kompetitor</th>
                    <th className="py-2 text-right">Skor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {sortedHistory.map((pt) => (
                    <tr key={pt.snapshot_id}>
                      <td className="py-2.5 pr-3 font-medium text-fg">
                        {formatSnapshotShortDate(pt.snapshot_date)}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-brand">
                        {formatMetricValue(pt.post_entry_market_share, "share")}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-fg-secondary">
                        {pt.target_count}
                      </td>
                      <td className="py-2.5 text-right text-fg-secondary">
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
    </section>
  );
}
