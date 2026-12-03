import { ArrowRight, CheckCircle2, Navigation, Sparkles } from "lucide-react";
import { formatHumanDelta, HUMAN_FEATURE_LABELS } from "../config/brand";
import type { CounterfactualResponse } from "../types/geopulse";

interface Props {
  data: CounterfactualResponse;
  onJumpToRecommended: (h3Id: string) => void;
}

export function CounterfactualCard({ data, onJumpToRecommended }: Props) {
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

  return (
    <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 space-y-3 dark:border-teal-500/30 dark:bg-teal-950/30">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-300">
            <Sparkles className="h-3.5 w-3.5" />
            Rekomendasi Geser Lokasi (&lt; 1 km)
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
            Geser{" "}
            <span className="font-bold text-teal-700 dark:text-teal-300">
              {shift_distance_m.toFixed(0)} m
            </span>{" "}
            (~{est_travel_min.toFixed(1)} menit) ke area{" "}
            <span className="font-semibold text-slate-900 dark:text-white">
              {recommended_shift.zone_name}
            </span>
          </p>
        </div>
        <button
          onClick={() => onJumpToRecommended(recommended_shift.h3_id)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs hover:bg-teal-500 dark:bg-teal-500/20 dark:text-teal-200 dark:ring-1 dark:ring-teal-500/40 dark:hover:bg-teal-500/30 transition cursor-pointer"
        >
          <Navigation className="h-3 w-3" />
          Lihat Lokasi
        </button>
      </div>

      {is_already_optimal && (
        <div className="flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white/80 px-2.5 py-1.5 text-[11px] text-teal-800 dark:border-teal-500/30 dark:bg-slate-900/60 dark:text-teal-200">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
          <span>Lokasi ini sudah termasuk yang paling lega di sekitar sini.</span>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200/80 bg-white p-2.5 text-center shadow-2xs dark:border-slate-800/80 dark:bg-slate-950/70">
        <div>
          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            Tingkat Saingan
          </div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs tabular-nums">
            <span className="text-rose-600 dark:text-rose-400">
              {origin.cannibalization_risk.toFixed(0)}%
            </span>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <span className="font-bold text-emerald-600 dark:text-emerald-400">
              {recommended_shift.cannibalization_risk.toFixed(0)}%
            </span>
          </div>
          <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            {risk_reduction >= 0
              ? `Turun ${risk_reduction.toFixed(0)}%`
              : `Naik ${Math.abs(risk_reduction).toFixed(0)}%`}
          </div>
        </div>

        <div>
          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            Porsi Pasar (+1)
          </div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">
              {origin.post_entry_market_share.toFixed(0)}%
            </span>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <span className="font-bold text-teal-700 dark:text-teal-300">
              {recommended_shift.post_entry_market_share.toFixed(0)}%
            </span>
          </div>
          <div className="text-[10px] font-semibold text-teal-700 dark:text-teal-300">
            {market_share_gain >= 0
              ? `+${market_share_gain.toFixed(0)}%`
              : `${market_share_gain.toFixed(0)}%`}{" "}
            porsi
          </div>
        </div>

        <div>
          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            Skor Lokasi
          </div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">
              {origin.net_feasibility.toFixed(0)}
            </span>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <span className="font-bold text-emerald-700 dark:text-emerald-300">
              {recommended_shift.net_feasibility.toFixed(0)}
            </span>
          </div>
          <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            {net_gain >= 0 ? `+${net_gain.toFixed(0)}` : net_gain.toFixed(0)} poin
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Apa yang Berubah di Lokasi Baru?
        </div>
        {top_shap_deltas.map((d) => (
          <div
            key={d.feature}
            className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-2 text-[11px] dark:border-slate-800/80 dark:bg-slate-900/80"
          >
            <div className="flex items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-100">
              <span>{HUMAN_FEATURE_LABELS[d.feature] ?? d.label}</span>
              <span
                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  d.delta_shap >= 0
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                }`}
              >
                {d.delta_shap >= 0 ? "Lebih Baik" : "Trade-off"}
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
              {formatHumanDelta(d)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
