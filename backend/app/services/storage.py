"""Disk threshold enforcement, roll directory management, orphan/empty-roll GC, and Immich coexisting hardlinks."""

from __future__ import annotations

import contextlib
import logging
import os
import re
import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings
from app.models import Frame, Roll, UploadSession
from app.schemas import BorderMode, StorageStatusResponse

logger = logging.getLogger(__name__)

_SLUG_CLEAN_RE = re.compile(r"[^A-Za-z0-9_-]+")


def sanitize_roll_slug(title: str, existing_slugs: set[str]) -> str:
    """Build a human-readable date-prefixed directory slug (ADR / PRD §7.1)."""
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    clean = _SLUG_CLEAN_RE.sub("-", title.strip()).strip("-_") or "Roll"
    base = f"{today}_{clean[:80]}"
    candidate = base
    suffix = 2
    while candidate in existing_slugs:
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate


def ensure_data_dirs(settings: Settings) -> None:
    """Create DATA_ROOT top-level directories if missing."""
    for path in (
        settings.data_root,
        settings.db_dir,
        settings.db_dir / "backups",
        settings.rolls_dir,
        settings.profiles_dir,
        settings.immich_prints_dir,
        settings.vault_cache_dir,
    ):
        path.mkdir(parents=True, exist_ok=True)


def create_roll_dirs(settings: Settings, slug: str) -> Path:
    """Create raw/, latent/, proxy/, contact/, prints/ subdirectories for a roll."""
    roll_dir = settings.rolls_dir / slug
    for sub in ("raw", "latent", "proxy", "contact", "prints"):
        (roll_dir / sub).mkdir(parents=True, exist_ok=True)
    return roll_dir


def get_storage_status(settings: Settings) -> StorageStatusResponse:
    """Inspect DATA_ROOT disk usage and whether < 20 GiB circuit breaker applies."""
    settings.data_root.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(settings.data_root)
    gib = 1024.0**3
    total_gb = round(usage.total / gib, 2)
    free_gb = round(usage.free / gib, 2)
    return StorageStatusResponse(
        data_root=str(settings.data_root),
        total_gb=total_gb,
        free_gb=free_gb,
        min_free_gb=settings.disk_min_free_gb,
        low_disk_halted=free_gb < settings.disk_min_free_gb,
    )


def ensure_min_free_disk(settings: Settings) -> StorageStatusResponse:
    """Reject uploads with HTTP 507 when free disk space drops below threshold."""
    info = get_storage_status(settings)
    if info.low_disk_halted:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail=(
                f"Insufficient storage on {info.data_root}: "
                f"{info.free_gb:.2f} GiB free < {info.min_free_gb:.2f} GiB required."
            ),
        )
    return info


def expected_immich_filename(frame: Frame, edition: BorderMode = "none") -> str | None:
    """Single source of truth for Immich hardlink filename across storage & deep-link resolver."""
    if not frame.print_relpath:
        return None
    master_path = Path(frame.print_relpath)
    prefix = f"{frame.frame_number}_"
    if edition == "paper":
        return f"{prefix}{master_path.stem}_paper{master_path.suffix}"
    if edition == "35mm":
        return f"{prefix}{master_path.stem}_35mm{master_path.suffix}"
    return f"{prefix}{master_path.name}"


def _base_media_name(name: str) -> str:
    """Strip trailing `.xmp` sidecar extension (case-insensitive) to match its owning media file."""
    return name[:-4] if name.lower().endswith(".xmp") else name


def _is_edition_filename(name: str, edition: Literal["paper", "35mm"]) -> bool:
    stem = Path(_base_media_name(name)).stem
    return stem.endswith(f"_{edition}")


def sync_immich_master_hardlink(
    settings: Settings,
    roll_slug: str,
    frame: Frame,
) -> Path | None:
    """Maintain zero-space POSIX hardlink for the full-bleed 24MP master without disturbing specialty editions."""
    if not frame.print_relpath:
        return None
    source_path = settings.data_root / frame.print_relpath
    if not source_path.exists():
        return None

    filename = expected_immich_filename(frame, "none")
    if filename is None:
        return None

    dest_dir = settings.immich_prints_dir / roll_slug
    dest_dir.mkdir(parents=True, exist_ok=True)

    prefix = f"{frame.frame_number}_"
    for existing in dest_dir.iterdir():
        if not existing.is_file() or not existing.name.startswith(prefix):
            continue
        if _is_edition_filename(existing.name, "paper") or _is_edition_filename(
            existing.name, "35mm"
        ):
            continue
        if (
            existing.name.lower().endswith(".xmp")
            and _base_media_name(existing.name) == filename
        ):
            # Preserve Immich `.jpg.xmp` sidecar (tags & user-authored stories) on same-stock re-enlarge.
            continue
        with contextlib.suppress(FileNotFoundError):
            existing.unlink()

    dest_path = dest_dir / filename
    os.link(source_path, dest_path)
    return dest_path


