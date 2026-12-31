"""Migrate to Fotufilm engine schema (29 native stocks, output_medium, HDR, AI caption, inbox proxy).

Revision ID: 0012_fotufilm_engine_migration
Revises: 0011_frame_linear_proxy
Create Date: 2026-12-30 16:00:00+00:00
"""

from __future__ import annotations

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012_fotufilm_engine_migration"
down_revision: str | Sequence[str] | None = "0011_frame_linear_proxy"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STOCK_RETIREMENT_MAP: dict[str, str] = {
    "kodak_portra_160": "kodak_portra_400",
    "kodak_portra_800": "kodak_portra_400",
    "kodak_portra_400nc": "kodak_portra_400",
    "kodak_portra_400vc": "kodak_portra_400",
    "kodak_vision3_50d": "kodak_vision3_250d",
    "kodak_vision3_200t": "kodak_vision3_500t",
    "cinestill_50d": "cinestill_400d",
    "fuji_velvia_100": "fuji_velvia_50",
    "fuji_velvia_100f": "fuji_velvia_50",
    "fuji_provia_400x": "fuji_provia_100f",
    "fuji_superia_1600": "fuji_superia_xtra_400",
}


def _remap_params_json_table(conn: sa.Connection, table_name: str) -> None:
    rows = conn.execute(sa.text(f"SELECT id, params_json FROM {table_name}")).fetchall()
    for row_id, raw_json in rows:
        if not raw_json:
            continue
        try:
            data = json.loads(raw_json)
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        old_stock = data.get("stock")
        if old_stock in STOCK_RETIREMENT_MAP:
            data["stock"] = STOCK_RETIREMENT_MAP[old_stock]
            conn.execute(
                sa.text(f"UPDATE {table_name} SET params_json = :pj WHERE id = :rid"),
                {"pj": json.dumps(data, ensure_ascii=False), "rid": row_id},
            )


def _remap_shell_collection_records(conn: sa.Connection) -> None:
    """Remap source_stock while deduplicating against uq_shell_collection_roll_shell_stock."""
    rows = conn.execute(
        sa.text("SELECT id, roll_id, shell_id, source_stock FROM shell_collection_records")
    ).fetchall()
    # First identify which (roll_id, shell_id, target_stock) keys already exist.
    existing_keys: dict[tuple[str | None, str, str], str] = {}
    for row_id, roll_id, shell_id, src_stock in rows:
        if src_stock not in STOCK_RETIREMENT_MAP:
            existing_keys[(roll_id, shell_id, src_stock)] = row_id

    for row_id, roll_id, shell_id, src_stock in rows:
        target_stock = STOCK_RETIREMENT_MAP.get(src_stock)
        if not target_stock:
            continue
        key = (roll_id, shell_id, target_stock)
        if key in existing_keys:
            # Duplicate after mapping: drop the redundant retired-stock row.
            conn.execute(
                sa.text("DELETE FROM shell_collection_records WHERE id = :rid"),
                {"rid": row_id},
            )
        else:
            conn.execute(
                sa.text(
                    "UPDATE shell_collection_records SET source_stock = :ns WHERE id = :rid"
                ),
                {"ns": target_stock, "rid": row_id},
            )
            existing_keys[key] = row_id


def upgrade() -> None:
    # Use direct op.add_column so SQLite alters tables in-place without DROP TABLE
    # (batch_alter_table drops rolls/frames, which triggers ON DELETE CASCADE on child tables
    # like render_batches, render_jobs, background_jobs, and upload_sessions when FK is ON).
    op.add_column(
        "rolls",
        sa.Column("output_medium", sa.String(length=48), nullable=True),
    )
    op.add_column(
        "frames",
        sa.Column(
            "hdr_gainmap_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "frames",
        sa.Column("ai_caption", sa.Text(), nullable=True),
    )
    op.add_column(
        "raw_library_assets",
        sa.Column("linear_proxy_relpath", sa.String(length=512), nullable=True),
    )

    conn = op.get_bind()
    for old_stock, new_stock in STOCK_RETIREMENT_MAP.items():
        conn.execute(
            sa.text("UPDATE rolls SET default_stock = :ns WHERE default_stock = :os"),
            {"ns": new_stock, "os": old_stock},
        )
        conn.execute(
            sa.text("UPDATE render_batches SET stock_id = :ns WHERE stock_id = :os"),
            {"ns": new_stock, "os": old_stock},
        )

    _remap_params_json_table(conn, "frames")
    _remap_params_json_table(conn, "render_jobs")
    _remap_shell_collection_records(conn)


def downgrade() -> None:
    conn = op.get_bind()
    is_sqlite = conn.dialect.name == "sqlite"
    if is_sqlite:
        conn.execute(sa.text("PRAGMA foreign_keys=OFF"))
    try:
        with op.batch_alter_table("raw_library_assets") as batch_op:
            batch_op.drop_column("linear_proxy_relpath")

        with op.batch_alter_table("frames") as batch_op:
            batch_op.drop_column("ai_caption")
            batch_op.drop_column("hdr_gainmap_enabled")

        with op.batch_alter_table("rolls") as batch_op:
            batch_op.drop_column("output_medium")
    finally:
        if is_sqlite:
            conn.execute(sa.text("PRAGMA foreign_keys=ON"))
