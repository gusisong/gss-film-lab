"""Add donor shell blind-box fields to rolls and create shell_collection_records table.

Revision ID: 0009_cinema_donor_shells
Revises: 0008_roll_auto_exposure
Create Date: 2026-12-25 00:05:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009_cinema_donor_shells"
down_revision: str | Sequence[str] | None = "0008_roll_auto_exposure"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("rolls", sa.Column("donor_shell_id", sa.String(length=64), nullable=True))
    op.add_column("rolls", sa.Column("donor_shell_stock", sa.String(length=64), nullable=True))
    op.add_column(
        "rolls",
        sa.Column(
            "donor_shell_dx_mismatch",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "rolls",
        sa.Column("donor_shell_peeled_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "shell_collection_records",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("shell_id", sa.String(length=64), nullable=False),
        sa.Column("roll_id", sa.String(length=32), nullable=True),
        sa.Column("roll_title", sa.String(length=120), nullable=False),
        sa.Column("source_stock", sa.String(length=64), nullable=False),
        sa.Column(
            "dx_mismatch",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("peeled_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "roll_id",
            "shell_id",
            "source_stock",
            name="uq_shell_collection_roll_shell_stock",
        ),
    )
    op.create_index(
        "ix_shell_collection_records_shell_id",
        "shell_collection_records",
        ["shell_id"],
        unique=False,
    )
    op.create_index(
        "ix_shell_collection_records_roll_id",
        "shell_collection_records",
        ["roll_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_shell_collection_records_roll_id", table_name="shell_collection_records")
    op.drop_index("ix_shell_collection_records_shell_id", table_name="shell_collection_records")
    op.drop_table("shell_collection_records")

    with op.batch_alter_table("rolls") as batch_op:
        batch_op.drop_column("donor_shell_peeled_at")
        batch_op.drop_column("donor_shell_dx_mismatch")
        batch_op.drop_column("donor_shell_stock")
        batch_op.drop_column("donor_shell_id")
