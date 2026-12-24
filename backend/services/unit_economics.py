"""Unit economics (BEP, payback scenarios) and 1 km demographic persona engine."""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Literal, Optional

from backend.schemas import (
    CategoryType,
    DemographicProfile,
    EconomicsScenarioResult,
    PersonaScoreItem,
    UnitEconomicsSummary,
)


@dataclass(frozen=True)
class CategoryEconomicsDefault:
    avg_ticket_idr: int
    cogs_pct: float
    monthly_opex_idr: int
    initial_capex_idr: int
    unit_label: str
    visit_rates: tuple[float, float, float]  # (youth_15_34, adult_35_59, senior_60p) per month
    max_units_per_sqm_day: float


CATEGORY_ECONOMICS_DEFAULTS: dict[str, CategoryEconomicsDefault] = {
    "coffee_shop": CategoryEconomicsDefault(
        avg_ticket_idr=24_000,
        cogs_pct=38.0,
        monthly_opex_idr=12_000_000,
        initial_capex_idr=85_000_000,
        unit_label="cup",
        visit_rates=(0.45, 0.18, 0.04),
        max_units_per_sqm_day=3.5,
    ),
    "laundry": CategoryEconomicsDefault(
        avg_ticket_idr=28_000,
        cogs_pct=22.0,
        monthly_opex_idr=7_500_000,
        initial_capex_idr=65_000_000,
        unit_label="order",
        visit_rates=(0.35, 0.30, 0.12),
        max_units_per_sqm_day=2.2,
    ),
    "minimarket": CategoryEconomicsDefault(
        avg_ticket_idr=38_000,
        cogs_pct=78.0,
        monthly_opex_idr=16_000_000,
        initial_capex_idr=180_000_000,
        unit_label="struk",
        visit_rates=(0.90, 1.10, 0.55),
        max_units_per_sqm_day=5.0,
    ),
}


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    if not math.isfinite(value):
        return low
    return max(low, min(high, value))