def sync_immich_print_hardlink(
    settings: Settings,
    roll_slug: str,
    frame: Frame,
) -> Path | None:
    """Backwards-compatible alias for syncing the full-bleed 24MP master hardlink."""
    return sync_immich_master_hardlink(settings, roll_slug, frame)


def sync_immich_edition_hardlink(
    settings: Settings,
    roll_slug: str,
    frame: Frame,
    edition: Literal["paper", "35mm"],
    source_path: Path,
) -> Path:
    """Maintain a coexisting zero-space POSIX hardlink for a specialty edition (`_paper` / `_35mm`)."""
    if not source_path.is_file():
        raise FileNotFoundError(f"Edition source file missing: {source_path}")

    filename = expected_immich_filename(frame, edition)
    if filename is None:
        raise ValueError("Frame has no print master filename.")

    dest_dir = settings.immich_prints_dir / roll_slug
    dest_dir.mkdir(parents=True, exist_ok=True)

    prefix = f"{frame.frame_number}_"
    for existing in dest_dir.iterdir():
        if not existing.is_file() or not existing.name.startswith(prefix):
            continue
        if not _is_edition_filename(existing.name, edition):
            continue
        if (
            existing.name.lower().endswith(".xmp")
            and _base_media_name(existing.name) == filename
        ):
            continue
        with contextlib.suppress(FileNotFoundError):
            existing.unlink()

    dest_path = dest_dir / filename
    os.link(source_path, dest_path)
    return dest_path


def remove_immich_edition_hardlink(
    settings: Settings,
    roll_slug: str,
    frame_number: str,
    edition: Literal["paper", "35mm"],
) -> None:
    """Remove a single specialty edition hardlink (`_paper` / `_35mm`) without touching the master."""
    dest_dir = settings.immich_prints_dir / roll_slug
    if not dest_dir.exists():
        return
    prefix = f"{frame_number}_"
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith(prefix) and _is_edition_filename(
            existing.name, edition
        ):
            with contextlib.suppress(FileNotFoundError):
                existing.unlink()
    with contextlib.suppress(OSError):
        if not any(dest_dir.iterdir()):
            dest_dir.rmdir()


def remove_immich_print_hardlink(
    settings: Settings,
    roll_slug: str,
    frame_number: str,
) -> None:
    """Remove all frame hardlinks (master + paper + 35mm) from immich-prints/<roll_slug>/ and prune if empty."""
    dest_dir = settings.immich_prints_dir / roll_slug
    if not dest_dir.exists():
        return
    prefix = f"{frame_number}_"
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith(prefix):
            with contextlib.suppress(FileNotFoundError):
                existing.unlink()
    with contextlib.suppress(OSError):
        if not any(dest_dir.iterdir()):
            dest_dir.rmdir()


def delete_roll_directories(settings: Settings, slug: str) -> None:
    """Atomically rename roll & immich-prints directories to .deleting_<uuid> then rmtree."""
    for target in (settings.rolls_dir / slug, settings.immich_prints_dir / slug):
        if not target.exists():
            continue
        staging = target.parent / f".deleting_{uuid4().hex}"
        try:
            os.rename(target, staging)
        except Exception as exc:
            logger.error("Failed to stage directory %s for deletion: %s", target, exc)
            staging = target
        try:
            shutil.rmtree(staging)
        except Exception as exc:
            logger.error("Failed to remove roll directory %s: %s", staging, exc)


