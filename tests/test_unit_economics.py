"""Tests for unit economics (BEP, payback, max rent), demographic personas, and Alembic 0004."""

from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import inspect

import backend.main as main_module
from backend.db import create_engine_for_url
from backend.services.unit_economics import (
    build_demographic_profile,
    compute_unit_economics,
)

ROOT_DIR = Path(__file__).resolve().parent.parent


def _sample_profile(post_entry_market_share: float = 35.0):
    return build_demographic_profile(
        wp_pop_1km=40_000,
        wp_youth_15_34_1km=11_400,
        wp_adult_35_59_1km=14_000,
        wp_senior_60p_1km=6_100,
        post_entry_market_share=post_entry_market_share,
        dist_campus_km=0.4,
        edu_count=8,
        kos_dorm_count=16,
        office_health_count=4,
        bst_stops_500m=3,
        rdtr_comm_share=0.35,
        viirs_ntl_2025=18.0,
        food_non_target=12,
        retail_count=8,
        res_buildings=220,
        rdtr_res_share=0.40,
    )


def test_demographic_profile_catchment_and_persona_ranking():
    campus = _sample_profile(post_entry_market_share=40.0)
    assert campus.children_0_14_1km == 8_500
    assert campus.effective_youth_15_34 == 4_560
    assert campus.effective_adult_35_59 == 5_600
    assert campus.primary_persona_key == "mahasiswa_gen_z"
    assert campus.primary_persona_age_band == "18-24 thn"

    night_hub = build_demographic_profile(
        wp_pop_1km=35_000,
        wp_youth_15_34_1km=9_900,
        wp_adult_35_59_1km=12_200,
        wp_senior_60p_1km=5_400,
        post_entry_market_share=25.0,
        dist_campus_km=3.2,
        edu_count=1,
        kos_dorm_count=1,
        office_health_count=3,
        bst_stops_500m=2,
        rdtr_comm_share=0.4,
        viirs_ntl_2025=52.0,
        food_non_target=60,
        retail_count=40,
        res_buildings=120,
        rdtr_res_share=0.15,
    )
    assert night_hub.primary_persona_key == "nongkrong_malam"


def test_unit_economics_bep_math_and_max_healthy_rent_invariant():
    profile = _sample_profile(post_entry_market_share=45.0)
    econ = compute_unit_economics(
        category="coffee_shop",
        demographic_profile=profile,
        suitability_score=75.0,
        asking_rent_idr_year=54_000_000,
        area_sqm=40.0,
        initial_capex_idr=85_000_000,
        monthly_opex_idr=12_000_000,
        avg_ticket_idr=25_000,
        cogs_pct=40.0,
    )
    assert econ.uses_default_assumptions is False
    assert econ.gross_margin_per_unit_idr == 15_000
    assert econ.monthly_rent_idr == 4_500_000
    assert econ.monthly_fixed_cost_idr == 16_500_000
    # 16_500_000 / (15_000 * 30) = 36.666... -> 37.0? wait rounded to 1 decimal = 36.7
    assert econ.bep_units_per_day == pytest.approx(36.7, abs=0.1)
    assert len(econ.scenarios) == 3

    # At rent == max_healthy_rent_idr_year, Moderate payback must be ~24.0 months
    if econ.max_healthy_rent_idr_year > 0:
        at_cap = compute_unit_economics(
            category="coffee_shop",
            demographic_profile=profile,
            suitability_score=75.0,
            asking_rent_idr_year=econ.max_healthy_rent_idr_year,
            area_sqm=40.0,
            initial_capex_idr=85_000_000,
            monthly_opex_idr=12_000_000,
            avg_ticket_idr=25_000,
            cogs_pct=40.0,
        )
        mod = next(s for s in at_cap.scenarios if s.scenario == "moderat")
        assert mod.payback_months is not None
        assert mod.payback_months == pytest.approx(24.0, abs=0.2)


def test_unit_economics_verdicts():
    profile = _sample_profile(post_entry_market_share=40.0)
    no_rent = compute_unit_economics(
        category="coffee_shop",
        demographic_profile=profile,
        suitability_score=70.0,
        asking_rent_idr_year=None,
        area_sqm=40.0,
    )
    assert no_rent.feasibility_status == "perlu_input_sewa"
    assert no_rent.uses_default_assumptions is True

    heavy_rent = compute_unit_economics(
        category="coffee_shop",
        demographic_profile=profile,
        suitability_score=55.0,
        asking_rent_idr_year=480_000_000,
        area_sqm=32.0,
    )
    assert heavy_rent.feasibility_status == "berat"
    mod_heavy = next(s for s in heavy_rent.scenarios if s.scenario == "moderat")
    assert mod_heavy.monthly_net_profit_idr < 0 or (mod_heavy.payback_months or 999) > 36

    cheap_high_reach = compute_unit_economics(
        category="coffee_shop",
        demographic_profile=_sample_profile(post_entry_market_share=70.0),
        suitability_score=85.0,
        asking_rent_idr_year=36_000_000,
        area_sqm=60.0,
        initial_capex_idr=60_000_000,
        monthly_opex_idr=10_000_000,
        avg_ticket_idr=25_000,
        cogs_pct=35.0,
    )
    assert cheap_high_reach.feasibility_status == "longgar"


