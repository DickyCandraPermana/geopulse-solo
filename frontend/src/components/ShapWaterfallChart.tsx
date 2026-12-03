import type { ShapContribution } from "../types/geopulse";

interface Props {
  items: ShapContribution[];
  baseValue: number;
}

export function ShapWaterfallChart({ items, baseValue }: Props) {
  const topItems = items.slice(0, 8);
  const maxAbs = Math.max(0.1, ...topItems.map((d) => Math.abs(d.shap_value)));

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            TreeSHAP Feature Breakdown
          </h4>
          <p className="text-[11px] text-slate-400">
            Base log-odds: <span className="font-mono text-slate-300">{baseValue.toFixed(3)}</span>
          </p>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-slate-400">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> Pendorong
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Penekan
          </span>
        </div>
      </div>

      <div className="space-y-2">
        {topItems.map((item) => {
          const pct = Math.min(100, (Math.abs(item.shap_value) / maxAbs) * 100);
          const isPos = item.shap_value >= 0;
          return (
            <div key={item.feature} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="truncate pr-2 text-slate-200" title={item.label}>
                  {item.label}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-slate-400">
                  val={item.value}{" "}
                  <span className={isPos ? "font-semibold text-emerald-400" : "font-semibold text-rose-400"}>
                    ({isPos ? "+" : ""}
                    {item.shap_value.toFixed(3)})
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 h-2 rounded-full bg-slate-950/90 p-[1px]">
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
                      className="h-full rounded-r-full bg-emerald-400/90 transition-all"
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
