import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import { CATEGORY_UI, formatDecisionStatus } from "../../config/brand";
import type { InspectResponse } from "../../types/geopulse";

interface Props {
  inspection: InspectResponse;
  onClose: () => void;
  compact?: boolean;
}

const STATUS_CHIP_CLASS: Record<"rose" | "amber" | "emerald" | "teal", string> = {
  rose: "bg-status-danger-soft text-status-danger",
  amber: "bg-status-warn-soft text-status-warn",
  emerald: "bg-status-safe-soft text-status-safe",
  teal: "bg-brand-soft text-brand",
};

function StatusIcon({ tone }: { tone: "rose" | "amber" | "emerald" | "teal" }) {
  if (tone === "rose") return <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  if (tone === "amber") return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}

export function InspectorHeader({ inspection, onClose, compact = false }: Props) {
  const decision = formatDecisionStatus(
    inspection.suitability_score,
    inspection.cannibalization_risk
  );
  const locationLine = inspection.kelurahan_name
    ? `${inspection.kelurahan_name}${
        inspection.kecamatan_name ? `, ${inspection.kecamatan_name}` : ""
      }`
    : inspection.zone_name;
  const catLabel = CATEGORY_UI[inspection.category].label;

  const riskColorClass =
    inspection.cannibalization_risk >= 65
      ? "text-status-danger"
      : inspection.cannibalization_risk >= 35
      ? "text-status-warn"
      : "text-status-safe";

  if (compact) {
    return (
      <div className="flex items-center justify-between gap-2 px-4 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate font-display text-base font-bold text-fg">
              {inspection.zone_name}
            </h2>
            <span className="shrink-0 font-display text-base font-bold text-brand tabular-nums">
              {inspection.net_feasibility.toFixed(0)}/100
            </span>
          </div>
          <p className="truncate text-xs text-fg-secondary tabular-nums">
            {locationLine} · Saingan {inspection.cannibalization_risk.toFixed(0)}% · Porsi +1{" "}
            {inspection.post_entry_market_share.toFixed(0)}%
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-fg-muted transition hover:bg-elevated hover:text-fg"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="border-b border-line px-4 pt-3 pb-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-display text-lg font-bold tracking-[-0.02em] text-fg">
            {inspection.zone_name}
          </h2>
          <p className="mt-0.5 truncate text-xs text-fg-secondary">
            {locationLine} · {catLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel"
          className="no-print inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-fg-muted transition hover:bg-elevated hover:text-fg"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Status chip */}
      <div className="mt-2.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CHIP_CLASS[decision.tone]}`}
        >
          <StatusIcon tone={decision.tone} />
          {decision.label}
        </span>
      </div>

      {/* Anchor score + 2 inline metrics separated by hairlines (flat, zero nested box soup) */}
      <div className="mt-3.5 flex items-end justify-between gap-4 border-t border-line pt-3">
        <div>
          <div className="text-xs font-medium text-fg-muted">Skor Lokasi</div>
          <div className="font-display text-[32px] leading-none font-bold tracking-[-0.03em] text-fg tabular-nums">
            {inspection.net_feasibility.toFixed(0)}
            <span className="ml-0.5 text-sm font-medium text-fg-muted">/100</span>
          </div>
        </div>

        <div className="flex items-center gap-4 border-l border-line pl-4 tabular-nums">
          <div>
            <div className="text-xs text-fg-muted">Tingkat Saingan</div>
            <div className={`text-[15px] font-bold ${riskColorClass}`}>
              {inspection.cannibalization_risk.toFixed(0)}%
              <span className="ml-1 text-xs font-normal text-fg-muted">
                ({inspection.comp_count_1km_lto})
              </span>
            </div>
          </div>
          <div>
            <div className="text-xs text-fg-muted">Porsi +1 Gerai</div>
            <div className="text-[15px] font-bold text-brand">
              {inspection.post_entry_market_share.toFixed(0)}%
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
