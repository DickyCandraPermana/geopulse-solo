"""Shared pytest fixtures for isolated FastAPI and App DB tests."""

from __future__ import annotations

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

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


@pytest.fixture()
def db_session(app_client: TestClient) -> Generator[Session, None, None]:
    """Yield a SQLAlchemy Session bound to the same isolated temp SQLite DB as app_client."""
    db_gen = app_client.app.dependency_overrides[get_db]()
    session = next(db_gen)
    try:
        yield session
    finally:
        db_gen.close()


@pytest.fixture()
def auth_client_pair(app_client: TestClient) -> tuple[TestClient, TestClient]:
    """Yield two authenticated TestClients for distinct users sharing the same temp SQLite DB."""
    reg_a = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "user_a@solo.id",
            "password": "password-aman-123",
            "full_name": "Pengguna A",
        },
    )
    assert reg_a.status_code == 201

    reg_b = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "user_b@solo.id",
            "password": "password-aman-123",
            "full_name": "Pengguna B",
        },
    )
    assert reg_b.status_code == 201

    token_a = reg_a.json()["access_token"]
    token_b = reg_b.json()["access_token"]

    client_a = TestClient(app, headers={"Authorization": f"Bearer {token_a}"})
    client_b = TestClient(app, headers={"Authorization": f"Bearer {token_b}"})
    return client_a, client_b
