"""Tests for user-scoped survey project CRUD endpoints."""

from __future__ import annotations

from sqlalchemy import select

from backend.models import MonitoredLocation, ProjectLocation, SurveyProject


def test_projects_require_authentication(app_client):
    assert app_client.get("/api/v1/projects").status_code == 401
    assert (
        app_client.post(
            "/api/v1/projects",
            json={"name": "Tanpa Login", "category": "coffee_shop"},
        ).status_code
        == 401
    )
    assert app_client.get("/api/v1/projects/non-existent-id").status_code == 401
    assert (
        app_client.patch(
            "/api/v1/projects/non-existent-id",
            json={"name": "Ubah"},
        ).status_code
        == 401
    )
    assert app_client.delete("/api/v1/projects/non-existent-id").status_code == 401


def test_project_crud_and_cross_user_isolation(auth_client_pair):
    client_a, client_b = auth_client_pair
    created = client_a.post(
        "/api/v1/projects",
        json={"name": "Kopi Slamet Riyadi", "category": "coffee_shop"},
    )
    assert created.status_code == 201
    created_body = created.json()
    pid = created_body["id"]
    assert created_body["name"] == "Kopi Slamet Riyadi"
    assert created_body["category"] == "coffee_shop"
    assert created_body["notes"] == ""
    assert created_body["location_count"] == 0
    assert created_body["locations"] == []

    # User B cannot read, list, patch, or delete User A's project
    assert client_b.get(f"/api/v1/projects/{pid}").status_code == 404
    assert client_b.patch(f"/api/v1/projects/{pid}", json={"name": "Hack"}).status_code == 404
    assert client_b.delete(f"/api/v1/projects/{pid}").status_code == 404
    assert client_b.get("/api/v1/projects").json() == []

    listing = client_a.get("/api/v1/projects")
    assert listing.status_code == 200
    assert len(listing.json()) == 1
    assert listing.json()[0]["id"] == pid

    # User A can read, update, and delete their own project
    detail = client_a.get(f"/api/v1/projects/{pid}")
    assert detail.status_code == 200
    assert detail.json()["name"] == "Kopi Slamet Riyadi"

    patched = client_a.patch(
        f"/api/v1/projects/{pid}",
        json={"name": "  Kopi Slamet Riyadi Baru  ", "notes": "Prioritas Q1", "category": "laundry"},
    )
    assert patched.status_code == 200
    patched_body = patched.json()
    assert patched_body["name"] == "Kopi Slamet Riyadi Baru"
    assert patched_body["notes"] == "Prioritas Q1"
    assert patched_body["category"] == "laundry"

    deleted = client_a.delete(f"/api/v1/projects/{pid}")
    assert deleted.status_code == 204
    assert client_a.get(f"/api/v1/projects/{pid}").status_code == 404
    assert client_a.get("/api/v1/projects").json() == []


def test_project_validation_and_missing_errors(auth_client_pair):
    client_a, _ = auth_client_pair

    # Whitespace-only name or invalid category rejected with 422
    blank_name = client_a.post(
        "/api/v1/projects",
        json={"name": "   ", "category": "coffee_shop"},
    )
    assert blank_name.status_code == 422

    bad_category = client_a.post(
        "/api/v1/projects",
        json={"name": "Toko Baru", "category": "restoran"},
    )
    assert bad_category.status_code == 422

    created = client_a.post(
        "/api/v1/projects",
        json={"name": "Minimarket Laweyan", "category": "minimarket"},
    )
    assert created.status_code == 201
    pid = created.json()["id"]

    # Explicit null on non-nullable fields during PATCH must return 422, not 500
    assert client_a.patch(f"/api/v1/projects/{pid}", json={"name": None}).status_code == 422
    assert client_a.patch(f"/api/v1/projects/{pid}", json={"category": None}).status_code == 422
    assert client_a.patch(f"/api/v1/projects/{pid}", json={"notes": None}).status_code == 422
    assert client_a.patch(f"/api/v1/projects/{pid}", json={"name": "   "}).status_code == 422

    # Missing ID returns 404 with Indonesian detail and no em dash
    missing = client_a.get("/api/v1/projects/tidak-ada")
    assert missing.status_code == 404
    assert "tidak ditemukan" in missing.json()["detail"].lower()
    assert "\u2014" not in missing.json()["detail"]


