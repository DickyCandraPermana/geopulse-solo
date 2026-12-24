import { Scale, X } from "lucide-react";

interface Props {
  savedCount: number;
  onOpenCompare: () => void;
  onClearSaved: () => void;
}

export function MapCompareTray({
  savedCount,
  onOpenCompare,
  onClearSaved,
}: Props) {
  if (savedCount <= 0) return null;

  return (
    <div
      className="no-print flex w-fit max-w-[calc(100vw-88px)] items-center gap-2 rounded-[14px] border border-brand/40 bg-surface px-3 py-1.5 shadow-lg"
      role="region"
      aria-label="Daftar perbandingan cepat"
    >
      <Scale className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
      <span className="whitespace-nowrap text-xs font-semibold text-fg tabular-nums">
        Bandingkan {savedCount}/3
      </span>
      <button
        type="button"
        onClick={onOpenCompare}
        className="min-h-[34px] whitespace-nowrap rounded-[8px] bg-brand px-3 text-xs font-semibold text-brand-fg transition hover:bg-brand-hover active:scale-[0.97]"
      >
        Lihat
      </button>
      <button
        type="button"
        onClick={onClearSaved}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-fg-muted transition hover:bg-elevated hover:text-fg"
        aria-label="Hapus daftar perbandingan"
        title="Hapus daftar perbandingan"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
