"""Tests for monitor, radar diff, private POI override, and alert endpoints."""

from __future__ import annotations

import json
import shutil

import duckdb
import pandas as pd
from sqlalchemy import inspect, select

import backend.main as main_module
from backend.db import Base, create_engine_for_url
from backend.models import MonitoredLocation, PoiUserOverride, RadarAlert
from backend.services.spatial import SpatialService
from pipelines.build_duckdb_store import write_snapshot_history_tables


def _build_multi_snapshot_duckdb(db_path) -> tuple[str, float, float]:
    """Copy the processed DuckDB store and append 2 snapshots with known POI diffs."""
    shutil.copy2(main_module.DB_PATH, db_path)

    con = duckdb.connect(str(db_path))
    try:
        row = con.execute(
            """
            SELECT c.h3_id, c.lat, c.lon
            FROM cell_predictions p
            JOIN h3_cells c ON c.h3_id = p.h3_id
            WHERE p.category = 'coffee_shop'
            LIMIT 1
            """
        ).fetchone()
        assert row is not None
        h3_id, lat, lon = str(row[0]), float(row[1]), float(row[2])

        def _cells(suit: float, share: float, target_count: int) -> pd.DataFrame:
            return pd.DataFrame(
                [
                    {
                        "h3_id": h3_id,
                        "category": "coffee_shop",
                        "suitability_score": suit,
                        "cannibalization_risk": 35.0,
                        "post_entry_market_share": share,
                        "net_feasibility": 66.0,
                        "target_count": target_count,
                        "comp_count_1km_lto": target_count,
                        "demand_pull_2km": 1200.0,
                        "non_target_pois": 10,
                        "kos_dorm_count": 2,
                        "viirs_ntl_2025": 22.0,
                    }
                ]
            )

        pois_snap1 = pd.DataFrame(
            [
                {
                    "poi_id": "poi-stay-1",
                    "h3_id": h3_id,
                    "name": "Kopi Tetap",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.95,
                    "lat": lat + 0.0010,
                    "lon": lon + 0.0010,
                    "source": "overture",
                },
                {
                    "poi_id": "poi-gone-1",
                    "h3_id": h3_id,
                    "name": "Kopi Tutup",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.90,
                    "lat": lat - 0.0012,
                    "lon": lon - 0.0008,
                    "source": "overture",
                },
                {
                    "poi_id": "poi-dem-1",
                    "h3_id": h3_id,
                    "name": "Kampus Solo",
                    "basic_category": "university",
                    "taxonomy_primary": "university",
                    "category_tags": "",
                    "demand_group": "edu",
                    "confidence": 0.96,
                    "lat": lat + 0.0004,
                    "lon": lon - 0.0004,
                    "source": "osm_overpass",
                },
            ]
        )

        pois_snap2 = pd.DataFrame(
            [
                {
                    "poi_id": "poi-stay-1-v2",
                    "h3_id": h3_id,
                    "name": "Kopi Tetap!",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.95,
                    "lat": lat + 0.00105,
                    "lon": lon + 0.00102,
                    "source": "overture",
                },
                {
                    "poi_id": "poi-new-1",
                    "h3_id": h3_id,
                    "name": "Kopi Baru Ekspansi",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.92,
                    "lat": lat + 0.0003,
                    "lon": lon + 0.0003,
                    "source": "osm_overpass",
                },
                {
                    "poi_id": "poi-dem-1",
                    "h3_id": h3_id,
                    "name": "Kampus Solo",
                    "basic_category": "university",
                    "taxonomy_primary": "university",
                    "category_tags": "",
                    "demand_group": "edu",
                    "confidence": 0.96,
                    "lat": lat + 0.0004,
                    "lon": lon - 0.0004,
                    "source": "osm_overpass",
                },
            ]
        )

        write_snapshot_history_tables(
            con,
            snapshot_id="2026-11-18",
            snapshot_date="2026-11-18",
            cells_df=_cells(70.0, 60.0, 2),
            pois_df=pois_snap1,
            overture_release="2026-11-18.0",
        )
        write_snapshot_history_tables(
            con,
            snapshot_id="2026-12-15",
            snapshot_date="2026-12-15",
            cells_df=_cells(68.0, 52.0, 2),
            pois_df=pois_snap2,
            overture_release="2026-12-15.0",
        )
    finally:
        con.close()
    return h3_id, lat, lon


