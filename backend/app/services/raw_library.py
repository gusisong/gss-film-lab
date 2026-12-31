"""Unified RawFiles authoritative library: _Inbox auto-archiving, global SHA-256 dedup, and index sync."""

from __future__ import annotations

import contextlib
import logging
import os
import re
import shutil
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import RawLibraryAsset
from app.services.dng_validator import SUPPORTED_RAW_EXTENSIONS, inspect_raw_file_fast
from app.services.ingest import compute_file_sha256, safe_filename

logger = logging.getLogger(__name__)

INBOX_DIR_NAME = "_Inbox"
ARCHIVE_IMAGE_DIR = "Image"
_CAPTURE_DATE_RE = re.compile(r"^(\d{4})[:-](\d{2})[:-](\d{2})")
_IGNORED_DIR_NAMES = frozenset({"@eaDir", ".Trash-1000", "#recycle", ".vscode", "Video"})
_IGNORED_FILE_NAMES = frozenset({".DS_Store", "Thumbs.db"})


@dataclass(frozen=True)
class ArchiveResult:
    relpath: str
    archived: bool
    duplicate: bool
    sha256: str
    capture_date: str


@dataclass(frozen=True)
class SweepSummary:
    archived: int = 0
    duplicates_dropped: int = 0
    pending_settling: int = 0
    errors: int = 0
    archived_relpaths: tuple[str, ...] = ()


@dataclass(frozen=True)
class SyncSummary:
    sweep: SweepSummary
    indexed_added_or_updated: int = 0
    pruned: int = 0


def is_ignored_name(name: str) -> bool:
    return (
        not name
        or name.startswith(".")
        or name.startswith("._")
        or name in _IGNORED_FILE_NAMES
        or name.endswith(".part")
        or name.endswith(".uploading")
        or name.endswith(".tmp")
    )


def extract_capture_date(captured_at: str, mtime_ns: int) -> str:
    """Return YYYY-MM-DD from EXIF wall-clock (zero UTC shift), falling back to local mtime."""
    match = _CAPTURE_DATE_RE.match((captured_at or "").strip())
    if match:
        y, m, d = match.group(1), match.group(2), match.group(3)
        if 1970 <= int(y) <= 2100 and 1 <= int(m) <= 12 and 1 <= int(d) <= 31:
            return f"{y}-{m}-{d}"
    if mtime_ns > 0:
        try:
            return datetime.fromtimestamp(mtime_ns / 1_000_000_000).strftime("%Y-%m-%d")
        except (OSError, OverflowError, ValueError):
            pass
    return "UNDATED"


def match_library_ownership(path: Path, lib_root: Path, *, is_dir: bool) -> None:
    """Align files/dirs created inside Docker (root) to host RawFiles owner for SFTP/SMB/Lightroom."""
    try:
        st = lib_root.stat()
        os.chmod(path, 0o2775 if is_dir else 0o664)
        if os.geteuid() == 0 and (st.st_uid != 0 or st.st_gid != 0):
            os.chown(path, st.st_uid, st.st_gid)
    except OSError:
        pass


def ensure_raw_library_dirs(settings: Settings) -> None:
    """Ensure _Inbox and Image subdirectories exist inside the authoritative RawFiles root."""
    lib_root = settings.effective_raw_library_dir
    if settings.raw_library_dir is None:
        lib_root.mkdir(parents=True, exist_ok=True)
    if not lib_root.is_dir():
        return
    for sub in (INBOX_DIR_NAME, ARCHIVE_IMAGE_DIR):
        target = lib_root / sub
        if not target.exists():
            with contextlib.suppress(OSError):
                target.mkdir(parents=True, exist_ok=True)
                match_library_ownership(target, lib_root, is_dir=True)


def _target_rel_dir(capture_date: str) -> str:
    if capture_date != "UNDATED" and len(capture_date) == 10:
        return f"{ARCHIVE_IMAGE_DIR}/{capture_date[:4]}/{capture_date}"
    return f"{ARCHIVE_IMAGE_DIR}/Undated"


def _ensure_dirs_with_ownership(lib_root: Path, rel_dir: str) -> Path:
    cur = lib_root
    for part in rel_dir.split("/"):
        if not part:
            continue
        cur = cur / part
        if not cur.exists():
            cur.mkdir(parents=False, exist_ok=True)
            match_library_ownership(cur, lib_root, is_dir=True)
    return cur


