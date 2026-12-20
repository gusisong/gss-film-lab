"""Add push_subscriptions, render_batches, background_jobs, and render_jobs.batch_id.

Revision ID: 0006_ios_pwa_push_and_async_jobs
Revises: 0005_raw_library_index
Create Date: 2026-12-20 00:05:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_ios_pwa_push_and_async_jobs"
down_revision: str | Sequence[str] | None = "0005_raw_library_index"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.String(length=32), primary_key=True, nullable=False),
        sa.Column("endpoint", sa.String(length=1024), nullable=False),
        sa.Column("p256dh", sa.String(length=256), nullable=False),
        sa.Column("auth", sa.String(length=128), nullable=False),
        sa.Column("device_label", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("user_agent", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("1")),
        sa.Column("preferences_json", sa.Text(), nullable=False),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
    )

    op.create_table(
        "render_batches",
        sa.Column("id", sa.String(length=48), primary_key=True, nullable=False),
        sa.Column(
            "roll_id",
            sa.String(length=32),
            sa.ForeignKey("rolls.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("roll_title", sa.String(length=120), nullable=False),
        sa.Column("stock_id", sa.String(length=64), nullable=False),
        sa.Column("exposure_rating", sa.String(length=32), nullable=False, server_default="box"),
        sa.Column("process_mode", sa.String(length=32), nullable=False, server_default="normal"),
        sa.Column("frame_id", sa.String(length=32), nullable=True),
        sa.Column("frame_number", sa.String(length=8), nullable=True),
        sa.Column("total_jobs", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("notified", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_render_batches_roll_id", "render_batches", ["roll_id"])

    op.add_column(
        "render_jobs",
        sa.Column("batch_id", sa.String(length=48), nullable=True),
    )
    op.create_index("ix_render_jobs_batch_id", "render_jobs", ["batch_id"])

    op.create_table(
        "background_jobs",
        sa.Column("id", sa.String(length=48), primary_key=True, nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column(
            "roll_id",
            sa.String(length=32),
            sa.ForeignKey("rolls.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("frame_id", sa.String(length=32), nullable=True),
        sa.Column("dedup_key", sa.String(length=160), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
        sa.Column("progress_done", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("progress_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("result_json", sa.Text(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_background_jobs_roll_id", "background_jobs", ["roll_id"])
    op.create_index("ix_background_jobs_frame_id", "background_jobs", ["frame_id"])
    op.create_index("ix_background_jobs_dedup_key", "background_jobs", ["dedup_key"])
    op.create_index("ix_background_jobs_status", "background_jobs", ["status"])


def downgrade() -> None:
    op.drop_index("ix_background_jobs_status", table_name="background_jobs")
    op.drop_index("ix_background_jobs_dedup_key", table_name="background_jobs")
    op.drop_index("ix_background_jobs_frame_id", table_name="background_jobs")
    op.drop_index("ix_background_jobs_roll_id", table_name="background_jobs")
    op.drop_table("background_jobs")

    op.drop_index("ix_render_jobs_batch_id", table_name="render_jobs")
    with op.batch_alter_table("render_jobs") as batch_op:
        batch_op.drop_column("batch_id")

    op.drop_index("ix_render_batches_roll_id", table_name="render_batches")
    op.drop_table("render_batches")

    op.drop_table("push_subscriptions")
