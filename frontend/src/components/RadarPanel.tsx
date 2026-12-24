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
  verified: "bg-brand-soft text-brand",
  closed: "bg-status-danger-soft text-status-danger",
  misclassified: "bg-status-warn-soft text-status-warn",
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
        if (mountedRef.current && reqId === requestSeqRef.current) setLoading(false);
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
      await upsertMonitorPoiOverride(monitorId, { poi_id: poi.poi_id, override_status: status });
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
      <div className="rounded-[14px] border border-line bg-surface p-5">
        <div className="flex items-center gap-2 text-[13px] text-fg-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
          <span>Memuat data radar area{locationLabel ? ` untuk ${locationLabel}` : ""}...</span>
        </div>
      </div>
    );
  }

  if (error && !radar) {
    return (
      <div className="space-y-3 rounded-[14px] border border-status-danger bg-status-danger-soft p-5">
        <div className="flex items-start gap-2 text-[13px] text-status-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Gagal memuat radar area: {error}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadRadar()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-status-danger bg-surface px-3.5 text-[13px] font-semibold text-status-danger transition hover:bg-elevated"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Coba Lagi</span>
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
      className="overflow-hidden rounded-[14px] border border-line bg-surface"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="font-display text-base font-bold text-fg">
              Radar Area: {displayLabel}
            </h5>
            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
              {CATEGORY_UI[radar.monitor.category].label}
            </span>
          </div>
          <p className="text-xs text-fg-secondary tabular-nums">
            Radius pantauan {radar.monitor.radius_m} m | Snapshot terbaru{" "}
            <span className="font-mono font-medium text-fg">{radar.latest_snapshot_id}</span>
            {radar.comparison_snapshot_id
              ? ` (dibandingkan dengan ${radar.comparison_snapshot_id})`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={radar.monitor.alert_enabled}
            disabled={togglingAlert}
            onClick={() => void handleToggleAlert()}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold transition disabled:opacity-60 ${
              radar.monitor.alert_enabled
                ? "bg-brand-soft text-brand hover:opacity-90"
                : "border border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
            }`}
          >
            {togglingAlert ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : radar.monitor.alert_enabled ? (
              <Bell className="h-4 w-4" aria-hidden="true" />
            ) : (
              <BellOff className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{radar.monitor.alert_enabled ? "Pengingat Aktif" : "Pengingat Nonaktif"}</span>
          </button>

          {onJumpToMap && (
            <button
              type="button"
              onClick={() => onJumpToMap(radar.monitor.h3_id, radar.monitor.category)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-fg transition hover:bg-elevated"
            >
              <Compass className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>Fokus di Peta</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-line bg-status-danger-soft px-5 py-3 text-[13px] text-status-danger"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="inline-flex min-h-[44px] shrink-0 items-center px-2 text-xs font-semibold underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Flat Hairline KPI Strip */}
      <div className="grid border-b border-line sm:grid-cols-3">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-fg-muted">Porsi Pasar Efektif</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-brand tabular-nums">
            {formatPct(radar.effective_market_share)}
          </div>
          <p className="mt-0.5 text-xs text-fg-secondary tabular-nums">
            {hasOverrideAdjustment
              ? `Disesuaikan dari catatan pribadimu (data mentah ${formatPct(
                  radar.baseline_market_share_current_raw
                )})`
              : "Mengikuti data kompetitor aktif di sekitar"}
          </p>
        </div>

        <div className="border-t border-line px-5 py-4 sm:border-l sm:border-t-0">
          <div className="text-xs font-medium text-fg-muted">Data Peta Mentah</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-fg tabular-nums">
            {formatPct(radar.baseline_market_share_current_raw)}
          </div>
          <p className="mt-0.5 text-xs text-fg-secondary tabular-nums">
            {radar.baseline_market_share !== null && radar.comparison_snapshot_id
              ? `Pembanding ${radar.comparison_snapshot_id}: ${formatPct(radar.baseline_market_share)}`
              : `Patokan awal: ${radar.baseline_snapshot_id ?? radar.latest_snapshot_id}`}
          </p>
        </div>

        <div className="border-t border-line px-5 py-4 sm:border-l sm:border-t-0">
          <div className="text-xs font-medium text-fg-muted">Perubahan Porsi Pasar</div>
          {radar.share_delta_pct !== null ? (
            <>
              <div
                className={`mt-1 font-display text-2xl font-extrabold tabular-nums ${
                  radar.share_delta_pct < 0
                    ? "text-status-danger"
                    : radar.share_delta_pct > 0
                    ? "text-status-safe"
                    : "text-fg"
                }`}
              >
                {formatSignedDelta(radar.share_delta_pct)}
              </div>
              <p className="mt-0.5 text-xs text-fg-secondary">
                {formatShareDeltaText(radar.share_delta_pct, radar.new_competitors_count)}
              </p>
            </>
          ) : (
            <>
              <div className="mt-1.5 text-[15px] font-bold text-fg">Belum Ada Pembanding</div>
              <p className="mt-0.5 text-xs text-fg-secondary">
                {formatShareDeltaText(radar.share_delta_pct, radar.new_competitors_count)}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Snapshot Diff or Waiting State */}
      {radar.status === "waiting_next_snapshot" ? (
        <div className="border-b border-line bg-canvas px-5 py-4">
          <div className="flex items-start gap-2.5">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-[13px] font-bold text-fg">{radar.status_message}</p>
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                Patokan awal tercatat pada snapshot{" "}
                <span className="font-mono font-medium text-fg">
                  {radar.baseline_snapshot_id ?? radar.latest_snapshot_id}
                </span>
                . Daftar kompetitor baru maupun tutup akan tampil otomatis setelah pembaruan data
                berikutnya masuk. Kamu tetap bisa menandai kondisi saingan saat ini di bawah ini.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid border-b border-line md:grid-cols-2">
          <div className="px-5 py-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h6 className="flex items-center gap-1.5 text-[13px] font-bold text-fg">
                <ShieldAlert className="h-4 w-4 text-status-danger" aria-hidden="true" />
                <span>Kompetitor Baru</span>
              </h6>
              <span className="rounded-full bg-status-danger-soft px-2.5 py-0.5 text-xs font-bold text-status-danger tabular-nums">
                {radar.new_competitors_count}
              </span>
            </div>
            {newCompetitors.length === 0 ? (
              <p className="text-[13px] text-fg-secondary">
                Tidak ada kompetitor baru tercatat sejak pembanding {radar.comparison_snapshot_id}.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {newCompetitors.map((poi) => (
                  <li key={poi.poi_id} className="flex items-center justify-between gap-2 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-fg">
                        {poi.name || "Kompetitor tanpa nama"}
                      </div>
                      <div className="truncate text-xs text-fg-muted">
                        {poi.sub_category || "Usaha sejenis"} | {formatPoiSource(poi.source)}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-fg-secondary tabular-nums">
                      {Math.round(poi.distance_m)} m
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-line px-5 py-4 md:border-l md:border-t-0">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h6 className="flex items-center gap-1.5 text-[13px] font-bold text-fg">
                <CheckCircle2 className="h-4 w-4 text-status-safe" aria-hidden="true" />
                <span>Kompetitor Tutup / Hilang</span>
              </h6>
              <span className="rounded-full bg-status-safe-soft px-2.5 py-0.5 text-xs font-bold text-status-safe tabular-nums">
                {radar.lost_competitors_count}
              </span>
            </div>
            {closedCompetitors.length === 0 ? (
              <p className="text-[13px] text-fg-secondary">
                Tidak ada kompetitor yang hilang pada pembaruan kali ini.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {closedCompetitors.map((poi) => (
                  <li key={poi.poi_id} className="flex items-center justify-between gap-2 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-fg">
                        {poi.name || "Kompetitor tanpa nama"}
                      </div>
                      <div className="truncate text-xs text-fg-muted">
                        {poi.sub_category || "Usaha sejenis"} | {formatPoiSource(poi.source)}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-fg-secondary tabular-nums">
                      {Math.round(poi.distance_m)} m
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Nearby Competitors & Private Override Controls */}
      <div className="border-b border-line px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h6 className="flex items-center gap-1.5 text-[13px] font-bold text-fg">
              <Store className="h-4 w-4 text-brand" aria-hidden="true" />
              <span className="tabular-nums">Kompetitor di Sekitar ({competitorPois.length})</span>
            </h6>
            <p className="mt-0.5 text-xs text-fg-secondary">
              Penandaan bersifat pribadi untuk akunmu dan langsung memperbarui porsi pasar efektif.
            </p>
          </div>

          {demandPois.length > 0 && (
            <div className="flex items-center gap-1 rounded-[10px] bg-elevated p-1">
              <button
                type="button"
                aria-pressed={poiScope === "COMPETITOR"}
                onClick={() => setPoiScope("COMPETITOR")}
                className={`min-h-[44px] rounded-[8px] px-3 text-xs font-semibold tabular-nums transition ${
                  poiScope === "COMPETITOR"
                    ? "bg-brand text-brand-fg"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Saingan ({competitorPois.length})
              </button>
              <button
                type="button"
                aria-pressed={poiScope === "ALL"}
                onClick={() => setPoiScope("ALL")}
                className={`min-h-[44px] rounded-[8px] px-3 text-xs font-semibold tabular-nums transition ${
                  poiScope === "ALL"
                    ? "bg-brand text-brand-fg"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Semua ({radar.current_pois.length})
              </button>
            </div>
          )}
        </div>

        {visiblePois.length === 0 ? (
          <p className="text-[13px] text-fg-secondary">
            Belum ada kompetitor tercatat dalam radius {radar.monitor.radius_m} m pada snapshot ini.
          </p>
        ) : (
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {visiblePois.map((poi) => {
              const isBusy = Boolean(pendingOverrideIds[poi.poi_id]);
              const isCompetitor = poi.role === "COMPETITOR";
              return (
                <li
                  key={poi.poi_id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-bold text-fg">
                        {poi.name || (isCompetitor ? "Kompetitor tanpa nama" : "Titik ramai")}
                      </span>
                      {poi.override_status && (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${OVERRIDE_BADGE_CLASSES[poi.override_status]}`}
                        >
                          {OVERRIDE_LABELS[poi.override_status]}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-fg-muted tabular-nums">
                      {isCompetitor ? "Kompetitor" : "Pendukung ramai"} |{" "}
                      {poi.sub_category || "Usaha sejenis"} | {Math.round(poi.distance_m)} m |{" "}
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
                        className={`inline-flex min-h-[44px] items-center rounded-[10px] px-3 text-xs font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "verified"
                            ? "bg-brand text-brand-fg"
                            : "border border-line bg-surface text-fg hover:bg-elevated"
                        }`}
                      >
                        Aktif
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-pressed={poi.override_status === "closed"}
                        onClick={() => void handleOverride(poi, "closed")}
                        className={`inline-flex min-h-[44px] items-center rounded-[10px] px-3 text-xs font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "closed"
                            ? "bg-status-danger-soft text-status-danger ring-1 ring-status-danger"
                            : "border border-line bg-surface text-fg hover:bg-status-danger-soft hover:text-status-danger"
                        }`}
                      >
                        Sudah Tutup
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-pressed={poi.override_status === "misclassified"}
                        onClick={() => void handleOverride(poi, "misclassified")}
                        className={`inline-flex min-h-[44px] items-center rounded-[10px] px-3 text-xs font-semibold transition disabled:opacity-60 ${
                          poi.override_status === "misclassified"
                            ? "bg-status-warn-soft text-status-warn ring-1 ring-status-warn"
                            : "border border-line bg-surface text-fg hover:bg-status-warn-soft hover:text-status-warn"
                        }`}
                      >
                        Bukan Kompetitor
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Snapshot History */}
      <div className="px-5 py-4">
        <h6 className="mb-2.5 flex items-center gap-1.5 text-[13px] font-bold text-fg">
          <History className="h-4 w-4 text-brand" aria-hidden="true" />
          <span className="tabular-nums">Riwayat Kondisi Area ({orderedHistory.length} snapshot)</span>
        </h6>

        {orderedHistory.length === 0 ? (
          <p className="text-[13px] text-fg-secondary">
            Belum ada riwayat metrik snapshot untuk area ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-line text-xs font-semibold text-fg-muted">
                  <th className="py-2 pr-3">Snapshot</th>
                  <th className="py-2 pr-3">Skor Lokasi</th>
                  <th className="py-2 pr-3">Tingkat Saingan</th>
                  <th className="py-2 pr-3">Porsi Pasar</th>
                  <th className="py-2 text-right">Saingan 1 km</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {orderedHistory.map((item) => (
                  <tr key={item.snapshot_id} className="text-fg-secondary">
                    <td className="py-2.5 pr-3 font-mono text-xs font-medium text-fg">
                      {item.snapshot_id}
                    </td>
                    <td className="py-2.5 pr-3 text-fg">{item.net_feasibility.toFixed(0)}/100</td>
                    <td className="py-2.5 pr-3">{formatPct(item.cannibalization_risk, 0)}</td>
                    <td className="py-2.5 pr-3">{formatPct(item.post_entry_market_share)}</td>
                    <td className="py-2.5 text-right">{item.comp_count_1km_lto} titik</td>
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
