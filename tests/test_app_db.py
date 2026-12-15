"""Tests for the transactional App DB layer, ORM models, and SQLite fallback."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from backend.db import Base, create_engine_for_url, dispose_runtime_engines, get_db, init_db, resolve_engine
import backend.models  # noqa: F401
from backend.models import (
    MagicLinkToken,
    MonitoredLocation,
    ProjectLocation,
    SurveyProject,
    User,
)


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


def test_sqlite_enables_wal_and_foreign_keys(tmp_path):
    db_file = tmp_path / "wal.db"
    engine = create_engine_for_url(f"sqlite:///{db_file}")
    with engine.connect() as conn:
        journal_mode = conn.execute(text("PRAGMA journal_mode;")).scalar()
        foreign_keys = conn.execute(text("PRAGMA foreign_keys;")).scalar()
        busy_timeout = conn.execute(text("PRAGMA busy_timeout;")).scalar()
    assert str(journal_mode).lower() == "wal"
    assert foreign_keys == 1
    assert busy_timeout == 5000
    engine.dispose()


def test_resolve_engine_and_dispose_runtime_engines(tmp_path, monkeypatch):
    db_file = tmp_path / "runtime.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    runtime_engine = init_db()
    assert runtime_engine is resolve_engine()
    assert "users" in set(inspect(runtime_engine).get_table_names())

    dispose_runtime_engines(db_url)
    recreated = resolve_engine()
    assert recreated is not runtime_engine
    dispose_runtime_engines(db_url)


def test_init_db_and_get_db_roundtrip(tmp_path, monkeypatch):
    db_file = tmp_path / "roundtrip.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    engine = create_engine_for_url(f"sqlite:///{db_file}")
    init_db(engine=engine)

    # Check tables exist via init_db
    tables = set(inspect(engine).get_table_names())
    assert "users" in tables

    # Check get_db generator yields a working session and closes cleanly
    gen = get_db()
    db = next(gen)
    try:
        result = db.execute(text("SELECT 1")).scalar()
        assert result == 1
    finally:
        with pytest.raises(StopIteration):
            next(gen)


def test_models_relationships_defaults_and_constraints(tmp_path):
    db_file = tmp_path / "models.db"
    engine = create_engine_for_url(f"sqlite:///{db_file}")
    init_db(engine=engine)

    from sqlalchemy.orm import sessionmaker

    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    with Session() as session:
        user = User(
            email="owner@lokapas.id",
            full_name="Owner Satu",
            auth_provider="email",
        )
        session.add(user)
        session.flush()

        assert user.id is not None
        assert user.notification_email_enabled is True
        assert user.created_at is not None

        token = MagicLinkToken(
            user_id=user.id,
            email=user.email,
            token_hash="hash-abc-123",
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        )
        session.add(token)

        project = SurveyProject(
            user_id=user.id,
            name="Ekspansi Solo",
            category="coffee_shop",
        )
        session.add(project)
        session.flush()
        assert project.notes == ""

        loc = ProjectLocation(
            project_id=project.id,
            h3_id="886529a949fffff",
            label="Jl. Slamet Riyadi 10",
            lat=-7.571,
            lon=110.821,
            asking_rent_idr_year=85_000_000,
            area_sqm=120.5,
        )
        session.add(loc)
        session.flush()
        assert loc.status == "incaran"
        assert loc.field_notes == ""

        mon = MonitoredLocation(
            user_id=user.id,
            project_location_id=loc.id,
            h3_id=loc.h3_id,
            category="coffee_shop",
            label=loc.label,
            lat=loc.lat,
            lon=loc.lon,
        )
        session.add(mon)
        session.commit()

        assert mon.radius_m == 1000
        assert mon.alert_enabled is True
        assert mon.is_active is True
        assert mon.min_share_drop_pct == 2.0

        # Unique constraint on MonitoredLocation.project_location_id
        dup_mon = MonitoredLocation(
            user_id=user.id,
            project_location_id=loc.id,
            h3_id=loc.h3_id,
            category="coffee_shop",
            label="Dup",
            lat=loc.lat,
            lon=loc.lon,
        )
        session.add(dup_mon)
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()

        # Deleting project cascades to project_location and sets monitored.project_location_id to NULL
        session.delete(project)
        session.commit()

        remaining_mon = session.get(MonitoredLocation, mon.id)
        assert remaining_mon is not None
        assert remaining_mon.project_location_id is None


def test_alembic_upgrade_matches_orm_metadata(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config

    alembic_db = tmp_path / "alembic.db"
    orm_db = tmp_path / "orm.db"

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{alembic_db}")
    cfg = Config("alembic.ini")
    command.upgrade(cfg, "head")

    alembic_engine = create_engine_for_url(f"sqlite:///{alembic_db}")
    orm_engine = create_engine_for_url(f"sqlite:///{orm_db}")
    Base.metadata.create_all(bind=orm_engine)

    alembic_insp = inspect(alembic_engine)
    orm_insp = inspect(orm_engine)

    expected_tables = set(orm_insp.get_table_names())
    actual_tables = set(alembic_insp.get_table_names()) - {"alembic_version"}
    assert actual_tables == expected_tables

    for table in expected_tables:
        alembic_cols = {c["name"] for c in alembic_insp.get_columns(table)}
        orm_cols = {c["name"] for c in orm_insp.get_columns(table)}
        assert alembic_cols == orm_cols, f"Column mismatch on {table}"

    command.downgrade(cfg, "base")
    assert set(inspect(alembic_engine).get_table_names()) - {"alembic_version"} == set()

