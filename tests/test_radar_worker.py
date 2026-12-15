"""Tests for scheduled radar snapshot diff worker and email digest mailer."""

from __future__ import annotations

import json
import logging
import math
import shutil
import smtplib

import duckdb
import httpx
import pandas as pd
import pytest
from sqlalchemy import select

import backend.main as main_module
from backend.models import MonitoredLocation, PoiUserOverride, RadarAlert, User
from backend.services.mailer import EmailMailer, Mailer
from backend.services.spatial import SpatialService
from pipelines.build_duckdb_store import write_snapshot_history_tables
from pipelines.run_radar_diff import RadarRunSummary, main as radar_worker_main, run_radar_diff_cycle

BASE_LAT = -7.5675
BASE_LON = 110.8180
H3_CELL = "898d8a93227ffff"


def _lat_lon_north(meters: float) -> tuple[float, float]:
    """Return coordinates offset due north by approximately `meters`."""
    dlat = meters / 111_320.0
    return BASE_LAT + dlat, BASE_LON


def _lat_lon_east(meters: float) -> tuple[float, float]:
    """Return coordinates offset due east by approximately `meters`."""
    dlon = meters / (111_320.0 * math.cos(math.radians(BASE_LAT)))
    return BASE_LAT, BASE_LON + dlon


class _MockSpatialService:
    """Deterministic multi-snapshot stub matching SpatialService's radar worker contract."""

    def __init__(self, snapshots: list[dict[str, str]], pois_by_snapshot: dict[str, list[dict]]) -> None:
        self._snapshots = snapshots
        self._pois_by_snapshot = pois_by_snapshot

    def list_snapshots(self) -> list[dict[str, str]]:
        return list(self._snapshots)

    def get_snapshot_pois(
        self,
        snapshot_id: str,
        category: str,
        lat: float,
        lon: float,
        radius_m: float = 1000.0,
    ) -> list[dict]:
        del category, lat, lon, radius_m
        return [dict(item) for item in self._pois_by_snapshot.get(snapshot_id, [])]


class _RecordingMailer:
    """In-memory Mailer capturing sent digests and optionally failing for select recipients."""

    def __init__(self, fail_emails: set[str] | None = None, fail_all: bool = False) -> None:
        self.fail_emails = fail_emails or set()
        self.fail_all = fail_all
        self.sent: list[dict[str, str]] = []

    def send_email(self, to_email: str, subject: str, body_text: str) -> None:
        if self.fail_all or to_email in self.fail_emails:
            raise RuntimeError(f"Simulated SMTP failure for {to_email}")
        self.sent.append({"to_email": to_email, "subject": subject, "body_text": body_text})


def _create_user(
    db_session,
    *,
    email: str,
    full_name: str = "Pelaku Usaha",
    notification_email_enabled: bool = True,
) -> User:
    user = User(
        email=email,
        full_name=full_name,
        auth_provider="email",
        notification_email_enabled=notification_email_enabled,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def _create_monitor(
    db_session,
    user: User,
    *,
    label: str = "Kedai Utama",
    alert_enabled: bool = True,
    is_active: bool = True,
    min_share_drop_pct: float = 2.0,
    baseline_snapshot_id: str | None = "2026-11-18",
) -> MonitoredLocation:
    monitor = MonitoredLocation(
        user_id=user.id,
        h3_id=H3_CELL,
        category="coffee_shop",
        label=label,
        lat=BASE_LAT,
        lon=BASE_LON,
        radius_m=1000,
        baseline_snapshot_id=baseline_snapshot_id,
        alert_enabled=alert_enabled,
        is_active=is_active,
        min_share_drop_pct=min_share_drop_pct,
    )
    db_session.add(monitor)
    db_session.commit()
    db_session.refresh(monitor)
    return monitor


@pytest.fixture()
def mock_spatial_two_snapshots() -> _MockSpatialService:
    """Two snapshots where T2 adds 1 new competitor (~180m) and drops share by ~4.2%."""
    c1_lat, c1_lon = _lat_lon_north(120.0)
    c2_lat, c2_lon = _lat_lon_east(260.0)
    dem_lat, dem_lon = _lat_lon_north(80.0)
    return _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
        ],
        pois_by_snapshot={
            "2026-11-18": [
                {
                    "poi_id": "comp-1",
                    "name": "Kopi Lama",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                },
                {
                    "poi_id": "dem-1",
                    "name": "Kampus Lama",
                    "role": "DEMAND",
                    "sub_category": "university",
                    "lat": dem_lat,
                    "lon": dem_lon,
                    "distance_m": 80.0,
                },
            ],
            "2026-12-15": [
                {
                    "poi_id": "comp-1-v2",
                    "name": "Kopi Lama!",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                },
                {
                    "poi_id": "comp-2",
                    "name": "Kopi Baru Nusantara",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c2_lat,
                    "lon": c2_lon,
                    "distance_m": 260.0,
                },
                {
                    "poi_id": "dem-2-new",
                    "name": "Asrama Baru",
                    "role": "DEMAND",
                    "sub_category": "dormitory",
                    "lat": dem_lat,
                    "lon": dem_lon,
                    "distance_m": 80.0,
                },
            ],
        },
    )


