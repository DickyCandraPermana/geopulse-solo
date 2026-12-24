"""Add unit economics input columns to project_locations.

Revision ID: 0004_location_unit_economics
Revises: 0003_user_token_version
Create Date: 2026-12-24 12:52:00+00:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "0004_location_unit_economics"
down_revision: Union[str, Sequence[str], None] = "0003_user_token_version"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("project_locations") as batch_op:
        batch_op.add_column(sa.Column("initial_capex_idr", sa.BigInteger(), nullable=True))
        batch_op.add_column(sa.Column("monthly_opex_idr", sa.BigInteger(), nullable=True))
        batch_op.add_column(sa.Column("avg_ticket_idr", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("cogs_pct", sa.Float(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_locations") as batch_op:
        batch_op.drop_column("cogs_pct")
        batch_op.drop_column("avg_ticket_idr")
        batch_op.drop_column("monthly_opex_idr")
        batch_op.drop_column("initial_capex_idr")
