import { useState } from "react";
import { AlertTriangle, Calculator, RotateCcw, Users } from "lucide-react";
import {
  CATEGORY_ECONOMICS_DEFAULTS,
  computeUnitEconomicsLocal,
  formatPaybackMonths,
  formatShortIdr,
} from "../../lib/unitEconomics";
import type {
  CategoryType,
  DemographicProfile,
  UnitEconomicsSummary,
} from "../../types/geopulse";

interface UnitEconomicsSimulatorProps {
  category: CategoryType;
  demographicProfile: DemographicProfile | null | undefined;
  suitabilityScore: number | null;
  askingRentIdrYear: number | null;
  areaSqm: number | null;
  capexInput: string;
  opexInput: string;
  ticketInput: string;
  cogsInput: string;
  parsedCapex: number | null;
  parsedOpex: number | null;
  parsedTicket: number | null;
  parsedCogs: number | null;
  onCapexChange: (v: string) => void;
  onOpexChange: (v: string) => void;
  onTicketChange: (v: string) => void;
  onCogsChange: (v: string) => void;
  onResetDefaults: () => void;
  serverSummary?: UnitEconomicsSummary | null;
}

const VERDICT_META: Record<
  UnitEconomicsSummary["feasibility_status"],
  { label: string; badgeClass: string }
> = {
  perlu_input_sewa: {
    label: "Isi sewa dulu",
    badgeClass: "bg-elevated text-fg-secondary",
  },
  longgar: {
    label: "Longgar",
    badgeClass: "bg-status-safe-soft text-status-safe",
  },
  ketat: {
    label: "Ketat",
    badgeClass: "bg-status-warn-soft text-status-warn",
  },
  berat: {
    label: "Berat",
    badgeClass: "bg-status-danger-soft text-status-danger",
  },
};

