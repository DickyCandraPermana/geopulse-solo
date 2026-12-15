"""Create poi_user_overrides and radar_alerts tables.

Revision ID: 0002_v2_radar_alerts
Revises: 0001_v2_core_tables
Create Date: 2026-12-15 02:15:00+00:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "0002_v2_radar_alerts"
down_revision: Union[str, Sequence[str], None] = "0001_v2_core_tables"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "poi_user_overrides",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("monitored_location_id", sa.String(length=36), nullable=False),
        sa.Column("poi_id", sa.String(length=255), nullable=False),
        sa.Column("override_status", sa.String(length=32), nullable=False),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "override_status IN ('closed', 'misclassified', 'verified')",
            name="ck_poi_user_overrides_status",
        ),
        sa.ForeignKeyConstraint(
            ["monitored_location_id"], ["monitored_locations.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "monitored_location_id", "poi_id", name="uq_poi_user_overrides_monitor_poi"
        ),
    )
    op.create_index(
        "ix_poi_user_overrides_monitored_location_id",
        "poi_user_overrides",
        ["monitored_location_id"],
        unique=False,
    )

    op.create_table(
        "radar_alerts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("monitored_location_id", sa.String(length=36), nullable=False),
        sa.Column("from_snapshot_id", sa.String(length=64), nullable=False),
        sa.Column("to_snapshot_id", sa.String(length=64), nullable=False),
        sa.Column(
            "new_competitors_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column(
            "lost_competitors_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column(
            "share_delta_pct",
            sa.Float(),
            server_default=sa.text("0.0"),
            nullable=False,
        ),
        sa.Column("payload_json", sa.Text(), server_default="{}", nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sent_email_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["monitored_location_id"], ["monitored_locations.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "monitored_location_id",
            "from_snapshot_id",
            "to_snapshot_id",
            name="uq_radar_alerts_monitor_snapshots",
        ),
    )
    op.create_index(
        "ix_radar_alerts_monitored_location_id",
        "radar_alerts",
        ["monitored_location_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_radar_alerts_monitored_location_id", table_name="radar_alerts")
    op.drop_table("radar_alerts")

    op.drop_index(
        "ix_poi_user_overrides_monitored_location_id", table_name="poi_user_overrides"
    )
    op.drop_table("poi_user_overrides")
