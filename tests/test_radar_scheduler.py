"""Tests for production radar scheduler and lock-safe atomic DuckDB reload."""

from __future__ import annotations

import os
from pathlib import Path
import threading

import duckdb
import pytest

from backend.services.spatial import SpatialService
from pipelines import run_radar_diff
from pipelines.radar_scheduler import (
    _parse_args,
    atomic_swap_duckdb,
    main as scheduler_main,
    run_worker_cycle,
)
from pipelines.run_radar_diff import RadarRunSummary


def _build_minimal_spatial_duckdb(db_path: Path, cell_ids: list[str]) -> None:
    """Create a tiny DuckDB matching SpatialService.get_hexgrid schema."""
    con = duckdb.connect(str(db_path))
    try:
        con.execute(
            """
            CREATE TABLE h3_cells (
                h3_id VARCHAR,
                zone_name VARCHAR,
                kelurahan_name VARCHAR,
                commercial_zone_tier VARCHAR,
                perwali_nsr_jt DOUBLE,
                rdtr_comm_share DOUBLE,
                lat DOUBLE,
                lon DOUBLE,
                est_population INTEGER,
                total_pois INTEGER,
                road_segments INTEGER,
                major_roads INTEGER,
                bst_stops_500m INTEGER,
                restricted_road_ratio DOUBLE
            )
            """
        )
        con.execute(
            """
            CREATE TABLE cell_predictions (
                h3_id VARCHAR,
                category VARCHAR,
                target_count INTEGER,
                suitability_score DOUBLE,
                cannibalization_risk DOUBLE,
                post_entry_market_share DOUBLE,
                net_feasibility DOUBLE
            )
            """
        )
        for idx, cid in enumerate(cell_ids):
            con.execute(
                """
                INSERT INTO h3_cells VALUES (?, ?, ?, 'Zona A', 4.4, 0.5, ?, ?, 1000, 12, 20, 4, 2, 0.1)
                """,
                [cid, f"Zona {idx + 1}", "Keprabon", -7.5675 + idx * 0.001, 110.8180 + idx * 0.001],
            )
            con.execute(
                """
                INSERT INTO cell_predictions VALUES (?, 'coffee_shop', 2, 75.0, 25.0, 62.0, 69.8)
                """,
                [cid],
            )
    finally:
        con.close()


def test_atomic_swap_duckdb_replaces_target_and_cleans_tmp(tmp_path: Path):
    target = tmp_path / "active.duckdb"
    v2 = tmp_path / "v2.duckdb"
    _build_minimal_spatial_duckdb(target, ["898d8a93227ffff"])
    _build_minimal_spatial_duckdb(v2, ["898d8a93227ffff", "898d8a9322bffff"])

    atomic_swap_duckdb(v2, target)
    assert not target.with_suffix(".duckdb.tmp").exists()

    svc = SpatialService(target)
    try:
        cells = svc.get_hexgrid("coffee_shop")
        assert len(cells) == 2
        assert {c.h3_id for c in cells} == {"898d8a93227ffff", "898d8a9322bffff"}
    finally:
        svc.close()


def test_atomic_swap_duckdb_missing_source_raises_and_leaves_target_intact(tmp_path: Path):
    target = tmp_path / "active.duckdb"
    _build_minimal_spatial_duckdb(target, ["898d8a93227ffff"])

    with pytest.raises(FileNotFoundError):
        atomic_swap_duckdb(tmp_path / "does_not_exist.duckdb", target)

    assert not target.with_suffix(".duckdb.tmp").exists()
    svc = SpatialService(target)
    try:
        assert len(svc.get_hexgrid("coffee_shop")) == 1
    finally:
        svc.close()


def test_spatial_service_reloads_after_atomic_duckdb_swap(tmp_path: Path):
    active = tmp_path / "geopulse.duckdb"
    v2 = tmp_path / "geopulse_v2.duckdb"
    _build_minimal_spatial_duckdb(active, ["898d8a93227ffff"])
    _build_minimal_spatial_duckdb(v2, ["898d8a93227ffff", "898d8a9322bffff"])

    svc = SpatialService(active)
    try:
        cells_v1 = svc.get_hexgrid("coffee_shop")
        assert len(cells_v1) == 1
        # Simulate populated roads cache that must be invalidated on reload.
        svc._roads_cache["major"] = object()  # type: ignore[assignment]
        assert svc.reload_if_changed() is False

        if os.name == "nt":
            # Windows NTFS forbids os.replace() onto a file with an open DuckDB handle.
            # Verify fingerprint change + close + cache clear + reopen using the same instance.
            svc.db_path = v2
            assert svc.reload_if_changed() is True
            assert svc._roads_cache == {}
            cells_v2 = svc.get_hexgrid("coffee_shop")
            assert len(cells_v2) == 2
            assert svc.reload_if_changed() is False
        else:
            atomic_swap_duckdb(v2, active)
            assert not active.with_suffix(".duckdb.tmp").exists()
            assert svc.reload_if_changed() is True
            assert svc._roads_cache == {}
            cells_v2 = svc.get_hexgrid("coffee_shop")
            assert len(cells_v2) == 2
            assert svc.reload_if_changed() is False
    finally:
        svc.close()