def test_radar_worker_creates_alert_once_and_handles_mailer_failure(db_session, mock_spatial_two_snapshots):
    user = _create_user(db_session, email="raka@solo.id", full_name="Raka")
    monitor = _create_monitor(db_session, user, label="Gerai Slamet Riyadi")
    failing_mailer = _RecordingMailer(fail_all=True)

    summary1 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, failing_mailer)
    assert isinstance(summary1, RadarRunSummary)
    assert summary1.from_snapshot_id == "2026-11-18"
    assert summary1.to_snapshot_id == "2026-12-15"
    assert summary1.monitors_checked == 1
    assert summary1.alerts_created == 1
    assert summary1.emails_sent == 0
    assert summary1.email_failures == 1

    alerts = db_session.scalars(select(RadarAlert)).all()
    assert len(alerts) == 1
    alert = alerts[0]
    assert alert.monitored_location_id == monitor.id
    assert alert.from_snapshot_id == "2026-11-18"
    assert alert.to_snapshot_id == "2026-12-15"
    assert alert.new_competitors_count == 1
    assert alert.lost_competitors_count == 0
    assert alert.share_delta_pct < 0.0
    assert alert.sent_email_at is None
    payload = json.loads(alert.payload_json)
    assert payload["new_competitors"][0]["name"] == "Kopi Baru Nusantara"
    assert payload["new_competitors"][0]["distance_m"] == 260.0

    db_session.refresh(monitor)
    assert monitor.last_checked_snapshot_id == "2026-12-15"

    # Re-run same snapshot pair: must NOT duplicate alert, and retries unsent email cleanly
    ok_mailer = _RecordingMailer()
    summary2 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, ok_mailer)
    assert summary2.monitors_checked == 1
    assert summary2.alerts_created == 0
    assert summary2.emails_sent == 1
    assert summary2.email_failures == 0

    alerts_after = db_session.scalars(select(RadarAlert)).all()
    assert len(alerts_after) == 1
    assert alerts_after[0].sent_email_at is not None

    assert len(ok_mailer.sent) == 1
    email_msg = ok_mailer.sent[0]
    assert email_msg["to_email"] == "raka@solo.id"
    assert "Gerai Slamet Riyadi" in email_msg["body_text"]
    assert "Kopi Baru Nusantara" in email_msg["body_text"]
    assert "260" in email_msg["body_text"]
    assert "\u2014" not in email_msg["subject"]
    assert "\u2014" not in email_msg["body_text"]
    for buzzword in ("AI-Powered", "Revolusioner", "Next-Gen", "Seamless", "Cerdas Tanpa Batas"):
        assert buzzword.lower() not in email_msg["subject"].lower()
        assert buzzword.lower() not in email_msg["body_text"].lower()

    # Third run must be completely idle
    summary3 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, ok_mailer)
    assert summary3.alerts_created == 0
    assert summary3.emails_sent == 0
    assert len(ok_mailer.sent) == 1


def test_radar_worker_multi_user_isolation_and_digest_grouping(db_session, mock_spatial_two_snapshots):
    user_a = _create_user(db_session, email="user_a@solo.id", full_name="Andi")
    user_b = _create_user(db_session, email="user_b@solo.id", full_name="Budi")
    mon_a = _create_monitor(db_session, user_a, label="Cabang A")
    mon_b1 = _create_monitor(db_session, user_b, label="Cabang B1")
    mon_b2 = _create_monitor(db_session, user_b, label="Cabang B2")

    partial_mailer = _RecordingMailer(fail_emails={"user_a@solo.id"})
    summary1 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, partial_mailer)
    assert summary1.monitors_checked == 3
    assert summary1.alerts_created == 3
    assert summary1.emails_sent == 1
    assert summary1.email_failures == 1

    alert_a = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_a.id))
    alert_b1 = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_b1.id))
    alert_b2 = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_b2.id))
    assert alert_a is not None and alert_a.sent_email_at is None
    assert alert_b1 is not None and alert_b1.sent_email_at is not None
    assert alert_b2 is not None and alert_b2.sent_email_at is not None

    # User B received 1 grouped digest containing both B1 and B2, and never User A's label
    assert len(partial_mailer.sent) == 1
    b_digest = partial_mailer.sent[0]
    assert b_digest["to_email"] == "user_b@solo.id"
    assert "Cabang B1" in b_digest["body_text"]
    assert "Cabang B2" in b_digest["body_text"]
    assert "Cabang A" not in b_digest["body_text"]

    # Retry only delivers User A's unsent digest
    ok_mailer = _RecordingMailer()
    summary2 = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, ok_mailer)
    assert summary2.alerts_created == 0
    assert summary2.emails_sent == 1
    assert summary2.email_failures == 0
    assert [m["to_email"] for m in ok_mailer.sent] == ["user_a@solo.id"]
    db_session.refresh(alert_a)
    assert alert_a.sent_email_at is not None


