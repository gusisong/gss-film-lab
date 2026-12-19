"""Disk threshold enforcement, roll directory management, orphan/empty-roll GC, Immich hardlinks, and ZIP streaming."""

from __future__ import annotations

import contextlib
import logging
import os
import re
import shutil
import tempfile
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings
from app.models import Frame, Roll, UploadSession
from app.schemas import StorageStatusResponse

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
        settings.tmp_uploads_dir,
        settings.profiles_dir,
        settings.immich_prints_dir,
        settings.vault_dir,
        settings.vault_cache_dir,
    ):
        path.mkdir(parents=True, exist_ok=True)


def create_roll_dirs(settings: Settings, slug: str) -> Path:
    """Create raw/, latent/, contact/, prints/ subdirectories for a roll."""
    roll_dir = settings.rolls_dir / slug
    for sub in ("raw", "latent", "contact", "prints"):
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


def sync_immich_print_hardlink(
    settings: Settings,
    roll_slug: str,
    frame: Frame,
) -> Path | None:
    """Maintain zero-space POSIX hardlink in immich-prints/<roll_slug>/ per IMMICH_EXPORT_BORDER."""
    source_rel: str | None = None
    if settings.immich_export_border == "35mm" and frame.print_35mm_relpath:
        candidate = settings.data_root / frame.print_35mm_relpath
        if candidate.exists():
            source_rel = frame.print_35mm_relpath
    if source_rel is None:
        if not frame.print_relpath:
            return None
        candidate = settings.data_root / frame.print_relpath
        if not candidate.exists():
            return None
        source_rel = frame.print_relpath

    source_path = settings.data_root / source_rel
    dest_dir = settings.immich_prints_dir / roll_slug
    dest_dir.mkdir(parents=True, exist_ok=True)

    prefix = f"{frame.frame_number}_"
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith(prefix):
            with contextlib.suppress(FileNotFoundError):
                existing.unlink()

    dest_path = dest_dir / f"{prefix}{source_path.name}"
    os.link(source_path, dest_path)
    return dest_path


IMMICH_CONTACT_SHEET_FILENAME = "00_contact_sheet.jpg"


def sync_immich_contact_sheet_hardlink(
    settings: Settings,
    roll_slug: str,
    sheet_path: Path,
) -> Path | None:
    """Hardlink PrintFile 35-6B contact sheet into immich-prints/<roll_slug>/00_contact_sheet.jpg."""
    if not sheet_path.is_file():
        return None
    dest_dir = settings.immich_prints_dir / roll_slug
    dest_dir.mkdir(parents=True, exist_ok=True)
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith("00_contact_sheet"):
            with contextlib.suppress(FileNotFoundError):
                existing.unlink()
    dest_path = dest_dir / IMMICH_CONTACT_SHEET_FILENAME
    os.link(sheet_path, dest_path)
    return dest_path


def remove_immich_contact_sheet_hardlink(
    settings: Settings,
    roll_slug: str,
) -> None:
    """Remove 00_contact_sheet.jpg from immich-prints/<roll_slug>/ and prune directory if empty."""
    dest_dir = settings.immich_prints_dir / roll_slug
    if not dest_dir.exists():
        return
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith("00_contact_sheet"):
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
    """Remove frame hardlinks from immich-prints/<roll_slug>/ and prune cover-only or empty dir."""
    dest_dir = settings.immich_prints_dir / roll_slug
    if not dest_dir.exists():
        return
    prefix = f"{frame_number}_"
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.name.startswith(prefix):
            with contextlib.suppress(FileNotFoundError):
                existing.unlink()
    remaining = [p for p in dest_dir.iterdir() if p.is_file()]
    if remaining and all(p.name.startswith("00_contact_sheet") for p in remaining):
        for p in remaining:
            with contextlib.suppress(FileNotFoundError):
                p.unlink()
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


def iter_zip_entries_file(entries: list[tuple[str, bytes | Path]]) -> Iterator[bytes]:
    """Stream a ZIP archive via SpooledTemporaryFile to bound memory on 24MP rolls."""
    with tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024) as tmp:
        with zipfile.ZipFile(tmp, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for arcname, source in entries:
                if isinstance(source, Path):
                    zf.write(source, arcname=arcname)
                else:
                    zf.writestr(arcname, source)
        tmp.seek(0)
        while True:
            chunk = tmp.read(65536)
            if not chunk:
                break
            yield chunk


def safe_unlink(path: Path | None) -> None:
    """Remove a file if it exists without failing."""
    if path is None:
        return
    with contextlib.suppress(FileNotFoundError):
        os.unlink(path)
