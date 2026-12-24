import { ArrowRight, Bookmark, CheckCircle2, Compass, Navigation, Scale } from "lucide-react";
import { formatHumanDelta, HUMAN_FEATURE_LABELS } from "../config/brand";
import type { CounterfactualResponse, ShiftArrival } from "../types/geopulse";

interface Props {
  data: CounterfactualResponse;
  onJumpToRecommended: (h3Id: string, shiftMeta: ShiftArrival) => void;
  isSaved?: boolean;
  savedCount?: number;
  onSaveCurrent?: () => void;
  onOpenCompare?: () => void;
}

export function CounterfactualCard({
  data,
  onJumpToRecommended,
  isSaved = false,
  savedCount = 0,
  onSaveCurrent,
  onOpenCompare,
}: Props) {
  const {
    origin,
    recommended_shift,
    shift_distance_m,
    est_travel_min,
    net_gain,
    risk_reduction,
    market_share_gain,
    is_already_optimal,
    top_shap_deltas,
  } = data;

  if (is_already_optimal) {
    return (
      <div className="rounded-[12px] bg-status-safe-soft p-3.5 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-safe" aria-hidden="true" />
          <div>
            <h3 className="text-[13px] font-bold text-fg">
              Titik ini sudah paling optimal (&lt; 1 km)
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-fg-secondary">
              Di radius 1 km sekitar sini, area ini sudah punya keseimbangan terbaik antara keramaian dan tingkat saingan.
            </p>
          </div>
        </div>
        {(onSaveCurrent || onOpenCompare) && (
          <div className="no-print">
            {isSaved && onOpenCompare ? (
              <button
                type="button"
                onClick={onOpenCompare}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-brand px-3 text-xs font-semibold text-brand-fg hover:bg-brand-hover"
              >
                <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="tabular-nums">Buka Perbandingan ({savedCount}/3)</span>
              </button>
            ) : (
              onSaveCurrent && (
                <button
                  type="button"
                  onClick={onSaveCurrent}
                  disabled={savedCount >= 3}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-brand px-3 text-xs font-semibold text-brand-fg hover:bg-brand-hover disabled:opacity-50"
                >
                  <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Simpan Bandingkan</span>
                </button>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  const shiftMeta: ShiftArrival = {
    originH3Id: origin.h3_id,
    originZone: origin.zone_name,
    targetH3Id: recommended_shift.h3_id,
    distanceM: shift_distance_m,
    netGain: net_gain,
    riskReduction: risk_reduction,
  };

  return (
    <section
      aria-labelledby="counterfactual-heading"
      className="space-y-3 rounded-[12px] border border-brand/35 bg-brand-soft/60 p-3.5"
    >
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-[13px] font-bold text-brand">
          <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
          <h3 id="counterfactual-heading">Saran Geser Lokasi (&lt; 1 km)</h3>
        </div>
        <p className="text-[13px] leading-snug text-fg">
          Geser{" "}
          <strong className="tabular-nums">{shift_distance_m.toFixed(0)} m</strong>{" "}
          (~{est_travel_min.toFixed(1).replace(".", ",")} menit) ke{" "}
          <strong>{recommended_shift.zone_name}</strong>.
        </p>
        <button
          type="button"
          onClick={() => onJumpToRecommended(recommended_shift.h3_id, shiftMeta)}
          className="no-print inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[10px] bg-brand px-3 text-xs font-semibold text-brand-fg transition hover:bg-brand-hover active:scale-[0.98]"
        >
          <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Pindah ke Titik Ini</span>
        </button>
      </div>

      {/* Flat hairline 3-metric delta strip */}
      <div className="grid grid-cols-3 divide-x divide-line border-y border-line py-2.5 text-center tabular-nums">
        <div className="px-1">
          <div className="text-xs text-fg-muted">Tingkat Saingan</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs font-semibold">
            <span className="text-status-danger">{origin.cannibalization_risk.toFixed(0)}%</span>
            <ArrowRight className="h-3 w-3 text-fg-muted" aria-hidden="true" />
            <span className="text-status-safe">
              {recommended_shift.cannibalization_risk.toFixed(0)}%
            </span>
          </div>
          <div className="text-xs font-semibold text-status-safe">
            {risk_reduction >= 0
              ? `Turun ${risk_reduction.toFixed(0)}%`
              : `Naik ${Math.abs(risk_reduction).toFixed(0)}%`}
          </div>
        </div>

        <div className="px-1">
          <div className="text-xs text-fg-muted">Porsi +1</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs font-semibold">
            <span className="text-fg-secondary">{origin.post_entry_market_share.toFixed(0)}%</span>
            <ArrowRight className="h-3 w-3 text-fg-muted" aria-hidden="true" />
            <span className="text-brand">{recommended_shift.post_entry_market_share.toFixed(0)}%</span>
          </div>
          <div className="text-xs font-semibold text-brand">
            {market_share_gain >= 0
              ? `+${market_share_gain.toFixed(0)}%`
              : `${market_share_gain.toFixed(0)}%`}
          </div>
        </div>

        <div className="px-1">
          <div className="text-xs text-fg-muted">Skor Lokasi</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs font-semibold">
            <span className="text-fg-secondary">{origin.net_feasibility.toFixed(0)}</span>
            <ArrowRight className="h-3 w-3 text-fg-muted" aria-hidden="true" />
            <span className="text-status-safe">{recommended_shift.net_feasibility.toFixed(0)}</span>
          </div>
          <div className="text-xs font-semibold text-status-safe">
            {net_gain >= 0 ? `+${net_gain.toFixed(0)}` : net_gain.toFixed(0)} poin
          </div>
        </div>
      </div>

      {/* Polarity-aware reasons */}
      {top_shap_deltas.length > 0 && (
        <ul className="divide-y divide-line">
          {top_shap_deltas.map((d) => (
            <li key={d.feature} className="py-2 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg">
                <span className="truncate">{HUMAN_FEATURE_LABELS[d.feature] ?? d.label}</span>
                <span
                  className={`shrink-0 ${
                    d.delta_shap >= 0 ? "text-status-safe" : "text-status-warn"
                  }`}
                >
                  {d.delta_shap >= 0 ? "Membaik" : "Berubah"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-fg-secondary">{formatHumanDelta(d)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