def test_radar_worker_handles_default_expire_on_commit_session(tmp_path, mock_spatial_two_snapshots):
    """Verify multi-user commit/rollback loop works even with SQLAlchemy default expire_on_commit=True."""
    from sqlalchemy.orm import Session
    from backend.db import create_engine_for_url, init_db

    db_url = f"sqlite:///{tmp_path / 'expire_on_commit.db'}"
    eng = create_engine_for_url(db_url)
    init_db(engine=eng)
    try:
        with Session(eng) as session:
            ua = _create_user(session, email="exp_a@solo.id", full_name="Exp A")
            ub = _create_user(session, email="exp_b@solo.id", full_name="Exp B")
            _create_monitor(session, ua, label="Exp Mon A")
            _create_monitor(session, ub, label="Exp Mon B")

            mailer = _RecordingMailer(fail_emails={"exp_a@solo.id"})
            summary = run_radar_diff_cycle(session, mock_spatial_two_snapshots, mailer)
            assert summary.alerts_created == 2
            assert summary.emails_sent == 1
            assert summary.email_failures == 1
    finally:
        eng.dispose()


def test_radar_worker_respects_alert_enabled_and_notification_email_enabled(db_session, mock_spatial_two_snapshots):
    u_alert_off = _create_user(db_session, email="alertoff@solo.id", notification_email_enabled=True)
    u_email_off = _create_user(db_session, email="emailoff@solo.id", notification_email_enabled=False)
    u_inactive = _create_user(db_session, email="inactive@solo.id", notification_email_enabled=True)
    u_enabled = _create_user(db_session, email="enabled@solo.id", notification_email_enabled=True)

    m_alert_off = _create_monitor(db_session, u_alert_off, label="Alert Mati", alert_enabled=False, is_active=True)
    m_email_off = _create_monitor(db_session, u_email_off, label="Email Mati", alert_enabled=True, is_active=True)
    m_inactive = _create_monitor(db_session, u_inactive, label="Monitor Nonaktif", alert_enabled=True, is_active=False)
    m_enabled = _create_monitor(db_session, u_enabled, label="Monitor Aktif", alert_enabled=True, is_active=True)

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, mailer)

    assert summary.monitors_checked == 3
    assert summary.alerts_created == 3
    assert summary.emails_sent == 1
    assert summary.email_failures == 0

    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == m_inactive.id)) is None
    a_alert_off = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == m_alert_off.id))
    a_email_off = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == m_email_off.id))
    a_enabled = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == m_enabled.id))

    assert a_alert_off is not None and a_alert_off.sent_email_at is None
    assert a_email_off is not None and a_email_off.sent_email_at is None
    assert a_enabled is not None and a_enabled.sent_email_at is not None
    assert [m["to_email"] for m in mailer.sent] == ["enabled@solo.id"]


def test_radar_worker_respects_min_share_drop_pct_when_zero_new_competitors(db_session):
    """Competitor shifts 45m closer (fuzzy-matched, 0 new POIs), dropping share by ~5.06%."""
    lat_150, lon_150 = _lat_lon_north(150.0)
    lat_105, lon_105 = _lat_lon_north(105.0)
    spatial = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
        ],
        pois_by_snapshot={
            "2026-11-18": [
                {
                    "poi_id": "comp-shift",
                    "name": "Kopi Geser",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": lat_150,
                    "lon": lon_150,
                    "distance_m": 150.0,
                }
            ],
            "2026-12-15": [
                {
                    "poi_id": "comp-shift",
                    "name": "Kopi Geser",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": lat_105,
                    "lon": lon_105,
                    "distance_m": 105.0,
                }
            ],
        },
    )

    u_low = _create_user(db_session, email="low_thresh@solo.id")
    u_high = _create_user(db_session, email="high_thresh@solo.id")
    u_override = _create_user(db_session, email="override_user@solo.id")

    mon_low = _create_monitor(db_session, u_low, label="Ambang 2%", min_share_drop_pct=2.0)
    mon_high = _create_monitor(db_session, u_high, label="Ambang 10%", min_share_drop_pct=10.0)
    mon_override = _create_monitor(db_session, u_override, label="Override Tutup", min_share_drop_pct=2.0)

    db_session.add(
        PoiUserOverride(
            monitored_location_id=mon_override.id,
            poi_id="comp-shift",
            override_status="closed",
            note="Sudah tutup",
        )
    )
    db_session.commit()

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, spatial, mailer)
    assert summary.monitors_checked == 3
    assert summary.alerts_created == 1
    assert summary.emails_sent == 1

    alert_low = db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_low.id))
    assert alert_low is not None
    assert alert_low.new_competitors_count == 0
    assert alert_low.share_delta_pct <= -2.0
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_high.id)) is None
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_override.id)) is None
    assert [m["to_email"] for m in mailer.sent] == ["low_thresh@solo.id"]


def test_radar_worker_single_snapshot_and_explicit_target_snapshot(db_session, mock_spatial_two_snapshots):
    user = _create_user(db_session, email="snap@solo.id")
    _create_monitor(db_session, user, label="Gerai Snapshot")
    mailer = _RecordingMailer()

    one_snap = _MockSpatialService(
        snapshots=[{"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"}],
        pois_by_snapshot={"2026-11-18": []},
    )
    empty_summary = run_radar_diff_cycle(db_session, one_snap, mailer)
    assert empty_summary.from_snapshot_id is None
    assert empty_summary.to_snapshot_id == "2026-11-18"
    assert empty_summary.monitors_checked == 0
    assert empty_summary.alerts_created == 0
    assert empty_summary.emails_sent == 0

    # Explicit to_snapshot_id on 3-snapshot timeline compares T1 -> T2
    three_snaps = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
            {"snapshot_id": "2027-01-15", "snapshot_date": "2027-01-15"},
        ],
        pois_by_snapshot={
            **mock_spatial_two_snapshots._pois_by_snapshot,
            "2027-01-15": mock_spatial_two_snapshots._pois_by_snapshot["2026-12-15"],
        },
    )
    targeted_summary = run_radar_diff_cycle(db_session, three_snaps, mailer, to_snapshot_id="2026-12-15")
    assert targeted_summary.from_snapshot_id == "2026-11-18"
    assert targeted_summary.to_snapshot_id == "2026-12-15"
    assert targeted_summary.alerts_created == 1
    assert targeted_summary.emails_sent == 1


