"""Transactional App DB engine, session management, and declarative Base."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Generator, Optional

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

DEFAULT_DATABASE_URL = "sqlite:///./data/app_state.db"


class Base(DeclarativeBase):
    """Declarative base for all transactional v2 ORM models."""


def _ensure_sqlite_parent_dir(url: str) -> None:
    if not url.startswith("sqlite:///"):
        return
    raw_path = url.removeprefix("sqlite:///").split("?", 1)[0]
    if not raw_path or raw_path == ":memory:":
        return
    Path(raw_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)


def create_engine_for_url(url: str) -> Engine:
    """Create a SQLAlchemy engine configured for SQLite (WAL + FKs) or PostgreSQL."""
    if url.startswith("sqlite"):
        _ensure_sqlite_parent_dir(url)
        db_engine = create_engine(
            url,
            connect_args={"check_same_thread": False},
            future=True,
        )

        @event.listens_for(db_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.close()

        return db_engine

    return create_engine(url, pool_pre_ping=True, future=True)


_INITIAL_DATABASE_URL = os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)
engine = create_engine_for_url(_INITIAL_DATABASE_URL)
SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)
_RUNTIME_SESSION_CACHE: dict[str, sessionmaker[Session]] = {}


def _resolve_session_factory() -> sessionmaker[Session]:
    current_url = os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)
    if current_url == _INITIAL_DATABASE_URL:
        return SessionLocal
    cached = _RUNTIME_SESSION_CACHE.get(current_url)
    if cached is None:
        runtime_engine = create_engine_for_url(current_url)
        cached = sessionmaker(
            bind=runtime_engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
        _RUNTIME_SESSION_CACHE[current_url] = cached
    return cached


def init_db(target_engine: Optional[Engine] = None, *, engine: Optional[Engine] = None) -> Engine:
    """Create all App DB tables for the provided or default engine."""
    import backend.models  # noqa: F401

    resolved = engine or target_engine or globals()["engine"]
    Base.metadata.create_all(bind=resolved)
    return resolved


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a transactional SQLAlchemy session."""
    factory = _resolve_session_factory()
    db = factory()
    try:
        yield db
    finally:
        db.close()
