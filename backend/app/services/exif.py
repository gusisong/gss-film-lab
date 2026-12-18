"""Local ExifTool metadata copy and recipe.json archival (ADR-006)."""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.models import Frame
from app.schemas import DarkroomParams

logger = logging.getLogger(__name__)

ExifRunner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def _default_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=30)


def copy_exif_with_film_note(
    raw_dng_path: Path,
    print_jpg_path: Path,
    stock_display_name: str,
    *,
    runner: ExifRunner | None = None,
) -> bool:
    """Copy full EXIF tags from raw DNG onto 24MP print JPEG and tag Film Stock note."""
    if not raw_dng_path.exists() or not print_jpg_path.exists():
        return False

    if runner is None and shutil.which("exiftool") is None:
        logger.warning("exiftool binary not found; skipping EXIF copy for %s", print_jpg_path.name)
        return False

    cmd = [
        "exiftool",
        "-overwrite_original",
        "-TagsFromFile",
        str(raw_dng_path),
        "-all:all",
        "--Orientation",
        "--ImageWidth",
        "--ImageHeight",
        "--ExifImageWidth",
        "--ExifImageHeight",
        "-Orientation#=1",
        f"-ImageDescription=Film Lab · {stock_display_name}",
        f"-UserComment=GSS Personal Film Lab · {stock_display_name}",
        str(print_jpg_path),
    ]
    exec_fn = runner or _default_runner
    proc = exec_fn(cmd)
    if proc.returncode != 0:
        logger.warning("exiftool exited with %s: %s", proc.returncode, proc.stderr)
        return False
    return True


def copy_exif_and_icc_from_master(
    master_jpg_path: Path,
    bordered_jpg_path: Path,
    *,
    runner: ExifRunner | None = None,
) -> bool:
    """Copy full EXIF + sRGB ICC from 24MP master onto precomposited 35mm JPEG without overwriting dimensions."""
    if not master_jpg_path.exists() or not bordered_jpg_path.exists():
        return False

    if runner is None and shutil.which("exiftool") is None:
        logger.warning(
            "exiftool binary not found; skipping EXIF/ICC copy for %s", bordered_jpg_path.name
        )
        return False

    cmd = [
        "exiftool",
        "-overwrite_original",
        "-TagsFromFile",
        str(master_jpg_path),
        "-all:all",
        "-ICC_Profile",
        "--ImageWidth",
        "--ImageHeight",
        "--ExifImageWidth",
        "--ExifImageHeight",
        "--Orientation",
        "-Orientation#=1",
        str(bordered_jpg_path),
    ]
    exec_fn = runner or _default_runner
    proc = exec_fn(cmd)
    if proc.returncode != 0:
        logger.warning("exiftool 35mm copy exited with %s: %s", proc.returncode, proc.stderr)
        return False
    return True


def stamp_contact_sheet_exif(
    sheet_path: Path,
    captured_at_exif: str | None,
    roll_title: str,
    stock_label: str,
    *,
    runner: ExifRunner | None = None,
) -> bool:
    """Stamp DateTimeOriginal (roll start - 1s) and Film Lab description onto PrintFile 35-6B JPEG."""
    if not sheet_path.exists():
        return False

    if runner is None and shutil.which("exiftool") is None:
        logger.warning("exiftool binary not found; skipping EXIF stamp for %s", sheet_path.name)
        return False

    cmd = [
        "exiftool",
        "-overwrite_original",
        f"-ImageDescription=Film Lab · PrintFile 35-6B · {roll_title} · {stock_label}",
        "-UserComment=GSS Personal Film Lab · PrintFile 35-6B Contact Sheet",
    ]
    if captured_at_exif:
        cmd.extend(
            [
                f"-DateTimeOriginal={captured_at_exif}",
                f"-CreateDate={captured_at_exif}",
            ]
        )
    cmd.append(str(sheet_path))

    exec_fn = runner or _default_runner
    proc = exec_fn(cmd)
    if proc.returncode != 0:
        logger.warning("exiftool contact-sheet stamp exited with %s: %s", proc.returncode, proc.stderr)
        return False
    return True


def write_recipe_json(
    recipe_path: Path,
    frame: Frame,
    params: DarkroomParams,
    telemetry: dict[str, Any],
) -> None:
    """Persist sidecar prints/<stem>_<stock>.recipe.json alongside 24MP master."""
    recipe_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": "1.0",
        "generated_at": datetime.now(UTC).isoformat(),
        "frame_id": frame.id,
        "frame_number": frame.frame_number,
        "original_filename": frame.original_filename,
        "sha256": frame.sha256,
        "engine_commit": telemetry.get("engine_commit", ""),
        "camera": {
            "model": frame.camera_model,
            "lens_model": frame.lens_model,
            "lens_code_6bit": frame.lens_code_6bit,
            "shutter_speed": frame.shutter_speed,
            "aperture": frame.aperture,
            "iso": frame.iso,
            "captured_at": frame.captured_at,
        },
        "darkroom_params": params.normalized().model_dump(),
        "telemetry": telemetry,
    }
    recipe_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
