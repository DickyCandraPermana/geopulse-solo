# LokaPas v2 Subsystem 1: App DB, Auth & Pre-Lease Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun fondasi database transaksional terpisah, autentikasi akun penuh (Google OAuth + Email Magic Link/Password), dan ruang kerja proyek survei pra-sewa (`<= 20` kandidat lokasi, kalibrasi sewa vs Perwali 24/2024, impor `localStorage`, serta konversi otomatis status `sudah_buka`).

**Architecture:** Memisahkan state aplikasi ke PostgreSQL (dengan fallback SQLite WAL di `pytest`/dev lokal lewat `DATABASE_URL`) menggunakan SQLAlchemy 2.x + Alembic, sementara `data/processed/geopulse_solo.duckdb` tetap read-only untuk analitik spasial v1. Frontend mempertahankan akses baca anonim pada `/` dan `/cek-lokasi`, lalu memicu modal login hanya saat menyimpan proyek atau mengakses `/proyek`.

**Tech Stack:** FastAPI, SQLAlchemy 2.x, Alembic, PostgreSQL (`psycopg`), SQLite WAL (dev/test), `argon2-cffi`, `PyJWT`, `authlib` / `httpx`, React 18, TypeScript, Tailwind CSS, `pytest`, `vitest`.

**Spec:** `docs/prd/lokapas-continuous-use-v2.md` (FR-1, FR-2, FR-3, FR-4; US-A1, US-A2; OQ-3).

## Global Constraints

- Wilayah terkunci pada **469 sel resmi Kota Surakarta** dan 3 kategori (`coffee_shop`, `laundry`, `minimarket`).
- Semua endpoint v1 (`/api/v1/hexgrid`, `/api/v1/inspect/{h3_id}`, `/api/v1/counterfactual`, `/api/v1/benchmarks`, `/api/v1/search`, `/api/v1/boundary`, `/api/v1/roads`) wajib tetap kompatibel tanpa regresi dan P95 `< 250 ms`.
- Pengunjung anonim tetap bisa menjelajahi `/` dan `/cek-lokasi` secara *read-only* (`OQ-3`).
- Batas maksimal **20 kandidat lokasi** per `SurveyProject` (`FR-2`); batas `localStorage` (`lokapas-compare-v1`) lama hanya dipakai untuk migrasi impor pasca-login pertama.
- `user_id` scoping wajib diverifikasi pada seluruh endpoint proyek & kandidat; akses lintas akun harus mengembalikan HTTP `404` atau `403`.
- Password wajib di-hash dengan **Argon2id**; sesi memakai JWT akses berumur pendek (`15m`) + `HttpOnly; SameSite=Lax` refresh cookie (`14d`).
- Teks antarmuka memakai Bahasa Indonesia sesuai kamus pebisnis di `DESIGN.md` tanpa karakter em dash atau buzzword AI.

## Review Focus

- **Cross-user IDOR pada project & lokasi:** User B mencoba `GET/PATCH/DELETE` `project_id` atau `loc_id` milik User A — harus ditolak (`404`/`403`), bukan bocor atau termodifikasi (diuji di Task 3 & Task 4).
- **Melebihi batas 20 kandidat lokasi:** User menambahkan kandidat ke-21 ke satu proyek — harus gagal dengan HTTP `422` dan pesan Bahasa Indonesia yang jelas (diuji di Task 4).
- **Impor ulang `localStorage` (`lokapas-compare-v1`) duplikat:** User memanggil `import-local` dua kali untuk `h3_id` yang sama pada proyek default — harus idempoten, tidak menggandakan kandidat (diuji di Task 4).
- **Kandidat dengan `h3_id` di luar 469 sel Surakarta atau kategori tidak valid:** Request menyimpan `h3_id` fiktif atau koordinat luar batas — harus ditolak dengan HTTP `422` setelah validasi ke `SpatialService` (diuji di Task 4).
- **Konversi bolak-balik status `sudah_buka`:** Mengubah status kandidat dari `negosiasi` -> `sudah_buka` lalu kembali ke `ditolak` — tidak boleh membuat duplikat entri monitor aktif, dan harus menonaktifkan monitor terkait dengan rapi (diuji di Task 5).

---

### File Structure

