"""Authentication routes: email/password, magic link, Google OAuth, refresh & logout."""

from __future__ import annotations

import logging
import os
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.auth import (
    ACCESS_TOKEN_EXPIRE_SECONDS,
    REFRESH_COOKIE_NAME,
    clear_refresh_cookie,
    create_access_token,
    create_refresh_token,
    decode_token,
    generate_magic_link_token,
    get_current_user,
    hash_password,
    hash_token,
    set_refresh_cookie,
    verify_password,
)
from backend.db import get_db
from backend.models import MagicLinkToken, User
from backend.rate_limit import SlidingWindowRateLimiter
from backend.schemas import (
    AuthTokenResponse,
    GoogleAuthRequest,
    LoginRequest,
    LogoutResponse,
    MagicLinkRequest,
    MagicLinkRequestResponse,
    MagicLinkVerifyRequest,
    RegisterRequest,
    UserResponse,
)

logger = logging.getLogger(__name__)

MAGIC_LINK_EXPIRE_MINUTES = 15

login_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=300)
register_rate_limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=900)
magic_link_rate_limiter = SlidingWindowRateLimiter(max_requests=3, window_seconds=900)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def reset_rate_limiters() -> None:
    """Reset in-memory auth rate limiters (used by test fixtures)."""
    login_rate_limiter.reset()
    register_rate_limiter.reset()
    magic_link_rate_limiter.reset()


def _rate_limit_enabled() -> bool:
    return os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower() in {"1", "true", "yes"}


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    candidate = forwarded.split(",", 1)[0].strip() if forwarded else ""
    if not candidate and request.client and request.client.host:
        candidate = str(request.client.host).strip()
    if not candidate:
        return "unknown"
    return "".join(ch for ch in candidate[:64] if ch.isalnum() or ch in ".:-") or "unknown"


def _enforce_rate_limit(limiter: SlidingWindowRateLimiter, key: str, detail: str) -> None:
    if not _rate_limit_enabled():
        return
    allowed, retry_after = limiter.check(key)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=detail,
            headers={"Retry-After": str(retry_after)},
        )


def _issue_session_response(response: Response, user: User) -> AuthTokenResponse:
    access_token = create_access_token(user)
    refresh_token = create_refresh_token(user)
    set_refresh_cookie(response, refresh_token)
    return AuthTokenResponse(
        access_token=access_token,
        expires_in=ACCESS_TOKEN_EXPIRE_SECONDS,
        user=UserResponse.model_validate(user),
    )


def send_magic_link_email(email: str, token: str) -> None:
    """Send a single-use magic-link login URL via configured email provider or log in dev."""
    base_url = os.getenv("APP_BASE_URL", "http://localhost:5173").rstrip("/")
    magic_url = f"{base_url}/auth/magic-link?{urlencode({'token': token})}"
    subject = "Tautan Masuk LokaPas Surakarta"
    body = (
        "Halo,\n\n"
        "Klik tautan berikut untuk masuk ke akun LokaPas Anda (berlaku 15 menit):\n"
        f"{magic_url}\n\n"
        "Jika Anda tidak meminta tautan ini, abaikan email ini."
    )

    resend_api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("EMAIL_FROM", "LokaPas <noreply@lokapas.thearinazs.my.id>").strip()
    if resend_api_key:
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_api_key}"},
                json={
                    "from": from_email,
                    "to": [email],
                    "subject": subject,
                    "text": body,
                },
                timeout=5.0,
            )
        except httpx.HTTPError as exc:
            logger.error("Transport error sending magic-link email via Resend: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Layanan email tautan masuk tidak dapat dijangkau.",
            ) from exc
        if resp.status_code >= 400:
            logger.error("Failed to send magic-link email via Resend (status=%s)", resp.status_code)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Gagal mengirim email tautan masuk.",
            )
        return

    smtp_host = os.getenv("SMTP_HOST", "").strip()
    if smtp_host:
        raw_port = os.getenv("SMTP_PORT", "587").strip()
        try:
            smtp_port = int(raw_port)
        except ValueError as exc:
            logger.error("Invalid SMTP_PORT configuration: %r", raw_port)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Konfigurasi layanan email tidak valid.",
            ) from exc

        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_password = os.getenv("SMTP_PASSWORD", "").strip()
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = from_email
        msg["To"] = email
        msg.set_content(body)
        try:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as client:
                if os.getenv("SMTP_STARTTLS", "true").strip().lower() in {"1", "true", "yes"}:
                    client.starttls()
                if smtp_user and smtp_password:
                    client.login(smtp_user, smtp_password)
                client.send_message(msg)
        except (smtplib.SMTPException, OSError) as exc:
            logger.error("Transport error sending magic-link email via SMTP: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Gagal mengirim email tautan masuk.",
            ) from exc
        return

    logger.info("Magic link generated for %s (no email provider configured; skipping delivery).", email)


