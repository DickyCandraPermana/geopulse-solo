"""Authentication utilities: Argon2id passwords, SHA-256 magic tokens, JWT & cookies."""

from __future__ import annotations

import hashlib
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Depends, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from backend.db import get_db
from backend.models import User

logger = logging.getLogger(__name__)

JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 15
ACCESS_TOKEN_EXPIRE_SECONDS = ACCESS_TOKEN_EXPIRE_MINUTES * 60
REFRESH_TOKEN_EXPIRE_DAYS = 14
REFRESH_COOKIE_NAME = "lokapas_refresh"

_password_hasher = PasswordHasher()
_bearer_scheme = HTTPBearer(auto_error=False)
_EPHEMERAL_JWT_SECRET: Optional[str] = None
_EPHEMERAL_WARNING_LOGGED = False


def _is_jwt_secret_required() -> bool:
    env_name = os.getenv("ENV", "").strip().lower()
    require_flag = os.getenv("REQUIRE_JWT_SECRET", "").strip().lower()
    return env_name == "production" or require_flag in {"1", "true", "yes"}


def get_jwt_secret() -> str:
    """Return configured JWT_SECRET or generate a per-process ephemeral secret for dev/test."""
    global _EPHEMERAL_JWT_SECRET, _EPHEMERAL_WARNING_LOGGED
    env_secret = os.getenv("JWT_SECRET", "").strip()
    if _is_jwt_secret_required() and len(env_secret) < 32:
        raise RuntimeError(
            "JWT_SECRET must be set to at least 32 characters when ENV=production or REQUIRE_JWT_SECRET=true."
        )
    if env_secret:
        return env_secret
    if _EPHEMERAL_JWT_SECRET is None:
        _EPHEMERAL_JWT_SECRET = secrets.token_urlsafe(32)
    if not _EPHEMERAL_WARNING_LOGGED:
        logger.warning(
            "JWT_SECRET environment variable is not set; using an ephemeral per-process secret."
        )
        _EPHEMERAL_WARNING_LOGGED = True
    return _EPHEMERAL_JWT_SECRET


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False


def generate_magic_link_token() -> str:
    """Generate a high-entropy URL-safe single-use magic-link token."""
    return secrets.token_urlsafe(32)


def hash_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest for a raw magic-link token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _create_jwt(payload: dict[str, Any], expires_delta: timedelta) -> str:
    now = datetime.now(timezone.utc)
    claims = {
        **payload,
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
    }
    return jwt.encode(claims, get_jwt_secret(), algorithm=JWT_ALGORITHM)


def create_access_token(user: User) -> str:
    """Create a short-lived (15m) JWT access token for the given user."""
    return _create_jwt(
        {
            "sub": str(user.id),
            "email": user.email,
            "type": "access",
            "jti": secrets.token_hex(8),
        },
        timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
    )


def create_refresh_token(user: User) -> str:
    """Create a 14-day JWT refresh token for the HttpOnly cookie session."""
    token_version = int(user.token_version) if user.token_version is not None else 1
    return _create_jwt(
        {
            "sub": str(user.id),
            "type": "refresh",
            "jti": secrets.token_hex(16),
            "tv": token_version,
        },
        timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS),
    )


def decode_token(token: str, expected_type: str) -> dict[str, Any]:
    """Decode and validate a JWT access or refresh token."""
    try:
        payload = jwt.decode(token, get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi tidak valid atau telah kedaluwarsa.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if payload.get("type") != expected_type or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tipe token tidak sesuai.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


def _cookie_secure() -> bool:
    return os.getenv("COOKIE_SECURE", "").strip().lower() in {"1", "true", "yes"}


def set_refresh_cookie(response: Response, refresh_token: str) -> None:
    """Attach the HttpOnly SameSite=Lax refresh token cookie."""
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(),
        path="/",
    )


def clear_refresh_cookie(response: Response) -> None:
    """Clear the refresh token cookie on logout."""
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(),
        path="/",
    )


def _load_user_from_bearer(token: str, db: Session) -> Optional[User]:
    payload = decode_token(token, expected_type="access")
    return db.get(User, str(payload["sub"]))


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """FastAPI dependency requiring a valid Bearer access token."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentikasi diperlukan.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = _load_user_from_bearer(credentials.credentials, db)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Akun tidak ditemukan atau sesi tidak valid.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """FastAPI dependency returning the authenticated User if present & valid, else None."""
    if credentials is None or not credentials.credentials:
        return None
    try:
        return _load_user_from_bearer(credentials.credentials, db)
    except HTTPException:
        return None
