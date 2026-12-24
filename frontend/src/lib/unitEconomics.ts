import type {
  CategoryType,
  DemographicProfile,
  EconomicsScenarioResult,
  UnitEconomicsSummary,
} from "../types/geopulse";

export interface CategoryEconomicsDefault {
  avg_ticket_idr: number;
  cogs_pct: number;
  monthly_opex_idr: number;
  initial_capex_idr: number;
  unit_label: string;
  visit_rates: [number, number, number];
  max_units_per_sqm_day: number;
}

export const CATEGORY_ECONOMICS_DEFAULTS: Record<
  CategoryType,
  CategoryEconomicsDefault
> = {
  coffee_shop: {
    avg_ticket_idr: 24_000,
    cogs_pct: 38.0,
    monthly_opex_idr: 12_000_000,
    initial_capex_idr: 85_000_000,
    unit_label: "cup",
    visit_rates: [0.45, 0.18, 0.04],
    max_units_per_sqm_day: 3.5,
  },
  laundry: {
    avg_ticket_idr: 28_000,
    cogs_pct: 22.0,
    monthly_opex_idr: 7_500_000,
    initial_capex_idr: 65_000_000,
    unit_label: "order",
    visit_rates: [0.35, 0.30, 0.12],
    max_units_per_sqm_day: 2.2,
  },
  minimarket: {
    avg_ticket_idr: 38_000,
    cogs_pct: 78.0,
    monthly_opex_idr: 16_000_000,
    initial_capex_idr: 180_000_000,
    unit_label: "struk",
    visit_rates: [0.90, 1.10, 0.55],
    max_units_per_sqm_day: 5.0,
  },
};

function clamp(value: number, low = 0, high = 1): number {
  if (!Number.isFinite(value)) return low;
  return Math.max(low, Math.min(high, value));
}

export function parseOptionalInt(
  raw: string,
  min = 0
): { value: number | null; valid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, valid: true };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min) {
    return { value: null, valid: false };
  }
  return { value: num, valid: true };
}

export function parseOptionalPercent(
  raw: string,
  min = 5,
  max = 85
): { value: number | null; valid: boolean } {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "") return { value: null, valid: true };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < min || num > max) {
    return { value: null, valid: false };
  }
  return { value: Math.round(num * 10) / 10, valid: true };
}

