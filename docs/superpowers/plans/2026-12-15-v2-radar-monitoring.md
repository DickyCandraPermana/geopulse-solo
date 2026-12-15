# LokaPas v2 Subsystem 2: Historical Snapshots, Radar Diff Engine & Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menambahkan penyimpanan snapshot historis ke pipeline DuckDB, mesin deteksi delta kompetitor anti-false-positive (fuzzy spatial-name matching), endpoint & UI **Radar Area** untuk lokasi `Sudah Buka`, koreksi POI privat oleh user, serta email digest alert berkala.

**Architecture:** `pipelines/build_duckdb_store.py` menyimpan histori ke tabel `snapshots`, `cell_snapshots`, dan `poi_snapshots` tanpa menghapus snapshot sebelumnya. Worker pasca-snapshot (`pipelines/run_radar_diff.py`) membandingkan snapshot terbaru vs snapshot sebelumnya/baseline untuk setiap `MonitoredLocation` aktif di App DB, menghitung dampak perubahan kompetitor ke `post_entry_market_share` (memperhitungkan `poi_user_overrides`), lalu menghasilkan `radar_alerts` dan mengirim email digest.

**Tech Stack:** Python 3.13, DuckDB, `h3`, FastAPI, SQLAlchemy 2.x, React 18, TypeScript, `pytest`, `vitest`.

