"""Decoupled local ISO 1007 35mm sprocket border adapter (ADR-013, ADR-014)."""

from __future__ import annotations

import logging
import subprocess
from collections.abc import Callable
from pathlib import Path

from app.schemas import BorderMode

logger = logging.getLogger(__name__)

BorderRunner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def _default_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=30)


def get_print_bytes(
    print_master_path: Path,
    border_mode: BorderMode,
    *,
    frame_number: str,
    stock_id: str,
    film35_cli_path: str = "",
    runner: BorderRunner | None = None,
) -> tuple[bytes, str]:
    """Return 24MP master JPEG bytes either untouched (`none`) or with `negs/film35` border (`35mm`).

    Returns (jpeg_bytes, border_status_header).
    """
    if border_mode == "none":
        return print_master_path.read_bytes(), "none"

    bordered_cache_path = print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{frame_number}{print_master_path.suffix}"
    )
    if bordered_cache_path.exists():
        return bordered_cache_path.read_bytes(), "film35-cached"

    cli = film35_cli_path.strip()
    if cli and (runner is not None or Path(cli).exists()):
        cmd = [
            cli,
            str(print_master_path),
            "-o",
            str(bordered_cache_path),
            "--frame",
            frame_number,
            "--stock",
            stock_id,
        ]
        exec_fn = runner or _default_runner
        proc = exec_fn(cmd)
        if proc.returncode == 0 and bordered_cache_path.exists():
            return bordered_cache_path.read_bytes(), "film35-applied"
        logger.warning("film35 border CLI failed (rc=%s): %s", proc.returncode, proc.stderr)

    # Graceful fallback until compiled film35 binary is mounted on mac-server
    return print_master_path.read_bytes(), "fallback-master"
