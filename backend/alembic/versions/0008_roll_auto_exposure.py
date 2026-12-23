"""Add auto_exposure column to rolls for roll-level AUTO METER (Condition C).

Revision ID: 0008_roll_auto_exposure
Revises: 0007_frame_baseline_contact
Create Date: 2026-12-23 14:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008_roll_auto_exposure"
down_revision: str | Sequence[str] | None = "0007_frame_baseline_contact"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "rolls",
        sa.Column("auto_exposure", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    with op.batch_alter_table("rolls") as batch_op:
        batch_op.drop_column("auto_exposure")