def test_project_response_exposes_locations_and_monitoring_flags(auth_client_pair, db_session):
    client_a, _ = auth_client_pair
    created = client_a.post(
        "/api/v1/projects",
        json={"name": "Ekspansi Jebres", "category": "coffee_shop"},
    )
    assert created.status_code == 201
    pid = created.json()["id"]

    project = db_session.scalar(select(SurveyProject).where(SurveyProject.id == pid))
    assert project is not None

    loc_unmonitored = ProjectLocation(
        project_id=pid,
        h3_id="886529a955fffff",
        label="Jl. Ir. Sutami 12",
        lat=-7.559,
        lon=110.856,
        status="survei",
    )
    loc_monitored = ProjectLocation(
        project_id=pid,
        h3_id="886529a957fffff",
        label="Jl. Slamet Riyadi 200",
        lat=-7.568,
        lon=110.818,
        status="sudah_buka",
    )
    db_session.add_all([loc_unmonitored, loc_monitored])
    db_session.flush()

    monitored = MonitoredLocation(
        user_id=project.user_id,
        project_location_id=loc_monitored.id,
        h3_id=loc_monitored.h3_id,
        category="coffee_shop",
        label=loc_monitored.label,
        lat=loc_monitored.lat,
        lon=loc_monitored.lon,
    )
    db_session.add(monitored)
    db_session.commit()

    detail = client_a.get(f"/api/v1/projects/{pid}")
    assert detail.status_code == 200
    body = detail.json()
    assert body["location_count"] == 2
    assert len(body["locations"]) == 2

    by_id = {item["id"]: item for item in body["locations"]}
    assert by_id[loc_unmonitored.id]["is_monitored"] is False
    assert by_id[loc_unmonitored.id]["monitored_location_id"] is None
    assert by_id[loc_monitored.id]["is_monitored"] is True
    assert by_id[loc_monitored.id]["monitored_location_id"] == monitored.id


def test_candidate_validation_rent_benchmark_20_cap_and_idempotent_import(auth_client_pair):
    client_a, _ = auth_client_pair
    valid_h3 = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Survei Solo", "category": "coffee_shop"}).json()["id"]

    # Invalid H3 rejected
    bad_h3 = client_a.post(f"/api/v1/projects/{pid}/locations", json={"h3_id": "89invalid", "label": "Fiktif"})
    assert bad_h3.status_code == 422

    # Valid add with rent calibration
    ok = client_a.post(
        f"/api/v1/projects/{pid}/locations",
        json={
            "h3_id": valid_h3,
            "label": "Ruko A",
            "asking_rent_idr_year": 48_000_000,
            "area_sqm": 60.0,
        },
    )
    assert ok.status_code == 201
    assert ok.json()["monthly_rent_idr"] == 4_000_000
    assert ok.json()["perwali_nsr_jt"] > 0

    # Idempotent localStorage import
    for _ in range(2):
        imp = client_a.post(
            "/api/v1/projects/import-local",
            json={
                "category": "coffee_shop",
                "items": [{"h3_id": valid_h3, "label": "Eks Compare"}],
            },
        )
        assert imp.status_code == 200
    locs = client_a.get(f"/api/v1/projects/{pid}").json()["locations"]
    assert sum(1 for x in locs if x["h3_id"] == valid_h3) == 1


def test_candidate_20_limit_enforced(auth_client_pair):
    client_a, _ = auth_client_pair
    cells = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][:21]
    pid = client_a.post("/api/v1/projects", json={"name": "Penuh", "category": "coffee_shop"}).json()["id"]
    for idx, cell in enumerate(cells[:20]):
        assert (
            client_a.post(
                f"/api/v1/projects/{pid}/locations",
                json={"h3_id": cell["h3_id"], "label": f"K-{idx}"},
            ).status_code
            == 201
        )
    over = client_a.post(
        f"/api/v1/projects/{pid}/locations",
        json={"h3_id": cells[20]["h3_id"], "label": "K-20"},
    ).status_code
    assert over == 422


