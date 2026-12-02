"""Disk threshold enforcement, roll directory management, orphan chunk GC, and ZIP streaming."""

from __future__ import annotations

import contextlib
import os
import re
import shutil
import tempfile
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import UploadSession
from app.schemas import StorageStatusResponse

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
