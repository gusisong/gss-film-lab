"""Add per-frame Path A linear proxy path and estimated As-Shot Kelvin (ADR-049).

Revision ID: 0011_frame_linear_proxy
Revises: 0010_frame_immich_editions
Create Date: 2026-12-27 02:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011_frame_linear_proxy"
down_revision: str | Sequence[str] | None = "0010_frame_immich_editions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("frames") as batch_op:
        batch_op.add_column(sa.Column("linear_proxy_relpath", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("as_shot_kelvin", sa.Float(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("frames") as batch_op:
        batch_op.drop_column("as_shot_kelvin")
        batch_op.drop_column("linear_proxy_relpath")
