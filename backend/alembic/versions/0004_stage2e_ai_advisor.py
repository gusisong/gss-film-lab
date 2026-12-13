"""Stage 2E AI darkroom advisor cached recommendation JSON on rolls.

Revision ID: 0004_stage2e_ai_advisor
Revises: 0003_stage2d_lifecycle
Create Date: 2026-12-12 19:05:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_stage2e_ai_advisor"
down_revision: str | Sequence[str] | None = "0003_stage2d_lifecycle"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "rolls",
        sa.Column("ai_recommendation_json", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("rolls", "ai_recommendation_json")
