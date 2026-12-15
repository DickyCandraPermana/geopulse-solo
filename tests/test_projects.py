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