def _ensure_sha256_for_size_matches(db: Session, lib_root: Path, target_size: int) -> None:
    """Lazily compute SHA-256 for any previously unhashed legacy asset sharing the exact byte size."""
    candidates = db.scalars(
        select(RawLibraryAsset).where(
            RawLibraryAsset.file_size_bytes == target_size,
            RawLibraryAsset.sha256.is_(None),
        )
    ).all()
    dirty = False
    for row in candidates:
        fpath = lib_root / row.relpath
        if not fpath.is_file():
            continue
        try:
            row.sha256 = compute_file_sha256(fpath)
            dirty = True
        except OSError:
            continue
    if dirty:
        db.commit()


def _upsert_asset_row(
    db: Session,
    *,
    relpath: str,
    sha256: str | None,
    file_size_bytes: int,
    mtime_ns: int,
    ext: str,
    importable: bool,
    unsupported_reason: str | None,
    camera_model: str,
    captured_at: str,
    capture_date: str,
    has_preview: bool,
) -> RawLibraryAsset:
    row = db.get(RawLibraryAsset, relpath)
    if row is None:
        row = RawLibraryAsset(
            relpath=relpath,
            sha256=sha256,
            file_size_bytes=file_size_bytes,
            mtime_ns=mtime_ns,
            ext=ext,
            importable=importable,
            unsupported_reason=unsupported_reason,
            camera_model=camera_model,
            captured_at=captured_at,
            capture_date=capture_date,
            has_preview=has_preview,
        )
        db.add(row)
    else:
        if sha256 is not None:
            row.sha256 = sha256
        row.file_size_bytes = file_size_bytes
        row.mtime_ns = mtime_ns
        row.ext = ext
        row.importable = importable
        row.unsupported_reason = unsupported_reason
        row.camera_model = camera_model
        row.captured_at = captured_at
        row.capture_date = capture_date
        row.has_preview = has_preview
    return row


def _dedupe_disk_target_path(
    lib_root: Path,
    dest_dir: Path,
    clean_name: str,
    sha256: str,
) -> tuple[Path, bool]:
    """Return (dest_path, already_exists_with_same_sha)."""
    stem = Path(clean_name).stem
    suffix = Path(clean_name).suffix
    primary = dest_dir / clean_name
    if not primary.exists():
        return primary, False
    try:
        if compute_file_sha256(primary) == sha256:
            return primary, True
    except OSError:
        pass
    disambiguated = dest_dir / f"{stem}_{sha256[:8]}{suffix}"
    if disambiguated.exists():
        try:
            if compute_file_sha256(disambiguated) == sha256:
                return disambiguated, True
        except OSError:
            pass
        return dest_dir / f"{stem}_{sha256[:12]}{suffix}", False
    return disambiguated, False


