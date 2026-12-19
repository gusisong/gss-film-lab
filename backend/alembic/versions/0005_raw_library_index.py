"""Add raw_library_assets index table for unified RawFiles auto-archiving & SHA-256 dedup.

Revision ID: 0005_raw_library_index
Revises: 0004_stage2e_ai_advisor
Create Date: 2026-12-19 16:00:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_raw_library_index"
down_revision: str | Sequence[str] | None = "0004_stage2e_ai_advisor"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "raw_library_assets",
        sa.Column("relpath", sa.String(length=512), primary_key=True, nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("mtime_ns", sa.BigInteger(), nullable=False),
        sa.Column("ext", sa.String(length=16), nullable=False),
        sa.Column("importable", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("unsupported_reason", sa.String(length=64), nullable=True),
        sa.Column("camera_model", sa.String(length=128), nullable=False, server_default=""),
        sa.Column("captured_at", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("capture_date", sa.String(length=16), nullable=False),
        sa.Column("has_preview", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_raw_library_assets_sha256", "raw_library_assets", ["sha256"])
    op.create_index(
        "ix_raw_library_assets_file_size_bytes", "raw_library_assets", ["file_size_bytes"]
    )
    op.create_index("ix_raw_library_assets_capture_date", "raw_library_assets", ["capture_date"])


def downgrade() -> None:
    op.drop_index("ix_raw_library_assets_capture_date", table_name="raw_library_assets")
    op.drop_index("ix_raw_library_assets_file_size_bytes", table_name="raw_library_assets")
    op.drop_index("ix_raw_library_assets_sha256", table_name="raw_library_assets")
    op.drop_table("raw_library_assets")
