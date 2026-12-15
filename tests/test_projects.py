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