def test_monitors_and_alerts_require_authentication(app_client):
    assert app_client.get("/api/v1/monitors").status_code == 401
    assert (
        app_client.post(
            "/api/v1/monitors",
            json={"h3_id": "898d8a93227ffff", "category": "coffee_shop", "label": "Toko"},
        ).status_code
        == 401
    )
    assert app_client.patch("/api/v1/monitors/non-existent", json={"label": "Baru"}).status_code == 401
    assert app_client.get("/api/v1/monitors/non-existent/radar").status_code == 401
    assert (
        app_client.post(
            "/api/v1/monitors/non-existent/overrides",
            json={"poi_id": "poi-1", "override_status": "closed"},
        ).status_code
        == 401
    )
    assert app_client.get("/api/v1/alerts").status_code == 401
    assert app_client.patch("/api/v1/alerts/non-existent/read").status_code == 401


def test_monitor_radar_single_snapshot_and_private_override_isolation(auth_client_pair):
    client_a, client_b = auth_client_pair
    cell = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]

    resp_a = client_a.post(
        "/api/v1/monitors",
        json={"h3_id": cell["h3_id"], "category": "coffee_shop", "label": "Toko A"},
    )
    resp_b = client_b.post(
        "/api/v1/monitors",
        json={"h3_id": cell["h3_id"], "category": "coffee_shop", "label": "Toko B"},
    )
    assert resp_a.status_code == 201
    assert resp_b.status_code == 201
    m_a = resp_a.json()
    m_b = resp_b.json()
    assert m_a["baseline_snapshot_id"] is not None

    radar_a = client_a.get(f"/api/v1/monitors/{m_a['id']}/radar")
    assert radar_a.status_code == 200
    radar_a_body = radar_a.json()
    assert radar_a_body["status"] == "waiting_next_snapshot"
    assert radar_a_body["status_message"] == "Menunggu pembaruan data berikutnya."
    assert radar_a_body["new_pois"] == []
    assert radar_a_body["closed_pois"] == []
    assert isinstance(radar_a_body["history"], list)
    assert len(radar_a_body["history"]) >= 1

    insp = client_a.get(f"/api/v1/inspect/{cell['h3_id']}?category=coffee_shop").json()
    comp = next((p for p in insp["nearby_pois"] if p["role"] == "COMPETITOR"), None)
    if comp is None:
        # Ensure we pick a cell that actually has competitors in DuckDB
        for cand in client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"]:
            cand_insp = client_a.get(f"/api/v1/inspect/{cand['h3_id']}?category=coffee_shop").json()
            comp = next((p for p in cand_insp["nearby_pois"] if p["role"] == "COMPETITOR"), None)
            if comp is not None:
                m_a = client_a.post(
                    "/api/v1/monitors",
                    json={"h3_id": cand["h3_id"], "category": "coffee_shop", "label": "Toko A Comp"},
                ).json()
                m_b = client_b.post(
                    "/api/v1/monitors",
                    json={"h3_id": cand["h3_id"], "category": "coffee_shop", "label": "Toko B Comp"},
                ).json()
                break

    assert comp is not None
    ov = client_a.post(
        f"/api/v1/monitors/{m_a['id']}/overrides",
        json={"poi_id": comp["poi_id"], "override_status": "closed", "note": "Ruko tutup"},
    )
    assert ov.status_code == 200
    ov_body = ov.json()
    assert ov_body["override_status"] == "closed"
    assert ov_body["note"] == "Ruko tutup"

    radar_a2 = client_a.get(f"/api/v1/monitors/{m_a['id']}/radar").json()
    radar_b = client_b.get(f"/api/v1/monitors/{m_b['id']}/radar").json()
    assert radar_a2["effective_market_share"] > radar_a2["baseline_market_share_current_raw"]
    assert radar_a2["effective_market_share"] > radar_b["effective_market_share"]
    assert radar_b["overrides"] == []
    matched_a = next(p for p in radar_a2["current_pois"] if p["poi_id"] == comp["poi_id"])
    matched_b = next(p for p in radar_b["current_pois"] if p["poi_id"] == comp["poi_id"])
    assert matched_a["override_status"] == "closed"
    assert matched_b["override_status"] is None

    # Upserting the same poi_id transitions override cleanly to verified
    ov_verified = client_a.post(
        f"/api/v1/monitors/{m_a['id']}/overrides",
        json={"poi_id": comp["poi_id"], "override_status": "verified", "note": "Buka kembali"},
    )
    assert ov_verified.status_code == 200
    assert ov_verified.json()["override_status"] == "verified"
    radar_a3 = client_a.get(f"/api/v1/monitors/{m_a['id']}/radar").json()
    assert radar_a3["effective_market_share"] == radar_a3["baseline_market_share_current_raw"]