def test_alembic_0004_upgrade_and_downgrade(tmp_path):
    db_file = tmp_path / "alembic_0004.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    cfg = Config(str(ROOT_DIR / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "0003_user_token_version")
    engine = create_engine_for_url(db_url)
    cols_before = {c["name"] for c in inspect(engine).get_columns("project_locations")}
    assert "initial_capex_idr" not in cols_before

    command.upgrade(cfg, "head")
    cols_after = {c["name"] for c in inspect(engine).get_columns("project_locations")}
    for col in ("initial_capex_idr", "monthly_opex_idr", "avg_ticket_idr", "cogs_pct"):
        assert col in cols_after

    command.downgrade(cfg, "0003_user_token_version")
    cols_down = {c["name"] for c in inspect(engine).get_columns("project_locations")}
    for col in ("initial_capex_idr", "monthly_opex_idr", "avg_ticket_idr", "cogs_pct"):
        assert col not in cols_down

    command.upgrade(cfg, "head")
    engine.dispose()


def test_api_inspect_and_project_location_unit_economics_persistence(tmp_path, monkeypatch):
    db_file = tmp_path / "api_econ.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    from backend.db import Base, dispose_runtime_engines

    dispose_runtime_engines()
    engine = create_engine_for_url(db_url)
    Base.metadata.create_all(bind=engine)
    engine.dispose()

    with TestClient(main_module.app) as client:
        grid = client.get("/api/v1/hexgrid", params={"category": "coffee_shop"})
        assert grid.status_code == 200
        h3_id = grid.json()["cells"][0]["h3_id"]

        insp = client.get(f"/api/v1/inspect/{h3_id}", params={"category": "coffee_shop"})
        assert insp.status_code == 200
        body = insp.json()
        assert body["wp_pop_1km"] > 0
        assert body["wp_youth_15_34_1km"] > 0
        assert body["demographic_profile"] is not None
        assert body["demographic_profile"]["total_pop_1km"] > 0
        assert len(body["demographic_profile"]["persona_breakdown"]) == 4

        reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": "econ-test@example.com",
                "password": "StrongPassword123!",
                "full_name": "Econ Tester",
            },
        )
        assert reg.status_code in (200, 201)
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        proj = client.post(
            "/api/v1/projects",
            headers=headers,
            json={"name": "Uji Ekonomi", "category": "coffee_shop"},
        )
        assert proj.status_code == 201
        project_id = proj.json()["id"]

        created = client.post(
            f"/api/v1/projects/{project_id}/locations",
            headers=headers,
            json={
                "h3_id": h3_id,
                "label": "Ruko Jebres Uji",
                "asking_rent_idr_year": 54_000_000,
                "area_sqm": 40,
                "initial_capex_idr": 90_000_000,
                "monthly_opex_idr": 11_000_000,
                "avg_ticket_idr": 26_000,
                "cogs_pct": 36.0,
            },
        )
        assert created.status_code == 201
        loc = created.json()
        loc_id = loc["id"]
        assert loc["initial_capex_idr"] == 90_000_000
        assert loc["monthly_opex_idr"] == 11_000_000
        assert loc["avg_ticket_idr"] == 26_000
        assert loc["cogs_pct"] == 36.0
        assert loc["unit_economics"] is not None
        assert loc["unit_economics"]["uses_default_assumptions"] is False
        assert loc["demographic_profile"] is not None

        # PATCH one field back to null -> falls back to default preset
        patched = client.patch(
            f"/api/v1/projects/{project_id}/locations/{loc_id}",
            headers=headers,
            json={"initial_capex_idr": None, "asking_rent_idr_year": 480_000_000},
        )
        assert patched.status_code == 200
        p_loc = patched.json()
        assert p_loc["initial_capex_idr"] is None
        assert p_loc["unit_economics"]["uses_default_assumptions"] is True
        assert p_loc["unit_economics"]["feasibility_status"] == "berat"

    dispose_runtime_engines()
