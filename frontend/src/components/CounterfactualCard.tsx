import { ArrowRight, Navigation, Sparkles } from "lucide-react";
import type { CounterfactualResponse } from "../types/geopulse";

interface Props {
  data: CounterfactualResponse;
  onJumpToRecommended: (h3Id: string) => void;
}

export function CounterfactualCard({ data, onJumpToRecommended }: Props) {
  const { origin, recommended_shift, shift_distance_m, est_travel_min, net_gain, risk_reduction, top_shap_deltas } =
    data;

  return (
    <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            Rekomendasi Geser Optimal (&lt; 1 km)
          </div>
          <p className="mt-0.5 text-[11px] text-slate-300">
            Geser{" "}
            <span className="font-mono font-semibold text-emerald-300">
              {shift_distance_m.toFixed(0)} m
            </span>{" "}
            (~{est_travel_min.toFixed(1)} mnt) ke{" "}
            <span className="font-medium text-white">{recommended_shift.zone_name}</span>
          </p>
        </div>
        <button
          onClick={() => onJumpToRecommended(recommended_shift.h3_id)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30 transition cursor-pointer"
        >
          <Navigation className="h-3 w-3" />
          Inspeksi
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-950/70 p-2.5 text-center border border-slate-800/80">
        <div>
          <div className="text-[10px] uppercase text-slate-400">Risiko Kanibalisasi</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 font-mono text-xs tabular-nums">
            <span className="text-rose-400">{origin.cannibalization_risk.toFixed(1)}%</span>
            <ArrowRight className="h-3 w-3 text-slate-500" />
            <span className="font-bold text-emerald-400">{recommended_shift.cannibalization_risk.toFixed(1)}%</span>
          </div>
          <div className="text-[10px] font-mono text-emerald-400">
            {risk_reduction >= 0 ? `-${risk_reduction.toFixed(1)}%` : `+${Math.abs(risk_reduction).toFixed(1)}%`}
          </div>
        </div>

        <div>
          <div className="text-[10px] uppercase text-slate-400">Suitability</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 font-mono text-xs tabular-nums">
            <span className="text-slate-300">{origin.suitability_score.toFixed(1)}</span>
            <ArrowRight className="h-3 w-3 text-slate-500" />
            <span className="font-bold text-cyan-300">{recommended_shift.suitability_score.toFixed(1)}</span>
          </div>
          <div className="text-[10px] text-slate-400">Skor Demand</div>
        </div>

        <div>
          <div className="text-[10px] uppercase text-slate-400">Net Feasibility</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 font-mono text-xs tabular-nums">
            <span className="text-slate-300">{origin.net_feasibility.toFixed(1)}</span>
            <ArrowRight className="h-3 w-3 text-slate-500" />
            <span className="font-bold text-emerald-300">{recommended_shift.net_feasibility.toFixed(1)}</span>
          </div>
          <div className="text-[10px] font-mono text-emerald-400">
            {net_gain >= 0 ? `+${net_gain.toFixed(1)}` : net_gain.toFixed(1)} pts
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Top-3 Faktor Perubahan (ΔSHAP)
        </div>
        {top_shap_deltas.map((d) => (
          <div
            key={d.feature}
            className="rounded-lg bg-slate-900/80 px-2.5 py-1.5 border border-slate-800/80 text-[11px]"
          >
            <div className="flex items-center justify-between font-medium text-slate-200">
              <span>{d.label}</span>
              <span
                className={`font-mono tabular-nums ${
                  d.delta_shap >= 0 ? "text-emerald-400" : "text-amber-300"
                }`}
              >
                {d.delta_shap >= 0 ? "+" : ""}
                {d.delta_shap.toFixed(3)}
              </span>
            </div>
            <p className="text-[10px] text-slate-400">{d.explanation}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