export function UnitEconomicsSimulator({
  category,
  demographicProfile,
  suitabilityScore,
  askingRentIdrYear,
  areaSqm,
  capexInput,
  opexInput,
  ticketInput,
  cogsInput,
  parsedCapex,
  parsedOpex,
  parsedTicket,
  parsedCogs,
  onCapexChange,
  onOpexChange,
  onTicketChange,
  onCogsChange,
  onResetDefaults,
  serverSummary,
}: UnitEconomicsSimulatorProps) {
  const [demandMultiplier, setDemandMultiplier] = useState(1.0);
  const defaults = CATEGORY_ECONOMICS_DEFAULTS[category];

  const liveSummary = demographicProfile
    ? computeUnitEconomicsLocal({
        category,
        demographicProfile,
        suitabilityScore: suitabilityScore ?? 60,
        askingRentIdrYear,
        areaSqm,
        initialCapexIdr: parsedCapex,
        monthlyOpexIdr: parsedOpex,
        avgTicketIdr: parsedTicket,
        cogsPct: parsedCogs,
        demandMultiplier,
      })
    : serverSummary ?? null;

  if (!liveSummary) {
    return null;
  }

  const verdict = VERDICT_META[liveSummary.feasibility_status];
  const unit = liveSummary.unit_label;

  const youthShare =
    demographicProfile && demographicProfile.total_pop_1km > 0
      ? Math.round(
          (demographicProfile.youth_15_34_1km /
            demographicProfile.total_pop_1km) *
            100
        )
      : 0;
  const adultShare =
    demographicProfile && demographicProfile.total_pop_1km > 0
      ? Math.round(
          (demographicProfile.adult_35_59_1km /
            demographicProfile.total_pop_1km) *
            100
        )
      : 0;
  const seniorShare =
    demographicProfile && demographicProfile.total_pop_1km > 0
      ? Math.round(
          (demographicProfile.senior_60p_1km /
            demographicProfile.total_pop_1km) *
            100
        )
      : 0;

  return (
    <section
      aria-label="Simulasi BEP dan balik modal"
      className="space-y-4 border-t border-line pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-brand" aria-hidden="true" />
          <h3 className="font-display text-sm font-bold text-fg">
            Simulasi BEP &amp; Balik Modal
          </h3>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${verdict.badgeClass}`}
          >
            {verdict.label}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onResetDefaults();
            setDemandMultiplier(1.0);
          }}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2.5 text-xs font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Reset Preset Solo
        </button>
      </div>

      {/* Parameter Usaha (persisted to Postgres when user clicks Simpan Perubahan) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="edit-loc-capex"
            className="mb-1 block text-xs font-semibold text-fg-secondary"
          >
            Modal Awal / CAPEX (Rp)
          </label>
          <input
            id="edit-loc-capex"
            type="number"
            min={0}
            step={1000000}
            value={capexInput}
            onChange={(e) => onCapexChange(e.target.value)}
            placeholder={String(defaults.initial_capex_idr)}
            className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
          />
        </div>

        <div>
          <label
            htmlFor="edit-loc-opex"
            className="mb-1 block text-xs font-semibold text-fg-secondary"
          >
            Opex Bulanan (Rp/bln)
          </label>
          <input
            id="edit-loc-opex"
            type="number"
            min={0}
            step={500000}
            value={opexInput}
            onChange={(e) => onOpexChange(e.target.value)}
            placeholder={String(defaults.monthly_opex_idr)}
            className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
          />
        </div>

        <div>
          <label
            htmlFor="edit-loc-ticket"
            className="mb-1 block text-xs font-semibold text-fg-secondary"
          >
            Rata-rata Struk / {unit} (Rp)
          </label>
          <input
            id="edit-loc-ticket"
            type="number"
            min={1000}
            step={1000}
            value={ticketInput}
            onChange={(e) => onTicketChange(e.target.value)}
            placeholder={String(defaults.avg_ticket_idr)}
            className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
          />
        </div>

        <div>
          <label
            htmlFor="edit-loc-cogs"
            className="mb-1 block text-xs font-semibold text-fg-secondary"
          >
            HPP Bahan (%)
          </label>
          <input
            id="edit-loc-cogs"
            type="number"
            min={5}
            max={85}
            step={0.5}
            value={cogsInput}
            onChange={(e) => onCogsChange(e.target.value)}
            placeholder={String(defaults.cogs_pct)}
            className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
          />
        </div>
      </div>

      {/* Lapisan 1: BEP Operasional (Akuntansi Pasti) */}
      <dl className="divide-y divide-line border-t border-b border-line text-[13px]">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-fg-secondary">Target impas harian (BEP)</dt>
          <dd className="font-bold text-fg tabular-nums">
            {liveSummary.bep_units_per_day.toFixed(1).replace(".", ",")} {unit}/hari
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-fg-secondary">Margin kotor per {unit}</dt>
          <dd className="font-semibold text-fg tabular-nums">
            {formatShortIdr(liveSummary.gross_margin_per_unit_idr)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-fg-secondary">Batas sewa sehat (&lt;= 24 bln)</dt>
          <dd
            className={`font-semibold tabular-nums ${
              askingRentIdrYear != null &&
              askingRentIdrYear > liveSummary.max_healthy_rent_idr_year
                ? "text-status-danger"
                : "text-status-safe"
            }`}
          >
            {formatShortIdr(liveSummary.max_healthy_rent_idr_year)}/thn
          </dd>
        </div>
      </dl>

      {/* Lapisan 2: Profil Segmen Usia 1 km & Persona */}
      {demographicProfile && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Users className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              Segmen Usia 1 km (WorldPop + Huff{" "}
              {demographicProfile.effective_market_share_pct
                .toFixed(0)}
              %)
            </span>
            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
              {demographicProfile.primary_persona_label} (
              {demographicProfile.primary_persona_age_band})
            </span>
          </div>

          <div
            className="flex h-2.5 w-full overflow-hidden rounded-full bg-elevated"
            role="img"
            aria-label={`Komposisi usia 1 km: 15 sampai 34 tahun ${youthShare} persen, 35 sampai 59 tahun ${adultShare} persen, 60 tahun ke atas ${seniorShare} persen`}
          >
            <div
              className="h-full bg-brand"
              style={{ width: `${youthShare}%` }}
            />
            <div
              className="h-full bg-accent"
              style={{ width: `${adultShare}%` }}
            />
            <div
              className="h-full bg-fg-muted/50"
              style={{ width: `${seniorShare}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
            <div>
              <div className="font-semibold text-fg">
                {demographicProfile.effective_youth_15_34.toLocaleString("id-ID")}
              </div>
              <div className="text-fg-muted">
                15-34 thn ({youthShare}%)
              </div>
            </div>
            <div>
              <div className="font-semibold text-fg">
                {demographicProfile.effective_adult_35_59.toLocaleString("id-ID")}
              </div>
              <div className="text-fg-muted">
                35-59 thn ({adultShare}%)
              </div>
            </div>
            <div>
              <div className="font-semibold text-fg">
                {demographicProfile.effective_senior_60p.toLocaleString("id-ID")}
              </div>
              <div className="text-fg-muted">
                60+ thn ({seniorShare}%)
              </div>
            </div>
          </div>

          <p className="text-xs text-fg-secondary">
            {demographicProfile.primary_persona_reason}
          </p>
        </div>
      )}

      {/* Lapisan 3: Simulasi 3 Skenario + Slider Transparan */}
      <div className="space-y-3 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="econ-demand-slider"
            className="text-xs font-semibold text-fg-secondary"
          >
            Asumsi tingkat kunjungan
          </label>
          <span className="text-xs font-bold text-fg tabular-nums">
            {Math.round(demandMultiplier * 100)}% dari baseline
          </span>
        </div>
        <input
          id="econ-demand-slider"
          type="range"
          min={0.5}
          max={1.8}
          step={0.05}
          value={demandMultiplier}
          onChange={(e) => setDemandMultiplier(Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-brand"
        />

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-line text-xs font-semibold text-fg-muted">
                <th className="py-2 pr-2">Skenario</th>
                <th className="py-2 px-2 text-right">{unit}/hr</th>
                <th className="py-2 px-2 text-right">Omzet/bln</th>
                <th className="py-2 px-2 text-right">Laba/bln</th>
                <th className="py-2 pl-2 text-right">Balik Modal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {liveSummary.scenarios.map((sc) => {
                const netTone =
                  sc.monthly_net_profit_idr > 0
                    ? "text-status-safe"
                    : "text-status-danger";
                const pbTone =
                  sc.payback_months == null || sc.payback_months > 36
                    ? "text-status-danger font-semibold"
                    : sc.payback_months <= 18
                      ? "text-status-safe font-semibold"
                      : "text-status-warn font-semibold";
                return (
                  <tr key={sc.scenario}>
                    <td className="py-2.5 pr-2 font-semibold text-fg">
                      {sc.label}
                      {sc.space_capacity_warning && (
                        <AlertTriangle
                          className="ml-1 inline h-3.5 w-3.5 text-status-warn"
                          aria-label="Volume melampaui perkiraan kapasitas luas ruko"
                        />
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right text-fg-secondary">
                      {sc.daily_units.toFixed(0)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-fg-secondary">
                      {formatShortIdr(sc.monthly_revenue_idr)}
                    </td>
                    <td className={`py-2.5 px-2 text-right font-semibold ${netTone}`}>
                      {formatShortIdr(sc.monthly_net_profit_idr)}
                    </td>
                    <td className={`py-2.5 pl-2 text-right ${pbTone}`}>
                      {formatPaybackMonths(sc.payback_months)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="text-xs leading-relaxed text-fg-muted">
          Simulasi skenario berbasis data spasial WorldPop 2025 &amp; True Huff
          ditambah asumsi usaha kamu, bukan ramalan omzet pasti.
          {liveSummary.uses_default_assumptions
            ? " Sebagian parameter masih memakai preset wajar Kota Solo."
            : ""}
        </p>
      </div>
    </section>
  );
}