def test_radar_worker_skips_monitors_baselined_at_or_after_target_snapshot(db_session, mock_spatial_two_snapshots):
    """Monitors baselined at T2 (exact or ISO date prefix) must not emit pre-baseline alerts for T1 -> T2."""
    u_t1 = _create_user(db_session, email="base_t1@solo.id")
    u_t2 = _create_user(db_session, email="base_t2@solo.id")
    u_t2_iso = _create_user(db_session, email="base_t2_iso@solo.id")

    mon_t1 = _create_monitor(db_session, u_t1, label="Gerai T1", baseline_snapshot_id="2026-11-18")
    mon_t2 = _create_monitor(db_session, u_t2, label="Gerai Baru T2", baseline_snapshot_id="2026-12-15")
    mon_t2_iso = _create_monitor(
        db_session,
        u_t2_iso,
        label="Gerai Baru T2 ISO",
        baseline_snapshot_id="2026-12-15T09:30:00+00:00",
    )

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, mailer)
    assert summary.alerts_created == 1
    assert summary.emails_sent == 1
    assert [m["to_email"] for m in mailer.sent] == ["base_t1@solo.id"]

    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_t1.id)) is not None
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_t2.id)) is None
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_t2_iso.id)) is None

    db_session.refresh(mon_t2)
    db_session.refresh(mon_t2_iso)
    assert mon_t2.last_checked_snapshot_id is None
    assert mon_t2_iso.last_checked_snapshot_id is None

    # Once T3 arrives with a new competitor, the T2-baselined monitor does receive an alert for T2 -> T3
    c3_lat, c3_lon = _lat_lon_north(90.0)
    t3_pois = [
        *mock_spatial_two_snapshots._pois_by_snapshot["2026-12-15"],
        {
            "poi_id": "comp-3",
            "name": "Kopi Ketiga",
            "role": "COMPETITOR",
            "sub_category": "coffee_shop",
            "lat": c3_lat,
            "lon": c3_lon,
            "distance_m": 90.0,
        },
    ]
    three_snaps = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
            {"snapshot_id": "2027-01-15", "snapshot_date": "2027-01-15"},
        ],
        pois_by_snapshot={
            **mock_spatial_two_snapshots._pois_by_snapshot,
            "2027-01-15": t3_pois,
        },
    )
    mailer_t3 = _RecordingMailer()
    summary_t3 = run_radar_diff_cycle(db_session, three_snaps, mailer_t3)
    assert summary_t3.alerts_created == 3
    assert summary_t3.emails_sent == 3
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_t2.id)) is not None
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_t2_iso.id)) is not None


def test_radar_worker_propagates_override_across_fuzzy_matched_poi_id_rotation(db_session):
    """Closed override on comp-1 must carry over to fuzzy-matched comp-1-v2 so share_delta stays 0."""
    c1_lat, c1_lon = _lat_lon_north(120.0)
    c1_v2_lat, c1_v2_lon = _lat_lon_north(125.0)
    spatial = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
        ],
        pois_by_snapshot={
            "2026-11-18": [
                {
                    "poi_id": "comp-1",
                    "name": "Kopi Lama",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                }
            ],
            "2026-12-15": [
                {
                    "poi_id": "comp-1-v2",
                    "name": "Kopi Lama!",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_v2_lat,
                    "lon": c1_v2_lon,
                    "distance_m": 125.0,
                }
            ],
        },
    )

    user_closed = _create_user(db_session, email="rot_closed@solo.id")
    mon_closed = _create_monitor(
        db_session,
        user_closed,
        label="Override Rotasi",
        min_share_drop_pct=2.0,
        baseline_snapshot_id="2026-11-18",
    )
    db_session.add(
        PoiUserOverride(
            monitored_location_id=mon_closed.id,
            poi_id="comp-1",
            override_status="closed",
            note="Sudah tutup di T1",
        )
    )

    # Explicit override on curr_id ("verified") must win over propagated baseline "closed"
    user_reopened = _create_user(db_session, email="rot_reopen@solo.id")
    mon_reopened = _create_monitor(
        db_session,
        user_reopened,
        label="Override Buka Lagi",
        min_share_drop_pct=2.0,
        baseline_snapshot_id="2026-11-18",
    )
    db_session.add(
        PoiUserOverride(
            monitored_location_id=mon_reopened.id,
            poi_id="comp-1",
            override_status="closed",
        )
    )
    db_session.add(
        PoiUserOverride(
            monitored_location_id=mon_reopened.id,
            poi_id="comp-1-v2",
            override_status="verified",
        )
    )
    db_session.commit()

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, spatial, mailer)

    # mon_closed sees 0% share delta and 0 new competitors -> 0 alerts
    assert db_session.scalar(select(RadarAlert).where(RadarAlert.monitored_location_id == mon_closed.id)) is None
    # mon_reopened explicitly marked comp-1-v2 verified -> share drops from 100% -> 1 alert
    reopened_alert = db_session.scalar(
        select(RadarAlert).where(RadarAlert.monitored_location_id == mon_reopened.id)
    )
    assert reopened_alert is not None
    assert reopened_alert.share_delta_pct <= -2.0
    assert summary.alerts_created == 1
    assert summary.emails_sent == 1
    assert [m["to_email"] for m in mailer.sent] == ["rot_reopen@solo.id"]


