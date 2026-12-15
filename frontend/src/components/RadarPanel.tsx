import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Compass,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Store,
} from "lucide-react";
import { CATEGORY_UI, formatPoiSource } from "../config/brand";
import {
  addPendingPoiId,
  fetchMonitorRadar,
  formatShareDeltaText,
  isMonitoringAbortError,
  mergeRefreshedRadarState,
  removePendingPoiId,
  resolveRadarHeadingLabel,
  updateMonitor,
  upsertMonitorPoiOverride,
} from "../lib/monitors";
import type {
  CategoryType,
  MonitorRadarResponse,
  MonitorResponse,
  OverrideStatus,
  RadarPoiItem,
} from "../types/geopulse";

interface Props {
  monitorId: string;
  locationLabel?: string;
  onJumpToMap?: (h3Id: string, category: CategoryType) => void;
  onMonitorUpdated?: (monitor: MonitorResponse) => void;
}

function formatPct(value: number, decimals = 1): string {
  return `${value.toFixed(decimals).replace(".", ",")}%`;
}

function formatSignedDelta(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1).replace(".", ",")}%`;
  if (rounded < 0) return `-${Math.abs(rounded).toFixed(1).replace(".", ",")}%`;
  return "0,0%";
}

const OVERRIDE_LABELS: Record<OverrideStatus, string> = {
  verified: "Terverifikasi Aktif",
  closed: "Ditandai Tutup",
  misclassified: "Bukan Kompetitor",
};

const OVERRIDE_BADGE_CLASSES: Record<OverrideStatus, string> = {
  verified:
    "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30",
  closed:
    "bg-rose-50 text-rose-800 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-500/30",
  misclassified:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30",
};

export function RadarPanel({
  monitorId,
  locationLabel,
  onJumpToMap,
  onMonitorUpdated,
}: Props) {
  const [radar, setRadar] = useState<MonitorRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [togglingAlert, setTogglingAlert] = useState(false);
  const [pendingOverrideIds, setPendingOverrideIds] = useState<Record<string, boolean>>({});
  const [poiScope, setPoiScope] = useState<"COMPETITOR" | "ALL">("COMPETITOR");

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const liveRefreshAbortRef = useRef<AbortController | null>(null);
  const committedAlertSeqRef = useRef(0);
  const pendingOverrideRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      liveRefreshAbortRef.current?.abort();
    };
  }, []);

  const loadRadar = useCallback(
    async (signal?: AbortSignal) => {
      liveRefreshAbortRef.current?.abort();
      const reqId = ++requestSeqRef.current;
      const alertSeqAtStart = committedAlertSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const data = await fetchMonitorRadar(monitorId, signal);
        if (!mountedRef.current || signal?.aborted || reqId !== requestSeqRef.current) return;
        setRadar((prev) =>
          mergeRefreshedRadarState(prev, data, alertSeqAtStart, committedAlertSeqRef.current)
        );
      } catch (err) {
        if (isMonitoringAbortError(err) || signal?.aborted) return;
        if (!mountedRef.current || reqId !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current && reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [monitorId]
  );

  useEffect(() => {
    pendingOverrideRef.current.clear();
    setPendingOverrideIds({});
    const ctrl = new AbortController();
    void loadRadar(ctrl.signal);
    return () => {
      ctrl.abort();
      liveRefreshAbortRef.current?.abort();
    };
  }, [loadRadar]);

  const refreshLiveRadar = useCallback(async () => {
    liveRefreshAbortRef.current?.abort();
    const ctrl = new AbortController();
    liveRefreshAbortRef.current = ctrl;
    const reqId = ++requestSeqRef.current;
    const alertSeqAtStart = committedAlertSeqRef.current;
    const latest = await fetchMonitorRadar(monitorId, ctrl.signal);
    if (!mountedRef.current || ctrl.signal.aborted || reqId !== requestSeqRef.current) return;
    setRadar((prev) =>
      mergeRefreshedRadarState(prev, latest, alertSeqAtStart, committedAlertSeqRef.current)
    );
  }, [monitorId]);

  const handleToggleAlert = async () => {
    if (!radar || togglingAlert) return;
    setTogglingAlert(true);
    setActionError(null);
    try {
      const updatedMonitor = await updateMonitor(monitorId, {
        alert_enabled: !radar.monitor.alert_enabled,
      });
      if (!mountedRef.current) return;
      committedAlertSeqRef.current += 1;
      setRadar((prev) => (prev ? { ...prev, monitor: updatedMonitor } : prev));
      onMonitorUpdated?.(updatedMonitor);
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setTogglingAlert(false);
    }
  };

  const handleOverride = async (poi: RadarPoiItem, status: OverrideStatus) => {
    if (pendingOverrideRef.current.has(poi.poi_id)) return;
    pendingOverrideRef.current.add(poi.poi_id);
    setPendingOverrideIds((prev) => addPendingPoiId(prev, poi.poi_id));
    setActionError(null);
    try {
      await upsertMonitorPoiOverride(monitorId, {
        poi_id: poi.poi_id,
        override_status: status,
      });
      await refreshLiveRadar();
    } catch (err) {
      if (isMonitoringAbortError(err) || !mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      pendingOverrideRef.current.delete(poi.poi_id);
      if (mountedRef.current) {
        setPendingOverrideIds((prev) => removePendingPoiId(prev, poi.poi_id));
      }
    }
  };

  const competitorPois = useMemo(
    () => (radar ? radar.current_pois.filter((p) => p.role === "COMPETITOR") : []),
    [radar]
  );
  const demandPois = useMemo(
    () => (radar ? radar.current_pois.filter((p) => p.role === "DEMAND") : []),
    [radar]
  );
  const visiblePois = useMemo(() => {
    if (!radar) return [];
    return poiScope === "COMPETITOR" ? competitorPois : radar.current_pois;
  }, [radar, poiScope, competitorPois]);

  const newCompetitors = useMemo(
    () => (radar ? radar.new_pois.filter((p) => p.role === "COMPETITOR") : []),
    [radar]
  );
  const closedCompetitors = useMemo(
    () => (radar ? radar.closed_pois.filter((p) => p.role === "COMPETITOR") : []),
    [radar]
  );
  const orderedHistory = useMemo(
    () => (radar ? [...radar.history].reverse() : []),
    [radar]
  );

  if (loading && !radar) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-stone-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/70">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
          <span>
            Memuat data radar area{locationLabel ? ` untuk ${locationLabel}` : ""}...
          </span>
        </div>
      </div>
    );
  }

  if (error && !radar) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/80 p-4 space-y-2.5 dark:border-rose-500/30 dark:bg-rose-950/30">
        <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>Gagal memuat radar area: {error}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadRadar()}
          className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200 transition"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Coba Lagi
        </button>
      </div>
    );
  }

  if (!radar) return null;

  const displayLabel = resolveRadarHeadingLabel(locationLabel, radar.monitor.label);
  const hasOverrideAdjustment =
    Math.abs(radar.effective_market_share - radar.baseline_market_share_current_raw) >= 0.05;

  return (
    <section
      aria-label={`Radar Area ${displayLabel}`}
      className="rounded-2xl border border-teal-200/80 bg-stone-50/80 p-4 space-y-4 dark:border-teal-500/30 dark:bg-slate-950/80"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-200/90 pb-3 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Radar Area: {displayLabel}
            </h5>
            <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30">
              {CATEGORY_UI[radar.monitor.category].label}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            Radius pantauan {radar.monitor.radius_m} m · Snapshot terbaru{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {radar.latest_snapshot_id}
            </span>
            {radar.comparison_snapshot_id
              ? ` (dibandingkan dengan ${radar.comparison_snapshot_id})`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={radar.monitor.alert_enabled}
            disabled={togglingAlert}
            onClick={handleToggleAlert}
            className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ring-1 transition disabled:opacity-60 ${
              radar.monitor.alert_enabled
                ? "bg-teal-50 text-teal-800 ring-teal-200 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30 dark:hover:bg-teal-500/25"
                : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800"
            }`}
          >
            {togglingAlert ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : radar.monitor.alert_enabled ? (
              <Bell className="h-3.5 w-3.5 text-teal-700 dark:text-teal-300" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            )}
            <span>{radar.monitor.alert_enabled ? "Pengingat Aktif" : "Pengingat Nonaktif"}</span>
          </button>

          {onJumpToMap && (
            <button
              type="button"
              onClick={() => onJumpToMap(radar.monitor.h3_id, radar.monitor.category)}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 transition"
            >
              <Compass className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>Fokus di Peta</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="inline-flex min-h-[44px] sm:min-h-0 items-center px-1.5 text-[11px] font-semibold underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="rounded-xl border border-teal-200 bg-white p-3 dark:border-teal-500/30 dark:bg-slate-900">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Porsi Pasar Efektif
          </div>
          <div className="mt-1 text-xl font-extrabold tabular-nums text-teal-700 dark:text-teal-300">
            {formatPct(radar.effective_market_share)}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            {hasOverrideAdjustment
              ? `Disesuaikan dari catatan pribadimu (data mentah ${formatPct(
                  radar.baseline_market_share_current_raw
                )})`
              : "Mengikuti data kompetitor aktif di sekitar"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Data Peta Mentah
          </div>
          <div className="mt-1 text-xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {formatPct(radar.baseline_market_share_current_raw)}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            {radar.baseline_market_share !== null && radar.comparison_snapshot_id
              ? `Pembanding ${radar.comparison_snapshot_id}: ${formatPct(
                  radar.baseline_market_share
                )}`
              : `Patokan awal: ${radar.baseline_snapshot_id ?? radar.latest_snapshot_id}`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Perubahan Porsi Pasar
          </div>
          {radar.share_delta_pct !== null ? (
            <>
              <div
                className={`mt-1 text-xl font-extrabold tabular-nums ${
                  radar.share_delta_pct < 0
                    ? "text-rose-600 dark:text-rose-400"
                    : radar.share_delta_pct > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-slate-900 dark:text-white"
                }`}
              >
                {formatSignedDelta(radar.share_delta_pct)}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {formatShareDeltaText(radar.share_delta_pct, radar.new_competitors_count)}
              </p>
            </>
          ) : (
            <>
              <div className="mt-1 text-sm font-bold text-slate-800 dark:text-slate-200">
                Belum Ada Pembanding
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {formatShareDeltaText(radar.share_delta_pct, radar.new_competitors_count)}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Status Card: Empty Waiting State vs Active Snapshot Diff */}
      {radar.status === "waiting_next_snapshot" ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-2.5">
            <Clock
              className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {radar.status_message}
              </p>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Patokan awal tercatat pada snapshot{" "}
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {radar.baseline_snapshot_id ?? radar.latest_snapshot_id}
                </span>
                . Daftar kompetitor baru maupun tutup akan tampil otomatis setelah pembaruan data
                berikutnya masuk. Kamu tetap bisa menandai kondisi saingan saat ini di bawah ini.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h6 className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <ShieldAlert className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <span>Kompetitor Baru</span>
              </h6>
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200 tabular-nums dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30">
                {radar.new_competitors_count}
              </span>
            </div>
            {newCompetitors.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Tidak ada kompetitor baru tercatat sejak pembanding {radar.comparison_snapshot_id}.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {newCompetitors.map((poi) => (
                  <li
                    key={poi.poi_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-stone-50/70 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/70"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-white">
                        {poi.name || "Kompetitor tanpa nama"}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {poi.sub_category || "Usaha sejenis"} · {formatPoiSource(poi.source)}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                      {Math.round(poi.distance_m)} m
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h6 className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <CheckCircle2
                  className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span>Kompetitor Tutup / Hilang</span>
              </h6>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200 tabular-nums dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                {radar.lost_competitors_count}
              </span>
            </div>
            {closedCompetitors.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Tidak ada kompetitor yang hilang pada pembaruan kali ini.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {closedCompetitors.map((poi) => (
                  <li
                    key={poi.poi_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-stone-50/70 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/70"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-white">
                        {poi.name || "Kompetitor tanpa nama"}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {poi.sub_category || "Usaha sejenis"} · {formatPoiSource(poi.source)}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                      {Math.round(poi.distance_m)} m
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Current Nearby Competitors & Private Override Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h6 className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Store className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>Kompetitor di Sekitar ({competitorPois.length})</span>
            </h6>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
              Penandaan bersifat pribadi untuk akunmu dan langsung memperbarui porsi pasar efektif.
            </p>
          </div>

          {demandPois.length > 0 && (
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                aria-pressed={poiScope === "COMPETITOR"}
                onClick={() => setPoiScope("COMPETITOR")}
                className={`min-h-[44px] sm:min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  poiScope === "COMPETITOR"
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                Saingan ({competitorPois.length})
              </button>
              <button
                type="button"
                aria-pressed={poiScope === "ALL"}
                onClick={() => setPoiScope("ALL")}
                className={`min-h-[44px] sm:min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  poiScope === "ALL"
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                Semua ({radar.current_pois.length})
              </button>
            </div>
          )}
        </div>

        {visiblePois.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Belum ada kompetitor tercatat dalam radius {radar.monitor.radius_m} m pada snapshot
            ini.
          </p>
        ) : (
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {visiblePois.map((poi) => {
              const isBusy = Boolean(pendingOverrideIds[poi.poi_id]);
              const isCompetitor = poi.role === "COMPETITOR";
              return (
                <div
                  key={poi.poi_id}
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-stone-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/70"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {poi.name || (isCompetitor ? "Kompetitor tanpa nama" : "Titik ramai")}
                      </span>
                      {poi.override_status && (
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
                            OVERRIDE_BADGE_CLASSES[poi.override_status]
                          }`}
                        >
                          {OVERRIDE_LABELS[poi.override_status]}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      {isCompetitor ? "Kompetitor" : "Pendukung ramai"} ·{" "}
                      {poi.sub_category || "Usaha sejenis"} · {Math.round(poi.distance_m)} m ·{" "}
                      {formatPoiSource(poi.source)}
                    </div>
                  </div>

                  {isCompetitor && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-pressed={poi.override_status === "verified"}
                        onClick={() => void handleOverride(poi, "verified")}
                        className={`inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "verified"
                            ? "bg-teal-700 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        }`}
                      >
                        Aktif
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-pressed={poi.override_status === "closed"}
                        onClick={() => void handleOverride(poi, "closed")}
                        className={`inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "closed"
                            ? "bg-rose-600 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                        }`}
                      >
                        Sudah Tutup
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-pressed={poi.override_status === "misclassified"}
                        onClick={() => void handleOverride(poi, "misclassified")}
                        className={`inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "misclassified"
                            ? "bg-amber-700 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-amber-50 hover:text-amber-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-200"
                        }`}
                      >
                        Bukan Kompetitor
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Snapshot History */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
        <h6 className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
          <History className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <span>Riwayat Kondisi Area ({orderedHistory.length} snapshot)</span>
        </h6>

        {orderedHistory.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Belum ada riwayat metrik snapshot untuk area ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-1.5 pr-3 font-semibold">Snapshot</th>
                  <th className="py-1.5 pr-3 font-semibold">Skor Lokasi</th>
                  <th className="py-1.5 pr-3 font-semibold">Tingkat Saingan</th>
                  <th className="py-1.5 pr-3 font-semibold">Porsi Pasar</th>
                  <th className="py-1.5 font-semibold">Saingan 1 km</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {orderedHistory.map((item) => (
                  <tr key={item.snapshot_id} className="text-slate-700 dark:text-slate-300">
                    <td className="py-1.5 pr-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                      {item.snapshot_id}
                    </td>
                    <td className="py-1.5 pr-3">{item.net_feasibility.toFixed(0)}/100</td>
                    <td className="py-1.5 pr-3">{formatPct(item.cannibalization_risk, 0)}</td>
                    <td className="py-1.5 pr-3">{formatPct(item.post_entry_market_share)}</td>
                    <td className="py-1.5">{item.comp_count_1km_lto} titik</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
