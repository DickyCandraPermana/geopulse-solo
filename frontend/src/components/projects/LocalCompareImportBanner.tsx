import { Loader2, Upload } from "lucide-react";
import type { InspectResponse } from "../../types/geopulse";

interface LocalCompareImportBannerProps {
  items: InspectResponse[];
  importing: boolean;
  onImport: () => void;
  onDismiss: () => void;
}

export function LocalCompareImportBanner({
  items,
  importing,
  onImport,
  onDismiss,
}: LocalCompareImportBannerProps) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-elevated px-4 py-3.5">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
          <Upload className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span className="tabular-nums">
            Ada {items.length} lokasi perbandingan tersimpan di browser
          </span>
        </div>
        <p className="text-xs leading-relaxed text-fg-secondary">
          {items.map((item) => item.zone_name).join(", ")}. Impor ke proyek akun
          agar tidak hilang dan bisa dicatat harga sewanya.
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          disabled={importing}
          onClick={onImport}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-brand px-4 py-2 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover disabled:opacity-60"
        >
          {importing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="h-4 w-4" aria-hidden="true" />
          )}
          <span>Impor ke Proyek</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-surface px-3.5 py-2 text-[13px] font-semibold text-fg-secondary transition hover:bg-canvas hover:text-fg"
        >
          Nanti Saja
        </button>
      </div>
    </div>
  );
}