def test_radar_worker_persists_propagated_override_across_three_snapshots(db_session):
    """Propagated override must persist in DB across T1 -> T2 so T2 -> T3 does not resurrect it."""
    c1_lat, c1_lon = _lat_lon_north(120.0)
    c1_v2_lat, c1_v2_lon = _lat_lon_north(125.0)
    c1_v3_lat, c1_v3_lon = _lat_lon_north(122.0)

    c2_lat, c2_lon = _lat_lon_east(180.0)
    c2_v2_lat, c2_v2_lon = _lat_lon_east(185.0)

    spatial = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
            {"snapshot_id": "2027-01-15", "snapshot_date": "2027-01-15"},
        ],
        pois_by_snapshot={
            "2026-11-18": [
                {
                    "poi_id": "comp-1",
                    "name": "Kopi Lama",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                },
                {
                    "poi_id": "comp-2",
                    "name": "Kopi Tetangga",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c2_lat,
                    "lon": c2_lon,
                    "distance_m": 180.0,
                },
            ],
            "2026-12-15": [
                {
                    "poi_id": "comp-1-v2",
                    "name": "Kopi Lama!",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_v2_lat,
                    "lon": c1_v2_lon,
                    "distance_m": 125.0,
                },
                {
                    "poi_id": "comp-2-v2",
                    "name": "Kopi Tetangga!",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c2_v2_lat,
                    "lon": c2_v2_lon,
                    "distance_m": 185.0,
                },
            ],
            "2027-01-15": [
                {
                    "poi_id": "comp-1-v3",
                    "name": "Kopi Lama Solo",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_v3_lat,
                    "lon": c1_v3_lon,
                    "distance_m": 122.0,
                },
                {
                    "poi_id": "comp-2-v2",
                    "name": "Kopi Tetangga!",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c2_v2_lat,
                    "lon": c2_v2_lon,
                    "distance_m": 185.0,
                },
            ],
        },
    )

    user = _create_user(db_session, email="chain3@solo.id")
    monitor = _create_monitor(
        db_session,
        user,
        label="Gerai Tiga Snapshot",
        min_share_drop_pct=2.0,
        baseline_snapshot_id="2026-11-18",
    )
    db_session.add_all(
        [
            PoiUserOverride(
                monitored_location_id=monitor.id,
                poi_id="comp-1",
                override_status="closed",
                note="Tutup permanen",
            ),
            PoiUserOverride(
                monitored_location_id=monitor.id,
                poi_id="comp-2",
                override_status="misclassified",
                note="Bukan kompetitor",
            ),
        ]
    )
    db_session.commit()

    mailer = _RecordingMailer()

    # Run T1 -> T2: 0 alerts, overrides must persist onto comp-1-v2 and comp-2-v2
    summary_t2 = run_radar_diff_cycle(db_session, spatial, mailer, to_snapshot_id="2026-12-15")
    assert summary_t2.alerts_created == 0
    assert summary_t2.emails_sent == 0

    ov_c1_v2 = db_session.scalar(
        select(PoiUserOverride).where(
            PoiUserOverride.monitored_location_id == monitor.id,
            PoiUserOverride.poi_id == "comp-1-v2",
        )
    )
    ov_c2_v2 = db_session.scalar(
        select(PoiUserOverride).where(
            PoiUserOverride.monitored_location_id == monitor.id,
            PoiUserOverride.poi_id == "comp-2-v2",
        )
    )
    assert ov_c1_v2 is not None
    assert ov_c1_v2.override_status == "closed"
    assert ov_c1_v2.note == "Auto-propagated from comp-1"
    assert ov_c2_v2 is not None
    assert ov_c2_v2.override_status == "misclassified"
    assert ov_c2_v2.note == "Auto-propagated from comp-2"

    # Run T2 -> T3: comp-2-v2 keeps its ID while comp-1-v2 chains to comp-1-v3 -> still 0% drop, 0 alerts
    summary_t3 = run_radar_diff_cycle(db_session, spatial, mailer, to_snapshot_id="2027-01-15")
    assert summary_t3.alerts_created == 0
    assert summary_t3.emails_sent == 0
    assert db_session.scalars(select(RadarAlert)).all() == []

    ov_c1_v3 = db_session.scalar(
        select(PoiUserOverride).where(
            PoiUserOverride.monitored_location_id == monitor.id,
            PoiUserOverride.poi_id == "comp-1-v3",
        )
    )
    assert ov_c1_v3 is not None
    assert ov_c1_v3.override_status == "closed"
    assert ov_c1_v3.note == "Auto-propagated from comp-1-v2"