def test_monitor_crud_validation_and_cross_user_isolation(auth_client_pair):
    client_a, client_b = auth_client_pair
    cell = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]

    bad_h3 = client_a.post(
        "/api/v1/monitors",
        json={"h3_id": "invalid-h3", "category": "coffee_shop", "label": "Invalid"},
    )
    assert bad_h3.status_code == 422

    created = client_a.post(
        "/api/v1/monitors",
        json={
            "h3_id": cell["h3_id"],
            "category": "coffee_shop",
            "label": "Cabang Utama",
            "radius_m": 1200,
        },
    )
    assert created.status_code == 201
    mid = created.json()["id"]
    assert created.json()["lat"] == cell["lat"]
    assert created.json()["lon"] == cell["lon"]
    assert created.json()["radius_m"] == 1200

    # Cross-user 404 isolation
    assert client_b.get("/api/v1/monitors").json() == []
    for resp in (
        client_b.patch(f"/api/v1/monitors/{mid}", json={"label": "Bajakan"}),
        client_b.get(f"/api/v1/monitors/{mid}/radar"),
        client_b.post(
            f"/api/v1/monitors/{mid}/overrides",
            json={"poi_id": "poi-1", "override_status": "closed"},
        ),
    ):
        assert resp.status_code == 404
        assert "\u2014" not in resp.json()["detail"]

    # Reject explicit null on non-nullable fields during PATCH
    assert client_a.patch(f"/api/v1/monitors/{mid}", json={"label": None}).status_code == 422
    assert client_a.patch(f"/api/v1/monitors/{mid}", json={"radius_m": None}).status_code == 422
    assert client_a.patch(f"/api/v1/monitors/{mid}", json={"is_active": None}).status_code == 422

    # Deactivate monitor hides it by default, unless include_inactive=true
    patched = client_a.patch(
        f"/api/v1/monitors/{mid}",
        json={"label": "Cabang Nonaktif", "is_active": False, "alert_enabled": False, "min_share_drop_pct": 5.0},
    )
    assert patched.status_code == 200
    assert patched.json()["is_active"] is False
    assert patched.json()["alert_enabled"] is False
    assert patched.json()["min_share_drop_pct"] == 5.0
    assert client_a.get("/api/v1/monitors").json() == []
    with_inactive = client_a.get("/api/v1/monitors?include_inactive=true").json()
    assert len(with_inactive) == 1
    assert with_inactive[0]["id"] == mid


