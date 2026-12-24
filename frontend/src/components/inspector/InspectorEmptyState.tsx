import { AlertTriangle, MapPin, TrendingUp } from "lucide-react";
import { BRAND } from "../../config/brand";
import { isSingleCategoryMode } from "../../config/categories";

interface Props {
  onDemoBestOpportunity: () => void;
  onDemoHighestRisk: () => void;
}

export function InspectorEmptyState({
  onDemoBestOpportunity,
  onDemoHighestRisk,
}: Props) {
  const singleMode = isSingleCategoryMode();

  return (
    <aside
      aria-label="Panduan cepat peta"
      className="no-print hidden md:block absolute top-3 right-3 z-20 w-80 rounded-[14px] border border-line bg-surface p-4 shadow-lg"
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand-soft text-brand">
          <MapPin className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="font-display text-[15px] font-bold leading-snug text-fg">
            Mulai dari satu titik di {BRAND.city}
          </h2>
          <p className="mt-1 text-[13px] leading-snug text-fg-secondary">
            {singleMode
              ? "Ketik patokan Solo (mis. UNS, Slamet Riyadi) atau klik titik di peta."
              : "Pilih jenis usaha atau cari patokan Solo di bar atas, lalu klik area."}
          </p>
        </div>
      </div>

      <div className="mt-3.5 flex flex-col gap-2 border-t border-line pt-3">
        <button
          type="button"
          onClick={onDemoBestOpportunity}
          className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-3 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover active:scale-[0.98]"
        >
          <TrendingUp className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Lihat Peluang Terbaik</span>
        </button>
        <button
          type="button"
          onClick={onDemoHighestRisk}
          className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-[13px] font-semibold text-fg transition hover:bg-elevated active:scale-[0.98]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-status-danger" aria-hidden="true" />
          <span>Contoh Area Terlalu Padat</span>
        </button>
      </div>
    </aside>
  );
}