def build_demographic_profile(
    *,
    wp_pop_1km: float,
    wp_youth_15_34_1km: float,
    wp_adult_35_59_1km: float,
    wp_senior_60p_1km: float,
    post_entry_market_share: float,
    dist_campus_km: float,
    edu_count: int,
    kos_dorm_count: int,
    office_health_count: int,
    bst_stops_500m: int,
    rdtr_comm_share: float,
    viirs_ntl_2025: float,
    food_non_target: int,
    retail_count: int,
    res_buildings: int,
    rdtr_res_share: float,
) -> DemographicProfile:
    """Summarize 1 km WorldPop age catchment, Huff-adjusted reach, and area visitor persona."""
    total_1km = max(0, int(round(wp_pop_1km)))
    youth_1km = max(0, int(round(wp_youth_15_34_1km)))
    adult_1km = max(0, int(round(wp_adult_35_59_1km)))
    senior_1km = max(0, int(round(wp_senior_60p_1km)))
    children_1km = max(0, total_1km - youth_1km - adult_1km - senior_1km)

    share_ratio = _clamp(float(post_entry_market_share) / 100.0, 0.0, 1.0)
    eff_youth = int(round(youth_1km * share_ratio))
    eff_adult = int(round(adult_1km * share_ratio))
    eff_senior = int(round(senior_1km * share_ratio))

    # Score 4 visitor personas from real varying Solo spatial signals (0..100)
    campus_prox = _clamp(1.0 - max(0.0, float(dist_campus_km)) / 2.5)
    student_score = round(
        100.0
        * (
            0.40 * campus_prox
            + 0.35 * _clamp(float(edu_count) / 8.0)
            + 0.25 * _clamp(float(kos_dorm_count) / 15.0)
        ),
        1,
    )
    commuter_score = round(
        100.0
        * (
            0.40 * _clamp(float(office_health_count) / 12.0)
            + 0.35 * _clamp(float(bst_stops_500m) / 10.0)
            + 0.25 * _clamp(float(rdtr_comm_share))
        ),
        1,
    )
    night_score = round(
        100.0
        * (
            0.40 * _clamp(float(viirs_ntl_2025) / 45.0)
            + 0.35 * _clamp(float(food_non_target) / 45.0)
            + 0.25 * _clamp(float(retail_count) / 30.0)
        ),
        1,
    )
    resident_score = round(
        100.0
        * (
            0.40 * _clamp(float(res_buildings) / 450.0)
            + 0.35 * _clamp(float(rdtr_res_share))
            + 0.25 * _clamp(float(total_1km) / 45_000.0)
        ),
        1,
    )

    student_reason = (
        f"Dekat kampus ({dist_campus_km:.1f} km), {edu_count} fasilitas pendidikan, dan {kos_dorm_count} kos."
    )
    commuter_reason = (
        f"{office_health_count} kantor/klinik, {bst_stops_500m} halte BST (500 m), "
        f"dan {int(round(_clamp(rdtr_comm_share) * 100))}% zona komersial."
    )
    night_reason = (
        f"Aktivitas malam kuat (indeks cahaya {viirs_ntl_2025:.1f}), {food_non_target} kuliner lain, "
        f"dan {retail_count} ritel sekitar."
    )
    resident_reason = (
        f"{res_buildings} bangunan hunian, {int(round(_clamp(rdtr_res_share) * 100))}% zona permukiman, "
        f"dan {total_1km:,} warga dalam 1 km.".replace(",", ".")
    )

    breakdown = [
        PersonaScoreItem(
            key="mahasiswa_gen_z",
            label="Mahasiswa & Gen Z",
            age_band="18-24 thn",
            score=student_score,
            reason=student_reason,
        ),
        PersonaScoreItem(
            key="pekerja_komuter",
            label="Pekerja & Komuter",
            age_band="25-44 thn",
            score=commuter_score,
            reason=commuter_reason,
        ),
        PersonaScoreItem(
            key="nongkrong_malam",
            label="Nongkrong & Malam",
            age_band="18-34 thn",
            score=night_score,
            reason=night_reason,
        ),
        PersonaScoreItem(
            key="warga_permukiman",
            label="Warga Permukiman",
            age_band="25-54 thn",
            score=resident_score,
            reason=resident_reason,
        ),
    ]
    breakdown.sort(key=lambda item: item.score, reverse=True)
    primary = breakdown[0]

    return DemographicProfile(
        radius_m=1000,
        total_pop_1km=total_1km,
        youth_15_34_1km=youth_1km,
        adult_35_59_1km=adult_1km,
        senior_60p_1km=senior_1km,
        children_0_14_1km=children_1km,
        effective_market_share_pct=round(float(post_entry_market_share), 2),
        effective_youth_15_34=eff_youth,
        effective_adult_35_59=eff_adult,
        effective_senior_60p=eff_senior,
        primary_persona_key=primary.key,
        primary_persona_label=primary.label,
        primary_persona_age_band=primary.age_band,
        primary_persona_reason=primary.reason,
        persona_breakdown=breakdown,
    )


