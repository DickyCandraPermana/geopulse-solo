"""Tests for historical OSM backfill & source availability probe."""

from __future__ import annotations

import json

import duckdb
import h3
import httpx
import pytest

from pipelines.backfill_historical_snapshots import (
    _normalize_overpass_elements,
    _probe_osm_time_travel,
    fetch_osm_pois_at_date,
    main,
    probe_historical_sources,
)
from pipelines.build_duckdb_store import BUF_BBOX, CATEGORIES


class FakeResponse:
    def __init__(self, status_code: int, payload: dict | str | None = None, text: str = ""):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}
        self.text = text or (json.dumps(self._payload) if isinstance(self._payload, dict) else str(self._payload))

    def json(self) -> dict:
        if isinstance(self._payload, Exception):
            raise self._payload
        if isinstance(self._payload, dict):
            return self._payload
        return json.loads(self.text)


def test_fetch_osm_falls_back_on_429_and_uses_cache(tmp_path, monkeypatch):
    calls = []

    def fake_post(url, data, timeout):
        calls.append(url)
        if "mirror1" in url:
            return FakeResponse(429, {})
        return FakeResponse(
            200,
            {
                "elements": [
                    {
                        "type": "node",
                        "id": 1,
                        "lat": -7.567,
                        "lon": 110.818,
                        "tags": {"amenity": "cafe", "name": "Kopi A"},
                    }
                ]
            },
        )

    monkeypatch.setattr("httpx.post", fake_post)
    df1 = fetch_osm_pois_at_date(
        "2025-01-01T00:00:00Z",
        tmp_path,
        mirrors=["https://mirror1", "https://mirror2"],
    )
    assert len(df1) == 1
    assert len(calls) == 2
    assert df1.iloc[0]["source"] == "osm_historical"
    assert "coffee_shop" in df1.iloc[0]["category_tags"]
    assert df1.iloc[0]["h3_id"] == h3.latlng_to_cell(-7.567, 110.818, 9)

    # Second call reads local parquet cache without HTTP
    df2 = fetch_osm_pois_at_date(
        "2025-01-01T00:00:00Z",
        tmp_path,
        mirrors=["https://mirror1"],
    )
    assert len(df2) == 1
    assert len(calls) == 2


def test_fetch_osm_raises_when_all_mirrors_fail(tmp_path, monkeypatch):
    calls = []

    def fake_post(url, data, timeout):
        calls.append(url)
        if "mirror1" in url:
            raise httpx.ConnectTimeout("timeout")
        return FakeResponse(503, {})

    monkeypatch.setattr("httpx.post", fake_post)
    with pytest.raises(RuntimeError, match="Overpass"):
        fetch_osm_pois_at_date(
            "2024-07-01T00:00:00Z",
            tmp_path,
            mirrors=["https://mirror1", "https://mirror2"],
            max_retries=1,
        )
    assert len(calls) == 2
    assert not (tmp_path / "osm_2024-07-01.parquet").exists()


def test_fetch_osm_falls_back_on_http_200_overpass_error_payload(tmp_path, monkeypatch):
    calls = []

    def fake_post(url, data, timeout):
        calls.append(url)
        if "mirror1" in url:
            return FakeResponse(200, {"error": "banned from mirror1"})
        return FakeResponse(
            200,
            {"elements": [{"type": "node", "id": 7, "lat": -7.567, "lon": 110.818, "tags": {"shop": "laundry"}}]},
        )

    monkeypatch.setattr("httpx.post", fake_post)
    df = fetch_osm_pois_at_date(
        "2024-04-01T00:00:00Z",
        tmp_path,
        mirrors=["https://mirror1", "https://mirror2"],
        max_retries=1,
    )
    assert len(calls) == 2
    assert len(df) == 1
    assert "laundry" in df.iloc[0]["category_tags"]


