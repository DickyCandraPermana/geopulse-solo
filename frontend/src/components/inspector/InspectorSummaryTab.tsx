import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import {
  formatCommercialTierHint,
  formatHumanFeatureValue,
  HUMAN_FEATURE_LABELS,
} from "../../config/brand";
import type { InspectResponse } from "../../types/geopulse";
import { InspectorNearbyPois } from "./InspectorNearbyPois";

interface Props {
  inspection: InspectResponse;
  onFocusPoint: (lat: number, lon: number) => void;
  onSnapToPeek?: () => void;
}

export function InspectorSummaryTab({
  inspection,
  onFocusPoint,
  onSnapToPeek,
}: Props) {
  const tierInfo = formatCommercialTierHint(inspection.commercial_zone_tier);
  const topDrivers = inspection.shap_contributions
    .filter((s) => s.shap_value >= 0)
    .slice(0, 3);
  const topWatchouts = inspection.shap_contributions
    .filter((s) => s.shap_value < 0)
    .slice(0, 2);

  return (
    <div className="space-y-5">
      {/* Hairline context metrics (no 2x3 nested box grid) */}
      <dl className="divide-y divide-line border-t border-b border-line text-[13px]">
        <MetricRow
          label="Penduduk sekitar"
          value={`${inspection.est_population.toLocaleString("id-ID")} jiwa`}
        />
        <MetricRow
          label="Rumah & kos"
          value={`${inspection.res_buildings} hunian · ${inspection.kos_dorm_count} kos`}
        />
        <MetricRow
          label="Saingan sejenis"
          value={`${inspection.target_count} di area · ${inspection.comp_count_1km_lto} dalam 1 km`}
        />
        <MetricRow
          label="Akses & pusat ramai"
          value={`${inspection.edu_count} sekolah · ${inspection.bst_stops_500m} halte BST`}
        />
        <div className="flex items-start justify-between gap-3 py-2.5">
          <dt className="text-fg-secondary">Indikasi sewa kawasan</dt>
          <dd className="text-right">
            <div className="font-semibold text-fg">
              {inspection.commercial_zone_tier}
            </div>
            <div
              className="text-xs text-fg-muted"
              title="Berbasis Perwali Surakarta No. 24/2024"
            >
              {tierInfo.costHint}
            </div>
          </dd>
        </div>
      </dl>

      {/* Top 3 drivers + 2 watchouts */}
      {(topDrivers.length > 0 || topWatchouts.length > 0) && (
        <section aria-label="Pendorong dan hal yang perlu diwaspadai" className="space-y-3">
          {topDrivers.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-status-safe">
                Faktor Pendorong Teratas
              </h3>
              <ul className="space-y-1.5">
                {topDrivers.map((d) => (
                  <li
                    key={d.feature}
                    className="flex items-center justify-between gap-2 text-[13px]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 text-fg">
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-status-safe" aria-hidden="true" />
                      <span className="truncate">
                        {HUMAN_FEATURE_LABELS[d.feature] ?? d.label}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-fg-secondary tabular-nums">
                      {formatHumanFeatureValue(d.feature, d.value)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {topWatchouts.length > 0 && (
            <div className="border-t border-line pt-3">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-status-danger">
                Perlu Diwaspadai
              </h3>
              <ul className="space-y-1.5">
                {topWatchouts.map((d) => (
                  <li
                    key={d.feature}
                    className="flex items-center justify-between gap-2 text-[13px]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 text-fg">
                      <ArrowDownRight className="h-3.5 w-3.5 shrink-0 text-status-danger" aria-hidden="true" />
                      <span className="truncate">
                        {HUMAN_FEATURE_LABELS[d.feature] ?? d.label}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-fg-secondary tabular-nums">
                      {formatHumanFeatureValue(d.feature, d.value)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Nearby POIs with Fokus di Peta */}
      <div className="border-t border-line pt-4">
        <InspectorNearbyPois
          inspection={inspection}
          onFocusPoint={onFocusPoint}
          onSnapToPeek={onSnapToPeek}
        />
      </div>
    </div>
  );
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-fg-secondary">{label}</dt>
      <dd className="text-right font-semibold text-fg tabular-nums">{value}</dd>
    </div>
  );
}