def compute_unit_economics(
    *,
    category: CategoryType,
    demographic_profile: DemographicProfile,
    suitability_score: float,
    asking_rent_idr_year: Optional[int],
    area_sqm: Optional[float],
    initial_capex_idr: Optional[int] = None,
    monthly_opex_idr: Optional[int] = None,
    avg_ticket_idr: Optional[int] = None,
    cogs_pct: Optional[float] = None,
    demand_multiplier: float = 1.0,
) -> UnitEconomicsSummary:
    """Compute Layer 1 accounting BEP, Layer 3 payback scenarios, and max healthy annual rent."""
    defaults = CATEGORY_ECONOMICS_DEFAULTS[category]
    uses_defaults = any(
        val is None
        for val in (initial_capex_idr, monthly_opex_idr, avg_ticket_idr, cogs_pct)
    )

    capex = int(initial_capex_idr) if initial_capex_idr is not None else defaults.initial_capex_idr
    opex = int(monthly_opex_idr) if monthly_opex_idr is not None else defaults.monthly_opex_idr
    ticket = int(avg_ticket_idr) if avg_ticket_idr is not None else defaults.avg_ticket_idr
    cogs = float(cogs_pct) if cogs_pct is not None else defaults.cogs_pct
    cogs = max(5.0, min(85.0, cogs))
    mult = max(0.3, min(2.5, float(demand_multiplier)))

    rent_year = int(asking_rent_idr_year) if asking_rent_idr_year is not None and asking_rent_idr_year > 0 else 0
    monthly_rent = round(rent_year / 12.0) if rent_year > 0 else 0
    fixed_cost = monthly_rent + opex
    total_investment = capex + rent_year

    gross_margin_unit = max(1, round(ticket * (1.0 - cogs / 100.0)))
    bep_units_day = round(fixed_cost / (gross_margin_unit * 30.0), 1)
    bep_monthly_rev = round(bep_units_day * 30.0 * ticket)

    r_y, r_a, r_s = defaults.visit_rates
    propensity = 0.35 + 0.90 * _clamp(float(suitability_score) / 100.0, 0.0, 1.0)
    base_monthly_units = (
        demographic_profile.effective_youth_15_34 * r_y
        + demographic_profile.effective_adult_35_59 * r_a
        + demographic_profile.effective_senior_60p * r_s
    ) * propensity * mult

    scenario_specs: list[tuple[Literal["konservatif", "moderat", "optimis"], str, float]] = [
        ("konservatif", "Konservatif", 0.65),
        ("moderat", "Moderat", 1.00),
        ("optimis", "Optimis", 1.40),
    ]
    scenarios: list[EconomicsScenarioResult] = []
    mod_gross_profit = 0
    mod_daily_units = 0.0
    mod_payback: Optional[float] = None

    for key, label, factor in scenario_specs:
        monthly_units = max(0.0, base_monthly_units * factor)
        daily_units = round(monthly_units / 30.0, 1)
        monthly_rev = round(monthly_units * ticket)
        monthly_gross = round(monthly_units * gross_margin_unit)
        monthly_net = monthly_gross - fixed_cost
        payback = round(total_investment / monthly_net, 1) if monthly_net > 0 and total_investment > 0 else (
            0.0 if monthly_net > 0 and total_investment == 0 else None
        )
        capacity_warn = bool(
            area_sqm is not None
            and area_sqm > 0
            and daily_units > max(35.0, float(area_sqm) * defaults.max_units_per_sqm_day)
        )
        scenarios.append(
            EconomicsScenarioResult(
                scenario=key,
                label=label,
                multiplier=factor,
                daily_units=daily_units,
                monthly_revenue_idr=monthly_rev,
                monthly_gross_profit_idr=monthly_gross,
                monthly_net_profit_idr=monthly_net,
                payback_months=payback,
                space_capacity_warning=capacity_warn,
            )
        )
        if key == "moderat":
            mod_gross_profit = monthly_gross
            mod_daily_units = daily_units
            mod_payback = payback

    # Exact algebra for Moderate payback <= 24 months:
    # (capex + R) / (mod_gross - opex - R/12) <= 24
    # => capex + R <= 24*(mod_gross - opex) - 2*R
    # => 3*R <= 24*(mod_gross - opex - capex/24)
    # => R <= 8*(mod_gross - opex - capex/24)
    max_healthy_rent = max(0, round(8.0 * (mod_gross_profit - opex - capex / 24.0)))

    if rent_year <= 0:
        status: Literal["perlu_input_sewa", "longgar", "ketat", "berat"] = "perlu_input_sewa"
    elif mod_payback is not None and mod_payback <= 18.0 and bep_units_day <= mod_daily_units * 0.75:
        status = "longgar"
    elif mod_payback is not None and mod_payback <= 36.0:
        status = "ketat"
    else:
        status = "berat"

    return UnitEconomicsSummary(
        unit_label=defaults.unit_label,
        uses_default_assumptions=uses_defaults,
        initial_capex_idr=capex,
        monthly_opex_idr=opex,
        avg_ticket_idr=ticket,
        cogs_pct=round(cogs, 1),
        demand_multiplier=round(mult, 2),
        gross_margin_per_unit_idr=gross_margin_unit,
        monthly_rent_idr=monthly_rent,
        monthly_fixed_cost_idr=fixed_cost,
        total_initial_investment_idr=total_investment,
        bep_units_per_day=bep_units_day,
        bep_monthly_revenue_idr=bep_monthly_rev,
        max_healthy_rent_idr_year=max_healthy_rent,
        feasibility_status=status,
        scenarios=scenarios,
    )
