"""Tests for LokaPas v2 full account authentication (email/password, magic link, Google OAuth)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import smtplib

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
import httpx
from sqlalchemy import select

from backend.auth import get_current_user, get_optional_user, hash_token
from backend.db import get_db
from backend.models import MagicLinkToken, User


def test_register_login_me_and_logout_flow(app_client):
    reg = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "raka@solo.id",
            "password": "password-aman-123",
            "full_name": "Raka",
        },
    )
    assert reg.status_code == 201
    assert "lokapas_refresh" in reg.cookies
    reg_body = reg.json()
    assert reg_body["token_type"] == "bearer"
    assert reg_body["user"]["email"] == "raka@solo.id"
    assert reg_body["user"]["full_name"] == "Raka"
    assert reg_body["user"]["auth_provider"] == "email"

    # Duplicate email returns 409
    dup = app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "RAKA@solo.id",
            "password": "password-aman-123",
            "full_name": "Raka Duplikat",
        },
    )
    assert dup.status_code == 409

    me = app_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {reg_body['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "raka@solo.id"

    # Wrong password returns 401
    bad = app_client.post(
        "/api/v1/auth/login",
        json={"email": "raka@solo.id", "password": "salah"},
    )
    assert bad.status_code == 401

    # Valid login succeeds and password is stored as Argon2id hash
    good = app_client.post(
        "/api/v1/auth/login",
        json={"email": "raka@solo.id", "password": "password-aman-123"},
    )
    assert good.status_code == 200
    assert "lokapas_refresh" in good.cookies

    db_gen = app_client.app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        user = db.scalar(select(User).where(User.email == "raka@solo.id"))
        assert user is not None
        assert user.password_hash is not None
        assert user.password_hash.startswith("$argon2id$")
    finally:
        db_gen.close()

    # Logout clears refresh cookie
    logout = app_client.post("/api/v1/auth/logout")
    assert logout.status_code == 200
    assert app_client.post("/api/v1/auth/refresh").status_code == 401


def test_magic_link_issue_and_consume_once(app_client, monkeypatch):
    captured = {}
    monkeypatch.setattr(
        "backend.routers.auth.send_magic_link_email",
        lambda email, token: captured.update(email=email, token=token),
    )

    req = app_client.post("/api/v1/auth/magic-link", json={"email": "sari@solo.id"})
    assert req.status_code == 202
    assert captured["email"] == "sari@solo.id"
    raw_token = captured["token"]

    # Stored token must be SHA-256 hashed, never plaintext
    db_gen = app_client.app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        stored = db.scalar(select(MagicLinkToken).where(MagicLinkToken.email == "sari@solo.id"))
        assert stored is not None
        assert stored.token_hash == hash_token(raw_token)
        assert stored.token_hash != raw_token
    finally:
        db_gen.close()

    verify = app_client.post("/api/v1/auth/magic-link/verify", json={"token": raw_token})
    assert verify.status_code == 200
    assert "lokapas_refresh" in verify.cookies
    assert verify.json()["user"]["email"] == "sari@solo.id"

    # Reusing the same magic-link token must fail
    reuse = app_client.post("/api/v1/auth/magic-link/verify", json={"token": raw_token})
    assert reuse.status_code == 400


def test_magic_link_rejects_expired_token(app_client, monkeypatch):
    captured = {}
    monkeypatch.setattr(
        "backend.routers.auth.send_magic_link_email",
        lambda email, token: captured.update(token=token),
    )
    assert app_client.post("/api/v1/auth/magic-link", json={"email": "lama@solo.id"}).status_code == 202

    db_gen = app_client.app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        stored = db.scalar(select(MagicLinkToken).where(MagicLinkToken.email == "lama@solo.id"))
        stored.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    finally:
        db_gen.close()

    expired = app_client.post("/api/v1/auth/magic-link/verify", json={"token": captured["token"]})
    assert expired.status_code == 400


def test_google_oauth_login_and_refresh_flow(app_client, monkeypatch):
    monkeypatch.setattr(
        "backend.routers.auth.verify_google_id_token",
        lambda id_token: {
            "sub": "google-sub-12345",
            "email": "budi@solo.id",
            "name": "Budi Santoso",
            "email_verified": "true",
        },
    )

    resp = app_client.post("/api/v1/auth/google", json={"id_token": "fake-google-id-token"})
    assert resp.status_code == 200
    assert "lokapas_refresh" in resp.cookies
    data = resp.json()
    assert data["user"]["email"] == "budi@solo.id"
    assert data["user"]["full_name"] == "Budi Santoso"
    assert data["user"]["auth_provider"] == "google"

    # Refresh issues a fresh access token using HttpOnly cookie
    refreshed = app_client.post("/api/v1/auth/refresh")
    assert refreshed.status_code == 200
    assert refreshed.json()["user"]["email"] == "budi@solo.id"

    # Invalid Google token propagates 401
    def _reject(_id_token: str):
        raise HTTPException(status_code=401, detail="Token Google tidak valid.")

    monkeypatch.setattr("backend.routers.auth.verify_google_id_token", _reject)
    bad = app_client.post("/api/v1/auth/google", json={"id_token": "invalid-google-token"})
    assert bad.status_code == 401


def test_auth_dependencies_required_and_optional(app_client):
    # Unauthenticated /me returns 401
    assert app_client.get("/api/v1/auth/me").status_code == 401
    assert app_client.get("/api/v1/auth/me", headers={"Authorization": "Bearer invalid.jwt.token"}).status_code == 401

    reg = app_client.post(
        "/api/v1/auth/register",
        json={"email": "opt@solo.id", "password": "password-aman-123", "full_name": "Opt"},
    )
    token = reg.json()["access_token"]

    # Verify get_optional_user returns None without token, User with valid token, and None with invalid token
    probe_app = FastAPI()
    probe_app.dependency_overrides[get_db] = app_client.app.dependency_overrides[get_db]

    @probe_app.get("/optional")
    def _optional_probe(user: User | None = Depends(get_optional_user)):
        return {"email": user.email if user else None}

    @probe_app.get("/required")
    def _required_probe(user: User = Depends(get_current_user)):
        return {"email": user.email}

    probe_client = TestClient(probe_app)
    assert probe_client.get("/optional").json() == {"email": None}
    assert probe_client.get("/optional", headers={"Authorization": "Bearer bad-token"}).json() == {"email": None}
    assert probe_client.get("/optional", headers={"Authorization": f"Bearer {token}"}).json() == {"email": "opt@solo.id"}
    assert probe_client.get("/required").status_code == 401
    assert probe_client.get("/required", headers={"Authorization": f"Bearer {token}"}).json() == {"email": "opt@solo.id"}


def test_refresh_cookie_security_flags_and_ephemeral_jwt_fallback(app_client, monkeypatch):
    monkeypatch.delenv("JWT_SECRET", raising=False)
    reg = app_client.post(
        "/api/v1/auth/register",
        json={"email": "ephem@solo.id", "password": "password-aman-123", "full_name": "Ephem"},
    )
    assert reg.status_code == 201
    set_cookie = reg.headers.get("set-cookie", "").lower()
    assert "lokapas_refresh=" in set_cookie
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie

    me = app_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {reg.json()['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "ephem@solo.id"


def test_google_oauth_requires_configured_client_id_and_matching_aud(app_client, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    unconfigured = app_client.post("/api/v1/auth/google", json={"id_token": "some-google-token"})
    assert unconfigured.status_code == 503

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "lokapas-client-id.apps.googleusercontent.com")

    class _FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    monkeypatch.setattr(
        "backend.routers.auth.httpx.get",
        lambda *args, **kwargs: _FakeResp(
            200,
            {
                "sub": "google-sub-999",
                "email": "aud@solo.id",
                "email_verified": "true",
                "aud": "other-third-party-client-id",
            },
        ),
    )
    wrong_aud = app_client.post("/api/v1/auth/google", json={"id_token": "some-google-token"})
    assert wrong_aud.status_code == 401

    monkeypatch.setattr(
        "backend.routers.auth.httpx.get",
        lambda *args, **kwargs: _FakeResp(
            200,
            {
                "sub": "google-sub-999",
                "email": "aud@solo.id",
                "name": "Aud Verified",
                "email_verified": "true",
                "aud": "lokapas-client-id.apps.googleusercontent.com",
            },
        ),
    )
    ok = app_client.post("/api/v1/auth/google", json={"id_token": "some-google-token"})
    assert ok.status_code == 200
    assert ok.json()["user"]["email"] == "aud@solo.id"


def test_magic_link_email_transport_errors_return_502_503_and_rollback(app_client, monkeypatch):
    # 1. Resend HTTP transport failure -> 503 and no orphaned token in DB
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.delenv("SMTP_HOST", raising=False)

    def _raise_httpx(*args, **kwargs):
        raise httpx.ConnectError("network down")

    monkeypatch.setattr("backend.routers.auth.httpx.post", _raise_httpx)
    resend_err = app_client.post("/api/v1/auth/magic-link", json={"email": "resend-fail@solo.id"})
    assert resend_err.status_code == 503

    # 2. Invalid SMTP_PORT -> 503
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_PORT", "not-a-port")
    port_err = app_client.post("/api/v1/auth/magic-link", json={"email": "smtp-port-fail@solo.id"})
    assert port_err.status_code == 503

    # 3. SMTPException -> 502
    monkeypatch.setenv("SMTP_PORT", "587")

    def _raise_smtp(*args, **kwargs):
        raise smtplib.SMTPConnectError(421, "Service not available")

    monkeypatch.setattr("backend.routers.auth.smtplib.SMTP", _raise_smtp)
    smtp_err = app_client.post("/api/v1/auth/magic-link", json={"email": "smtp-fail@solo.id"})
    assert smtp_err.status_code == 502

    # Verify failed deliveries did not leave orphaned MagicLinkToken rows
    db_gen = app_client.app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        for addr in ("resend-fail@solo.id", "smtp-port-fail@solo.id", "smtp-fail@solo.id"):
            assert db.scalar(select(MagicLinkToken).where(MagicLinkToken.email == addr)) is None
    finally:
        db_gen.close()