export function formatShortIdr(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2).replace(".", ",")} M`;
  }
  if (abs >= 1_000_000) {
    const jt = abs / 1_000_000;
    const dec = jt >= 100 || Math.abs(jt - Math.round(jt)) < 0.05 ? 0 : 1;
    return `${sign}Rp ${jt.toFixed(dec).replace(".", ",")} jt`;
  }
  return `${sign}Rp ${Math.round(abs).toLocaleString("id-ID")}`;
}

export function formatPaybackMonths(months: number | null | undefined): string {
  if (months == null || !Number.isFinite(months)) {
    return "Belum balik modal";
  }
  if (months <= 0) {
    return "< 1 bln";
  }
  if (months > 60) {
    return "> 60 bln";
  }
  return `~${months.toFixed(months >= 10 ? 0 : 1).replace(".", ",")} bln`;
}

export interface ComputeUnitEconomicsArgs {
  category: CategoryType;
  demographicProfile: DemographicProfile;
  suitabilityScore: number;
  askingRentIdrYear: number | null | undefined;
  areaSqm: number | null | undefined;
  initialCapexIdr?: number | null;
  monthlyOpexIdr?: number | null;
  avgTicketIdr?: number | null;
  cogsPct?: number | null;
  demandMultiplier?: number;
}

export function computeUnitEconomicsLocal({
  category,
  demographicProfile,
  suitabilityScore,
  askingRentIdrYear,
  areaSqm,
  initialCapexIdr = null,
  monthlyOpexIdr = null,
  avgTicketIdr = null,
  cogsPct = null,
  demandMultiplier = 1.0,
}: ComputeUnitEconomicsArgs): UnitEconomicsSummary {
  const defaults = CATEGORY_ECONOMICS_DEFAULTS[category];
  const usesDefaults =
    initialCapexIdr == null ||
    monthlyOpexIdr == null ||
    avgTicketIdr == null ||
    cogsPct == null;

  const capex = initialCapexIdr ?? defaults.initial_capex_idr;
  const opex = monthlyOpexIdr ?? defaults.monthly_opex_idr;
  const ticket = avgTicketIdr ?? defaults.avg_ticket_idr;
  const cogs = Math.max(5, Math.min(85, cogsPct ?? defaults.cogs_pct));
  const mult = Math.max(0.3, Math.min(2.5, demandMultiplier));

  const rentYear =
    askingRentIdrYear != null && askingRentIdrYear > 0
      ? Math.round(askingRentIdrYear)
      : 0;
  const monthlyRent = rentYear > 0 ? Math.round(rentYear / 12) : 0;
  const fixedCost = monthlyRent + opex;
  const totalInvestment = capex + rentYear;

  const grossMarginUnit = Math.max(1, Math.round(ticket * (1 - cogs / 100)));
  const bepUnitsDay = Math.round((fixedCost / (grossMarginUnit * 30)) * 10) / 10;
  const bepMonthlyRev = Math.round(bepUnitsDay * 30 * ticket);

  const [rY, rA, rS] = defaults.visit_rates;
  const propensity = 0.35 + 0.9 * clamp(suitabilityScore / 100, 0, 1);
  const baseMonthlyUnits =
    (demographicProfile.effective_youth_15_34 * rY +
      demographicProfile.effective_adult_35_59 * rA +
      demographicProfile.effective_senior_60p * rS) *
    propensity *
    mult;

  const specs: Array<{
    key: "konservatif" | "moderat" | "optimis";
    label: string;
    factor: number;
  }> = [
    { key: "konservatif", label: "Konservatif", factor: 0.65 },
    { key: "moderat", label: "Moderat", factor: 1.0 },
    { key: "optimis", label: "Optimis", factor: 1.4 },
  ];

  let modGrossProfit = 0;
  let modDailyUnits = 0;
  let modPayback: number | null = null;

  const scenarios: EconomicsScenarioResult[] = specs.map((spec) => {
    const monthlyUnits = Math.max(0, baseMonthlyUnits * spec.factor);
    const dailyUnits = Math.round((monthlyUnits / 30) * 10) / 10;
    const monthlyRev = Math.round(monthlyUnits * ticket);
    const monthlyGross = Math.round(monthlyUnits * grossMarginUnit);
    const monthlyNet = monthlyGross - fixedCost;
    const payback =
      monthlyNet > 0 && totalInvestment > 0
        ? Math.round((totalInvestment / monthlyNet) * 10) / 10
        : monthlyNet > 0 && totalInvestment === 0
          ? 0
          : null;
    const capacityWarning = Boolean(
      areaSqm != null &&
        areaSqm > 0 &&
        dailyUnits > Math.max(35, areaSqm * defaults.max_units_per_sqm_day)
    );

    if (spec.key === "moderat") {
      modGrossProfit = monthlyGross;
      modDailyUnits = dailyUnits;
      modPayback = payback;
    }

    return {
      scenario: spec.key,
      label: spec.label,
      multiplier: spec.factor,
      daily_units: dailyUnits,
      monthly_revenue_idr: monthlyRev,
      monthly_gross_profit_idr: monthlyGross,
      monthly_net_profit_idr: monthlyNet,
      payback_months: payback,
      space_capacity_warning: capacityWarning,
    };
  });

  const maxHealthyRent = Math.max(
    0,
    Math.round(8 * (modGrossProfit - opex - capex / 24))
  );

  let status: UnitEconomicsSummary["feasibility_status"];
  if (rentYear <= 0) {
    status = "perlu_input_sewa";
  } else if (
    modPayback != null &&
    modPayback <= 18 &&
    bepUnitsDay <= modDailyUnits * 0.75
  ) {
    status = "longgar";
  } else if (modPayback != null && modPayback <= 36) {
    status = "ketat";
  } else {
    status = "berat";
  }

  return {
    unit_label: defaults.unit_label,
    uses_default_assumptions: usesDefaults,
    initial_capex_idr: capex,
    monthly_opex_idr: opex,
    avg_ticket_idr: ticket,
    cogs_pct: Math.round(cogs * 10) / 10,
    demand_multiplier: Math.round(mult * 100) / 100,
    gross_margin_per_unit_idr: grossMarginUnit,
    monthly_rent_idr: monthlyRent,
    monthly_fixed_cost_idr: fixedCost,
    total_initial_investment_idr: totalInvestment,
    bep_units_per_day: bepUnitsDay,
    bep_monthly_revenue_idr: bepMonthlyRev,
    max_healthy_rent_idr_year: maxHealthyRent,
    feasibility_status: status,
    scenarios,
  };
}
