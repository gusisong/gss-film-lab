"""Add per-frame Immich specialty edition flags and paper border cache path.

Revision ID: 0010_frame_immich_editions
Revises: 0009_cinema_donor_shells
Create Date: 2026-12-26 08:10:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010_frame_immich_editions"
down_revision: str | Sequence[str] | None = "0009_cinema_donor_shells"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("frames") as batch_op:
        batch_op.add_column(sa.Column("print_paper_relpath", sa.String(length=512), nullable=True))
        batch_op.add_column(
            sa.Column(
                "immich_paper_enabled",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(
            sa.Column(
                "immich_35mm_enabled",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("frames") as batch_op:
        batch_op.drop_column("immich_35mm_enabled")
        batch_op.drop_column("immich_paper_enabled")
        batch_op.drop_column("print_paper_relpath")