def test_email_mailer_resend_smtp_and_dev_fallback(monkeypatch, caplog):
    mailer = EmailMailer()
    assert isinstance(mailer, Mailer)

    # 1. Dev fallback when neither RESEND_API_KEY nor SMTP_HOST is set
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    with caplog.at_level(logging.INFO):
        mailer.send_email("dev@solo.id", "Subjek Uji", "Isi pesan")
    assert any("dev@solo.id" in rec.message for rec in caplog.records)

    # 2. Resend success & error handling
    monkeypatch.setenv("RESEND_API_KEY", "re_test_123")
    captured_req = {}

    class _OkResp:
        status_code = 200

    def _fake_post(url, headers=None, json=None, timeout=None):
        captured_req.update(url=url, headers=headers, json=json, timeout=timeout)
        return _OkResp()

    monkeypatch.setattr("backend.services.mailer.httpx.post", _fake_post)
    mailer.send_email("resend@solo.id", "Subjek Resend", "Isi Resend")
    assert captured_req["url"] == "https://api.resend.com/emails"
    assert captured_req["json"]["to"] == ["resend@solo.id"]

    class _ErrResp:
        status_code = 502
        text = "bad gateway"

    monkeypatch.setattr("backend.services.mailer.httpx.post", lambda *a, **kw: _ErrResp())
    with pytest.raises(RuntimeError):
        mailer.send_email("resend@solo.id", "Subjek", "Isi")

    def _raise_httpx(*args, **kwargs):
        raise httpx.ConnectError("network error")

    monkeypatch.setattr("backend.services.mailer.httpx.post", _raise_httpx)
    with pytest.raises(RuntimeError):
        mailer.send_email("resend@solo.id", "Subjek", "Isi")

    # 3. SMTP success & error handling
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.setenv("SMTP_USER", "bot@solo.id")
    monkeypatch.setenv("SMTP_PASSWORD", "app-pass")
    monkeypatch.setenv("SMTP_STARTTLS", "true")

    smtp_calls = {"starttls": 0, "login": None, "sent": []}

    class _FakeSmtp:
        def __init__(self, host, port, timeout=10):
            smtp_calls["host"] = host
            smtp_calls["port"] = port

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def starttls(self):
            smtp_calls["starttls"] += 1

        def login(self, user, password):
            smtp_calls["login"] = (user, password)

        def send_message(self, msg):
            smtp_calls["sent"].append(msg)

    monkeypatch.setattr("backend.services.mailer.smtplib.SMTP", _FakeSmtp)
    mailer.send_email("smtp@solo.id", "Subjek SMTP", "Isi SMTP")
    assert smtp_calls["host"] == "smtp.example.com"
    assert smtp_calls["port"] == 587
    assert smtp_calls["starttls"] == 1
    assert smtp_calls["login"] == ("bot@solo.id", "app-pass")
    assert len(smtp_calls["sent"]) == 1
    assert smtp_calls["sent"][0]["To"] == "smtp@solo.id"

    def _raise_smtp(*args, **kwargs):
        raise smtplib.SMTPConnectError(421, "Service unavailable")

    monkeypatch.setattr("backend.services.mailer.smtplib.SMTP", _raise_smtp)
    with pytest.raises(RuntimeError):
        mailer.send_email("smtp@solo.id", "Subjek", "Isi")

    monkeypatch.setenv("SMTP_PORT", "invalid-port")
    with pytest.raises(RuntimeError):
        mailer.send_email("smtp@solo.id", "Subjek", "Isi")

    # Empty or whitespace SMTP_PORT falls back to 587 with STARTTLS
    smtp_empty_calls = {"port": None, "starttls": 0}

    class _FakeSmtpEmptyPort(_FakeSmtp):
        def __init__(self, host, port, timeout=10):
            super().__init__(host, port, timeout)
            smtp_empty_calls["port"] = port

        def starttls(self):
            smtp_empty_calls["starttls"] += 1

    monkeypatch.setattr("backend.services.mailer.smtplib.SMTP", _FakeSmtpEmptyPort)
    for empty_val in ("", "   "):
        smtp_empty_calls["port"] = None
        smtp_empty_calls["starttls"] = 0
        monkeypatch.setenv("SMTP_PORT", empty_val)
        mailer.send_email("smtp@solo.id", "Subjek Kosong", "Isi")
        assert smtp_empty_calls["port"] == 587
        assert smtp_empty_calls["starttls"] == 1

    # Port 465 uses SMTP_SSL without STARTTLS
    ssl_calls = {"host": None, "port": None, "starttls": 0, "login": None, "sent": []}

    class _FakeSmtpSsl:
        def __init__(self, host, port, timeout=10):
            ssl_calls["host"] = host
            ssl_calls["port"] = port

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def starttls(self):
            ssl_calls["starttls"] += 1

        def login(self, user, password):
            ssl_calls["login"] = (user, password)

        def send_message(self, msg):
            ssl_calls["sent"].append(msg)

    monkeypatch.setenv("SMTP_PORT", "465")
    monkeypatch.setattr("backend.services.mailer.smtplib.SMTP_SSL", _FakeSmtpSsl)
    mailer.send_email("ssl@solo.id", "Subjek SSL", "Isi SSL")
    assert ssl_calls["host"] == "smtp.example.com"
    assert ssl_calls["port"] == 465
    assert ssl_calls["starttls"] == 0
    assert ssl_calls["login"] == ("bot@solo.id", "app-pass")
    assert len(ssl_calls["sent"]) == 1
    assert ssl_calls["sent"][0]["To"] == "ssl@solo.id"