def archive_file_to_raw_library(
    db: Session,
    settings: Settings,
    source_path: Path,
    original_filename: str,
    *,
    mode: Literal["move", "copy"],
    precomputed_sha256: str | None = None,
) -> ArchiveResult:
    """Archive a RAW/DNG into RawFiles/Image/YYYY/YYYY-MM-DD/ with global SHA-256 1:1 dedup."""
    lib_root = settings.effective_raw_library_dir
    ensure_raw_library_dirs(settings)

    st_src = source_path.stat()
    sha = precomputed_sha256 or compute_file_sha256(source_path)
    info = inspect_raw_file_fast(source_path)
    capture_date = extract_capture_date(info.captured_at, st_src.st_mtime_ns)

    # Ensure global SHA-256 uniqueness across indexed library (including same-size legacy files)
    _ensure_sha256_for_size_matches(db, lib_root, int(st_src.st_size))
    existing = db.scalar(select(RawLibraryAsset).where(RawLibraryAsset.sha256 == sha))
    if existing is not None:
        existing_file = lib_root / existing.relpath
        if existing_file.is_file():
            if mode == "move":
                with contextlib.suppress(OSError):
                    source_path.unlink()
            return ArchiveResult(
                relpath=existing.relpath,
                archived=False,
                duplicate=True,
                sha256=sha,
                capture_date=existing.capture_date,
            )
        # Stale DB record whose file was removed outside Film Lab
        db.delete(existing)
        db.commit()

    rel_dir = _target_rel_dir(capture_date)
    dest_dir = _ensure_dirs_with_ownership(lib_root, rel_dir)
    clean_name = safe_filename(original_filename)
    dest_path, same_sha_on_disk = _dedupe_disk_target_path(lib_root, dest_dir, clean_name, sha)
    relpath = str(dest_path.relative_to(lib_root)).replace("\\", "/")

    if same_sha_on_disk:
        if mode == "move":
            with contextlib.suppress(OSError):
                source_path.unlink()
        st_dest = dest_path.stat()
        _upsert_asset_row(
            db,
            relpath=relpath,
            sha256=sha,
            file_size_bytes=int(st_dest.st_size),
            mtime_ns=int(st_dest.st_mtime_ns),
            ext=info.ext,
            importable=info.importable,
            unsupported_reason=info.unsupported_reason,
            camera_model=info.camera_model,
            captured_at=info.captured_at,
            capture_date=capture_date,
            has_preview=info.has_preview,
        )
        db.commit()
        return ArchiveResult(
            relpath=relpath,
            archived=False,
            duplicate=True,
            sha256=sha,
            capture_date=capture_date,
        )

    if mode == "move":
        try:
            os.replace(source_path, dest_path)
        except OSError:
            shutil.move(str(source_path), str(dest_path))
    else:
        tmp_dest = dest_dir / f".archiving_{uuid4().hex}.tmp"
        try:
            shutil.copy2(source_path, tmp_dest)
            os.replace(tmp_dest, dest_path)
        finally:
            if tmp_dest.exists():
                with contextlib.suppress(OSError):
                    tmp_dest.unlink()

    match_library_ownership(dest_path, lib_root, is_dir=False)
    st_dest = dest_path.stat()
    _upsert_asset_row(
        db,
        relpath=relpath,
        sha256=sha,
        file_size_bytes=int(st_dest.st_size),
        mtime_ns=int(st_dest.st_mtime_ns),
        ext=info.ext,
        importable=info.importable,
        unsupported_reason=info.unsupported_reason,
        camera_model=info.camera_model,
        captured_at=info.captured_at,
        capture_date=capture_date,
        has_preview=info.has_preview,
    )
    db.commit()
    return ArchiveResult(
        relpath=relpath,
        archived=True,
        duplicate=False,
        sha256=sha,
        capture_date=capture_date,
    )


def _prune_empty_inbox_subdirs(inbox_dir: Path) -> None:
    if not inbox_dir.is_dir():
        return
    for root, dirs, _files in os.walk(inbox_dir, topdown=False):
        root_path = Path(root)
        if root_path == inbox_dir:
            continue
        with contextlib.suppress(OSError):
            if not any(root_path.iterdir()):
                root_path.rmdir()
        del dirs


def sweep_inbox(
    db: Session,
    settings: Settings,
    *,
    settle_seconds: int | None = None,
) -> SweepSummary:
    """Move settled RAW files from _Inbox/ into Image/YYYY/YYYY-MM-DD/ with global SHA-256 dedup."""
    lib_root = settings.effective_raw_library_dir
    inbox_dir = lib_root / INBOX_DIR_NAME
    if not inbox_dir.is_dir():
        return SweepSummary()

    min_age = (
        settings.raw_library_inbox_settle_seconds if settle_seconds is None else settle_seconds
    )
    now_ts = time.time()
    archived = 0
    duplicates_dropped = 0
    pending_settling = 0
    errors = 0
    archived_relpaths: list[str] = []

    candidates: list[Path] = []
    for root, dirs, files in os.walk(inbox_dir):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in _IGNORED_DIR_NAMES]
        for fname in files:
            if is_ignored_name(fname):
                continue
            fpath = Path(root) / fname
            if fpath.suffix.lower() not in SUPPORTED_RAW_EXTENSIONS:
                continue
            candidates.append(fpath)

    for fpath in sorted(candidates):
        try:
            st = fpath.stat()
            if st.st_size <= 0 or (min_age > 0 and now_ts - st.st_mtime < min_age):
                pending_settling += 1
                continue
            res = archive_file_to_raw_library(
                db,
                settings,
                fpath,
                fpath.name,
                mode="move",
            )
            if res.duplicate:
                duplicates_dropped += 1
            elif res.archived:
                archived += 1
                archived_relpaths.append(res.relpath)
        except Exception as exc:
            logger.warning("Failed to archive inbox file %s: %s", fpath, exc)
            errors += 1

    _prune_empty_inbox_subdirs(inbox_dir)
    return SweepSummary(
        archived=archived,
        duplicates_dropped=duplicates_dropped,
        pending_settling=pending_settling,
        errors=errors,
        archived_relpaths=tuple(archived_relpaths),
    )


