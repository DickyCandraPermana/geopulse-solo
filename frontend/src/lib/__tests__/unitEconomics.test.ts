import { describe, expect, it } from "vitest";
import type { DemographicProfile } from "../../types/geopulse";
import {
  computeUnitEconomicsLocal,
  formatPaybackMonths,
  formatShortIdr,
  parseOptionalInt,
  parseOptionalPercent,
} from "../unitEconomics";

const DEMO: DemographicProfile = {
  radius_m: 1000,
  total_pop_1km: 40_000,
  youth_15_34_1km: 11_400,
  adult_35_59_1km: 14_000,
  senior_60p_1km: 6_100,
  children_0_14_1km: 8_500,
  effective_market_share_pct: 45,
  effective_youth_15_34: 5_130,
  effective_adult_35_59: 6_300,
  effective_senior_60p: 2_745,
  primary_persona_key: "mahasiswa_gen_z",
  primary_persona_label: "Mahasiswa & Gen Z",
  primary_persona_age_band: "18-24 thn",
  primary_persona_reason: "Dekat kampus.",
  persona_breakdown: [],
};

describe("unitEconomics", () => {
  it("computes exact BEP units/day and matches 24-month max healthy rent invariant", () => {
    const res = computeUnitEconomicsLocal({
      category: "coffee_shop",
      demographicProfile: DEMO,
      suitabilityScore: 75,
      askingRentIdrYear: 54_000_000,
      areaSqm: 40,
      initialCapexIdr: 85_000_000,
      monthlyOpexIdr: 12_000_000,
      avgTicketIdr: 25_000,
      cogsPct: 40,
    });

    expect(res.uses_default_assumptions).toBe(false);
    expect(res.gross_margin_per_unit_idr).toBe(15_000);
    expect(res.monthly_rent_idr).toBe(4_500_000);
    expect(res.bep_units_per_day).toBeCloseTo(36.7, 1);

    if (res.max_healthy_rent_idr_year > 0) {
      const atCap = computeUnitEconomicsLocal({
        category: "coffee_shop",
        demographicProfile: DEMO,
        suitabilityScore: 75,
        askingRentIdrYear: res.max_healthy_rent_idr_year,
        areaSqm: 40,
        initialCapexIdr: 85_000_000,
        monthlyOpexIdr: 12_000_000,
        avgTicketIdr: 25_000,
        cogsPct: 40,
      });
      const mod = atCap.scenarios.find((s) => s.scenario === "moderat");
      expect(mod?.payback_months).toBeCloseTo(24.0, 0);
    }
  });

  it("handles missing rent and heavy rent verdicts honestly", () => {
    const noRent = computeUnitEconomicsLocal({
      category: "coffee_shop",
      demographicProfile: DEMO,
      suitabilityScore: 70,
      askingRentIdrYear: null,
      areaSqm: 40,
    });
    expect(noRent.feasibility_status).toBe("perlu_input_sewa");
    expect(noRent.uses_default_assumptions).toBe(true);

    const heavy = computeUnitEconomicsLocal({
      category: "coffee_shop",
      demographicProfile: DEMO,
      suitabilityScore: 55,
      askingRentIdrYear: 480_000_000,
      areaSqm: 32,
    });
    expect(heavy.feasibility_status).toBe("berat");
  });

  it("parses and formats inputs cleanly", () => {
    expect(parseOptionalInt("85000000")).toEqual({ value: 85_000_000, valid: true });
    expect(parseOptionalInt("-10")).toEqual({ value: null, valid: false });
    expect(parseOptionalPercent("38,5")).toEqual({ value: 38.5, valid: true });
    expect(parseOptionalPercent("95")).toEqual({ value: null, valid: false });
    expect(formatShortIdr(45_500_000)).toBe("Rp 45,5 jt");
    expect(formatPaybackMonths(16.4)).toBe("~16 bln");
    expect(formatPaybackMonths(null)).toBe("Belum balik modal");
  });
});
