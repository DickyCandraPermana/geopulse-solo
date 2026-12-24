"""Security hardening tests for auth rate limiting, JWT secret guard, token revocation, and lifespan init guard."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.auth import REFRESH_COOKIE_NAME, get_jwt_secret
from backend.main import app
from backend.rate_limit import SlidingWindowRateLimiter


def test_login_rate_limit_returns_429_with_retry_after(app_client: TestClient):
    payload = {"email": "bruteforce@solo.id", "password": "wrong-password"}
    headers = {"X-Forwarded-For": "203.0.113.10"}

    for attempt in range(10):
        resp = app_client.post("/api/v1/auth/login", json=payload, headers=headers)
        assert resp.status_code == 401, f"Attempt {attempt + 1} should fail auth before rate limit"

    blocked = app_client.post("/api/v1/auth/login", json=payload, headers=headers)
    assert blocked.status_code == 429
    retry_after = blocked.headers.get("Retry-After")
    assert retry_after is not None
    assert int(retry_after) >= 1


def test_magic_link_rate_limit_returns_429(app_client: TestClient, monkeypatch):
    monkeypatch.setattr(
        "backend.routers.auth.send_magic_link_email",
        lambda email, token: None,
    )
    payload = {"email": "spammer@solo.id"}
    headers = {"X-Forwarded-For": "203.0.113.20"}

    for attempt in range(3):
        resp = app_client.post("/api/v1/auth/magic-link", json=payload, headers=headers)
        assert resp.status_code == 202, f"Attempt {attempt + 1} should succeed before rate limit"

    blocked = app_client.post("/api/v1/auth/magic-link", json=payload, headers=headers)
    assert blocked.status_code == 429
    retry_after = blocked.headers.get("Retry-After")
    assert retry_after is not None
    assert int(retry_after) >= 1


def test_register_rate_limit_and_env_toggle(app_client: TestClient, monkeypatch):
    headers = {"X-Forwarded-For": "203.0.113.30"}

    for idx in range(5):
        resp = app_client.post(
            "/api/v1/auth/register",
            json={
                "email": f"reg-{idx}@solo.id",
                "password": "password-aman-123",
                "full_name": f"User {idx}",
            },
            headers=headers,
        )
        assert resp.status_code == 201

    blocked = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "reg-5@solo.id",
            "password": "password-aman-123",
            "full_name": "User 5",
        },
        headers=headers,
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) >= 1

    # Respect RATE_LIMIT_ENABLED=false
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    bypassed = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "reg-bypass@solo.id",
            "password": "password-aman-123",
            "full_name": "User Bypass",
        },
        headers=headers,
    )
    assert bypassed.status_code == 201


def test_refresh_token_revoked_after_logout(app_client: TestClient):
    reg = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "revoke@solo.id",
            "password": "password-aman-123",
            "full_name": "Revoke User",
        },
    )
    assert reg.status_code == 201
    old_refresh = reg.cookies.get(REFRESH_COOKIE_NAME)
    assert old_refresh

    # Sanity check: refresh works before logout
    before_logout = app_client.post("/api/v1/auth/refresh")
    assert before_logout.status_code == 200

    # Logout increments token_version and clears cookie
    logout = app_client.post("/api/v1/auth/logout")
    assert logout.status_code == 200

    # Replaying the pre-logout refresh cookie must return 401
    replay_client = TestClient(app, cookies={REFRESH_COOKIE_NAME: old_refresh})
    replay = replay_client.post("/api/v1/auth/refresh")
    assert replay.status_code == 401


def test_jwt_secret_fails_fast_in_production_when_missing(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.delenv("REQUIRE_JWT_SECRET", raising=False)
    monkeypatch.setenv("JWT_SECRET", "")
    with pytest.raises(RuntimeError):
        get_jwt_secret()

    # Too short (< 32 chars) must also fail fast in production
    monkeypatch.setenv("JWT_SECRET", "short-secret-value")
    with pytest.raises(RuntimeError):
        get_jwt_secret()

    # REQUIRE_JWT_SECRET=true must enforce same rule outside ENV=production
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("REQUIRE_JWT_SECRET", "true")
    monkeypatch.setenv("JWT_SECRET", "x" * 31)
    with pytest.raises(RuntimeError):
        get_jwt_secret()

    # Valid >= 32-char secret passes
    valid_secret = "a" * 32
    monkeypatch.setenv("JWT_SECRET", valid_secret)
    assert get_jwt_secret() == valid_secret


def test_rate_limiter_evicts_oldest_keys_when_bounded():
    limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=60, max_keys=3)
    for idx in range(5):
        allowed, retry_after = limiter.check(f"key-{idx}")
        assert allowed is True
        assert retry_after == 0

    assert len(limiter._buckets) <= 3
    assert "key-0" not in limiter._buckets
    assert "key-1" not in limiter._buckets
    assert "key-4" in limiter._buckets


def test_auto_create_tables_false_skips_init_db(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr("backend.main.init_db", lambda *args, **kwargs: calls.append("called"))
    monkeypatch.setenv("AUTO_CREATE_TABLES", "false")

    with TestClient(app):
        pass

    assert calls == []

    monkeypatch.setenv("AUTO_CREATE_TABLES", "true")
    with TestClient(app):
        pass

    assert calls == ["called"]