def test_probe_historical_sources_and_report_only_cli(monkeypatch, capsys):
    def fake_post(url, data, timeout):
        assert '[date:"' in data["data"]
        return FakeResponse(200, {"elements": [{"type": "count", "tags": {"nodes": "42"}}]})

    def fake_get(url, timeout=10.0, **kwargs):
        if "overturemaps" in url:
            xml = (
                "<ListBucketResult>"
                "<CommonPrefixes><Prefix>release/2025-12-17.0/</Prefix></CommonPrefixes>"
                "<CommonPrefixes><Prefix>release/2026-11-18.0/</Prefix></CommonPrefixes>"
                "</ListBucketResult>"
            )
            return FakeResponse(200, text=xml)
        if "source.coop" in url or "huggingface.co" in url:
            return FakeResponse(200, [{"path": "release/dt=2026-11-17"}])
        return FakeResponse(404, {})

    def fake_head(url, timeout=10.0, **kwargs):
        return FakeResponse(200, {})

    monkeypatch.setattr("httpx.post", fake_post)
    monkeypatch.setattr("httpx.get", fake_get)
    monkeypatch.setattr("httpx.head", fake_head)

    report = probe_historical_sources(quarters=["2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z"])
    assert report["sources"]["osm_overpass_time_travel"]["available"] is True
    assert "2025-12-17.0" in report["sources"]["overture_releases"]["releases"]
    assert report["available_historical_periods"] == ["2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z"]
    assert report["recommended_backfill_source"] == "osm_overpass_time_travel"

    exit_code = main(["--report-only", "--quarters", "2024-01-01T00:00:00Z,2025-01-01T00:00:00Z"])
    assert exit_code == 0
    captured = capsys.readouterr().out
    parsed = json.loads(captured)
    assert parsed["recommended_backfill_source"] == "osm_overpass_time_travel"