def verify_google_id_token(id_token: str) -> dict[str, Any]:
    """Verify a Google OAuth ID token against Google's tokeninfo endpoint."""
    expected_aud = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not expected_aud:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth belum dikonfigurasi pada server.",
        )

    try:
        resp = httpx.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"id_token": id_token},
            timeout=5.0,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Layanan verifikasi Google tidak dapat dijangkau.",
        ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token Google tidak valid.",
        )

    try:
        claims = resp.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Respons layanan verifikasi Google tidak valid.",
        ) from exc

    if not isinstance(claims, dict):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Respons layanan verifikasi Google tidak valid.",
        )

    email_verified = str(claims.get("email_verified", "")).lower() == "true"
    if not claims.get("sub") or not claims.get("email") or not email_verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Klaim akun Google tidak lengkap atau email belum terverifikasi.",
        )

    if claims.get("aud") != expected_aud:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Audience token Google tidak sesuai.",
        )

    return claims


@router.post("/register", response_model=AuthTokenResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Register a new email + Argon2id password account."""
    _enforce_rate_limit(
        register_rate_limiter,
        f"register:{_client_ip(request)}",
        "Terlalu banyak percobaan pendaftaran. Coba lagi nanti.",
    )
    existing = db.scalar(select(User).where(User.email == payload.email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email sudah terdaftar. Silakan masuk.",
        )

    user = User(
        email=payload.email,
        full_name=payload.full_name.strip(),
        auth_provider="email",
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email sudah terdaftar. Silakan masuk.",
        ) from exc
    db.refresh(user)
    return _issue_session_response(response, user)


@router.post("/login", response_model=AuthTokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Authenticate an existing email/password account."""
    ip = _client_ip(request)
    email = payload.email.strip().lower()
    _enforce_rate_limit(
        login_rate_limiter,
        f"login:{ip}:{email}",
        "Terlalu banyak percobaan masuk. Coba lagi nanti.",
    )
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email atau kata sandi salah.",
        )
    return _issue_session_response(response, user)


@router.post("/magic-link", response_model=MagicLinkRequestResponse, status_code=status.HTTP_202_ACCEPTED)
def request_magic_link(
    payload: MagicLinkRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> MagicLinkRequestResponse:
    """Issue a single-use SHA-256 hashed magic-link login token."""
    ip = _client_ip(request)
    email = payload.email.strip().lower()
    _enforce_rate_limit(
        magic_link_rate_limiter,
        f"magic-ip:{ip}",
        "Terlalu banyak permintaan tautan masuk. Coba lagi nanti.",
    )
    _enforce_rate_limit(
        magic_link_rate_limiter,
        f"magic-email:{email}",
        "Terlalu banyak permintaan tautan masuk untuk email ini. Coba lagi nanti.",
    )
    user = db.scalar(select(User).where(User.email == payload.email))
    raw_token = generate_magic_link_token()
    record = MagicLinkToken(
        user_id=user.id if user is not None else None,
        email=payload.email,
        token_hash=hash_token(raw_token),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=MAGIC_LINK_EXPIRE_MINUTES),
    )
    db.add(record)
    db.commit()
    record_id = record.id
    try:
        send_magic_link_email(payload.email, raw_token)
    except Exception:
        try:
            db.execute(delete(MagicLinkToken).where(MagicLinkToken.id == record_id))
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("Failed to clean up magic-link token %s after email error", record_id)
        raise
    return MagicLinkRequestResponse(
        status="sent",
        message="Tautan masuk telah dikirim ke email Anda.",
    )