def count_inbox_pending(settings: Settings) -> int:
    inbox_dir = settings.effective_raw_library_dir / INBOX_DIR_NAME
    if not inbox_dir.is_dir():
        return 0
    count = 0
    for _root, dirs, files in os.walk(inbox_dir):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in _IGNORED_DIR_NAMES]
        for fname in files:
            if is_ignored_name(fname):
                continue
            if Path(fname).suffix.lower() in SUPPORTED_RAW_EXTENSIONS:
                count += 1
    return count


def sync_raw_library_index(
    db: Session,
    settings: Settings,
    *,
    sweep_first: bool = True,
    settle_seconds: int | None = None,
) -> SyncSummary:
    """Optionally sweep _Inbox, then incrementally index all RAW files in RawFiles (excl. _Inbox)."""
    lib_root = settings.effective_raw_library_dir
    if not lib_root.is_dir():
        return SyncSummary(sweep=SweepSummary())

    sweep_res = (
        sweep_inbox(db, settings, settle_seconds=settle_seconds) if sweep_first else SweepSummary()
    )

    existing_rows: dict[str, RawLibraryAsset] = {
        row.relpath: row for row in db.scalars(select(RawLibraryAsset)).all()
    }
    seen_relpaths: set[str] = set()
    updated = 0

    for root, dirs, files in os.walk(lib_root):
        root_path = Path(root)
        dirs[:] = [
            d
            for d in dirs
            if not d.startswith(".")
            and d != INBOX_DIR_NAME
            and d not in _IGNORED_DIR_NAMES
        ]
        for fname in files:
            if is_ignored_name(fname):
                continue
            fpath = root_path / fname
            if fpath.suffix.lower() not in SUPPORTED_RAW_EXTENSIONS:
                continue
            try:
                st = fpath.stat()
            except OSError:
                continue
            rel = str(fpath.relative_to(lib_root)).replace("\\", "/")
            seen_relpaths.add(rel)

            cur_row = existing_rows.get(rel)
            unchanged = (
                cur_row is not None
                and int(cur_row.mtime_ns) == int(st.st_mtime_ns)
                and int(cur_row.file_size_bytes) == int(st.st_size)
                and (cur_row.ext != "DNG" or cur_row.sha256 is not None)
            )
            if unchanged:
                continue

            info = inspect_raw_file_fast(fpath)
            capture_date = extract_capture_date(info.captured_at, int(st.st_mtime_ns))
            sha: str | None = cur_row.sha256 if (cur_row and cur_row.mtime_ns == st.st_mtime_ns and cur_row.file_size_bytes == st.st_size) else None
            if sha is None and info.ext == "DNG":
                with contextlib.suppress(OSError):
                    sha = compute_file_sha256(fpath)

            _upsert_asset_row(
                db,
                relpath=rel,
                sha256=sha,
                file_size_bytes=int(st.st_size),
                mtime_ns=int(st.st_mtime_ns),
                ext=info.ext,
                importable=info.importable,
                unsupported_reason=info.unsupported_reason,
                camera_model=info.camera_model,
                captured_at=info.captured_at,
                capture_date=capture_date,
                has_preview=info.has_preview,
            )
            updated += 1

    pruned = 0
    proxies_to_unlink: list[Path] = []
    vault_proxies_root = (settings.data_root / "vault_proxies").resolve()
    for rel, row in existing_rows.items():
        if rel not in seen_relpaths:
            if row.linear_proxy_relpath:
                candidate = (settings.data_root / row.linear_proxy_relpath).resolve()
                if candidate.is_relative_to(vault_proxies_root):
                    proxies_to_unlink.append(candidate)
            db.delete(row)
            pruned += 1

    if updated or pruned:
        db.commit()
    for p in proxies_to_unlink:
        with contextlib.suppress(OSError):
            if p.is_file():
                p.unlink()

    return SyncSummary(
        sweep=sweep_res,
        indexed_added_or_updated=updated,
        pruned=pruned,
    )