- `backend/db.py` — Konfigurasi engine SQLAlchemy, `get_db()` dependency, dukungan `DATABASE_URL` (PostgreSQL prod / SQLite test fallback).
- `backend/models.py` — ORM models: `User`, `MagicLinkToken`, `SurveyProject`, `ProjectLocation`, `MonitoredLocation` (hook awal untuk `sudah_buka`).
- `backend/auth.py` — Hashing Argon2id, issue/verify JWT & HttpOnly cookie, Google OAuth token verification, `get_current_user` dependency.
- `backend/routers/auth.py` — Routes `/api/v1/auth/*` (magic-link, register/login, Google OAuth, refresh, logout, `/me`).
- `backend/routers/projects.py` — Routes `/api/v1/projects/*` (CRUD proyek, CRUD kandidat + validasi `SpatialService` + kalkulasi rasio sewa vs `perwali_nsr_jt`, `import-local`, transisi `sudah_buka`).
- `backend/schemas.py` — Tambahan Pydantic v2 schemas untuk auth, projects, dan project locations.
- `backend/main.py` — Daftarkan `init_db()` di lifespan dan mount `auth.router` & `projects.router`.
- `alembic/` & `alembic.ini` — Migrasi skema PostgreSQL.
- `docker-compose.yml` & `requirements.txt` — Tambah service `postgres` (opsional profile/env) dan dependensi backend baru.
- `frontend/src/lib/auth.ts` & `frontend/src/lib/projects.ts` — Client API auth & project dengan `credentials: "include"`.
- `frontend/src/components/AuthModal.tsx` — Modal login Google / Email Magic Link / Password.
- `frontend/src/components/ProjectDrawer.tsx` & `frontend/src/components/ProjectsView.tsx` — UI workspace proyek pra-sewa, status pipeline, input sewa aktual, dan migrasi `lokapas-compare-v1`.
- `frontend/src/App.tsx` — Integrasi sesi auth, rute `/proyek`, dan tombol simpan proyek dari peta.

---

### Task 1: Database Layer, ORM Models & Alembic Setup

**Files:**
- Create: `backend/db.py`, `backend/models.py`, `alembic.ini`, `alembic/env.py`, `alembic/versions/0001_v2_core_tables.py`
- Modify: `requirements.txt`, `docker-compose.yml`
- Test: `tests/test_app_db.py`

**Interfaces:**
- Produces: `backend.db.get_db`, `backend.db.init_db`, `backend.db.SessionLocal`, ORM classes `User`, `MagicLinkToken`, `SurveyProject`, `ProjectLocation`, `MonitoredLocation`.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_app_db.py
from sqlalchemy import inspect
from backend.db import create_engine_for_url, Base
import backend.models  # noqa: F401

def test_sqlite_fallback_creates_all_v2_tables(tmp_path):
    db_file = tmp_path / "app.db"
    engine = create_engine_for_url(f"sqlite:///{db_file}")
    Base.metadata.create_all(bind=engine)
    tables = set(inspect(engine).get_table_names())
    assert {
        "users",
        "magic_link_tokens",
        "survey_projects",
        "project_locations",
        "monitored_locations",
    }.issubset(tables)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_app_db.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.db'`

- [ ] **Step 3: Implement `backend/db.py`, `backend/models.py`, dependencies & Alembic migration**

Tambahkan `sqlalchemy>=2.0.35`, `alembic>=1.14.0`, `psycopg[binary]>=3.2.0`, `argon2-cffi>=23.1.0`, `PyJWT>=2.9.0` ke `requirements.txt`. Di `backend/db.py`, buat `create_engine_for_url(url: str)` (aktifkan `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;` jika SQLite) dengan default `os.getenv("DATABASE_URL", "sqlite:///./data/app_state.db")`. Di `backend/models.py`, definisikan `User`, `MagicLinkToken`, `SurveyProject`, `ProjectLocation` (`status` enum `incaran|survei|negosiasi|ditolak|sudah_buka`, `asking_rent_idr_year`, `area_sqm`, `field_notes`, `baseline_snapshot_id`, `opened_at`), dan `MonitoredLocation` (`project_location_id` unique nullable FK, `alert_enabled`, `is_active`). Tambahkan service `postgres` di `docker-compose.yml` dengan `DATABASE_URL` env ke container `geopulse`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_app_db.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add requirements.txt docker-compose.yml backend/db.py backend/models.py alembic.ini alembic tests/test_app_db.py
git commit -m "feat(db): add app state sqlalchemy models and alembic setup"
```

---

### Task 2: Full Account Auth (Email Password / Magic Link & Google OAuth)

**Files:**
- Create: `backend/auth.py`, `backend/routers/auth.py`
- Modify: `backend/schemas.py`, `backend/main.py`
- Test: `tests/test_auth.py`

**Interfaces:**
- Consumes: `backend.db.get_db`, `backend.models.User`, `backend.models.MagicLinkToken`
- Produces: `backend.auth.get_current_user`, `backend.auth.get_optional_user`, `backend.routers.auth.router`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_auth.py
def test_register_login_me_and_logout_flow(app_client):
    reg = app_client.post("/api/v1/auth/register", json={
        "email": "raka@solo.id", "password": "password-aman-123", "full_name": "Raka"
    })
    assert reg.status_code == 201
    assert "lokapas_refresh" in reg.cookies

    me = app_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {reg.json()['access_token']}"})
    assert me.status_code == 200
    assert me.json()["email"] == "raka@solo.id"

    bad = app_client.post("/api/v1/auth/login", json={"email": "raka@solo.id", "password": "salah"})
    assert bad.status_code == 401

def test_magic_link_issue_and_consume_once(app_client, monkeypatch):
    captured = {}
    monkeypatch.setattr("backend.routers.auth.send_magic_link_email", lambda email, token: captured.update(token=token))
    req = app_client.post("/api/v1/auth/magic-link", json={"email": "sari@solo.id"})
    assert req.status_code == 202
    verify = app_client.post("/api/v1/auth/magic-link/verify", json={"token": captured["token"]})
    assert verify.status_code == 200
    reuse = app_client.post("/api/v1/auth/magic-link/verify", json={"token": captured["token"]})
    assert reuse.status_code == 400
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_auth.py -v`
Expected: FAIL with `404` or `ImportError`

