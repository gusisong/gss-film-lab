"""Initial Film Lab schema: rolls, frames, upload_sessions, render_jobs, ledger, system_state.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-03 00:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "rolls",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("slug", sa.String(length=160), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("default_stock", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_index("ix_rolls_slug", "rolls", ["slug"], unique=True)

    op.create_table(
        "frames",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("roll_id", sa.String(length=32), nullable=False),
        sa.Column("frame_index", sa.Integer(), nullable=False),
        sa.Column("frame_number", sa.String(length=8), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("camera_model", sa.String(length=120), nullable=False),
        sa.Column("lens_model", sa.String(length=160), nullable=False),
        sa.Column("lens_code_6bit", sa.String(length=32), nullable=False),
        sa.Column("shutter_speed", sa.String(length=32), nullable=False),
        sa.Column("aperture", sa.String(length=32), nullable=False),
        sa.Column("iso", sa.Integer(), nullable=False),
        sa.Column("captured_at", sa.String(length=64), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("selected_for_print", sa.Boolean(), nullable=False),
        sa.Column("params_json", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("print_dirty", sa.Boolean(), nullable=False),
        sa.Column("raw_relpath", sa.String(length=512), nullable=True),
        sa.Column("latent_relpath", sa.String(length=512), nullable=True),
        sa.Column("contact_relpath", sa.String(length=512), nullable=True),
        sa.Column("print_relpath", sa.String(length=512), nullable=True),
        sa.Column("recipe_relpath", sa.String(length=512), nullable=True),
        sa.Column("last_compute_seconds", sa.Float(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["roll_id"], ["rolls.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("roll_id", "frame_index", name="uq_frames_roll_index"),
        sa.UniqueConstraint("roll_id", "sha256", name="uq_frames_roll_sha256"),
    )
    op.create_index("ix_frames_roll_id", "frames", ["roll_id"], unique=False)
    op.create_index("ix_frames_sha256", "frames", ["sha256"], unique=False)
    op.create_index("ix_frames_status", "frames", ["status"], unique=False)

    op.create_table(
        "upload_sessions",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("roll_id", sa.String(length=32), nullable=False),
        sa.Column("target_roll_id", sa.String(length=32), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("total_size", sa.Integer(), nullable=False),
        sa.Column("chunk_size", sa.Integer(), nullable=False),
        sa.Column("total_chunks", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("uploaded_chunks_json", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["roll_id"], ["rolls.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["target_roll_id"], ["rolls.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_upload_sessions_roll_id", "upload_sessions", ["roll_id"], unique=False)
    op.create_index("ix_upload_sessions_sha256", "upload_sessions", ["sha256"], unique=False)
    op.create_index("ix_upload_sessions_status", "upload_sessions", ["status"], unique=False)
    op.create_index(
        "ix_upload_sessions_target_roll_id", "upload_sessions", ["target_roll_id"], unique=False
    )

    op.create_table(
        "render_jobs",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("frame_id", sa.String(length=32), nullable=False),
        sa.Column("output_mode", sa.String(length=16), nullable=False),
        sa.Column("params_json", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("hardware_profile", sa.String(length=64), nullable=False),
        sa.Column("compute_seconds", sa.Float(), nullable=False),
        sa.Column("cold_start_seconds", sa.Float(), nullable=False),
        sa.Column("estimated_cost_usd", sa.Float(), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["frame_id"], ["frames.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_render_jobs_frame_id", "render_jobs", ["frame_id"], unique=False)
    op.create_index("ix_render_jobs_status", "render_jobs", ["status"], unique=False)

    op.create_table(
        "modal_usage_ledger",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("billing_month", sa.String(length=7), nullable=False),
        sa.Column("job_id", sa.String(length=64), nullable=False),
        sa.Column("frame_id", sa.String(length=32), nullable=False),
        sa.Column("output_mode", sa.String(length=16), nullable=False),
        sa.Column("hardware_profile", sa.String(length=64), nullable=False),
        sa.Column("compute_seconds", sa.Float(), nullable=False),
        sa.Column("cold_start_seconds", sa.Float(), nullable=False),
        sa.Column("estimated_cost_usd", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("job_id"),
    )
    op.create_index(
        "ix_modal_usage_ledger_billing_month",
        "modal_usage_ledger",
        ["billing_month"],
        unique=False,
    )
    op.create_index(
        "ix_modal_usage_ledger_frame_id",
        "modal_usage_ledger",
        ["frame_id"],
        unique=False,
    )

    op.create_table(
        "system_state",
        sa.Column("key", sa.String(length=128), nullable=False),
        sa.Column("value_json", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("system_state")
    op.drop_index("ix_modal_usage_ledger_frame_id", table_name="modal_usage_ledger")
    op.drop_index("ix_modal_usage_ledger_billing_month", table_name="modal_usage_ledger")
    op.drop_table("modal_usage_ledger")
    op.drop_index("ix_render_jobs_status", table_name="render_jobs")
    op.drop_index("ix_render_jobs_frame_id", table_name="render_jobs")
    op.drop_table("render_jobs")
    op.drop_index("ix_upload_sessions_target_roll_id", table_name="upload_sessions")
    op.drop_index("ix_upload_sessions_status", table_name="upload_sessions")
    op.drop_index("ix_upload_sessions_sha256", table_name="upload_sessions")
    op.drop_index("ix_upload_sessions_roll_id", table_name="upload_sessions")
    op.drop_table("upload_sessions")
    op.drop_index("ix_frames_status", table_name="frames")
    op.drop_index("ix_frames_sha256", table_name="frames")
    op.drop_index("ix_frames_roll_id", table_name="frames")
    op.drop_table("frames")
    op.drop_index("ix_rolls_slug", table_name="rolls")
    op.drop_table("rolls")