def test_multi_snapshot_radar_diff_and_alerts_isolation(auth_client_pair, db_session, tmp_path, monkeypatch):
    client_a, client_b = auth_client_pair
    duckdb_path = tmp_path / "multi_snap.duckdb"
    h3_id, lat, lon = _build_multi_snapshot_duckdb(duckdb_path)

    test_spatial = SpatialService(duckdb_path)
    monkeypatch.setattr(main_module, "service", test_spatial)
    try:
        # Monitor created on latest snapshot -> still waits for next snapshot
        latest_monitor_resp = client_a.post(
            "/api/v1/monitors",
            json={"h3_id": h3_id, "category": "coffee_shop", "label": "Gerai Terbaru"},
        )
        assert latest_monitor_resp.status_code == 201
        latest_mid = latest_monitor_resp.json()["id"]
        assert latest_monitor_resp.json()["baseline_snapshot_id"] == "2026-12-15"
        waiting_radar = client_a.get(f"/api/v1/monitors/{latest_mid}/radar")
        assert waiting_radar.status_code == 200
        assert waiting_radar.json()["status"] == "waiting_next_snapshot"
        assert waiting_radar.json()["latest_snapshot_id"] == "2026-12-15"
        assert len(waiting_radar.json()["history"]) == 2

        # Monitor with earlier baseline snapshot -> active radar diff
        mon_row = db_session.scalar(select(MonitoredLocation).where(MonitoredLocation.id == latest_mid))
        assert mon_row is not None
        mon_row.baseline_snapshot_id = "2026-11-18"
        db_session.commit()

        active_radar = client_a.get(f"/api/v1/monitors/{latest_mid}/radar")
        assert active_radar.status_code == 200
        body = active_radar.json()
        assert body["status"] == "active"
        assert body["baseline_snapshot_id"] == "2026-11-18"
        assert body["comparison_snapshot_id"] == "2026-11-18"
        assert body["latest_snapshot_id"] == "2026-12-15"
        assert body["new_competitors_count"] == 1
        assert body["lost_competitors_count"] == 1
        assert [p["poi_id"] for p in body["new_pois"]] == ["poi-new-1"]
        assert [p["poi_id"] for p in body["closed_pois"]] == ["poi-gone-1"]
        assert body["baseline_market_share"] is not None
        assert body["share_delta_pct"] is not None
        assert len(body["history"]) == 2

        # Overriding the new competitor as misclassified restores share
        client_a.post(
            f"/api/v1/monitors/{latest_mid}/overrides",
            json={"poi_id": "poi-new-1", "override_status": "misclassified"},
        )
        after_ov = client_a.get(f"/api/v1/monitors/{latest_mid}/radar").json()
        assert after_ov["effective_market_share"] > body["effective_market_share"]

        # Alerts scoping & mark-read
        alert = RadarAlert(
            monitored_location_id=latest_mid,
            from_snapshot_id="2026-11-18",
            to_snapshot_id="2026-12-15",
            new_competitors_count=1,
            lost_competitors_count=1,
            share_delta_pct=-4.5,
            payload_json=json.dumps({"new_competitors": ["Kopi Baru Ekspansi"]}),
        )
        db_session.add(alert)
        db_session.commit()

        assert client_b.get("/api/v1/alerts").json() == []
        assert client_b.patch(f"/api/v1/alerts/{alert.id}/read").status_code == 404

        alerts_a = client_a.get("/api/v1/alerts")
        assert alerts_a.status_code == 200
        assert len(alerts_a.json()) == 1
        assert alerts_a.json()[0]["read_at"] is None
        assert alerts_a.json()[0]["payload"]["new_competitors"] == ["Kopi Baru Ekspansi"]

        marked = client_a.patch(f"/api/v1/alerts/{alert.id}/read")
        assert marked.status_code == 200
        assert marked.json()["read_at"] is not None

        # Project sudah_buka picks up latest_snapshot_id ("2026-12-15")
        proj_id = client_a.post("/api/v1/projects", json={"name": "Ekspansi", "category": "coffee_shop"}).json()["id"]
        loc_resp = client_a.post(
            f"/api/v1/projects/{proj_id}/locations",
            json={"h3_id": h3_id, "label": "Gerai Proyek", "status": "sudah_buka"},
        )
        assert loc_resp.status_code == 201
        assert loc_resp.json()["baseline_snapshot_id"] == "2026-12-15"
    finally:
        test_spatial.close()


def test_alembic_0002_upgrade_creates_override_and_alert_tables(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config

    alembic_db = tmp_path / "alembic_0002.db"
    orm_db = tmp_path / "orm_0002.db"

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{alembic_db}")
    cfg = Config("alembic.ini")
    command.upgrade(cfg, "head")

    alembic_engine = create_engine_for_url(f"sqlite:///{alembic_db}")
    orm_engine = create_engine_for_url(f"sqlite:///{orm_db}")
    Base.metadata.create_all(bind=orm_engine)

    alembic_insp = inspect(alembic_engine)
    orm_insp = inspect(orm_engine)

    expected_tables = set(orm_insp.get_table_names())
    assert {"poi_user_overrides", "radar_alerts"}.issubset(expected_tables)
    actual_tables = set(alembic_insp.get_table_names()) - {"alembic_version"}
    assert actual_tables == expected_tables

    for table in ("poi_user_overrides", "radar_alerts"):
        alembic_cols = {c["name"] for c in alembic_insp.get_columns(table)}
        orm_cols = {c["name"] for c in orm_insp.get_columns(table)}
        assert alembic_cols == orm_cols

    # Verify ORM classes exist and are wired cleanly
    assert PoiUserOverride.__tablename__ == "poi_user_overrides"
    assert RadarAlert.__tablename__ == "radar_alerts"
    alembic_engine.dispose()
    orm_engine.dispose()
