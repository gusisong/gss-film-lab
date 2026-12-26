"""Shared helpers for RAW Library batch import (router + BackgroundJobManager)."""

from __future__ import annotations

import re

_NATURAL_TOKEN_RE = re.compile(r"(\d+)")


def natural_sort_key(text: str) -> list[int | str]:
    """Case-insensitive natural sort key (e.g. L1000002 before L1000010)."""
    return [int(tok) if tok.isdigit() else tok.lower() for tok in _NATURAL_TOKEN_RE.split(text)]