def test_spatial_service_cursor_auto_reloads_on_fingerprint_change(tmp_path: Path):
    active = tmp_path / "auto_reload.duckdb"
    v2 = tmp_path / "auto_reload_v2.duckdb"
    _build_minimal_spatial_duckdb(active, ["898d8a93227ffff"])
    _build_minimal_spatial_duckdb(v2, ["898d8a93227ffff", "898d8a9322bffff"])

    svc = SpatialService(active)
    try:
        assert len(svc.get_hexgrid("coffee_shop")) == 1
        svc._roads_cache["major"] = object()  # type: ignore[assignment]

        if os.name == "nt":
            svc.db_path = v2
        else:
            atomic_swap_duckdb(v2, active)

        # No explicit reload_if_changed() call: _cursor() must detect change transparently.
        cells_after = svc.get_hexgrid("coffee_shop")
        assert len(cells_after) == 2
        assert svc._roads_cache == {}
    finally:
        svc.close()


def test_run_worker_cycle_invokes_radar_diff_idempotently(tmp_path: Path, monkeypatch):
    duckdb_path = tmp_path / "worker.duckdb"
    _build_minimal_spatial_duckdb(duckdb_path, ["898d8a93227ffff"])
    db_url = f"sqlite:///{tmp_path / 'worker_state.db'}"

    captured: list[dict] = []

    def _fake_cycle(*, db_session, spatial_service, mailer, to_snapshot_id=None):
        assert isinstance(spatial_service, SpatialService)
        assert spatial_service.db_path == duckdb_path
        # Verify spatial service opens DuckDB read-only and can read snapshots/tables.
        with spatial_service._cursor() as cur:
            count = cur.execute("SELECT COUNT(*) FROM h3_cells").fetchone()[0]
        captured.append({"db_session": db_session, "cell_count": count, "to_snapshot_id": to_snapshot_id})
        return RadarRunSummary(
            monitors_checked=1,
            alerts_created=0,
            emails_sent=0,
            email_failures=0,
            from_snapshot_id="2026-11-18",
            to_snapshot_id="2026-12-15",
        )

    monkeypatch.setattr(run_radar_diff, "run_radar_diff_cycle", _fake_cycle)

    summary1 = run_worker_cycle(duckdb_path, database_url=db_url)
    summary2 = run_worker_cycle(duckdb_path, database_url=db_url)

    assert isinstance(summary1, RadarRunSummary)
    assert isinstance(summary2, RadarRunSummary)
    assert summary1.monitors_checked == 1
    assert summary1.alerts_created == 0
    assert summary1.email_failures == 0
    assert len(captured) == 2
    assert captured[0]["cell_count"] == 1
    assert captured[1]["cell_count"] == 1


def test_scheduler_cli_once_and_interval_args(tmp_path: Path, monkeypatch):
    duckdb_path = tmp_path / "cli.duckdb"
    _build_minimal_spatial_duckdb(duckdb_path, ["898d8a93227ffff"])

    args_once = _parse_args(["--once", "--duckdb-path", str(duckdb_path)])
    assert args_once.once is True
    assert args_once.interval_hours == 24.0

    args_interval = _parse_args(["--interval-hours", "12"])
    assert args_interval.once is False
    assert args_interval.interval_hours == 12.0

    calls = 0

    def _fake_run_worker_cycle(path, database_url=None, **_kwargs):
        nonlocal calls
        calls += 1
        return RadarRunSummary(0, 0, 0, 0, None, None)

    monkeypatch.setattr("pipelines.radar_scheduler.run_worker_cycle", _fake_run_worker_cycle)
    rc = scheduler_main(["--once", "--duckdb-path", str(duckdb_path)])
    assert rc == 0
    assert calls == 1


def test_scheduler_stops_cleanly_when_stop_event_is_set(tmp_path: Path, monkeypatch):
    duckdb_path = tmp_path / "stop_evt.duckdb"
    _build_minimal_spatial_duckdb(duckdb_path, ["898d8a93227ffff"])

    stop_event = threading.Event()
    calls = 0

    def _fake_run_worker_cycle(path, database_url=None, **_kwargs):
        nonlocal calls
        calls += 1
        stop_event.set()
        return RadarRunSummary(0, 0, 0, 0, None, None)

    monkeypatch.setattr("pipelines.radar_scheduler.run_worker_cycle", _fake_run_worker_cycle)
    rc = scheduler_main(
        ["--interval-hours", "24", "--duckdb-path", str(duckdb_path)],
        stop_event=stop_event,
    )
    assert rc == 0
    assert calls == 1