- [ ] **Step 3: Implement `backend/auth.py` and `backend/routers/auth.py`**

Implementasikan Argon2id hashing (`argon2.PasswordHasher`), JWT HS256 (`JWT_SECRET` env dengan safe ephemeral dev secret fallback + warning, tidak pernah hardcoded prod secret), cookie `lokapas_refresh` (`httponly=True, samesite="lax"`), endpoint `/register`, `/login`, `/magic-link`, `/magic-link/verify`, `/google` (memverifikasi Google `id_token` via `https://oauth2.googleapis.com/tokeninfo` atau `google-auth` yang dapat di-mock saat test), `/refresh`, `/logout`, dan `/me`. Buat fixture `app_client` di `tests/conftest.py` menggunakan temporary SQLite DB agar test terisolasi dan cepat.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_auth.py tests/test_api.py -v`
Expected: PASS (semua test auth & legacy v1 lulus)

- [ ] **Step 5: Commit**

```bash
git add backend/auth.py backend/routers/auth.py backend/schemas.py backend/main.py tests/conftest.py tests/test_auth.py
git commit -m "feat(auth): add email, magic-link, and google oauth session endpoints"
```

---

### Task 3: Survey Projects CRUD & User Scoping

**Files:**
- Create: `backend/routers/projects.py`
- Modify: `backend/schemas.py`, `backend/main.py`
- Test: `tests/test_projects.py`

**Interfaces:**
- Consumes: `backend.auth.get_current_user`, `backend.db.get_db`, `backend.models.SurveyProject`
- Produces: `backend.routers.projects.router`, `ProjectResponse`, `ProjectCreate`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_projects.py
def test_project_crud_and_cross_user_isolation(auth_client_pair):
    client_a, client_b = auth_client_pair
    created = client_a.post("/api/v1/projects", json={"name": "Kopi Slamet Riyadi", "category": "coffee_shop"})
    assert created.status_code == 201
    pid = created.json()["id"]

    # User B cannot read, patch, or delete User A's project
    assert client_b.get(f"/api/v1/projects/{pid}").status_code == 404
    assert client_b.patch(f"/api/v1/projects/{pid}", json={"name": "Hack"}).status_code == 404
    assert client_b.delete(f"/api/v1/projects/{pid}").status_code == 404

    listing = client_a.get("/api/v1/projects")
    assert listing.status_code == 200
    assert len(listing.json()) == 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_projects.py -v`
Expected: FAIL with `404` (route belum ada)

- [ ] **Step 3: Implement project CRUD endpoints in `backend/routers/projects.py`**