@router.post("/magic-link/verify", response_model=AuthTokenResponse)
def verify_magic_link(
    payload: MagicLinkVerifyRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Verify and consume a single-use magic-link token."""
    now = datetime.now(timezone.utc)
    token_hash = hash_token(payload.token)
    record = db.scalar(select(MagicLinkToken).where(MagicLinkToken.token_hash == token_hash))
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tautan masuk tidak valid.",
        )

    if record.consumed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tautan masuk sudah digunakan.",
        )

    expires_at = record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tautan masuk telah kedaluwarsa.",
        )

    record_id = record.id
    record_email = record.email
    record_user_id = record.user_id

    consumed = db.execute(
        update(MagicLinkToken)
        .where(MagicLinkToken.id == record_id, MagicLinkToken.consumed_at.is_(None))
        .values(consumed_at=now)
    )
    if consumed.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tautan masuk sudah digunakan.",
        )

    user = db.get(User, record_user_id) if record_user_id else None
    if user is None:
        user = db.scalar(select(User).where(User.email == record_email))
    try:
        if user is None:
            user = User(
                email=record_email,
                full_name="",
                auth_provider="email",
            )
            db.add(user)
            db.flush()

        if record_user_id is None:
            db.execute(
                update(MagicLinkToken)
                .where(MagicLinkToken.id == record_id)
                .values(user_id=user.id)
            )

        db.commit()
    except IntegrityError:
        db.rollback()
        user = db.scalar(select(User).where(User.email == record_email))
        if user is None:
            raise
        consumed_retry = db.execute(
            update(MagicLinkToken)
            .where(MagicLinkToken.id == record_id, MagicLinkToken.consumed_at.is_(None))
            .values(consumed_at=now, user_id=record_user_id or user.id)
        )
        if consumed_retry.rowcount != 1:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tautan masuk sudah digunakan.",
            )
        db.commit()

    db.refresh(user)
    return _issue_session_response(response, user)


@router.post("/google", response_model=AuthTokenResponse)
def google_oauth(
    payload: GoogleAuthRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Authenticate or register a user via verified Google OAuth ID token."""
    claims = verify_google_id_token(payload.id_token)
    google_sub = str(claims["sub"])
    email = str(claims["email"]).strip().lower()
    full_name = str(claims.get("name") or "").strip()

    user = db.scalar(select(User).where(User.google_sub == google_sub))
    if user is None:
        user = db.scalar(select(User).where(User.email == email))
        if user is not None:
            user.google_sub = google_sub
            if not user.full_name and full_name:
                user.full_name = full_name
        else:
            user = User(
                email=email,
                full_name=full_name,
                auth_provider="google",
                google_sub=google_sub,
            )
            db.add(user)
    elif not user.full_name and full_name:
        user.full_name = full_name

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        user = db.scalar(select(User).where(User.google_sub == google_sub))
        if user is None:
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                raise
            if user.google_sub is not None and user.google_sub != google_sub:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Email ini sudah tertaut dengan akun Google lain.",
                ) from exc
            user.google_sub = google_sub
            if not user.full_name and full_name:
                user.full_name = full_name
            db.commit()
        elif not user.full_name and full_name:
            user.full_name = full_name
            db.commit()

    db.refresh(user)
    return _issue_session_response(response, user)


@router.post("/refresh", response_model=AuthTokenResponse)
def refresh_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Issue a new short-lived access token using the HttpOnly refresh cookie."""
    refresh_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if not refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token tidak ditemukan.",
        )

    payload = decode_token(refresh_token, expected_type="refresh")
    user = db.get(User, str(payload["sub"]))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Akun tidak ditemukan.",
        )
    try:
        token_version = int(payload.get("tv", 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi tidak valid atau telah kedaluwarsa.",
        ) from exc
    if token_version != int(user.token_version):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi telah diakhiri. Silakan masuk kembali.",
        )
    return _issue_session_response(response, user)


@router.post("/logout", response_model=LogoutResponse)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> LogoutResponse:
    """Revoke active refresh token version when present and clear the HttpOnly cookie."""
    refresh_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if refresh_token:
        try:
            payload = decode_token(refresh_token, expected_type="refresh")
            user = db.get(User, str(payload["sub"]))
            if user is not None:
                token_tv = payload.get("tv")
                if token_tv is not None and int(token_tv) == int(user.token_version):
                    user.token_version = int(user.token_version) + 1
                    db.commit()
        except (HTTPException, TypeError, ValueError):
            db.rollback()
    clear_refresh_cookie(response)
    return LogoutResponse(status="ok")


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Return the authenticated user's profile."""
    return UserResponse.model_validate(current_user)
