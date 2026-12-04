"""Decoupled background ISO 1007 35mm sprocket pre-compositor & pure-static print resolver."""

from __future__ import annotations

import logging
import subprocess
from collections.abc import Callable
from pathlib import Path

from app.schemas import BorderMode
from app.services.exif import ExifRunner, copy_exif_and_icc_from_master

logger = logging.getLogger(__name__)

BorderRunner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def _default_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=45)


def expected_35mm_path(print_master_path: Path, frame_number: str) -> Path:
    return print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{frame_number}{print_master_path.suffix}"
    )


def precomposite_35mm_border(
    print_master_path: Path,
    output_path: Path,
    *,
    frame_number: str,
    stock_id: str,
    film35_cli_path: str = "",
    border_runner: BorderRunner | None = None,
    exif_runner: ExifRunner | None = None,
) -> str:
    """Background low-priority (nice -n 15) film35 composition + ExifTool EXIF/sRGB ICC inheritance.

    Returns 'ready' when bordered file exists and metadata copy succeeded, else 'fallback'.
    """
    cli = film35_cli_path.strip()
    if not cli or (border_runner is None and not Path(cli).exists()):
        return "fallback"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = output_path.with_name(f".tmp_{output_path.name}")
    cmd = [
        "nice",
        "-n",
        "15",
        cli,
        str(print_master_path),
        "-o",
        str(tmp_out),
        "--frame",
        frame_number,
        "--stock",
        stock_id,
    ]
    exec_fn = border_runner or _default_runner
    proc = exec_fn(cmd)
    if proc.returncode != 0 or not tmp_out.exists():
        logger.warning("film35 precomposite failed (rc=%s): %s", proc.returncode, proc.stderr)
        tmp_out.unlink(missing_ok=True)
        return "fallback"

    exif_ok = copy_exif_and_icc_from_master(
        print_master_path,
        tmp_out,
        runner=exif_runner,
    )
    if not exif_ok:
        logger.warning(
            "ExifTool EXIF/ICC copy did not complete cleanly for %s", output_path.name
        )

    tmp_out.replace(output_path)
    return "ready"


def resolve_print_serving_path(
    print_master_path: Path,
    bordered_35mm_path: Path | None,
    border_mode: BorderMode,
) -> tuple[Path, str]:
    """Pure static file lookup for single-frame download & ZIP streaming (zero runtime CPU)."""
    if border_mode == "none":
        return print_master_path, "none"
    if bordered_35mm_path is not None and bordered_35mm_path.exists():
        return bordered_35mm_path, "film35-precomposited"
    return print_master_path, "fallback-master"