Tambahkan `GET /api/v1/projects`, `POST /api/v1/projects`, `GET /api/v1/projects/{project_id}`, `PATCH /api/v1/projects/{project_id}`, `DELETE /api/v1/projects/{project_id}` dengan filter wajib `SurveyProject.user_id == current_user.id`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_projects.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/routers/projects.py backend/schemas.py backend/main.py tests/test_projects.py
git commit -m "feat(projects): add user-scoped survey project CRUD endpoints"
```

---

### Task 4: Candidate Locations, Rent Calibration, 20-Item Cap & `localStorage` Import

**Files:**
- Modify: `backend/routers/projects.py`, `backend/schemas.py`
- Test: `tests/test_projects.py`

**Interfaces:**
- Consumes: `backend.main.service` (`SpatialService.inspect_cell`), `backend.models.ProjectLocation`
- Produces: `POST /api/v1/projects/{project_id}/locations`, `PATCH /api/v1/projects/{project_id}/locations/{loc_id}`, `DELETE /api/v1/projects/{project_id}/locations/{loc_id}`, `POST /api/v1/projects/import-local`, helper `compute_rent_benchmark(asking_rent_idr_year, area_sqm, perwali_nsr_jt)`

- [ ] **Step 1: Write the failing test**

```python
def test_candidate_validation_rent_benchmark_20_cap_and_idempotent_import(auth_client_pair):
    client_a, _ = auth_client_pair
    valid_h3 = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Survei Solo", "category": "coffee_shop"}).json()["id"]

    # Invalid H3 rejected
    bad_h3 = client_a.post(f"/api/v1/projects/{pid}/locations", json={"h3_id": "89invalid", "label": "Fiktif"})
    assert bad_h3.status_code == 422

    # Valid add with rent calibration
    ok = client_a.post(f"/api/v1/projects/{pid}/locations", json={
        "h3_id": valid_h3, "label": "Ruko A", "asking_rent_idr_year": 48_000_000, "area_sqm": 60.0
    })
    assert ok.status_code == 201
    assert ok.json()["monthly_rent_idr"] == 4_000_000
    assert ok.json()["perwali_nsr_jt"] > 0

    # Idempotent localStorage import
    for _ in range(2):
        imp = client_a.post("/api/v1/projects/import-local", json={
            "category": "coffee_shop", "items": [{"h3_id": valid_h3, "label": "Eks Compare"}]
        })
        assert imp.status_code == 200
    locs = client_a.get(f"/api/v1/projects/{pid}").json()["locations"]
    assert sum(1 for x in locs if x["h3_id"] == valid_h3) == 1

def test_candidate_20_limit_enforced(auth_client_pair):
    client_a, _ = auth_client_pair
    cells = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][:21]
    pid = client_a.post("/api/v1/projects", json={"name": "Penuh", "category": "coffee_shop"}).json()["id"]
    for idx, cell in enumerate(cells[:20]):
        assert client_a.post(f"/api/v1/projects/{pid}/locations", json={"h3_id": cell["h3_id"], "label": f"K-{idx}"}).status_code == 201
    over = client_a.post(f"/api/v1/projects/{pid}/locations", json={"h3_id": cells[20]["h3_id"], "label": "K-20"}).status_code
    assert over == 422
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_projects.py -v`
Expected: FAIL with `404`

- [ ] **Step 3: Implement location CRUD, rent calibration, spatial validation & `import-local`**

Validasi `h3_id` lewat `service.inspect_cell(h3_id, project.category)` (kembalikan `422` jika `None`). Hitung `monthly_rent_idr = round(asking_rent_idr_year / 12)` dan `rent_per_sqm_year` untuk dibandingkan dengan `perwali_nsr_jt * 1_000_000`. Terapkan batas maksimal 20 `ProjectLocation` per `project_id`. Pada `/import-local`, buat atau pakai proyek `"Survei Awal (Impor)"` untuk kategori tersebut dan skip `h3_id` yang sudah ada agar idempoten.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_projects.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/routers/projects.py backend/schemas.py tests/test_projects.py
git commit -m "feat(projects): add candidate locations, rent benchmark, and local import"
```

---

### Task 5: Status Transition `sudah_buka` -> Auto-Monitor Lifecycle Hook

**Files:**
- Modify: `backend/routers/projects.py`, `backend/models.py`
- Test: `tests/test_projects.py`

**Interfaces:**
- Consumes: `ProjectLocation`, `MonitoredLocation`, `SpatialService.get_categories_metrics`
- Produces: Transactional sync on `PATCH /api/v1/projects/{project_id}/locations/{loc_id}` returning `monitored_location_id` & `is_monitored`.

- [ ] **Step 1: Write the failing test**

