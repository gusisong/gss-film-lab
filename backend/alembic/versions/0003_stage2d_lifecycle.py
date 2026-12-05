"""Stage 2D-1 lifecycle fields on rolls: stock_locked, exposure_rating, process_mode, auto_created.

Revision ID: 0003_stage2d_lifecycle
Revises: 0002_stage1_2_guardrails
Create Date: 2026-12-05 23:05:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_stage2d_lifecycle"
down_revision: str | Sequence[str] | None = "0002_stage1_2_guardrails"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "rolls",
        sa.Column("stock_locked", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "rolls",
        sa.Column("exposure_rating", sa.String(length=32), nullable=False, server_default="box"),
    )
    op.add_column(
        "rolls",
        sa.Column("process_mode", sa.String(length=32), nullable=False, server_default="normal"),
    )
    op.add_column(
        "rolls",
        sa.Column("auto_created", sa.Boolean(), nullable=False, server_default=sa.false()),
    )

    op.execute(
        """
        UPDATE rolls
        SET stock_locked = 1
        WHERE EXISTS (
            SELECT 1 FROM frames
            WHERE frames.roll_id = rolls.id AND frames.contact_relpath IS NOT NULL
        )
        """
    )


def downgrade() -> None:
    op.drop_column("rolls", "auto_created")
    op.drop_column("rolls", "process_mode")
    op.drop_column("rolls", "exposure_rating")
    op.drop_column("rolls", "stock_locked")
