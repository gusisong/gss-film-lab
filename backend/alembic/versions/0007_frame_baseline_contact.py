"""Add baseline_contact_relpath and baseline_generation columns to frames for persistent A/B comparison.

Revision ID: 0007_frame_baseline_contact
Revises: 0006_ios_pwa_push_and_async_jobs
Create Date: 2026-12-20 16:00:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_frame_baseline_contact"
down_revision: str | Sequence[str] | None = "0006_ios_pwa_push_and_async_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "frames",
        sa.Column("baseline_contact_relpath", sa.String(length=512), nullable=True),
    )
    op.add_column(
        "frames",
        sa.Column("baseline_generation", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    with op.batch_alter_table("frames") as batch_op:
        batch_op.drop_column("baseline_generation")
        batch_op.drop_column("baseline_contact_relpath")