```python
def test_status_sudah_buka_toggles_monitor_idempotently(auth_client_pair, db_session):
    client_a, _ = auth_client_pair
    h3_id = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]["h3_id"]
    pid = client_a.post("/api/v1/projects", json={"name": "Kopi", "category": "coffee_shop"}).json()["id"]
    loc_id = client_a.post(f"/api/v1/projects/{pid}/locations", json={"h3_id": h3_id, "label": "Cabang 1"}).json()["id"]

    opened = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "sudah_buka"})
    assert opened.status_code == 200
    assert opened.json()["is_monitored"] is True
    mon_id = opened.json()["monitored_location_id"]
    assert mon_id is not None

    # Repeat patch keeps same monitor record (no duplicate)
    opened_again = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "sudah_buka"})
    assert opened_again.json()["monitored_location_id"] == mon_id

    # Reverting status deactivates monitor cleanly
    reverted = client_a.patch(f"/api/v1/projects/{pid}/locations/{loc_id}", json={"status": "ditolak"})
    assert reverted.status_code == 200
    assert reverted.json()["is_monitored"] is False
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_projects.py::test_status_sudah_buka_toggles_monitor_idempotently -v`
Expected: FAIL (`is_monitored` missing / not toggled)

- [ ] **Step 3: Implement `sudah_buka` -> `MonitoredLocation` sync in `backend/routers/projects.py`**

Saat `status == "sudah_buka"`, upsert 1 `MonitoredLocation` berdasarkan `project_location_id` dengan `is_active=True`, `opened_at=now()`, dan `baseline_snapshot_id` dari snapshot aktif DuckDB (`updated_at` kategori terkait). Jika status diubah ke selain `sudah_buka`, set `MonitoredLocation.is_active = False` tanpa menghapus histori.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_projects.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/routers/projects.py backend/models.py tests/test_projects.py
git commit -m "feat(projects): auto-activate monitored location on sudah_buka transition"
```

---

### Task 6: Frontend Auth Modal, Project Workspace UI & `localStorage` Migration

**Files:**
- Create: `frontend/src/lib/auth.ts`, `frontend/src/lib/projects.ts`, `frontend/src/components/AuthModal.tsx`, `frontend/src/components/ProjectsView.tsx`
- Modify: `frontend/src/types/geopulse.ts`, `frontend/src/components/TopControlBar.tsx`, `frontend/src/components/InspectorDrawer.tsx`, `frontend/src/App.tsx`, `frontend/package.json`
- Test: `frontend/src/lib/__tests__/projects.test.ts`

**Interfaces:**
- Consumes: `/api/v1/auth/*`, `/api/v1/projects/*`
- Produces: Authenticated workspace flow di `/cek-lokasi` & `/proyek`, tombol *"Simpan ke Proyek"* di `InspectorDrawer`, modal login on-demand saat anonim, banner impor `lokapas-compare-v1`.

- [ ] **Step 1: Write the failing test**

```ts
// frontend/src/lib/__tests__/projects.test.ts
import { describe, expect, it } from "vitest";
import { formatRentComparisonHint } from "../projects";

describe("formatRentComparisonHint", () => {
  it("computes monthly rent and compares against Perwali NSR index", () => {
    const res = formatRentComparisonHint(48_000_000, 60, 4.4);
    expect(res.monthlyIdr).toBe(4_000_000);
    expect(res.rentPerSqmYear).toBe(800_000);
    expect(res.label).toContain("Rp 4.000.000/bln");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && pnpm vitest run src/lib/__tests__/projects.test.ts`
Expected: FAIL (`projects.ts` atau `vitest` belum terkonfigurasi)

- [ ] **Step 3: Implement auth & project clients, `AuthModal`, `ProjectsView`, and `App.tsx` integration**

Tambahkan `vitest` di `devDependencies` `frontend/package.json` jika belum ada. Buat `AuthModal.tsx` (tombol Google OAuth + Email/Password + Magic Link, bahasa Indonesia bersih sesuai `DESIGN.md`), `ProjectsView.tsx` (daftar proyek, daftar kandidat dengan badge status `Incaran/Survei/Negosiasi/Ditolak/Sudah Buka`, form input sewa tahunan & luas m2 + catatan, banner impor `lokapas-compare-v1` pasca-login), dan perbarui `InspectorDrawer.tsx` agar tombol *"Simpan ke Proyek"* menyimpan langsung ke proyek aktif (atau membuka `AuthModal` jika belum login). Pastikan `pnpm build` lulus tanpa error TypeScript.

- [ ] **Step 4: Run tests & build**

Run: `cd frontend && pnpm vitest run && pnpm build`
Expected: PASS & Vite build sukses ke `frontend/dist`

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat(frontend): add auth modal, survey projects view, and local compare import"
```
