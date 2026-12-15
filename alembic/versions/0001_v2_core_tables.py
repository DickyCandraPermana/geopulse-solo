"""Create v2 core transactional tables.

Revision ID: 0001_v2_core_tables
Revises:
Create Date: 2026-12-15 00:00:00+00:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "0001_v2_core_tables"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("full_name", sa.String(length=200), server_default="", nullable=False),
        sa.Column("auth_provider", sa.String(length=32), server_default="email", nullable=False),
        sa.Column("google_sub", sa.String(length=255), nullable=True),
        sa.Column("password_hash", sa.String(length=512), nullable=True),
        sa.Column(
            "notification_email_enabled",
            sa.Boolean(),
            server_default=sa.true(),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("auth_provider IN ('email', 'google')", name="ck_users_auth_provider"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("google_sub"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "magic_link_tokens",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=True),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("token_hash", sa.String(length=128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_magic_link_tokens_email", "magic_link_tokens", ["email"], unique=False)
    op.create_index("ix_magic_link_tokens_token_hash", "magic_link_tokens", ["token_hash"], unique=True)
    op.create_index("ix_magic_link_tokens_user_id", "magic_link_tokens", ["user_id"], unique=False)

    op.create_table(
        "survey_projects",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("notes", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('coffee_shop', 'laundry', 'minimarket')",
            name="ck_survey_projects_category",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_survey_projects_user_id", "survey_projects", ["user_id"], unique=False)

    op.create_table(
        "project_locations",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("h3_id", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=255), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=32), server_default="incaran", nullable=False),
        sa.Column("asking_rent_idr_year", sa.BigInteger(), nullable=True),
        sa.Column("area_sqm", sa.Float(), nullable=True),
        sa.Column("field_notes", sa.Text(), server_default="", nullable=False),
        sa.Column("baseline_snapshot_id", sa.String(length=64), nullable=True),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('incaran', 'survei', 'negosiasi', 'ditolak', 'sudah_buka')",
            name="ck_project_locations_status",
        ),
        sa.ForeignKeyConstraint(["project_id"], ["survey_projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_project_locations_h3_id", "project_locations", ["h3_id"], unique=False)
    op.create_index("ix_project_locations_project_id", "project_locations", ["project_id"], unique=False)

    op.create_table(
        "monitored_locations",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("project_location_id", sa.String(length=36), nullable=True),
        sa.Column("h3_id", sa.String(length=32), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=255), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("radius_m", sa.Integer(), server_default=sa.text("1000"), nullable=False),
        sa.Column("baseline_snapshot_id", sa.String(length=64), nullable=True),
        sa.Column("alert_enabled", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("min_share_drop_pct", sa.Float(), server_default=sa.text("2.0"), nullable=False),
        sa.Column("last_checked_snapshot_id", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('coffee_shop', 'laundry', 'minimarket')",
            name="ck_monitored_locations_category",
        ),
        sa.ForeignKeyConstraint(["project_location_id"], ["project_locations.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_location_id"),
    )
    op.create_index("ix_monitored_locations_h3_id", "monitored_locations", ["h3_id"], unique=False)
    op.create_index("ix_monitored_locations_user_id", "monitored_locations", ["user_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_monitored_locations_user_id", table_name="monitored_locations")
    op.drop_index("ix_monitored_locations_h3_id", table_name="monitored_locations")
    op.drop_table("monitored_locations")

    op.drop_index("ix_project_locations_project_id", table_name="project_locations")
    op.drop_index("ix_project_locations_h3_id", table_name="project_locations")
    op.drop_table("project_locations")

    op.drop_index("ix_survey_projects_user_id", table_name="survey_projects")
    op.drop_table("survey_projects")

    op.drop_index("ix_magic_link_tokens_user_id", table_name="magic_link_tokens")
    op.drop_index("ix_magic_link_tokens_token_hash", table_name="magic_link_tokens")
    op.drop_index("ix_magic_link_tokens_email", table_name="magic_link_tokens")
    op.drop_table("magic_link_tokens")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")
