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
        className="relative inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-2 text-fg-secondary transition hover:bg-elevated hover:text-fg"
      >
        <Bell className="h-4 w-4 text-brand" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-danger px-1.5 py-0.5 text-xs font-bold leading-none text-white tabular-nums dark:text-brand-fg">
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
          className="fixed z-50 flex flex-col rounded-[14px] border border-line bg-surface p-2 text-fg shadow-xl"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-2 py-2">
            <div>
              <h3 className="text-[13px] font-bold text-fg">Notifikasi Radar</h3>
              <p className="text-xs text-fg-muted tabular-nums">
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
                className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-fg-secondary transition hover:bg-elevated hover:text-fg disabled:opacity-50 sm:h-8 sm:w-8"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {activeError && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-[10px] border border-status-danger/30 bg-status-danger-soft px-3 py-2 text-xs text-status-danger">
              <div className="flex min-w-0 items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{activeError}</span>
              </div>
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex min-h-[44px] shrink-0 items-center font-semibold underline sm:min-h-0"
                >
                  Coba Lagi
                </button>
              )}
            </div>
          )}

          {loading && alerts.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
              <span>Memuat notifikasi radar...</span>
            </div>
          ) : alerts.length === 0 ? (
            <div className="px-3 py-5 text-center text-[13px] leading-relaxed text-fg-secondary">
              Belum ada notifikasi perubahan kompetitor untuk lokasi yang dipantau.
            </div>
          ) : (
            <div className="mt-1 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {alerts.map((alert) => {
                const isUnread = alert.read_at === null;
                const isMarking = markingId === alert.id;
                return (
                  <button
                    key={alert.id}
                    type="button"
                    disabled={isMarking}
                    onClick={() => void handleSelectAlert(alert)}
                    className={`flex w-full items-start gap-2.5 px-2.5 py-2.5 text-left transition disabled:opacity-60 ${
                      isUnread
                        ? "bg-brand-soft/60 hover:bg-brand-soft"
                        : "hover:bg-elevated"
                    }`}
                  >
                    <span className="mt-1.5 flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                      {isMarking ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-brand" aria-hidden="true" />
                      ) : isUnread ? (
                        <span
                          className="h-2 w-2 rounded-full bg-brand"
                          aria-label="Belum dibaca"
                        />
                      ) : (
                        <Check
                          className="h-3 w-3 text-fg-muted"
                          aria-label="Sudah dibaca"
                        />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-bold text-fg">
                          {alert.monitor_label || "Lokasi Pantauan"}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-brand">
                          <MapPin className="h-3 w-3" aria-hidden="true" />
                          Peta
                        </span>
                      </div>
                      <p className="text-xs leading-snug text-fg-secondary tabular-nums">
                        {formatShareDeltaText(
                          alert.share_delta_pct,
                          alert.new_competitors_count
                        )}
                      </p>
                      <p className="text-xs text-fg-muted tabular-nums">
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
