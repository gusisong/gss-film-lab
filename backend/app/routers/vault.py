"""Read-only RAW Library API: timeline/folder browsing, 1:1 SHA-256 matching, cached previews, and batch import."""

from __future__ import annotations

import asyncio
import hashlib
import os
import re
import shutil
from collections import defaultdict
from pathlib import Path
from typing import Literal
from urllib.parse import quote
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings, VaultRoot
from app.db import get_db
from app.models import Frame, RawLibraryAsset, Roll
from app.schemas import (
    BackgroundJobRecord,
    VaultBreadcrumb,
    VaultBrowseResponse,
    VaultCameraOption,
    VaultDirEntry,
    VaultFileEntry,
    VaultImportItemResult,
    VaultImportRequest,
    VaultImportResponse,
    VaultRootRecord,
    VaultTimelineDayGroup,
    VaultTimelineResponse,
)
from app.services.background_jobs import BackgroundJobManager
from app.services.dng_validator import (
    SUPPORTED_RAW_EXTENSIONS,
    InvalidDngValidationError,
    inspect_raw_file_fast,
    render_raw_preview_jpeg_fast,
)
from app.services.ingest import ingest_dng_file_to_roll, roll_family_ids, safe_filename
from app.services.linear_proxy import PRIORITY_IMPORT, is_current_linear_proxy_relpath
from app.services.raw_library import (
    count_inbox_pending,
    extract_capture_date,
    is_ignored_name,
    sync_raw_library_index,
)
from app.services.storage import ensure_min_free_disk
from app.services.vault_import import natural_sort_key as _natural_sort_key

router = APIRouter(
    prefix="/api/v1/vault",
    tags=["vault"],
    dependencies=[Depends(require_auth)],
)

_THUMB_SEM = asyncio.Semaphore(2)
_NATURAL_TOKEN_RE = re.compile(r"(\d+)")
_IGNORED_DIRS = frozenset({"@eaDir", ".Trash-1000", "#recycle", ".vscode"})

_EXACT_CAMERA_LABELS: dict[str, str] = {
    "SONY ILCE-7RM3A": "SONY A7R3A",
    "SONY ILCE-7RM3": "SONY A7R3",
    "SONY ILCE-7RM4": "SONY A7R4",
    "SONY ILCE-7RM4A": "SONY A7R4A",
    "SONY ILCE-7RM5": "SONY A7R5",
    "SONY ILCE-7M2": "SONY A7M2",
    "SONY ILCE-7M3": "SONY A7M3",
    "SONY ILCE-7M4": "SONY A7M4",
    "SONY ILCE-7C": "SONY A7C",
    "SONY ILCE-7CM2": "SONY A7C2",
    "SONY ILCE-7CR": "SONY A7CR",
}

_CORPORATE_PREFIXES: tuple[str, ...] = (
    "LEICA CAMERA AG ",
    "RICOH IMAGING COMPANY, LTD. ",
    "NIKON CORPORATION ",
    "CANON INC. ",
    "OM DIGITAL SOLUTIONS ",
    "OLYMPUS IMAGING CORP. ",
    "HASSELBLAD ",
)


def normalize_camera_label(raw: str) -> str:
    """Shorten raw EXIF Make+Model strings into concise darkroom chip labels."""
    upper = " ".join((raw or "").upper().split())
    if not upper:
        return "UNKNOWN"
    if upper in _EXACT_CAMERA_LABELS:
        return _EXACT_CAMERA_LABELS[upper]
    for prefix in _CORPORATE_PREFIXES:
        if upper.startswith(prefix):
            rest = upper[len(prefix) :].strip()
            if rest:
                return rest
    # Generic Sony ILCE- fallback
    if upper.startswith("SONY ILCE-"):
        return f"SONY {upper[len('SONY ILCE-') :]}"
    return upper[:20]


def _build_camera_options(
    entries: list[tuple[str, bool]],
    selected_camera: str | None,
) -> list[VaultCameraOption]:
    counts: dict[str, int] = defaultdict(int)
    importable_flag: dict[str, bool] = defaultdict(bool)
    for raw_cam, is_imp in entries:
        cid = raw_cam or ""
        counts[cid] += 1
        if is_imp:
            importable_flag[cid] = True
    if selected_camera and selected_camera not in counts:
        counts[selected_camera] = 0
        importable_flag.setdefault(selected_camera, False)
    options = [
        VaultCameraOption(
            id=cid,
            label=normalize_camera_label(cid),
            count=cnt,
            importable=bool(importable_flag.get(cid, False)),
        )
        for cid, cnt in counts.items()
    ]
    options.sort(key=lambda o: (0 if o.importable else 1, -o.count, o.label))
    return options