**Spec:** `docs/prd/lokapas-continuous-use-v2.md` (FR-5, FR-6, FR-7, FR-8; US-B1, US-B2; OQ-2; Risk #2).

## Global Constraints

- Memerlukan fondasi Subsystem 1 (`User`, `MonitoredLocation`, `backend/db.py`, `backend/auth.py`).
- Radar default menggunakan radius `1000 m` (selaras dengan `HUFF_RADIUS_KM = 1.0`) dan ambang alert default `min_share_drop_pct = 2.0` atau `>= 1` kompetitor baru.
- Koreksi user (`closed` / `misclassified`) hanya berlaku privat di proyek/monitor milik user tersebut (`poi_user_overrides`) dan tidak pernah memodifikasi data publik global di DuckDB (`FR-8`).
- Kanal notifikasi di v2 dibatasi pada **In-App Notification + Email Digest** (`OQ-2`).
- Pencocokan POI antar-snapshot wajib memakai *fuzzy spatial-name matching* (jarak `<= 50 m` dan normalisasi nama Jaro-Winkler `>= 0.85` untuk kategori sama) agar edit minor di OSM/Overture tidak terbaca sebagai kompetitor baru/tutup palsu.

## Review Focus

- **False-positive POI churn akibat pergeseran pin <= 50 m atau beda penulisan nama kecil:** POI *"Kopi Tuku Solo"* pindah 25 m dengan nama *"Kopi Tuku - Solo"* di snapshot T+1 — harus terdeteksi sebagai `MATCHED` (bukan `CLOSED` + `NEW`) (diuji di Task 2).
- **Koreksi privat tidak membocorkan efek ke user lain:** User A menandai 1 kompetitor sebagai `closed`, User B memantau sel yang sama — estimasi porsi pasar User A naik, sedangkan User B tetap melihat hitungan awal (diuji di Task 3).
- **Idempotensi batch job `run_radar_diff.py`:** Job radar dijalankan dua kali untuk pasangan `(from_snapshot_id, to_snapshot_id)` yang sama — tidak boleh menghasilkan `radar_alerts` atau email digest ganda (diuji di Task 4).
- **Monitor aktif tanpa `baseline_snapshot_id` valid (misal baru dibuat sebelum snapshot kedua):** Membuka tab Radar saat hanya ada 1 snapshot — harus mengembalikan status awal yang informatif (*"Menunggu pembaruan data berikutnya"*), bukan HTTP 500 (diuji di Task 3).
- **Email digest gagal terkirim (SMTP error) saat batch run:** Kegagalan pengiriman email untuk satu user tidak boleh menggagalkan pencatatan `radar_alerts` in-app atau menghentikan user lain, dan `sent_email_at` tetap `NULL` agar bisa di-retry (diuji di Task 4).

---

### File Structure

- `pipelines/build_duckdb_store.py` — Tambah flag `--append-snapshot` dan tabel `snapshots`, `cell_snapshots`, `poi_snapshots` selain tabel aktif v1.
- `backend/services/radar.py` — Pure functions: fuzzy matching POI antar-snapshot, hitung delta radius & Huff market share ulang dengan `poi_user_overrides`.
- `pipelines/run_radar_diff.py` — CLI/worker job untuk membaca snapshot DuckDB terbaru vs sebelumnya, mengisi `radar_alerts`, dan memicu email digest.
- `backend/models.py` & `alembic/versions/0002_v2_radar_alerts.py` — Tambah `PoiUserOverride` dan `RadarAlert`.
- `backend/routers/monitors.py` — Routes `/api/v1/monitors/*`, `/overrides`, `/api/v1/alerts/*`.
- `backend/services/spatial.py` — Helper baca `cell_snapshots` & `poi_snapshots` per `snapshot_id`.
- `frontend/src/lib/monitors.ts` & `frontend/src/components/RadarPanel.tsx` & `frontend/src/components/AlertsBell.tsx` — UI tab Radar Area, tombol koreksi POI, dan bell notifikasi in-app.

---

### Task 1: DuckDB Historical Snapshot Schema (`--append-snapshot`)

**Files:**
- Modify: `pipelines/build_duckdb_store.py`, `backend/services/spatial.py`
- Test: `tests/test_snapshot_store.py`

**Interfaces:**
- Consumes: Output tables built by `build_duckdb_store.py`
- Produces: DuckDB tables `snapshots`, `cell_snapshots`, `poi_snapshots` + `SpatialService.list_snapshots()` and `SpatialService.get_snapshot_pois(snapshot_id, category, lat, lon, radius_m)`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_snapshot_store.py
import duckdb
from pipelines.build_duckdb_store import write_snapshot_history_tables

def test_append_snapshot_preserves_previous_snapshots(tmp_path):
    db_path = tmp_path / "snap.duckdb"
    con = duckdb.connect(str(db_path))
    # Minimal cell & poi fixture for two dates
    write_snapshot_history_tables(con, snapshot_id="2026-11-18", snapshot_date="2026-11-18", cells_df=..., pois_df=...)
    write_snapshot_history_tables(con, snapshot_id="2026-12-15", snapshot_date="2026-12-15", cells_df=..., pois_df=...)
    snaps = [r[0] for r in con.execute("SELECT snapshot_id FROM snapshots ORDER BY snapshot_date").fetchall()]
    assert snaps == ["2026-11-18", "2026-12-15"]
    count = con.execute("SELECT COUNT(DISTINCT snapshot_id) FROM cell_snapshots").fetchone()[0]
    assert count == 2
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_snapshot_store.py -v`
Expected: FAIL with `ImportError: cannot import name 'write_snapshot_history_tables'`

- [ ] **Step 3: Implement `write_snapshot_history_tables` and `SpatialService` snapshot readers**

Tambahkan tabel `snapshots`, `cell_snapshots` (`PRIMARY KEY (snapshot_id, h3_id, category)`), dan `poi_snapshots` (`PRIMARY KEY (snapshot_id, poi_id)`) pada `pipelines/build_duckdb_store.py`. Pastikan mode `--append-snapshot` melakukan `DELETE FROM ... WHERE snapshot_id = ?` lalu `INSERT` agar re-run tanggal yang sama bersifat idempoten tanpa merusak snapshot tanggal lain. Tambahkan juga `list_snapshots()` dan `get_snapshot_pois(...)` di `backend/services/spatial.py` dengan fallback aman ke tabel aktif jika `snapshots` belum terisi.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_snapshot_store.py tests/test_pipeline_invariants.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add pipelines/build_duckdb_store.py backend/services/spatial.py tests/test_snapshot_store.py
git commit -m "feat(pipeline): persist multi-period cell and poi snapshots in duckdb"
```

---

### Task 2: Fuzzy POI Matching & Huff Override Recalculation Engine

**Files:**
- Create: `backend/services/radar.py`
- Test: `tests/test_radar_engine.py`

**Interfaces:**
- Consumes: `haversine_m` (`backend.services.spatial`), constants `HUFF_RADIUS_KM=1.0`, `HUFF_SELF_DIST_KM=0.10`, `HUFF_BETA=2.5`
- Produces: `diff_pois_between_snapshots(baseline_pois, current_pois, match_radius_m=50.0, min_name_sim=0.85) -> PoiDiffResult`, `compute_effective_market_share(center_lat, center_lon, target_pois, demand_pull_2km, overrides) -> float`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_radar_engine.py
from backend.services.radar import diff_pois_between_snapshots, compute_effective_market_share

def test_fuzzy_matcher_absorbs_25m_shift_and_punctuation_drift():
    prev = [{"poi_id": "p1", "name": "Kopi Tuku Solo", "sub_category": "coffee_shop", "lat": -7.56750, "lon": 110.81800}]
    curr = [
        {"poi_id": "p1_new", "name": "Kopi Tuku - Solo", "sub_category": "coffee_shop", "lat": -7.56770, "lon": 110.81810},
        {"poi_id": "p2", "name": "Kedai Senja", "sub_category": "coffee_shop", "lat": -7.56800, "lon": 110.81850},
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert [p["poi_id"] for p in diff.new_pois] == ["p2"]
    assert diff.closed_pois == []
    assert len(diff.matched_pairs) == 1

def test_user_override_closed_increases_effective_market_share():
    pois = [
        {"poi_id": "c1", "lat": -7.5676, "lon": 110.8181, "role": "COMPETITOR"},
        {"poi_id": "c2", "lat": -7.5682, "lon": 110.8185, "role": "COMPETITOR"},
    ]
    base_share = compute_effective_market_share(-7.5675, 110.8180, pois, overrides={})
    overridden_share = compute_effective_market_share(-7.5675, 110.8180, pois, overrides={"c1": "closed"})
    assert overridden_share > base_share
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_radar_engine.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.services.radar'`

- [ ] **Step 3: Implement `backend/services/radar.py`**

Implementasikan normalisasi nama (lowercase, hapus tanda baca/whitespace berlebih) + Jaro-Winkler similarity (pure Python ringkas agar tanpa dependensi C tambahan) + greedy 1-to-1 spatial-name pairing dalam radius `50 m`. Implementasikan pula `compute_effective_market_share` menggunakan rumus True Huff `U_self / (U_self + sum_comp(d_i^-2.5))` (`d0=0.10`, `beta=2.5`) sambil menyaring POI dengan override `"closed"` atau `"misclassified"`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_radar_engine.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/services/radar.py tests/test_radar_engine.py
git commit -m "feat(radar): add fuzzy poi diff matcher and override-aware huff calculator"
```

---

### Task 3: Radar & POI Override API Endpoints

**Files:**
- Create: `backend/routers/monitors.py`, `alembic/versions/0002_v2_radar_alerts.py`
- Modify: `backend/models.py`, `backend/schemas.py`, `backend/main.py`
- Test: `tests/test_monitors_api.py`

**Interfaces:**
- Consumes: `backend.auth.get_current_user`, `backend.services.radar`, `backend.services.spatial.SpatialService`
- Produces: `GET/POST /api/v1/monitors`, `GET /api/v1/monitors/{monitor_id}/radar`, `POST /api/v1/monitors/{monitor_id}/overrides`, `GET /api/v1/alerts`, `PATCH /api/v1/alerts/{alert_id}/read`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_monitors_api.py
def test_monitor_radar_single_snapshot_and_private_override_isolation(auth_client_pair):
    client_a, client_b = auth_client_pair
    cell = client_a.get("/api/v1/hexgrid?category=coffee_shop").json()["cells"][0]
    m_a = client_a.post("/api/v1/monitors", json={"h3_id": cell["h3_id"], "category": "coffee_shop", "label": "Toko A"}).json()
    m_b = client_b.post("/api/v1/monitors", json={"h3_id": cell["h3_id"], "category": "coffee_shop", "label": "Toko B"}).json()

    radar_a = client_a.get(f"/api/v1/monitors/{m_a['id']}/radar")
    assert radar_a.status_code == 200
    assert radar_a.json()["status"] in {"waiting_next_snapshot", "active"}

    insp = client_a.get(f"/api/v1/inspect/{cell['h3_id']}?category=coffee_shop").json()
    comp = next((p for p in insp["nearby_pois"] if p["role"] == "COMPETITOR"), None)
    if comp:
        ov = client_a.post(f"/api/v1/monitors/{m_a['id']}/overrides", json={
            "poi_id": comp["poi_id"], "override_status": "closed"
        })
        assert ov.status_code == 200
        radar_a2 = client_a.get(f"/api/v1/monitors/{m_a['id']}/radar").json()
        radar_b = client_b.get(f"/api/v1/monitors/{m_b['id']}/radar").json()
        assert radar_a2["effective_market_share"] >= radar_b["effective_market_share"]
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_monitors_api.py -v`
Expected: FAIL with `404`

- [ ] **Step 3: Implement `PoiUserOverride`, `RadarAlert`, migration & `backend/routers/monitors.py`**

Tambahkan ORM `PoiUserOverride` (unique `(monitored_location_id, poi_id)`) dan `RadarAlert`. Pada `GET /api/v1/monitors/{monitor_id}/radar`, jika `snapshots` hanya 1 atau sama dengan `baseline_snapshot_id`, kembalikan `status="waiting_next_snapshot"` dengan `new_pois=[]` dan `effective_market_share` tetap terhitung dari `poi_user_overrides` milik monitor tersebut. Pastikan scoping `user_id == current_user.id` pada seluruh endpoint monitor dan alerts.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_monitors_api.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/models.py backend/schemas.py backend/routers/monitors.py backend/main.py alembic/versions/0002_v2_radar_alerts.py tests/test_monitors_api.py
git commit -m "feat(monitors): add radar, private poi overrides, and alerts endpoints"
```

---

### Task 4: Scheduled Radar Diff Worker & Email Digest Job

**Files:**
- Create: `pipelines/run_radar_diff.py`, `backend/services/mailer.py`
- Test: `tests/test_radar_worker.py`

**Interfaces:**
- Consumes: `backend.models.MonitoredLocation`, `backend.models.RadarAlert`, `backend.services.radar.diff_pois_between_snapshots`
- Produces: `run_radar_diff_cycle(db_session, spatial_service, mailer, to_snapshot_id=None) -> RadarRunSummary`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_radar_worker.py
def test_radar_worker_creates_alert_once_and_handles_mailer_failure(db_session, mock_spatial_two_snapshots):
    # Setup 1 active monitor on snapshot T1; T2 adds 1 competitor and drops share by 4.2%
    # Mailer raises RuntimeError on first run
    summary1 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, failing_mailer)
    assert summary1.alerts_created == 1
    assert summary1.emails_sent == 0

    # Re-run same snapshot pair: must NOT duplicate alert, and retries unsent email cleanly
    summary2 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, ok_mailer)
    assert summary2.alerts_created == 0
    assert summary2.emails_sent == 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_radar_worker.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `backend/services/mailer.py` and `pipelines/run_radar_diff.py`**

Gunakan constraint unik `(monitored_location_id, from_snapshot_id, to_snapshot_id)` pada `RadarAlert` agar job idempoten. Pisahkan fase generate `RadarAlert` (commit ke App DB) dari fase kirim email (`sent_email_at IS NULL` dan `user.notification_email_enabled == True`), sehingga error SMTP di satu user di-log lalu lanjut ke user berikutnya.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_radar_worker.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/services/mailer.py pipelines/run_radar_diff.py tests/test_radar_worker.py
git commit -m "feat(radar): add idempotent snapshot diff worker and email digest sender"
```

---

### Task 5: Frontend Radar Tab, Private POI Override Controls & Alerts Bell

**Files:**
- Create: `frontend/src/lib/monitors.ts`, `frontend/src/components/RadarPanel.tsx`, `frontend/src/components/AlertsBell.tsx`
- Modify: `frontend/src/types/geopulse.ts`, `frontend/src/components/TopControlBar.tsx`, `frontend/src/components/ProjectsView.tsx`, `frontend/src/App.tsx`
- Test: `frontend/src/lib/__tests__/monitors.test.ts`

**Interfaces:**
- Consumes: `/api/v1/monitors/*`, `/api/v1/alerts/*`
- Produces: Tab **Radar Area** pada lokasi `Sudah Buka`, tombol tandai *"Sudah Tutup"* / *"Bukan Kompetitor"*, serta `AlertsBell` dengan unread badge di `TopControlBar`.

- [ ] **Step 1: Write the failing test**

```ts
// frontend/src/lib/__tests__/monitors.test.ts
import { describe, expect, it } from "vitest";
import { formatShareDeltaText } from "../monitors";

describe("formatShareDeltaText", () => {
  it("formats negative share drop cleanly in Indonesian without em dash", () => {
    const text = formatShareDeltaText(-3.4, 2);
    expect(text).toContain("2 kompetitor baru");
    expect(text).toContain("-3,4%");
    expect(text).not.toContain("—");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && pnpm vitest run src/lib/__tests__/monitors.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `monitors.ts`, `RadarPanel.tsx`, `AlertsBell.tsx` & wire into `App.tsx`**

Pastikan semua teks UI bebas em dash dan buzzword AI sesuai `DESIGN.md`. Tampilkan state kosong informatif saat `status === "waiting_next_snapshot"`, dan klik notifikasi di `AlertsBell` langsung memanggil `flyTo` ke koordinat sel monitor terkait dan menandai alert sebagai terbaca.

- [ ] **Step 4: Run tests & build**

Run: `cd frontend && pnpm vitest run && pnpm build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat(frontend): add radar monitoring panel, poi override actions, and alerts bell"
```