def test_candidate_location_patch_delete_scoping_and_rent_math(app_client, auth_client_pair):
    client_a, client_b = auth_client_pair
    cells = client_a.get("/api/v1/hexgrid?category=laundry").json()["cells"][:3]
    cell_0, cell_1, cell_2 = cells[0], cells[1], cells[2]

    # Unauthenticated access rejected
    assert (
        app_client.post(
            "/api/v1/projects/import-local",
            json={"category": "laundry", "items": [{"h3_id": cell_0["h3_id"]}]},
        ).status_code
        == 401
    )
    assert (
        app_client.post(
            "/api/v1/projects/any-id/locations",
            json={"h3_id": cell_0["h3_id"], "label": "Anon"},
        ).status_code
        == 401
    )
    assert app_client.patch("/api/v1/projects/any-id/locations/any-loc", json={"label": "Anon"}).status_code == 401
    assert app_client.delete("/api/v1/projects/any-id/locations/any-loc").status_code == 401

    # Import into auto-created "Survei Awal (Impor)" when no project exists for category
    imp = client_a.post(
        "/api/v1/projects/import-local",
        json={
            "category": "laundry",
            "items": [
                {"h3_id": "89invalid", "label": "Abaikan"},
                {"h3_id": cell_0["h3_id"], "label": "Cabang Impor 1"},
                {"h3_id": cell_0["h3_id"], "label": "Duplikat Dalam Payload"},
                {"h3_id": cell_1["h3_id"]},
            ],
        },
    )
    assert imp.status_code == 200
    imp_body = imp.json()
    assert imp_body["name"] == "Survei Awal (Impor)"
    assert imp_body["location_count"] == 2
    pid = imp_body["id"]
    loc_0 = imp_body["locations"][0]
    assert loc_0["lat"] == cell_0["lat"]
    assert loc_0["lon"] == cell_0["lon"]
    assert loc_0["monthly_rent_idr"] is None
    assert loc_0["rent_per_sqm_year"] is None
    assert loc_0["rent_vs_nsr_ratio"] is None

    # Cross-user isolation on locations
    assert (
        client_b.post(
            f"/api/v1/projects/{pid}/locations",
            json={"h3_id": cell_2["h3_id"], "label": "Susup"},
        ).status_code
        == 404
    )
    assert client_b.patch(f"/api/v1/projects/{pid}/locations/{loc_0['id']}", json={"label": "Hack"}).status_code == 404
    assert client_b.delete(f"/api/v1/projects/{pid}/locations/{loc_0['id']}").status_code == 404

    # PATCH updates rent calibration, status, notes, and label
    patched = client_a.patch(
        f"/api/v1/projects/{pid}/locations/{loc_0['id']}",
        json={
            "label": "Ruko Mojosongo",
            "status": "negosiasi",
            "asking_rent_idr_year": 60_000_000,
            "area_sqm": 50.0,
            "field_notes": "Dekat halte BST",
        },
    )
    assert patched.status_code == 200
    patched_body = patched.json()
    assert patched_body["label"] == "Ruko Mojosongo"
    assert patched_body["status"] == "negosiasi"
    assert patched_body["monthly_rent_idr"] == 5_000_000
    assert patched_body["rent_per_sqm_year"] == 1_200_000.0
    expected_ratio = round(1_200_000.0 / (patched_body["perwali_nsr_jt"] * 1_000_000), 2)
    assert patched_body["rent_vs_nsr_ratio"] == expected_ratio
    assert patched_body["field_notes"] == "Dekat halte BST"

    # Invalid null label rejected with 422
    assert client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_0['id']}", json={"label": None}).status_code == 422

    # DELETE removes location and missing location returns 404
    deleted = client_a.delete(f"/api/v1/projects/{pid}/locations/{loc_0['id']}")
    assert deleted.status_code == 204
    assert client_a.delete(f"/api/v1/projects/{pid}/locations/{loc_0['id']}").status_code == 404
    assert client_a.get(f"/api/v1/projects/{pid}").json()["location_count"] == 1


def test_compute_rent_benchmark_returns_all_four_keys():
    from backend.routers.projects import compute_rent_benchmark

    full = compute_rent_benchmark(48_000_000, 60.0, 4.4)
    assert full == {
        "monthly_rent_idr": 4_000_000,
        "rent_per_sqm_year": 800_000.0,
        "perwali_nsr_jt": 4.4,
        "rent_vs_nsr_ratio": 0.18,
    }

    partial = compute_rent_benchmark(36_000_000, None, 3.0)
    assert partial == {
        "monthly_rent_idr": 3_000_000,
        "rent_per_sqm_year": None,
        "perwali_nsr_jt": 3.0,
        "rent_vs_nsr_ratio": None,
    }

    empty = compute_rent_benchmark(None, None, None)
    assert empty == {
        "monthly_rent_idr": None,
        "rent_per_sqm_year": None,
        "perwali_nsr_jt": None,
        "rent_vs_nsr_ratio": None,
    }


