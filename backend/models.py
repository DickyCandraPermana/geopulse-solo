"""SQLAlchemy ORM models for LokaPas v2 transactional App DB."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

import sqlalchemy as sa
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.db import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    """Registered user account supporting email magic-link/password or Google OAuth."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("auth_provider IN ('email', 'google')", name="ck_users_auth_provider"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(200), nullable=False, default="", server_default="")
    auth_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="email", server_default="email")
    google_sub: Mapped[Optional[str]] = mapped_column(String(255), unique=True, nullable=True)
    password_hash: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    notification_email_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=sa.true()
    )
    token_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default=text("1")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    magic_link_tokens: Mapped[list["MagicLinkToken"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    projects: Mapped[list["SurveyProject"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    monitored_locations: Mapped[list["MonitoredLocation"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class MagicLinkToken(Base):
    """Single-use hashed magic-link login/signup token."""

    __tablename__ = "magic_link_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    user: Mapped[Optional["User"]] = relationship(back_populates="magic_link_tokens")


class SurveyProject(Base):
    """User-owned expansion survey workspace grouped by business category."""

    __tablename__ = "survey_projects"
    __table_args__ = (
        CheckConstraint(
            "category IN ('coffee_shop', 'laundry', 'minimarket')",
            name="ck_survey_projects_category",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    user: Mapped["User"] = relationship(back_populates="projects")
    locations: Mapped[list["ProjectLocation"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ProjectLocation(Base):
    """Candidate or opened branch location tracked inside a survey project."""

    __tablename__ = "project_locations"
    __table_args__ = (
        CheckConstraint(
            "status IN ('incaran', 'survei', 'negosiasi', 'ditolak', 'sudah_buka')",
            name="ck_project_locations_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("survey_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    h3_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lon: Mapped[float] = mapped_column(Float, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="incaran", server_default="incaran")
    asking_rent_idr_year: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    area_sqm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    initial_capex_idr: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    monthly_opex_idr: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    avg_ticket_idr: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cogs_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    field_notes: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    baseline_snapshot_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    opened_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    project: Mapped["SurveyProject"] = relationship(back_populates="locations")
    monitored_location: Mapped[Optional["MonitoredLocation"]] = relationship(
        back_populates="project_location",
        uselist=False,
        passive_deletes=True,
    )


class MonitoredLocation(Base):
    """Active post-opening or standalone monitored radius watching market share drift."""

    __tablename__ = "monitored_locations"
    __table_args__ = (
        CheckConstraint(
            "category IN ('coffee_shop', 'laundry', 'minimarket')",
            name="ck_monitored_locations_category",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    project_location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("project_locations.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    h3_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lon: Mapped[float] = mapped_column(Float, nullable=False)
    radius_m: Mapped[int] = mapped_column(Integer, nullable=False, default=1000, server_default=text("1000"))
    baseline_snapshot_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    alert_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=sa.true())
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=sa.true())
    min_share_drop_pct: Mapped[float] = mapped_column(
        Float, nullable=False, default=2.0, server_default=text("2.0")
    )
    last_checked_snapshot_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    user: Mapped["User"] = relationship(back_populates="monitored_locations")
    project_location: Mapped[Optional["ProjectLocation"]] = relationship(back_populates="monitored_location")
    overrides: Mapped[list["PoiUserOverride"]] = relationship(
        back_populates="monitored_location",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    alerts: Mapped[list["RadarAlert"]] = relationship(
        back_populates="monitored_location",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class PoiUserOverride(Base):
    """Per-monitor private user override for POI status without mutating DuckDB."""

    __tablename__ = "poi_user_overrides"
    __table_args__ = (
        CheckConstraint(
            "override_status IN ('closed', 'misclassified', 'verified')",
            name="ck_poi_user_overrides_status",
        ),
        UniqueConstraint("monitored_location_id", "poi_id", name="uq_poi_user_overrides_monitor_poi"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    monitored_location_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("monitored_locations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    poi_id: Mapped[str] = mapped_column(String(255), nullable=False)
    override_status: Mapped[str] = mapped_column(String(32), nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    monitored_location: Mapped["MonitoredLocation"] = relationship(back_populates="overrides")


class RadarAlert(Base):
    """Persisted snapshot-diff alert record generated for a monitored location."""

    __tablename__ = "radar_alerts"
    __table_args__ = (
        UniqueConstraint(
            "monitored_location_id",
            "from_snapshot_id",
            "to_snapshot_id",
            name="uq_radar_alerts_monitor_snapshots",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    monitored_location_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("monitored_locations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    from_snapshot_id: Mapped[str] = mapped_column(String(64), nullable=False)
    to_snapshot_id: Mapped[str] = mapped_column(String(64), nullable=False)
    new_competitors_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    lost_competitors_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    share_delta_pct: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.0, server_default=text("0.0")
    )
    payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}", server_default="{}")
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_email_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    monitored_location: Mapped["MonitoredLocation"] = relationship(back_populates="alerts")
