"""Shared pytest fixtures for isolated FastAPI and App DB tests."""

from __future__ import annotations

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from backend import db as app_db
from backend.db import create_engine_for_url, get_db, init_db
from backend.main import app


@pytest.fixture()
def app_client(tmp_path, monkeypatch) -> Generator[TestClient, None, None]:
    """Yield a FastAPI TestClient backed by an isolated temporary SQLite App DB."""
    db_file = tmp_path / "test_app_state.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET", "test-only-ephemeral-secret-32-bytes-minimum")

    test_engine = create_engine_for_url(db_url)
    init_db(engine=test_engine)
    TestingSessionLocal = sessionmaker(
        bind=test_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )

    def _override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.pop(get_db, None)
        cached_factory = app_db._RUNTIME_SESSION_CACHE.pop(db_url, None)
        if cached_factory is not None:
            cached_factory.kw["bind"].dispose()
        test_engine.dispose()
