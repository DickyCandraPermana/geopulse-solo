import { useEffect } from "react";
import { X } from "lucide-react";

export interface ToastBannerProps {
  message: string | null;
  onDismiss: () => void;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export function ToastBanner({
  message,
  onDismiss,
  actionLabel,
  onAction,
  durationMs = 5000,
}: ToastBannerProps) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, durationMs, onDismiss]);

  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="fixed top-[68px] left-1/2 z-[140] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-3 rounded-[10px] border border-line bg-fg px-4 py-2.5 text-[13px] font-medium text-surface shadow-lg"
    >
      <span className="min-w-0 leading-snug">{message}</span>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={() => {
            onAction();
            onDismiss();
          }}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-bold text-status-safe-soft underline underline-offset-2 transition hover:opacity-85 dark:text-brand-fg"
        >
          {actionLabel}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Tutup pemberitahuan"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-surface/75 transition hover:bg-surface/15 hover:text-surface"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
