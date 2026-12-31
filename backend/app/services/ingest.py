"""Shared DNG ingestion helpers for chunked local uploads and Server Vault imports."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import Frame, Roll
from app.schemas import MAX_FRAMES_PER_ROLL, DarkroomParams
from app.services.dng_validator import (
    DngMetadata,
    generate_safelight_latent_jpeg,
    generate_thumb_jpeg,
    validate_and_inspect_dng,
)
from app.services.linear_proxy import (
    LINEAR_PROXY_EXT_V3,
    _estimate_as_shot_kelvin_from_file,
    is_current_linear_proxy_relpath,
)
from app.services.storage import create_roll_dirs, ensure_min_free_disk, sanitize_roll_slug

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_SPLIT_SUFFIX_RE = re.compile(r"^(.*?)(?:\s+#(\d+))?$")


@dataclass(frozen=True)
class IngestResult:
    frame: Frame
    target_roll: Roll
    duplicate: bool
    hardlinked: bool


def safe_filename(name: str) -> str:
    base = Path(name).name
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._")
    return cleaned or "frame.DNG"


def base_roll_title(title: str) -> str:
    m = _SPLIT_SUFFIX_RE.match(title.strip())
    return (m.group(1) if m else title).strip() or "Roll"


def compute_file_sha256(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            block = fh.read(1024 * 1024)
            if not block:
                break
            hasher.update(block)
    return hasher.hexdigest()


def find_or_create_target_roll(db: Session, settings: Settings, origin_roll: Roll) -> Roll:
    """Return origin_roll if it has < 36 slots reserved/used, else auto-split to `<title> #2`..."""
    btitle = base_roll_title(origin_roll.title)

    candidates: list[Roll] = [origin_roll]
    idx = 2
    while True:
        next_title = f"{btitle} #{idx}"
        existing = db.scalar(
            select(Roll).where(Roll.title == next_title).order_by(Roll.created_at.asc())
        )
        if existing is None:
            break
        candidates.append(existing)
        idx += 1

    for candidate in candidates:
        frame_count = int(
            db.scalar(select(func.count(Frame.id)).where(Frame.roll_id == candidate.id)) or 0
        )
        max_idx = int(
            db.scalar(select(func.max(Frame.frame_index)).where(Frame.roll_id == candidate.id))
            or 0
        )
        if max(frame_count, max_idx) < MAX_FRAMES_PER_ROLL:
            return candidate

    new_title = f"{btitle} #{idx}"
    existing_slugs = set(db.scalars(select(Roll.slug)).all())
    slug = sanitize_roll_slug(new_title, existing_slugs)
    create_roll_dirs(settings, slug)
    overflow = Roll(
        slug=slug,
        title=new_title,
        default_stock=origin_roll.default_stock,
        output_medium=origin_roll.output_medium,
        stock_locked=origin_roll.stock_locked,
        exposure_rating=origin_roll.exposure_rating,
        process_mode=origin_roll.process_mode,
        auto_exposure=bool(origin_roll.auto_exposure),
        auto_created=True,
    )
    db.add(overflow)
    db.commit()
    db.refresh(overflow)
    return overflow


def roll_family_ids(db: Session, origin_roll: Roll) -> list[str]:
    btitle = base_roll_title(origin_roll.title)
    return list(
        db.scalars(
            select(Roll.id).where(
                (Roll.id == origin_roll.id) | (Roll.title.like(f"{btitle} #%"))
            )
        ).all()
    )


def find_duplicate_frame_init(
    db: Session,
    origin_roll: Roll,
    *,
    filename: str,
    total_size: int,
    sha256: str | None,
) -> Frame | None:
    rids = roll_family_ids(db, origin_roll)
    if not rids:
        return None
    if sha256:
        match_sha = db.scalar(
            select(Frame).where(Frame.roll_id.in_(rids), Frame.sha256 == sha256)
        )
        if match_sha is not None:
            return match_sha
    return db.scalar(
        select(Frame).where(
            Frame.roll_id.in_(rids),
            Frame.original_filename == filename,
            Frame.file_size_bytes == total_size,
        )
    )


def find_duplicate_frame_sha(db: Session, origin_roll: Roll, sha256: str) -> Frame | None:
    rids = roll_family_ids(db, origin_roll)
    if not rids:
        return None
    return db.scalar(select(Frame).where(Frame.roll_id.in_(rids), Frame.sha256 == sha256))


def ingest_dng_file_to_roll(
    db: Session,
    settings: Settings,
    origin_roll: Roll,
    source_path: Path,
    original_filename: str,
    *,
    mode: Literal["move", "link_or_copy"],
    target_roll_hint: Roll | None = None,
    precomputed_sha256: str | None = None,
    precomputed_meta: DngMetadata | None = None,
    precomputed_latent: tuple[bytes, bytes] | None = None,
    prewarmed_proxy_path: Path | None = None,
) -> IngestResult:
    """Validate, deduplicate, place (move or hardlink/copy), and register a DNG in a roll."""
    ensure_min_free_disk(settings)

    if origin_roll.raw_purged:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Roll raw DNGs have been purged; cannot ingest new frames.",
        )

    file_size = source_path.stat().st_size
    if file_size > settings.max_dng_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File size {file_size} exceeds {settings.max_dng_bytes} byte limit.",
        )

    clean_name = safe_filename(original_filename)
    actual_sha = precomputed_sha256 or compute_file_sha256(source_path)

    dup_frame = find_duplicate_frame_sha(db, origin_roll, actual_sha)
    if dup_frame is not None:
        dup_roll = db.get(Roll, dup_frame.roll_id) or origin_roll
        return IngestResult(
            frame=dup_frame,
            target_roll=dup_roll,
            duplicate=True,
            hardlinked=False,
        )

    meta = precomputed_meta or validate_and_inspect_dng(source_path)
    if precomputed_latent is not None:
        latent_bytes, latent_thumb_bytes = precomputed_latent
    else:
        latent_bytes = generate_safelight_latent_jpeg(
            meta.embedded_preview_jpeg,
            orientation=meta.orientation,
        )
        latent_thumb_bytes = generate_thumb_jpeg(latent_bytes, long_edge=320, quality=80)

    target_roll = db.get(Roll, target_roll_hint.id) if target_roll_hint is not None else None

    if target_roll is None:
        target_roll = find_or_create_target_roll(db, settings, origin_roll)

    frame_count = int(
        db.scalar(select(func.count(Frame.id)).where(Frame.roll_id == target_roll.id)) or 0
    )
    max_idx = int(
        db.scalar(select(func.max(Frame.frame_index)).where(Frame.roll_id == target_roll.id)) or 0
    )
    next_index = max_idx + 1
    if frame_count >= MAX_FRAMES_PER_ROLL or next_index > MAX_FRAMES_PER_ROLL:
        target_roll = find_or_create_target_roll(db, settings, origin_roll)
        max_idx = int(
            db.scalar(select(func.max(Frame.frame_index)).where(Frame.roll_id == target_roll.id))
            or 0
        )
        next_index = max_idx + 1

    frame_number = f"{next_index:02d}A"
    roll_dir = create_roll_dirs(settings, target_roll.slug)

    raw_dest = roll_dir / "raw" / clean_name
    if raw_dest.exists():
        raw_dest = roll_dir / "raw" / f"{Path(clean_name).stem}_{frame_number}.DNG"
    latent_dest = roll_dir / "latent" / f"{raw_dest.stem}.jpg"
    latent_thumb_dest = roll_dir / "latent" / f"{raw_dest.stem}_thumb.jpg"

    hardlinked = False
    if mode == "move":
        shutil.move(str(source_path), str(raw_dest))
    else:
        try:
            os.link(source_path, raw_dest)
            hardlinked = True
        except OSError:
            shutil.copy2(source_path, raw_dest)
            hardlinked = False

    latent_dest.write_bytes(latent_bytes)
    latent_thumb_dest.write_bytes(latent_thumb_bytes)

    linear_proxy_relpath: str | None = None
    as_shot_kelvin: float | None = None
    if (
        prewarmed_proxy_path is not None
        and is_current_linear_proxy_relpath(prewarmed_proxy_path.name)
        and prewarmed_proxy_path.is_file()
    ):
        proxy_dest = roll_dir / "proxy" / f"{raw_dest.stem}{LINEAR_PROXY_EXT_V3}"
        try:
            if proxy_dest.exists():
                proxy_dest.unlink()
            try:
                os.link(prewarmed_proxy_path, proxy_dest)
            except OSError:
                shutil.copy2(prewarmed_proxy_path, proxy_dest)
            linear_proxy_relpath = str(proxy_dest.relative_to(settings.data_root))
            as_shot_kelvin = _estimate_as_shot_kelvin_from_file(raw_dest)
        except OSError:
            linear_proxy_relpath = None
            as_shot_kelvin = None

    default_params = DarkroomParams(
        stock=target_roll.default_stock,  # type: ignore[arg-type]
        output_medium=target_roll.output_medium,  # type: ignore[arg-type]
        exposure_rating=target_roll.exposure_rating,  # type: ignore[arg-type]
        process_mode=target_roll.process_mode,  # type: ignore[arg-type]
        auto_exposure=bool(target_roll.auto_exposure),
    ).normalized()
    frame = Frame(
        roll_id=target_roll.id,
        frame_index=next_index,
        frame_number=frame_number,
        original_filename=clean_name,
        sha256=actual_sha,
        file_size_bytes=file_size,
        camera_model=meta.camera_model,
        lens_model=meta.lens_model,
        lens_code_6bit=meta.lens_code_6bit,
        shutter_speed=meta.shutter_speed,
        aperture=meta.aperture,
        iso=meta.iso,
        captured_at=meta.captured_at,
        width=meta.width,
        height=meta.height,
        selected_for_print=True,
        params_json=default_params.model_dump_json(),
        status="latent_ready",
        print_dirty=False,
        render_generation=1,
        border_35mm_status="none",
        raw_relpath=str(raw_dest.relative_to(settings.data_root)),
        latent_relpath=str(latent_dest.relative_to(settings.data_root)),
        latent_thumb_relpath=str(latent_thumb_dest.relative_to(settings.data_root)),
        linear_proxy_relpath=linear_proxy_relpath,
        as_shot_kelvin=as_shot_kelvin,
    )
    db.add(frame)
    db.commit()
    db.refresh(frame)
    return IngestResult(
        frame=frame,
        target_roll=target_roll,
        duplicate=False,
        hardlinked=hardlinked,
    )
