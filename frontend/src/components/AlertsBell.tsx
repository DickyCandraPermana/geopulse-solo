import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, Bell, Check, Loader2, MapPin, RefreshCw } from "lucide-react";
import {
  computeAlertPopoverLayout,
  countUnreadAlerts,
  formatShareDeltaText,
  markAlertRead,
  type AlertPopoverLayout,
} from "../lib/monitors";
import type { RadarAlertResponse } from "../types/geopulse";

interface Props {
  alerts: RadarAlertResponse[];
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onAlertRead: (updatedAlert: RadarAlertResponse) => void;
  onJumpToMonitor: (alert: RadarAlertResponse) => void;
}

export function AlertsBell({
  alerts,
  loading = false,
  error = null,
  onRefresh,
  onAlertRead,
  onJumpToMonitor,
}: Props) {
  const [open, setOpen] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [popoverLayout, setPopoverLayout] = useState<AlertPopoverLayout | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const unreadCount = countUnreadAlerts(alerts);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setPopoverLayout(
      computeAlertPopoverLayout(rect, window.innerWidth, window.innerHeight)
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePopoverPosition();
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [open, updatePopoverPosition]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleToggle = () => {
    const nextOpen = !open;
    if (nextOpen) {
      updatePopoverPosition();
      setLocalError(null);
      onRefresh?.();
    }
    setOpen(nextOpen);
  };

  const handleSelectAlert = async (alert: RadarAlertResponse) => {
    setLocalError(null);
    if (alert.read_at === null) {
      setMarkingId(alert.id);
      try {
        const updated = await markAlertRead(alert.id);
        onAlertRead(updated);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : String(err));
        setMarkingId(null);
        return;
      }
      setMarkingId(null);
    }
    setOpen(false);
    onJumpToMonitor(alert);
  };

  const activeError = localError ?? error;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={
          unreadCount > 0
            ? `Notifikasi radar, ${unreadCount} belum dibaca`
            : "Notifikasi radar"
        }
        title={
          unreadCount > 0
            ? `${unreadCount} notifikasi radar belum dibaca`
            : "Notifikasi radar area"
        }
        className="relative inline-flex h-[38px] min-w-[38px] items-center justify-center gap-1 rounded-xl bg-white px-2 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-800 dark:hover:bg-slate-800 transition"
      >
        <Bell className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Daftar notifikasi radar"
          style={
            popoverLayout
              ? {
                  top: `${popoverLayout.top}px`,
                  left: `${popoverLayout.left}px`,
                  width: `${popoverLayout.width}px`,
                  maxHeight: `${popoverLayout.maxHeight}px`,
                }
              : undefined
          }
          className="fixed z-50 flex flex-col rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-2 py-2 dark:border-slate-800">
            <div>
              <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
                Notifikasi Radar
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {unreadCount > 0
                  ? `${unreadCount} pembaruan belum dibaca`
                  : "Semua pembaruan sudah dibaca"}
              </p>
            </div>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                aria-label="Muat ulang notifikasi radar"
                className="inline-flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {activeError && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
              <div className="flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{activeError}</span>
              </div>
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex min-h-[44px] sm:min-h-0 items-center shrink-0 font-semibold underline"
                >
                  Coba Lagi
                </button>
              )}
            </div>
          )}

          {loading && alerts.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
              <span>Memuat notifikasi radar...</span>
            </div>
          ) : alerts.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Belum ada notifikasi perubahan kompetitor untuk lokasi yang dipantau.
            </div>
          ) : (
            <div className="mt-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {alerts.map((alert) => {
                const isUnread = alert.read_at === null;
                const isMarking = markingId === alert.id;
                return (
                  <button
                    key={alert.id}
                    type="button"
                    disabled={isMarking}
                    onClick={() => void handleSelectAlert(alert)}
                    className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition disabled:opacity-60 ${
                      isUnread
                        ? "bg-teal-50/70 hover:bg-teal-100/70 dark:bg-teal-950/35 dark:hover:bg-teal-950/60"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/80"
                    }`}
                  >
                    <span className="mt-1.5 flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                      {isMarking ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-teal-600 dark:text-teal-400" />
                      ) : isUnread ? (
                        <span
                          className="h-2 w-2 rounded-full bg-teal-600 dark:bg-teal-400"
                          aria-label="Belum dibaca"
                        />
                      ) : (
                        <Check
                          className="h-3 w-3 text-slate-400 dark:text-slate-500"
                          aria-label="Sudah dibaca"
                        />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                          {alert.monitor_label || "Lokasi Pantauan"}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                          <MapPin className="h-2.5 w-2.5" aria-hidden="true" />
                          Peta
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatShareDeltaText(
                          alert.share_delta_pct,
                          alert.new_competitors_count
                        )}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Periode {alert.from_snapshot_id} ke {alert.to_snapshot_id}
                        {isUnread ? " (Belum dibaca)" : " (Terbaca)"}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
