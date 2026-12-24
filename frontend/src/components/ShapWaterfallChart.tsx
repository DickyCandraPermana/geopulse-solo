import { formatHumanFeatureValue, HUMAN_FEATURE_LABELS } from "../config/brand";
import type { ShapContribution } from "../types/geopulse";

interface Props {
  items: ShapContribution[];
  baseValue?: number;
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

export function ShapWaterfallChart({ items, baseValue }: Props) {
  const topItems = items.slice(0, 7);
  const hasCalibratedBase =
    typeof baseValue === "number" && Number.isFinite(baseValue);
  const effectiveBase = hasCalibratedBase ? baseValue : 0;
  const baseProb = sigmoid(effectiveBase);
  const baseScorePts = Math.round(baseProb * 100);

  // Convert each log-odds SHAP contribution into approximate score points around baseValue.
  const rows = topItems.map((item) => {
    const pointDelta = (sigmoid(effectiveBase + item.shap_value) - baseProb) * 100;
    return { item, pointDelta };
  });

  const maxAbsDelta = Math.max(
    1,
    ...rows.map((r) => Math.abs(r.pointDelta))
  );
  const netShownDelta = rows.reduce((sum, r) => sum + r.pointDelta, 0);

  return (
    <section
      aria-labelledby="shap-waterfall-heading"
      className="space-y-3 border-t border-line pt-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="shap-waterfall-heading" className="text-[13px] font-bold text-fg">
            Faktor Penentu Skor Area
          </h3>
          <p className="mt-0.5 text-xs text-fg-secondary">
            Perbandingan terhadap skor dasar rata-rata Solo ({baseScorePts}/100)
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-xs text-fg-muted">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-status-safe" aria-hidden="true" />
            Mendorong
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-status-danger" aria-hidden="true" />
            Menahan
          </span>
        </div>
      </div>

      {/* Calibrated baseline summary */}
      <div className="flex items-center justify-between border-y border-line py-2 text-xs tabular-nums">
        <span className="text-fg-secondary">
          Dasar Solo:{" "}
          <strong className="text-fg">{baseScorePts} poin</strong>
        </span>
        <span className="text-fg-secondary">
          Total 7 faktor:{" "}
          <strong
            className={
              netShownDelta >= 0 ? "text-status-safe" : "text-status-danger"
            }
          >
            {netShownDelta >= 0 ? "+" : ""}
            {netShownDelta.toFixed(1).replace(".", ",")} poin
          </strong>
        </span>
      </div>

      {/* Diverging bars with clear zero axis */}
      <div className="space-y-2.5">
        {rows.map(({ item, pointDelta }) => {
          const pct = Math.min(100, (Math.abs(pointDelta) / maxAbsDelta) * 100);
          const isPos = pointDelta >= 0;
          const label = HUMAN_FEATURE_LABELS[item.feature] ?? item.label;
          const valueStr = formatHumanFeatureValue(item.feature, item.value);
          const deltaStr = `${isPos ? "+" : ""}${pointDelta
            .toFixed(1)
            .replace(".", ",")} poin`;
          const ariaLabel = `${label}, nilai ${valueStr}, ${
            isPos ? "mendorong skor sebesar" : "menahan skor sebesar"
          } ${deltaStr} dari skor dasar Solo ${baseScorePts} (SHAP mentah ${item.shap_value.toFixed(3)})`;

          return (
            <div key={item.feature} className="space-y-1" aria-label={ariaLabel} role="group">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-fg" title={label}>
                  {label}
                </span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  <span className="text-fg-muted">{valueStr}</span>
                  <span
                    className={`min-w-[54px] text-right font-semibold ${
                      isPos ? "text-status-safe" : "text-status-danger"
                    }`}
                  >
                    {deltaStr}
                  </span>
                </span>
              </div>
              <div
                className="relative grid h-2.5 grid-cols-2 rounded-full bg-elevated"
                aria-hidden="true"
              >
                <div className="flex justify-end overflow-hidden rounded-l-full pr-[1px]">
                  {!isPos && (
                    <div
                      className="h-full rounded-l-full bg-status-danger"
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
                <div className="flex justify-start overflow-hidden rounded-r-full border-l border-fg-muted/60 pl-[1px]">
                  {isPos && (
                    <div
                      className="h-full rounded-r-full bg-status-safe"
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-xs text-fg-muted">
        <span>Menahan skor</span>
        <span className="font-mono">0</span>
        <span>Mendorong ramai</span>
      </div>
    </section>
  );
}