def test_status_sudah_buka_toggles_monitor_idempotently(auth_client_pair, db_session):
    client_a, _ = auth_client_pair
    h3_id = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Kopi", "category": "coffee_shop"}).json()["id"]
    loc_id = client_a.post(
        f"/api/v1/projects/{pid}/locations",
        json={"h3_id": h3_id, "label": "Cabang 1"},
    ).json()["id"]

    opened = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "sudah_buka"})
    assert opened.status_code == 200
    opened_body = opened.json()
    assert opened_body["is_monitored"] is True
    mon_id = opened_body["monitored_location_id"]
    assert mon_id is not None
    assert opened_body["opened_at"] is not None
    assert opened_body["baseline_snapshot_id"] is not None

    # Repeat patch keeps same monitor record (no duplicate) and updates synced fields
    opened_again = client_a.patch(
        f"/api/v1/projects/{pid}/locations/{loc_id}",
        json={"status": "sudah_buka", "label": "Cabang 1 Utama", "lat": -7.565, "lon": 110.825},
    )
    assert opened_again.status_code == 200
    assert opened_again.json()["is_monitored"] is True
    assert opened_again.json()["monitored_location_id"] == mon_id
    assert opened_again.json()["opened_at"] == opened_body["opened_at"]
    assert opened_again.json()["baseline_snapshot_id"] == opened_body["baseline_snapshot_id"]

    mon_rows = db_session.scalars(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    ).all()
    assert len(mon_rows) == 1
    assert mon_rows[0].is_active is True
    assert mon_rows[0].alert_enabled is True
    assert mon_rows[0].label == "Cabang 1 Utama"
    assert mon_rows[0].lat == -7.565
    assert mon_rows[0].lon == 110.825

    # Reverting status deactivates monitor cleanly without deleting history
    reverted = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "ditolak"})
    assert reverted.status_code == 200
    assert reverted.json()["is_monitored"] is False
    assert reverted.json()["monitored_location_id"] is None

    project_detail = client_a.get(f"/api/v1/projects/{pid}")
    assert project_detail.status_code == 200
    assert project_detail.json()["locations"][0]["is_monitored"] is False
    assert project_detail.json()["locations"][0]["monitored_location_id"] is None

    db_session.expire_all()
    mon_rows_after_revert = db_session.scalars(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    ).all()
    assert len(mon_rows_after_revert) == 1
    assert mon_rows_after_revert[0].id == mon_id
    assert mon_rows_after_revert[0].is_active is False

    # Re-opening reactivates the same monitor row without creating a duplicate
    reopened = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "sudah_buka"})
    assert reopened.status_code == 200
    assert reopened.json()["is_monitored"] is True
    assert reopened.json()["monitored_location_id"] == mon_id

    db_session.expire_all()
    mon_rows_reopened = db_session.scalars(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    ).all()
    assert len(mon_rows_reopened) == 1
    assert mon_rows_reopened[0].is_active is True


def test_create_location_directly_with_sudah_buka_auto_monitors(auth_client_pair, db_session):
    client_a, _ = auth_client_pair
    h3_id = client_a.get("/api/v1/hexgrid?category=laundry").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Laundry Ekspres", "category": "laundry"}).json()["id"]

    created = client_a.post(
        f"/api/v1/projects/{pid}/locations",
        json={"h3_id": h3_id, "label": "Gerai Langsung Buka", "status": "sudah_buka"},
    )
    assert created.status_code == 201
    body = created.json()
    loc_id = body["id"]
    assert body["status"] == "sudah_buka"
    assert body["is_monitored"] is True
    assert body["monitored_location_id"] is not None
    assert body["opened_at"] is not None
    assert body["baseline_snapshot_id"] is not None

    mon_rows = db_session.scalars(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    ).all()
    assert len(mon_rows) == 1
    assert mon_rows[0].id == body["monitored_location_id"]
    assert mon_rows[0].category == "laundry"
    assert mon_rows[0].is_active is True
    assert mon_rows[0].alert_enabled is True
    assert mon_rows[0].baseline_snapshot_id == body["baseline_snapshot_id"]