def test_radar_worker_cli_main_end_to_end_with_duckdb(tmp_path, monkeypatch):
    app_db = tmp_path / "cli_app.db"
    duckdb_path = tmp_path / "cli_snap.duckdb"
    shutil.copy2(main_module.DB_PATH, duckdb_path)

    con = duckdb.connect(str(duckdb_path))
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

        def _cells(share: float, count: int) -> pd.DataFrame:
            return pd.DataFrame(
                [
                    {
                        "h3_id": h3_id,
                        "category": "coffee_shop",
                        "suitability_score": 72.0,
                        "cannibalization_risk": 30.0,
                        "post_entry_market_share": share,
                        "net_feasibility": 69.0,
                        "target_count": count,
                        "comp_count_1km_lto": count,
                        "demand_pull_2km": 1100.0,
                        "non_target_pois": 10,
                        "kos_dorm_count": 2,
                        "viirs_ntl_2025": 20.0,
                    }
                ]
            )

        pois_1 = pd.DataFrame(
            [
                {
                    "poi_id": "cli-c1",
                    "h3_id": h3_id,
                    "name": "Kopi Awal",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.95,
                    "lat": lat + 0.0010,
                    "lon": lon + 0.0010,
                    "source": "overture",
                }
            ]
        )
        pois_2 = pd.DataFrame(
            [
                {
                    "poi_id": "cli-c1",
                    "h3_id": h3_id,
                    "name": "Kopi Awal",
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
                    "poi_id": "cli-c2",
                    "h3_id": h3_id,
                    "name": "Kopi Ekspansi CLI",
                    "basic_category": "coffee_shop",
                    "taxonomy_primary": "coffee_shop",
                    "category_tags": "coffee_shop",
                    "demand_group": "food_drink",
                    "confidence": 0.93,
                    "lat": lat + 0.0004,
                    "lon": lon + 0.0004,
                    "source": "osm_overpass",
                },
            ]
        )
        write_snapshot_history_tables(con, "2026-11-18", "2026-11-18", _cells(60.0, 1), pois_1)
        write_snapshot_history_tables(con, "2026-12-15", "2026-12-15", _cells(48.0, 2), pois_2)
    finally:
        con.close()

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{app_db}")
    monkeypatch.setenv("DUCKDB_PATH", str(duckdb_path))
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)

    from backend.db import create_engine_for_url, dispose_runtime_engines, init_db
    from sqlalchemy.orm import Session

    engine = create_engine_for_url(f"sqlite:///{app_db}")
    init_db(engine=engine)
    try:
        with Session(engine) as session:
            user = User(email="cli_owner@solo.id", full_name="Pemilik CLI", auth_provider="email")
            session.add(user)
            session.commit()
            session.refresh(user)
            session.add(
                MonitoredLocation(
                    user_id=user.id,
                    h3_id=h3_id,
                    category="coffee_shop",
                    label="Gerai CLI",
                    lat=lat,
                    lon=lon,
                    radius_m=1000,
                    baseline_snapshot_id="2026-11-18",
                )
            )
            session.commit()
    finally:
        engine.dispose()

    summary = radar_worker_main([])
    dispose_runtime_engines(f"sqlite:///{app_db}")

    assert summary.monitors_checked == 1
    assert summary.alerts_created == 1
    assert summary.emails_sent == 1
    assert summary.email_failures == 0

    # Verify default expire_on_commit=True Session isolation during Phase 2 partial failure
    verify_engine = create_engine_for_url(f"sqlite:///{app_db}")
    try:
        with Session(verify_engine) as verify_session:
            persisted = verify_session.scalars(select(RadarAlert)).all()
            assert len(persisted) == 1
            assert persisted[0].sent_email_at is not None
    finally:
        verify_engine.dispose()


def test_radar_digest_includes_closed_competitors_and_proyek_cta_link(
    db_session, monkeypatch
):
    monkeypatch.setenv("APP_BASE_URL", "https://lokapas.id/")
    c1_lat, c1_lon = _lat_lon_north(120.0)
    c2_lat, c2_lon = _lat_lon_east(210.0)
    c3_lat, c3_lon = _lat_lon_north(280.0)

    spatial = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
        ],
        pois_by_snapshot={
            "2026-11-18": [
                {
                    "poi_id": "comp-keep",
                    "name": "Kopi Lama",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                },
                {
                    "poi_id": "comp-closed",
                    "name": "Kopi Gugur",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c2_lat,
                    "lon": c2_lon,
                    "distance_m": 210.0,
                },
            ],
            "2026-12-15": [
                {
                    "poi_id": "comp-keep",
                    "name": "Kopi Lama",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c1_lat,
                    "lon": c1_lon,
                    "distance_m": 120.0,
                },
                {
                    "poi_id": "comp-new",
                    "name": "Kopi Tumbuh",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c3_lat,
                    "lon": c3_lon,
                    "distance_m": 280.0,
                },
            ],
        },
    )
    user = _create_user(db_session, email="digest_closed@solo.id", full_name="Sinta")
    _create_monitor(db_session, user, label="Gerai Manahan")

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, spatial, mailer)
    assert summary.alerts_created == 1
    assert summary.emails_sent == 1

    body = mailer.sent[0]["body_text"]
    assert "Kompetitor baru: Kopi Tumbuh (280 m)" in body
    assert "Tidak lagi terdeteksi: Kopi Gugur (210 m)" in body
    assert "https://lokapas.id/proyek" in body
    assert "/cek-lokasi" not in body


