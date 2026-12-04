"""Stage 1/2 guardrails: raw_purged, render_generation lock, 320px thumbs, 35mm precomposite, optional init sha256.

Revision ID: 0002_stage1_2_guardrails
Revises: 0001_initial_schema
Create Date: 2026-12-03 21:05:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_stage1_2_guardrails"
down_revision: str | Sequence[str] | None = "0001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "rolls",
        sa.Column("raw_purged", sa.Boolean(), nullable=False, server_default=sa.false()),
    )

    op.add_column(
        "frames",
        sa.Column("render_generation", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "frames",
        sa.Column("latent_thumb_relpath", sa.String(length=512), nullable=True),
    )
    op.add_column(
        "frames",
        sa.Column("contact_thumb_relpath", sa.String(length=512), nullable=True),
    )
    op.add_column(
        "frames",
        sa.Column("print_35mm_relpath", sa.String(length=512), nullable=True),
    )
    op.add_column(
        "frames",
        sa.Column(
            "border_35mm_status",
            sa.String(length=32),
            nullable=False,
            server_default="none",
        ),
    )

    op.add_column(
        "render_jobs",
        sa.Column("generation", sa.Integer(), nullable=False, server_default="1"),
    )

    with op.batch_alter_table("upload_sessions") as batch_op:
        batch_op.alter_column(
            "sha256",
            existing_type=sa.String(length=64),
            nullable=True,
        )


def downgrade() -> None:
    with op.batch_alter_table("upload_sessions") as batch_op:
        batch_op.alter_column(
            "sha256",
            existing_type=sa.String(length=64),
            nullable=False,
        )

    op.drop_column("render_jobs", "generation")
    op.drop_column("frames", "border_35mm_status")
    op.drop_column("frames", "print_35mm_relpath")
    op.drop_column("frames", "contact_thumb_relpath")
    op.drop_column("frames", "latent_thumb_relpath")
    op.drop_column("frames", "render_generation")
    op.drop_column("rolls", "raw_purged")