def cleanup_orphan_uploads(db: Session, settings: Settings) -> int:
    """Remove upload chunk directories and sessions older than UPLOAD_SESSION_TTL_HOURS."""
    cutoff = datetime.now(UTC) - timedelta(hours=settings.upload_session_ttl_hours)
    sessions = db.scalars(
        select(UploadSession).where(UploadSession.status.in_(("uploading", "aborted", "failed")))
    ).all()
    removed = 0
    for sess in sessions:
        updated_at = sess.updated_at
        if updated_at.tzinfo is None:
            updated_at = updated_at.replace(tzinfo=UTC)
        if updated_at < cutoff:
            chunk_dir = settings.tmp_uploads_dir / sess.id
            if chunk_dir.exists():
                shutil.rmtree(chunk_dir, ignore_errors=True)
            sess.status = "expired"
            removed += 1

    # Also clean orphan tmp directories that have no active session row
    if settings.tmp_uploads_dir.exists():
        active_ids = set(
            db.scalars(
                select(UploadSession.id).where(UploadSession.status == "uploading")
            ).all()
        )
        cutoff_ts = cutoff.timestamp()
        for entry in settings.tmp_uploads_dir.iterdir():
            if not entry.is_dir():
                continue
            if entry.name not in active_ids and entry.stat().st_mtime < cutoff_ts:
                shutil.rmtree(entry, ignore_errors=True)
                removed += 1

    db.commit()
    return removed


def cleanup_empty_rolls(db: Session, settings: Settings) -> int:
    """Garbage-collect abandoned empty rolls (24h overflow rolls, 7d user rolls) without active uploads."""
    now = datetime.now(UTC)
    overflow_cutoff = now - timedelta(hours=settings.overflow_empty_roll_gc_hours)
    regular_cutoff = now - timedelta(days=settings.empty_roll_gc_days)

    active_upload_roll_ids: set[str] = set()
    for orig_id, target_id in db.execute(
        select(UploadSession.roll_id, UploadSession.target_roll_id).where(
            UploadSession.status == "uploading"
        )
    ).all():
        active_upload_roll_ids.add(orig_id)
        active_upload_roll_ids.add(target_id)

    rolls = db.scalars(select(Roll).options(selectinload(Roll.frames))).all()
    removed = 0
    slugs_to_delete: list[str] = []
    for roll in rolls:
        if roll.frames or roll.id in active_upload_roll_ids:
            continue
        updated = roll.updated_at or roll.created_at
        updated = updated.replace(tzinfo=UTC) if updated.tzinfo is None else updated.astimezone(UTC)
        cutoff = overflow_cutoff if roll.auto_created else regular_cutoff
        if updated >= cutoff:
            continue

        db.execute(
            delete(UploadSession).where(
                (UploadSession.roll_id == roll.id) | (UploadSession.target_roll_id == roll.id)
            )
        )
        slugs_to_delete.append(roll.slug)
        db.delete(roll)
        removed += 1

    if removed:
        db.commit()
        for slug in slugs_to_delete:
            delete_roll_directories(settings, slug)
    return removed


def cleanup_vault_cache(settings: Settings) -> int:
    """Prune stale Server Vault thumbnail cache files and expired vault_* chunked upload dirs."""
    removed = 0
    now = datetime.now(UTC)

    if settings.vault_cache_dir.exists():
        cache_cutoff_ts = (now - timedelta(days=settings.vault_cache_ttl_days)).timestamp()
        for entry in settings.vault_cache_dir.iterdir():
            if not entry.is_file():
                continue
            with contextlib.suppress(OSError):
                if entry.stat().st_mtime < cache_cutoff_ts:
                    entry.unlink()
                    removed += 1

    if settings.tmp_uploads_dir.exists():
        upload_cutoff_ts = (now - timedelta(hours=settings.upload_session_ttl_hours)).timestamp()
        for entry in settings.tmp_uploads_dir.iterdir():
            if not entry.is_dir() or not entry.name.startswith("vault_"):
                continue
            with contextlib.suppress(OSError):
                if entry.stat().st_mtime < upload_cutoff_ts:
                    shutil.rmtree(entry, ignore_errors=True)
                    removed += 1

    return removed


def collect_active_immich_filenames(frame: Frame) -> list[str]:
    """Return active Immich export filenames (master, paper, 35mm) linked for a frame."""
    names: list[str] = []
    if not frame.print_relpath:
        return names
    master_name = expected_immich_filename(frame, "none")
    if master_name:
        names.append(master_name)
    if getattr(frame, "immich_paper_enabled", False):
        paper_name = expected_immich_filename(frame, "paper")
        if paper_name:
            names.append(paper_name)
    if getattr(frame, "immich_35mm_enabled", False):
        film35_name = expected_immich_filename(frame, "35mm")
        if film35_name:
            names.append(film35_name)
    return names


def safe_unlink(path: Path | None) -> None:
    """Remove a file if it exists without failing."""
    if path is None:
        return
    with contextlib.suppress(FileNotFoundError):
        os.unlink(path)