def test_radar_worker_handles_duplicate_alert_integrity_error_cleanly(
    db_session, mock_spatial_two_snapshots, monkeypatch
):
    user = _create_user(db_session, email="dup_alert@solo.id")
    monitor = _create_monitor(db_session, user, label="Gerai Duplikat")

    # Seed existing alert for (2026-11-18 -> 2026-12-15)
    existing_alert = RadarAlert(
        monitored_location_id=monitor.id,
        from_snapshot_id="2026-11-18",
        to_snapshot_id="2026-12-15",
        new_competitors_count=1,
        lost_competitors_count=0,
        share_delta_pct=-4.0,
        payload_json="{}",
    )
    db_session.add(existing_alert)
    db_session.commit()

    # Simulate concurrent pre-check miss so INSERT hits real UNIQUE constraint IntegrityError
    orig_scalar = db_session.scalar
    missed_once = {"done": False}

    def _miss_existing_alert_once(statement, *args, **kwargs):
        if not missed_once["done"] and "radar_alerts" in str(statement):
            missed_once["done"] = True
            return None
        return orig_scalar(statement, *args, **kwargs)

    monkeypatch.setattr(db_session, "scalar", _miss_existing_alert_once)

    mailer = _RecordingMailer()
    summary = run_radar_diff_cycle(db_session, mock_spatial_two_snapshots, mailer)
    assert missed_once["done"] is True
    assert summary.monitors_checked == 1
    assert summary.alerts_created == 0
    assert summary.emails_sent == 1

    all_alerts = db_session.scalars(
        select(RadarAlert).where(RadarAlert.monitored_location_id == monitor.id)
    ).all()
    assert len(all_alerts) == 1
    db_session.refresh(monitor)
    assert monitor.last_checked_snapshot_id == "2026-12-15"


def test_radar_worker_unknown_target_snapshot_raises_and_cli_exits_nonzero(
    db_session, mock_spatial_two_snapshots, tmp_path, monkeypatch
):
    with pytest.raises(ValueError, match="Unknown snapshot_id: 2099-01-01"):
        run_radar_diff_cycle(
            db_session,
            mock_spatial_two_snapshots,
            _RecordingMailer(),
            to_snapshot_id="2099-01-01",
        )

    duckdb_path = tmp_path / "cli_unknown.duckdb"
    app_db = tmp_path / "cli_unknown_app.db"
    shutil.copy2(main_module.DB_PATH, duckdb_path)
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{app_db}")

    with pytest.raises(SystemExit) as exit_exc:
        radar_worker_main(
            [
                "--to-snapshot-id",
                "2099-01-01",
                "--duckdb-path",
                str(duckdb_path),
            ]
        )
    assert exit_exc.value.code == 1


def test_radar_worker_last_checked_snapshot_id_is_monotonic_on_backfill(
    db_session, mock_spatial_two_snapshots
):
    c3_lat, c3_lon = _lat_lon_north(90.0)
    three_snaps = _MockSpatialService(
        snapshots=[
            {"snapshot_id": "2026-11-18", "snapshot_date": "2026-11-18"},
            {"snapshot_id": "2026-12-15", "snapshot_date": "2026-12-15"},
            {"snapshot_id": "2027-01-15", "snapshot_date": "2027-01-15"},
        ],
        pois_by_snapshot={
            **mock_spatial_two_snapshots._pois_by_snapshot,
            "2027-01-15": [
                *mock_spatial_two_snapshots._pois_by_snapshot["2026-12-15"],
                {
                    "poi_id": "comp-3",
                    "name": "Kopi Ketiga",
                    "role": "COMPETITOR",
                    "sub_category": "coffee_shop",
                    "lat": c3_lat,
                    "lon": c3_lon,
                    "distance_m": 90.0,
                },
            ],
        },
    )

    user = _create_user(db_session, email="monotonic@solo.id")
    monitor = _create_monitor(db_session, user, label="Gerai Monoton", baseline_snapshot_id="2026-11-18")
    mailer = _RecordingMailer()

    # First run targets latest (2027-01-15)
    run_radar_diff_cycle(db_session, three_snaps, mailer, to_snapshot_id="2027-01-15")
    db_session.refresh(monitor)
    assert monitor.last_checked_snapshot_id == "2027-01-15"

    # Backfill run for earlier snapshot (2026-12-15) creates historical alert but must NOT regress last_checked
    backfill_summary = run_radar_diff_cycle(
        db_session, three_snaps, mailer, to_snapshot_id="2026-12-15"
    )
    assert backfill_summary.alerts_created == 1
    db_session.refresh(monitor)
    assert monitor.last_checked_snapshot_id == "2027-01-15"

    # Re-running the same backfill (existing alert branch) also must NOT regress last_checked
    rerun_summary = run_radar_diff_cycle(
        db_session, three_snaps, mailer, to_snapshot_id="2026-12-15"
    )
    assert rerun_summary.alerts_created == 0
    db_session.refresh(monitor)
    assert monitor.last_checked_snapshot_id == "2027-01-15"