def test_backfill_run_aggregates_cells_and_preserves_v1_tables(tmp_path, monkeypatch):
    db_path = tmp_path / "test_geopulse.duckdb"
    cache_dir = tmp_path / "cache"

    lat1, lon1 = -7.5675, 110.8180
    lat2, lon2 = -7.5695, 110.8220  # ~0.5 km away (within 1 km LTO & 2 km pull)
    h1 = h3.latlng_to_cell(lat1, lon1, 9)
    h2 = h3.latlng_to_cell(lat2, lon2, 9)
    c1_lat, c1_lon = h3.cell_to_latlng(h1)
    c2_lat, c2_lon = h3.cell_to_latlng(h2)

    con = duckdb.connect(str(db_path))
    con.execute(
        """
        CREATE TABLE h3_cells (
            h3_id VARCHAR,
            lat DOUBLE,
            lon DOUBLE,
            est_population BIGINT,
            viirs_ntl_2025 DOUBLE,
            res_buildings DOUBLE,
            major_roads DOUBLE,
            residential_roads DOUBLE
        )
        """
    )
    con.execute(
        """
        INSERT INTO h3_cells VALUES
            (?, ?, ?, 1500, 22.5, 40.0, 2.0, 8.0),
            (?, ?, ?, 1200, 18.0, 35.0, 1.0, 6.0)
        """,
        [h1, c1_lat, c1_lon, h2, c2_lat, c2_lon],
    )
    con.execute("CREATE TABLE cell_predictions (h3_id VARCHAR, category VARCHAR, suitability_score DOUBLE)")
    con.execute("INSERT INTO cell_predictions VALUES (?, 'coffee_shop', 88.5)", [h1])
    con.close()

    def fake_post(url, data, timeout):
        q = data["data"]
        # Out-of-city POI inside BUF_BBOX (not in core h3_cells h1/h2)
        out_of_city = {
            "type": "node",
            "id": 999,
            "lat": -7.610,
            "lon": 110.760,
            "tags": {"amenity": "cafe", "name": "Kopi Luar Kota"},
        }
        if '2024-01-01T00:00:00Z' in q:
            elements = [
                {"type": "node", "id": 101, "lat": c1_lat, "lon": c1_lon, "tags": {"amenity": "cafe", "name": "Kopi Lama"}},
                {"type": "node", "id": 102, "lat": c1_lat, "lon": c1_lon, "tags": {"amenity": "university", "name": "Kampus A"}},
                {"type": "node", "id": 103, "lat": c2_lat, "lon": c2_lon, "tags": {"building": "dormitory", "name": "Kost B"}},
                out_of_city,
            ]
        else:
            elements = [
                {"type": "node", "id": 101, "lat": c1_lat, "lon": c1_lon, "tags": {"amenity": "cafe", "name": "Kopi Lama"}},
                {"type": "node", "id": 104, "lat": c2_lat, "lon": c2_lon, "tags": {"amenity": "cafe", "name": "Kopi Baru"}},
                {"type": "node", "id": 105, "lat": c1_lat, "lon": c1_lon, "tags": {"shop": "laundry", "name": "Laundry C"}},
                {"type": "node", "id": 102, "lat": c1_lat, "lon": c1_lon, "tags": {"amenity": "university", "name": "Kampus A"}},
                out_of_city,
            ]
        return FakeResponse(200, {"elements": elements})

    monkeypatch.setattr("httpx.post", fake_post)

    rc = main(
        [
            "--run",
            "--db-path",
            str(db_path),
            "--cache-dir",
            str(cache_dir),
            "--quarters",
            "2024-01-01T00:00:00Z,2025-01-01T00:00:00Z",
        ]
    )
    assert rc == 0

    con = duckdb.connect(str(db_path), read_only=True)
    try:
        # v1 table untouched
        assert con.execute("SELECT COUNT(*), MAX(suitability_score) FROM cell_predictions").fetchone() == (1, 88.5)

        snaps = con.execute(
            "SELECT snapshot_id, osm_cutoff_date, source_completeness FROM snapshots ORDER BY snapshot_date"
        ).fetchall()
        assert snaps == [
            ("2024-01-01", "2024-01-01", "osm_only_partial"),
            ("2025-01-01", "2025-01-01", "osm_only_partial"),
        ]

        # 2 cells * 3 categories = 6 rows per snapshot
        assert con.execute("SELECT COUNT(*) FROM cell_snapshots WHERE snapshot_id = '2024-01-01'").fetchone()[0] == 2 * len(CATEGORIES)

        row_2024_h1 = con.execute(
            """
            SELECT target_count, comp_count_1km_lto, non_target_pois, kos_dorm_count,
                   demand_pull_2km, post_entry_market_share, cannibalization_risk, viirs_ntl
            FROM cell_snapshots
            WHERE snapshot_id = '2024-01-01' AND h3_id = ? AND category = 'coffee_shop'
            """,
            [h1],
        ).fetchone()
        # h1 has 1 cafe + 1 university -> target_count=1, comp_count_1km_lto=0 (h2 has 0 cafes in 2024), non_target_pois=1
        assert row_2024_h1[0] == 1
        assert row_2024_h1[1] == 0
        assert row_2024_h1[2] == 1
        assert row_2024_h1[3] == 0
        assert row_2024_h1[4] > 0.0
        assert 0.0 < row_2024_h1[5] <= 100.0
        assert abs((row_2024_h1[5] + row_2024_h1[6]) - 100.0) < 0.05
        assert row_2024_h1[7] == 22.5

        row_2024_h2_kos = con.execute(
            "SELECT kos_dorm_count FROM cell_snapshots WHERE snapshot_id = '2024-01-01' AND h3_id = ? AND category = 'laundry'",
            [h2],
        ).fetchone()[0]
        assert row_2024_h2_kos == 1

        # In 2025, h2 gained 1 cafe so h1 sees comp_count_1km_lto == 1
        row_2025_h1_comp = con.execute(
            "SELECT comp_count_1km_lto FROM cell_snapshots WHERE snapshot_id = '2025-01-01' AND h3_id = ? AND category = 'coffee_shop'",
            [h1],
        ).fetchone()[0]
        assert row_2025_h1_comp == 1

        poi_2025 = con.execute("SELECT COUNT(*) FROM poi_snapshots WHERE snapshot_id = '2025-01-01'").fetchone()[0]
        assert poi_2025 == 4
        out_of_city_count = con.execute(
            "SELECT COUNT(*) FROM poi_snapshots WHERE poi_id = 'osm_node_999'"
        ).fetchone()[0]
        assert out_of_city_count == 0
    finally:
        con.close()


def test_backfill_empty_quarters_and_null_tag_names(monkeypatch):
    def unexpected_http(*args, **kwargs):
        raise AssertionError("HTTP should not be called when quarters is empty")

    monkeypatch.setattr("httpx.post", unexpected_http)
    monkeypatch.setattr("httpx.get", unexpected_http)
    monkeypatch.setattr("httpx.head", unexpected_http)

    osm_empty = _probe_osm_time_travel([], BUF_BBOX)
    assert osm_empty["available"] is False
    assert osm_empty["error"]

    report_empty = probe_historical_sources(quarters=[])
    assert report_empty["quarters"] == []
    assert report_empty["available_historical_periods"] == []
    assert report_empty["available_period_count"] == 0
    assert report_empty["recommended_backfill_source"] == "none"
    assert report_empty["sources"]["osm_overpass_time_travel"]["available"] is False

    norm_df = _normalize_overpass_elements(
        [
            {
                "type": "node",
                "id": 42,
                "lat": -7.5675,
                "lon": 110.8180,
                "tags": {"amenity": "cafe", "name": None, "building": None},
            }
        ]
    )
    assert len(norm_df) == 1
    assert norm_df.iloc[0]["name"] == ""