def test_resolve_baseline_snapshot_id_falls_back_to_utc_date():
    import re
    from types import SimpleNamespace

    from backend.routers.projects import _resolve_baseline_snapshot_id

    class _StubSpatial:
        def __init__(self, metrics):
            self._metrics = metrics

        def get_categories_metrics(self):
            return self._metrics

    matched = _resolve_baseline_snapshot_id(
        _StubSpatial([SimpleNamespace(category="coffee_shop", updated_at="2026-12-01T00:00:00Z")]),
        "coffee_shop",
    )
    assert matched == "2026-12-01T00:00:00Z"

    fallback = _resolve_baseline_snapshot_id(_StubSpatial([]), "coffee_shop")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", fallback)


def test_resolve_baseline_snapshot_id_logs_warning_on_error(caplog):
    import logging
    import re

    from backend.routers.projects import _resolve_baseline_snapshot_id

    class _FailingSpatial:
        def get_categories_metrics(self):
            raise RuntimeError("duckdb unavailable")

    with caplog.at_level(logging.WARNING, logger="backend.routers.projects"):
        fallback = _resolve_baseline_snapshot_id(_FailingSpatial(), "coffee_shop")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", fallback)
    assert any("Failed to resolve baseline snapshot timestamp" in rec.message for rec in caplog.records)


def test_patch_sudah_buka_preserves_alert_enabled_false_and_reenables_on_reactivation(auth_client_pair, db_session):
    client_a, _ = auth_client_pair
    h3_id = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Kopi Alert", "category": "coffee_shop"}).json()["id"]
    loc_id = client_a.post(
        f"/api/v1/projects/{pid}/locations",
        json={"h3_id": h3_id, "label": "Cabang Alert", "status": "sudah_buka"},
    ).json()["id"]

    mon = db_session.scalar(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    )
    assert mon is not None
    assert mon.alert_enabled is True
    mon.alert_enabled = False
    db_session.commit()

    # Editing fields while already active must preserve alert_enabled=False
    patched = client_a.patch(
        f"/api/v1/projects/{pid}/locations/{loc_id}",
        json={"label": "Cabang Alert Diedit", "asking_rent_idr_year": 50_000_000, "field_notes": "Sudah nego"},
    )
    assert patched.status_code == 200
    assert patched.json()["is_monitored"] is True

    db_session.expire_all()
    mon_after_edit = db_session.scalar(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    )
    assert mon_after_edit.is_active is True
    assert mon_after_edit.alert_enabled is False

    # Deactivate and then reactivate -> alert_enabled resets to True
    assert client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "ditolak"}).status_code == 200
    assert client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "sudah_buka"}).status_code == 200

    db_session.expire_all()
    mon_after_reopen = db_session.scalar(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == loc_id)
    )
    assert mon_after_reopen.is_active is True
    assert mon_after_reopen.alert_enabled is True


def test_update_project_rejects_category_change_when_locations_exist(auth_client_pair):
    client_a, _ = auth_client_pair
    h3_id = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Proyek Kunci Kategori", "category": "coffee_shop"}).json()["id"]

    # Category can be changed while project has zero locations
    empty_patch = client_a.patch(f"/api/v1/projects/{pid}", json={"category": "laundry"})
    assert empty_patch.status_code == 200
    assert empty_patch.json()["category"] == "laundry"

    # Restore to coffee_shop and add a location
    assert client_a.patch(f"/api/v1/projects/{pid}", json={"category": "coffee_shop"}).status_code == 200
    assert (
        client_a.post(
            f"/api/v1/projects/{pid}/locations",
            json={"h3_id": h3_id, "label": "Titik A"},
        ).status_code
        == 201
    )

    # Changing category after a location exists must return 422
    rejected = client_a.patch(f"/api/v1/projects/{pid}", json={"category": "minimarket"})
    assert rejected.status_code == 422
    assert "tidak dapat diubah" in rejected.json()["detail"].lower()

    # Sending unchanged category alongside name/notes remains allowed
    same_cat_ok = client_a.patch(
        f"/api/v1/projects/{pid}",
        json={"name": "Proyek Tetap Kopi", "category": "coffee_shop", "notes": "Catatan baru"},
    )
    assert same_cat_ok.status_code == 200
    assert same_cat_ok.json()["category"] == "coffee_shop"
    assert same_cat_ok.json()["name"] == "Proyek Tetap Kopi"
