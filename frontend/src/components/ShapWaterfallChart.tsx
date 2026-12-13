import { formatHumanFeatureValue, HUMAN_FEATURE_LABELS } from "../config/brand";
import type { ShapContribution } from "../types/geopulse";

interface Props {
  items: ShapContribution[];
  baseValue?: number;
}

export function ShapWaterfallChart({ items }: Props) {
  const topItems = items.slice(0, 7);
  const maxAbs = Math.max(0.1, ...topItems.map((d) => Math.abs(d.shap_value)));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/70">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
            Kenapa Skor Lokasi Ini Segini?
          </h4>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Faktor yang mendukung keramaian dan hal yang menahan skor area ini
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Poin Plus
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Waspada
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        {topItems.map((item) => {
          const pct = Math.min(100, (Math.abs(item.shap_value) / maxAbs) * 100);
          const isPos = item.shap_value >= 0;
          const label = HUMAN_FEATURE_LABELS[item.feature] ?? item.label;
          const valueStr = formatHumanFeatureValue(item.feature, item.value);
          const impactTag = isPos
            ? Math.abs(item.shap_value) >= maxAbs * 0.6
              ? "+Kuat"
              : "+Positif"
            : "-Menahan";

          return (
            <div key={item.feature} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate font-medium text-slate-700 dark:text-slate-200" title={label}>
                  {label}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400">{valueStr}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      isPos
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                    }`}
                  >
                    {impactTag}
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 h-2 rounded-full bg-slate-100 p-[1px] dark:bg-slate-950/90">
                <div className="flex justify-end overflow-hidden rounded-l-full">
                  {!isPos && (
                    <div
                      className="h-full rounded-l-full bg-rose-500/90 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
                <div className="flex justify-start overflow-hidden rounded-r-full">
                  {isPos && (
                    <div
                      className="h-full rounded-r-full bg-emerald-500/90 transition-all dark:bg-emerald-400/90"
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