def _get_root(settings: Settings, root_id: str) -> VaultRoot:
    normalized = "raw_library" if root_id in {"raw_library", "raw_files", "vault"} else root_id
    for r in settings.get_vault_roots():
        if r.id == normalized:
            return r
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Unknown library root: {root_id}")


def _normalize_relpath(raw: str) -> str:
    cleaned = raw.replace("\\", "/").strip()
    if "\x00" in cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path.")
    if cleaned.startswith("/"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Absolute paths are forbidden.")
    parts: list[str] = []
    for part in cleaned.split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Path traversal is forbidden.")
        parts.append(part)
    return "/".join(parts)


def _resolve_library_path(root: VaultRoot, relpath: str) -> tuple[Path, str]:
    norm = _normalize_relpath(relpath)
    root_resolved = root.path.resolve()
    candidate = (root_resolved / norm).resolve() if norm else root_resolved
    if not candidate.is_relative_to(root_resolved):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access outside library root denied.")
    return candidate, norm


def _thumb_cache_key(root_id: str, relpath: str, mtime_ns: int, size_bytes: int) -> str:
    raw = f"{root_id}|{relpath}|{mtime_ns}|{size_bytes}".encode()
    return hashlib.sha1(raw).hexdigest()


def _thumb_cache_path(settings: Settings, key: str, size: int) -> Path:
    return settings.vault_cache_dir / f"{key}_{size}.jpg"


def _build_breadcrumbs(norm_path: str) -> list[VaultBreadcrumb]:
    if not norm_path:
        return []
    crumbs: list[VaultBreadcrumb] = []
    acc: list[str] = []
    for part in norm_path.split("/"):
        acc.append(part)
        crumbs.append(VaultBreadcrumb(label=part, relpath="/".join(acc)))
    return crumbs


def _scan_dir_summary(dpath: Path) -> tuple[int, bool]:
    count = 0
    is_empty = True
    try:
        with os.scandir(dpath) as it:
            for entry in it:
                is_empty = False
                if is_ignored_name(entry.name) or entry.name in _IGNORED_DIRS:
                    continue
                if entry.is_dir(follow_symlinks=False) or (
                    Path(entry.name).suffix.lower() in SUPPORTED_RAW_EXTENSIONS
                ):
                    count += 1
    except OSError:
        return 0, True
    return count, is_empty


class _FrameMatchIndex:
    """In-memory lookup matching library files to imported frames (SHA-256 primary, size+EXIF fallback)."""

    def __init__(self, db: Session, roll_id: str | None) -> None:
        self.family_ids: set[str] = set()
        if roll_id:
            origin = db.get(Roll, roll_id)
            if origin is not None:
                self.family_ids = set(roll_family_ids(db, origin))
            else:
                self.family_ids = {roll_id}

        self.by_sha: dict[str, set[str]] = defaultdict(set)
        self.by_size_captured: dict[tuple[int, str], set[str]] = defaultdict(set)
        self.by_name_size: dict[tuple[str, int], set[str]] = defaultdict(set)

        for sha, fname, fsize, captured, rid in db.execute(
            select(
                Frame.sha256,
                Frame.original_filename,
                Frame.file_size_bytes,
                Frame.captured_at,
                Frame.roll_id,
            )
        ).all():
            size_i = int(fsize)
            if sha:
                self.by_sha[sha].add(rid)
            if captured:
                self.by_size_captured[(size_i, captured)].add(rid)
            self.by_name_size[(fname, size_i)].add(rid)

    def match(
        self,
        *,
        sha256: str | None,
        filename: str,
        size_bytes: int,
        captured_at: str,
    ) -> tuple[bool, bool]:
        rids: set[str] = set()
        if sha256:
            rids = self.by_sha.get(sha256, set())
        if not rids:
            if captured_at:
                rids = self.by_size_captured.get((size_bytes, captured_at), set())
            if not rids:
                rids = (
                    self.by_name_size.get((safe_filename(filename), size_bytes))
                    or self.by_name_size.get((filename, size_bytes))
                    or set()
                )
        if not rids:
            return False, False
        in_roll = bool(self.family_ids and (rids & self.family_ids))
        in_other = bool(any(r not in self.family_ids for r in rids)) if self.family_ids else True
        return in_roll, in_other


def _make_file_entry(
    *,
    root_id: str,
    relpath: str,
    name: str,
    ext: str,
    size_bytes: int,
    mtime_ns: int,
    importable: bool,
    unsupported_reason: str | None,
    camera_model: str,
    captured_at: str,
    capture_date: str,
    sha256: str | None,
    has_preview: bool,
    matcher: _FrameMatchIndex,
) -> VaultFileEntry:
    q_rel = quote(relpath, safe="")
    q_root = quote(root_id, safe="")
    thumb_url = (
        f"/api/v1/vault/thumb?root={q_root}&path={q_rel}&size=320&v={mtime_ns}"
        if has_preview
        else None
    )
    preview_url = (
        f"/api/v1/vault/thumb?root={q_root}&path={q_rel}&size=1200&v={mtime_ns}"
        if has_preview
        else None
    )
    in_roll, in_other = matcher.match(
        sha256=sha256,
        filename=name,
        size_bytes=size_bytes,
        captured_at=captured_at,
    )
    return VaultFileEntry(
        name=name,
        relpath=relpath,
        ext=ext,
        size_bytes=size_bytes,
        mtime_ns=mtime_ns,
        importable=importable,
        unsupported_reason=unsupported_reason,
        camera_model=camera_model,
        camera_label=normalize_camera_label(camera_model),
        captured_at=captured_at,
        capture_date=capture_date,
        sha256=sha256,
        has_preview=has_preview,
        thumb_url=thumb_url,
        preview_url=preview_url,
        imported_in_roll=in_roll,
        imported_in_other_roll=in_other,
    )


@router.get("/roots", response_model=list[VaultRootRecord])
def list_vault_roots(settings: Settings = Depends(get_settings)) -> list[VaultRootRecord]:
    gib = 1024.0**3
    records: list[VaultRootRecord] = []
    for r in settings.get_vault_roots():
        try:
            usage = shutil.disk_usage(r.path)
            free_gb = round(usage.free / gib, 2)
            total_gb = round(usage.total / gib, 2)
        except OSError:
            free_gb = 0.0
            total_gb = 0.0
        records.append(
            VaultRootRecord(
                id=r.id,
                label=r.label,
                writable=r.writable,
                free_gb=free_gb,
                total_gb=total_gb,
            )
        )
    return records


@router.get("/timeline", response_model=VaultTimelineResponse)
async def get_vault_timeline(
    request: Request,
    roll_id: str | None = Query(default=None),
    filter: Literal["all", "new"] = Query(default="all"),
    camera: str | None = Query(default=None),
    sync: bool = Query(default=True),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultTimelineResponse:
    archived_on_sync = 0
    duplicates_dropped_on_sync = 0
    selected_camera = camera.strip() if (camera and camera.strip().lower() != "all") else None

    if sync:
        lock: asyncio.Lock | None = getattr(request.app.state, "raw_library_lock", None)
        if lock is not None:
            async with lock:
                summary = await asyncio.to_thread(sync_raw_library_index, db, settings)
        else:
            summary = await asyncio.to_thread(sync_raw_library_index, db, settings)
        archived_on_sync = summary.sweep.archived
        duplicates_dropped_on_sync = summary.sweep.duplicates_dropped
        if summary.sweep.archived_relpaths:
            proxy_queue = getattr(request.app.state, "linear_proxy_queue", None)
            if proxy_queue is not None:
                proxy_queue.enqueue_library_assets(summary.sweep.archived_relpaths)

    inbox_pending = await asyncio.to_thread(count_inbox_pending, settings)
    matcher = _FrameMatchIndex(db, roll_id)

    rows = db.scalars(
        select(RawLibraryAsset).order_by(
            RawLibraryAsset.capture_date.desc(),
            RawLibraryAsset.captured_at.asc(),
            RawLibraryAsset.relpath.asc(),
        )
    ).all()

    camera_pool: list[tuple[str, bool]] = []
    grouped: dict[str, list[VaultFileEntry]] = defaultdict(list)
    total_files = 0
    total_importable = 0
    total_unsupported = 0

    for row in rows:
        name = Path(row.relpath).name
        entry = _make_file_entry(
            root_id="raw_library",
            relpath=row.relpath,
            name=name,
            ext=row.ext,
            size_bytes=int(row.file_size_bytes),
            mtime_ns=int(row.mtime_ns),
            importable=bool(row.importable),
            unsupported_reason=row.unsupported_reason,
            camera_model=row.camera_model,
            captured_at=row.captured_at,
            capture_date=row.capture_date,
            sha256=row.sha256,
            has_preview=bool(row.has_preview),
            matcher=matcher,
        )
        if filter == "new" and (entry.imported_in_roll or entry.imported_in_other_roll):
            continue
        camera_pool.append((row.camera_model, bool(row.importable)))
        if selected_camera is not None and row.camera_model != selected_camera:
            continue
        total_files += 1
        if entry.importable:
            total_importable += 1
        else:
            total_unsupported += 1
        grouped[row.capture_date or "UNDATED"].append(entry)

    cameras = _build_camera_options(camera_pool, selected_camera)

    # Sort day keys descending with UNDATED last; sort intra-day by captured_at then natural filename
    day_keys = sorted(
        grouped.keys(),
        key=lambda k: (1 if k == "UNDATED" else 0, "" if k == "UNDATED" else k),
        reverse=False,
    )
    dated_keys = sorted((k for k in day_keys if k != "UNDATED"), reverse=True)
    ordered_keys = dated_keys + (["UNDATED"] if "UNDATED" in grouped else [])

    days: list[VaultTimelineDayGroup] = []
    for dk in ordered_keys:
        day_files = sorted(
            grouped[dk],
            key=lambda f: (f.captured_at or "9999", _natural_sort_key(f.name)),
        )
        imp_count = sum(1 for f in day_files if f.importable)
        new_imp_count = sum(
            1 for f in day_files if f.importable and not f.imported_in_roll and not f.imported_in_other_roll
        )
        days.append(
            VaultTimelineDayGroup(
                date_key=dk,
                files=day_files,
                importable_count=imp_count,
                new_importable_count=new_imp_count,
            )
        )

    return VaultTimelineResponse(
        root_label="RAW LIBRARY",
        inbox_pending_count=inbox_pending,
        archived_on_sync=archived_on_sync,
        duplicates_dropped_on_sync=duplicates_dropped_on_sync,
        total_files=total_files,
        total_importable=total_importable,
        total_unsupported=total_unsupported,
        cameras=cameras,
        days=days,
    )


@router.get("/browse", response_model=VaultBrowseResponse)
def browse_vault(
    root: str = Query(default="raw_library"),
    path: str = Query(default=""),
    roll_id: str | None = Query(default=None),
    camera: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultBrowseResponse:
    selected_camera = camera.strip() if (camera and camera.strip().lower() != "all") else None
    vroot = _get_root(settings, root)
    target_dir, norm_path = _resolve_library_path(vroot, path)
    if not target_dir.exists() or not target_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Directory not found.")

    matcher = _FrameMatchIndex(db, roll_id)
    indexed_by_rel: dict[str, RawLibraryAsset] = {}
    prefix = f"{norm_path}/" if norm_path else ""
    for row in db.scalars(
        select(RawLibraryAsset).where(RawLibraryAsset.relpath.like(f"{prefix}%"))
    ).all():
        rest = row.relpath[len(prefix) :]
        if "/" not in rest:
            indexed_by_rel[row.relpath] = row

    raw_dirs: list[tuple[str, Path]] = []
    raw_files: list[tuple[str, Path, os.stat_result]] = []
    try:
        with os.scandir(target_dir) as it:
            for entry in it:
                if is_ignored_name(entry.name) or entry.name in _IGNORED_DIRS:
                    continue
                try:
                    if entry.is_dir(follow_symlinks=False):
                        raw_dirs.append((entry.name, Path(entry.path)))
                    elif entry.is_file(follow_symlinks=False) and (
                        Path(entry.name).suffix.lower() in SUPPORTED_RAW_EXTENSIONS
                    ):
                        st = entry.stat(follow_symlinks=False)
                        raw_files.append((entry.name, Path(entry.path), st))
                except OSError:
                    continue
    except OSError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    raw_dirs.sort(key=lambda item: _natural_sort_key(item[0]))
    raw_files.sort(key=lambda item: _natural_sort_key(item[0]))

    dirs: list[VaultDirEntry] = []
    for name, dpath in raw_dirs:
        rel = f"{norm_path}/{name}" if norm_path else name
        count, is_empty = _scan_dir_summary(dpath)
        dirs.append(VaultDirEntry(name=name, relpath=rel, item_count=count, is_empty=is_empty))

    files: list[VaultFileEntry] = []
    camera_pool: list[tuple[str, bool]] = []
    total_importable = 0
    total_unsupported = 0
    for name, fpath, st in raw_files:
        rel = f"{norm_path}/{name}" if norm_path else name
        idx_row = indexed_by_rel.get(rel)
        if idx_row and int(idx_row.mtime_ns) == int(st.st_mtime_ns) and int(idx_row.file_size_bytes) == int(st.st_size):
            ext = idx_row.ext
            importable = bool(idx_row.importable)
            unsupported_reason = idx_row.unsupported_reason
            camera_model = idx_row.camera_model
            captured_at = idx_row.captured_at
            capture_date = idx_row.capture_date
            has_preview = bool(idx_row.has_preview)
            sha256 = idx_row.sha256
        else:
            info = inspect_raw_file_fast(fpath)
            ext = info.ext
            importable = info.importable
            unsupported_reason = info.unsupported_reason
            camera_model = info.camera_model
            captured_at = info.captured_at
            capture_date = extract_capture_date(info.captured_at, int(st.st_mtime_ns))
            has_preview = info.has_preview
            sha256 = None

        camera_pool.append((camera_model, importable))
        if selected_camera is not None and camera_model != selected_camera:
            continue

        if importable:
            total_importable += 1
        else:
            total_unsupported += 1

        files.append(
            _make_file_entry(
                root_id=vroot.id,
                relpath=rel,
                name=name,
                ext=ext,
                size_bytes=int(st.st_size),
                mtime_ns=int(st.st_mtime_ns),
                importable=importable,
                unsupported_reason=unsupported_reason,
                camera_model=camera_model,
                captured_at=captured_at,
                capture_date=capture_date,
                sha256=sha256,
                has_preview=has_preview,
                matcher=matcher,
            )
        )

    cameras = _build_camera_options(camera_pool, selected_camera)
    parent_path = "/".join(norm_path.split("/")[:-1]) if norm_path else None
    return VaultBrowseResponse(
        root_id=vroot.id,
        root_label=vroot.label,
        writable=False,
        current_path=norm_path,
        parent_path=parent_path,
        breadcrumbs=_build_breadcrumbs(norm_path),
        dirs=dirs,
        files=files,
        cameras=cameras,
        total_importable=total_importable,
        total_unsupported=total_unsupported,
    )


@router.get("/thumb")
async def get_vault_thumb(
    root: str = Query(default="raw_library"),
    path: str = Query(...),
    size: int = Query(default=320),
    v: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> Response:
    if size not in (320, 1200):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="size must be 320 or 1200.")
    vroot = _get_root(settings, root)
    target_file, norm_path = _resolve_library_path(vroot, path)
    if not target_file.exists() or not target_file.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    if target_file.suffix.lower() not in SUPPORTED_RAW_EXTENSIONS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported extension.")

    st = target_file.stat()
    cache_key = _thumb_cache_key(vroot.id, norm_path, st.st_mtime_ns, st.st_size)
    cache_path = _thumb_cache_path(settings, cache_key, size)

    headers = {
        "Cache-Control": "private, max-age=86400, immutable" if v else "private, max-age=3600",
    }
    if cache_path.is_file():
        data = await asyncio.to_thread(cache_path.read_bytes)
        return Response(content=data, media_type="image/jpeg", headers=headers)

    quality = 80 if size == 320 else 86
    async with _THUMB_SEM:
        if cache_path.is_file():
            data = await asyncio.to_thread(cache_path.read_bytes)
            return Response(content=data, media_type="image/jpeg", headers=headers)
        jpeg_bytes = await asyncio.to_thread(
            render_raw_preview_jpeg_fast,
            target_file,
            long_edge=size,
            quality=quality,
        )
        if jpeg_bytes is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No embedded preview available.")

        def _write_cache() -> None:
            settings.vault_cache_dir.mkdir(parents=True, exist_ok=True)
            tmp_path = settings.vault_cache_dir / f".{cache_key}_{size}_{uuid4().hex}.tmp"
            tmp_path.write_bytes(jpeg_bytes)
            os.replace(tmp_path, cache_path)

        await asyncio.to_thread(_write_cache)

    return Response(content=jpeg_bytes, media_type="image/jpeg", headers=headers)


@router.post("/import", response_model=VaultImportResponse)
async def import_from_vault(
    payload: VaultImportRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultImportResponse:
    ensure_min_free_disk(settings)
    origin_roll = db.get(Roll, payload.roll_id)
    if origin_roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    if origin_roll.raw_purged:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Roll raw DNGs have been purged; cannot import new frames.",
        )

    vroot = _get_root(settings, payload.root_id)
    ordered_paths = sorted(payload.paths, key=lambda p: _natural_sort_key(Path(p).name))

    imported = 0
    skipped_duplicates = 0
    rejected = 0
    hardlinked_count = 0
    target_roll_ids: list[str] = []
    seen_roll_ids: set[str] = set()
    items: list[VaultImportItemResult] = []

    for raw_path in ordered_paths:
        try:
            src_path, norm = _resolve_library_path(vroot, raw_path)
        except HTTPException as exc:
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=raw_path,
                    name=Path(raw_path).name,
                    status="rejected",
                    reason=str(exc.detail),
                )
            )
            continue

        if not src_path.exists() or not src_path.is_file():
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="rejected",
                    reason="File not found.",
                )
            )
            continue

        if src_path.suffix.lower() != ".dng":
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="rejected",
                    reason="UNSUPPORTED_FORMAT",
                )
            )
            continue

        fast_info = inspect_raw_file_fast(src_path)
        if not fast_info.importable:
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="rejected",
                    reason=fast_info.unsupported_reason or "UNSUPPORTED_FORMAT",
                )
            )
            continue

        st = src_path.stat()
        cached_row = db.get(RawLibraryAsset, norm)
        pre_sha = (
            cached_row.sha256
            if (
                cached_row is not None
                and cached_row.sha256
                and int(cached_row.mtime_ns) == int(st.st_mtime_ns)
                and int(cached_row.file_size_bytes) == int(st.st_size)
            )
            else None
        )

        prewarmed_proxy: Path | None = None
        if (
            cached_row is not None
            and is_current_linear_proxy_relpath(cached_row.linear_proxy_relpath)
        ):
            cand_proxy = settings.data_root / str(cached_row.linear_proxy_relpath)
            if cand_proxy.is_file():
                prewarmed_proxy = cand_proxy

        try:
            res = await asyncio.to_thread(
                ingest_dng_file_to_roll,
                db,
                settings,
                origin_roll,
                src_path,
                src_path.name,
                mode="link_or_copy",
                precomputed_sha256=pre_sha,
                prewarmed_proxy_path=prewarmed_proxy,
            )
        except InvalidDngValidationError as exc:
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="rejected",
                    reason=str(exc),
                )
            )
            continue
        except HTTPException as exc:
            if exc.status_code == status.HTTP_507_INSUFFICIENT_STORAGE:
                raise
            rejected += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="rejected",
                    reason=str(exc.detail),
                )
            )
            continue

        if res.target_roll.id not in seen_roll_ids:
            seen_roll_ids.add(res.target_roll.id)
            target_roll_ids.append(res.target_roll.id)

        if res.duplicate:
            skipped_duplicates += 1
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="duplicate",
                    frame_id=res.frame.id,
                    frame_number=res.frame.frame_number,
                    target_roll_id=res.target_roll.id,
                    target_roll_title=res.target_roll.title,
                    hardlinked=False,
                )
            )
        else:
            imported += 1
            if res.hardlinked:
                hardlinked_count += 1
            proxy_queue = getattr(request.app.state, "linear_proxy_queue", None)
            if proxy_queue is not None and not is_current_linear_proxy_relpath(
                res.frame.linear_proxy_relpath
            ):
                proxy_queue.enqueue(res.frame.id, priority=PRIORITY_IMPORT)
            items.append(
                VaultImportItemResult(
                    relpath=norm,
                    name=src_path.name,
                    status="imported",
                    frame_id=res.frame.id,
                    frame_number=res.frame.frame_number,
                    target_roll_id=res.target_roll.id,
                    target_roll_title=res.target_roll.title,
                    hardlinked=res.hardlinked,
                )
            )

    overflow_created = any(rid != origin_roll.id for rid in target_roll_ids)
    return VaultImportResponse(
        imported=imported,
        skipped_duplicates=skipped_duplicates,
        rejected=rejected,
        hardlinked_count=hardlinked_count,
        target_roll_ids=target_roll_ids,
        overflow_created=overflow_created,
        items=items,
    )


@router.post("/import/async", response_model=BackgroundJobRecord)
def start_import_from_vault_async(
    payload: VaultImportRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord:
    """Enqueue RAW Library batch import in the background (silent, progress-polled)."""
    manager: BackgroundJobManager = request.app.state.job_manager
    return manager.submit_vault_import(
        db,
        roll_id=payload.roll_id,
        root_id=payload.root_id,
        paths=payload.paths,
    )
