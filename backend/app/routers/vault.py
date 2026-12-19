"""Server Vault: browse mac-server DNG/RAW dirs, fast cached previews, chunked upload, and zero-traffic import."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import math
import os
import re
import shutil
import time
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings, VaultRoot
from app.db import get_db
from app.models import Frame, Roll
from app.schemas import (
    VaultBreadcrumb,
    VaultBrowseResponse,
    VaultDeleteRequest,
    VaultDeleteResponse,
    VaultDirEntry,
    VaultFileEntry,
    VaultImportItemResult,
    VaultImportRequest,
    VaultImportResponse,
    VaultMkdirRequest,
    VaultRootRecord,
    VaultUploadChunkResponse,
    VaultUploadCompleteResponse,
    VaultUploadInitRequest,
    VaultUploadInitResponse,
)
from app.services.dng_validator import (
    SUPPORTED_RAW_EXTENSIONS,
    InvalidDngValidationError,
    inspect_raw_file_fast,
    render_raw_preview_jpeg_fast,
)
from app.services.ingest import ingest_dng_file_to_roll, safe_filename
from app.services.storage import ensure_min_free_disk

router = APIRouter(
    prefix="/api/v1/vault",
    tags=["vault"],
    dependencies=[Depends(require_auth)],
)

_THUMB_SEM = asyncio.Semaphore(2)
_NATURAL_TOKEN_RE = re.compile(r"(\d+)")
_SAFE_DIRNAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
_IGNORED_NAMES = frozenset({"@eaDir", ".Trash-1000", ".DS_Store", "Thumbs.db", "#recycle"})


def _natural_sort_key(text: str) -> list[int | str]:
    return [int(tok) if tok.isdigit() else tok.lower() for tok in _NATURAL_TOKEN_RE.split(text)]


def _is_ignored_entry(name: str) -> bool:
    return not name or name.startswith(".") or name.startswith("._") or name in _IGNORED_NAMES


def _get_root(settings: Settings, root_id: str) -> VaultRoot:
    for r in settings.get_vault_roots():
        if r.id == root_id:
            return r
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Unknown vault root: {root_id}")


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


def _resolve_vault_path(root: VaultRoot, relpath: str) -> tuple[Path, str]:
    norm = _normalize_relpath(relpath)
    root_resolved = root.path.resolve()
    candidate = (root_resolved / norm).resolve() if norm else root_resolved
    if not candidate.is_relative_to(root_resolved):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access outside vault root denied.")
    return candidate, norm


def _match_vault_ownership(path: Path, vault_root: Path, *, is_dir: bool) -> None:
    """Align files/dirs created inside Docker (root) to the host vault owner for SFTP/SMB access."""
    try:
        st = vault_root.stat()
        os.chmod(path, 0o2775 if is_dir else 0o664)
        if os.geteuid() == 0 and (st.st_uid != 0 or st.st_gid != 0):
            os.chown(path, st.st_uid, st.st_gid)
    except OSError:
        pass


def _thumb_cache_key(root_id: str, relpath: str, mtime_ns: int, size_bytes: int) -> str:
    raw = f"{root_id}|{relpath}|{mtime_ns}|{size_bytes}".encode()
    return hashlib.sha1(raw).hexdigest()


def _thumb_cache_path(settings: Settings, key: str, size: int) -> Path:
    return settings.vault_cache_dir / f"{key}_{size}.jpg"


def _clear_thumb_cache_for(settings: Settings, root_id: str, relpath: str, mtime_ns: int, size_bytes: int) -> None:
    key = _thumb_cache_key(root_id, relpath, mtime_ns, size_bytes)
    for sz in (320, 1200):
        p = _thumb_cache_path(settings, key, sz)
        with contextlib.suppress(OSError):
            p.unlink(missing_ok=True)


def _build_breadcrumbs(norm_path: str) -> list[VaultBreadcrumb]:
    crumbs: list[VaultBreadcrumb] = []
    if not norm_path:
        return crumbs
    acc: list[str] = []
    for part in norm_path.split("/"):
        acc.append(part)
        crumbs.append(VaultBreadcrumb(label=part, relpath="/".join(acc)))
    return crumbs


def _safe_dirname(name: str) -> str:
    cleaned = _SAFE_DIRNAME_RE.sub("_", name.strip()).strip(". ")
    if not cleaned or cleaned in {".", ".."} or cleaned.startswith("."):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid directory name.")
    return cleaned[:100]


def _scan_dir_summary(dpath: Path) -> tuple[int, bool]:
    count = 0
    is_empty = True
    try:
        with os.scandir(dpath) as it:
            for entry in it:
                is_empty = False
                if _is_ignored_entry(entry.name):
                    continue
                if entry.is_dir(follow_symlinks=False) or (
                    Path(entry.name).suffix.lower() in SUPPORTED_RAW_EXTENSIONS
                ):
                    count += 1
    except OSError:
        return 0, True
    return count, is_empty


@router.get("/roots", response_model=list[VaultRootRecord])
def list_vault_roots(settings: Settings = Depends(get_settings)) -> list[VaultRootRecord]:
    settings.vault_dir.mkdir(parents=True, exist_ok=True)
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


@router.get("/browse", response_model=VaultBrowseResponse)
def browse_vault(
    root: str = Query(default="vault"),
    path: str = Query(default=""),
    roll_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultBrowseResponse:
    vroot = _get_root(settings, root)
    vroot.path.mkdir(parents=True, exist_ok=True) if vroot.writable else None
    target_dir, norm_path = _resolve_vault_path(vroot, path)
    if not target_dir.exists() or not target_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Directory not found.")

    # Load existing (original_filename, file_size_bytes) -> set(roll_id) once for status badges
    imported_map: dict[tuple[str, int], set[str]] = {}
    for fname, fsize, rid in db.execute(
        select(Frame.original_filename, Frame.file_size_bytes, Frame.roll_id)
    ).all():
        imported_map.setdefault((fname, int(fsize)), set()).add(rid)

    def _scan() -> tuple[list[VaultDirEntry], list[VaultFileEntry], int, int]:
        raw_dirs: list[tuple[str, Path]] = []
        raw_files: list[tuple[str, Path, os.stat_result]] = []
        try:
            with os.scandir(target_dir) as it:
                for entry in it:
                    if _is_ignored_entry(entry.name):
                        continue
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            raw_dirs.append((entry.name, Path(entry.path)))
                        elif entry.is_file(follow_symlinks=False):
                            ext = Path(entry.name).suffix.lower()
                            if ext in SUPPORTED_RAW_EXTENSIONS:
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
        total_importable = 0
        total_unsupported = 0
        for name, fpath, st in raw_files:
            rel = f"{norm_path}/{name}" if norm_path else name
            info = inspect_raw_file_fast(fpath)
            if info.importable:
                total_importable += 1
            else:
                total_unsupported += 1

            q_rel = quote(rel, safe="")
            thumb_url = (
                f"/api/v1/vault/thumb?root={quote(vroot.id, safe='')}&path={q_rel}&size=320&v={st.st_mtime_ns}"
                if info.has_preview
                else None
            )
            preview_url = (
                f"/api/v1/vault/thumb?root={quote(vroot.id, safe='')}&path={q_rel}&size=1200&v={st.st_mtime_ns}"
                if info.has_preview
                else None
            )
            clean_key = (safe_filename(name), int(st.st_size))
            raw_key = (name, int(st.st_size))
            roll_ids_hit = imported_map.get(clean_key) or imported_map.get(raw_key) or set()
            in_roll = bool(roll_id and roll_id in roll_ids_hit)
            in_other = bool(roll_ids_hit and (not roll_id or any(r != roll_id for r in roll_ids_hit)))

            files.append(
                VaultFileEntry(
                    name=name,
                    relpath=rel,
                    ext=info.ext,
                    size_bytes=int(st.st_size),
                    mtime_ns=int(st.st_mtime_ns),
                    importable=info.importable,
                    unsupported_reason=info.unsupported_reason,
                    camera_model=info.camera_model,
                    captured_at=info.captured_at,
                    has_preview=info.has_preview,
                    thumb_url=thumb_url,
                    preview_url=preview_url,
                    imported_in_roll=in_roll,
                    imported_in_other_roll=in_other,
                )
            )
        return dirs, files, total_importable, total_unsupported

    dirs, files, total_importable, total_unsupported = _scan()
    parent_path = "/".join(norm_path.split("/")[:-1]) if norm_path else None
    return VaultBrowseResponse(
        root_id=vroot.id,
        root_label=vroot.label,
        writable=vroot.writable,
        current_path=norm_path,
        parent_path=parent_path,
        breadcrumbs=_build_breadcrumbs(norm_path),
        dirs=dirs,
        files=files,
        total_importable=total_importable,
        total_unsupported=total_unsupported,
    )


@router.get("/thumb")
async def get_vault_thumb(
    root: str = Query(default="vault"),
    path: str = Query(...),
    size: int = Query(default=320),
    v: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> Response:
    if size not in (320, 1200):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="size must be 320 or 1200.")
    vroot = _get_root(settings, root)
    target_file, norm_path = _resolve_vault_path(vroot, path)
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


@router.post("/mkdir", response_model=VaultDirEntry)
def mkdir_vault(
    payload: VaultMkdirRequest,
    settings: Settings = Depends(get_settings),
) -> VaultDirEntry:
    vroot = _get_root(settings, payload.root_id)
    if not vroot.writable:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Root is read-only.")
    vroot.path.mkdir(parents=True, exist_ok=True)
    parent_dir, parent_norm = _resolve_vault_path(vroot, payload.parent_path)
    if not parent_dir.exists() or not parent_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent directory not found.")

    clean_name = _safe_dirname(payload.name)
    new_dir = (parent_dir / clean_name).resolve()
    if not new_dir.is_relative_to(vroot.path.resolve()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    if new_dir.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Directory already exists.")

    new_dir.mkdir(parents=False, exist_ok=False)
    _match_vault_ownership(new_dir, vroot.path, is_dir=True)
    rel = f"{parent_norm}/{clean_name}" if parent_norm else clean_name
    return VaultDirEntry(name=clean_name, relpath=rel, item_count=0, is_empty=True)


@router.post("/delete", response_model=VaultDeleteResponse)
def delete_vault_items(
    payload: VaultDeleteRequest,
    settings: Settings = Depends(get_settings),
) -> VaultDeleteResponse:
    vroot = _get_root(settings, payload.root_id)
    if not vroot.writable:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Root is read-only.")

    root_resolved = vroot.path.resolve()
    deleted: list[str] = []
    errors: list[dict[str, str]] = []

    for raw_path in payload.paths:
        try:
            target, norm = _resolve_vault_path(vroot, raw_path)
        except HTTPException as exc:
            errors.append({"path": raw_path, "reason": str(exc.detail)})
            continue
        if not norm or target == root_resolved:
            errors.append({"path": raw_path, "reason": "Cannot delete vault root."})
            continue
        if not target.exists():
            errors.append({"path": norm, "reason": "Not found."})
            continue
        try:
            if target.is_symlink() or target.is_file():
                st = target.lstat()
                target.unlink()
                _clear_thumb_cache_for(settings, vroot.id, norm, st.st_mtime_ns, st.st_size)
                deleted.append(norm)
            elif target.is_dir():
                if any(target.iterdir()):
                    errors.append({"path": norm, "reason": "Directory is not empty."})
                else:
                    target.rmdir()
                    deleted.append(norm)
            else:
                errors.append({"path": norm, "reason": "Unsupported file type."})
        except OSError as exc:
            errors.append({"path": norm, "reason": str(exc)})

    return VaultDeleteResponse(deleted=deleted, errors=errors)


def _vault_upload_dir(settings: Settings, session_id: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}", session_id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid session id.")
    return settings.tmp_uploads_dir / f"vault_{session_id}"


def _read_vault_upload_meta(session_dir: Path) -> dict:
    meta_path = session_dir / "meta.json"
    if not meta_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault upload session not found.")
    return json.loads(meta_path.read_text(encoding="utf-8"))


def _scan_part_indices(session_dir: Path) -> list[int]:
    return sorted(int(p.stem) for p in session_dir.glob("*.part") if p.stem.isdigit())


@router.post("/uploads/init", response_model=VaultUploadInitResponse)
def init_vault_upload(
    payload: VaultUploadInitRequest,
    settings: Settings = Depends(get_settings),
) -> VaultUploadInitResponse:
    ensure_min_free_disk(settings)
    if payload.total_size > settings.max_dng_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File size {payload.total_size} exceeds {settings.max_dng_bytes} byte limit.",
        )

    vroot = _get_root(settings, payload.root_id)
    if not vroot.writable:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Root is read-only.")
    vroot.path.mkdir(parents=True, exist_ok=True)

    target_dir, norm_dir = _resolve_vault_path(vroot, payload.target_dir)
    if not target_dir.exists() or not target_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target directory not found.")

    clean_name = safe_filename(payload.filename)
    if Path(clean_name).suffix.lower() not in SUPPORTED_RAW_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unsupported RAW extension for {clean_name}.",
        )

    relpath = f"{norm_dir}/{clean_name}" if norm_dir else clean_name
    dest_path = (target_dir / clean_name).resolve()
    if not dest_path.is_relative_to(vroot.path.resolve()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    chunk_size = settings.upload_chunk_size_bytes
    total_chunks = math.ceil(payload.total_size / chunk_size)

    if dest_path.is_file() and dest_path.stat().st_size == payload.total_size:
        return VaultUploadInitResponse(
            status="exists",
            session_id=None,
            relpath=relpath,
            chunk_size=chunk_size,
            total_chunks=total_chunks,
            uploaded_chunks=[],
        )

    # Check existing resumable vault upload session
    if settings.tmp_uploads_dir.exists():
        for entry in settings.tmp_uploads_dir.iterdir():
            if not entry.is_dir() or not entry.name.startswith("vault_"):
                continue
            meta_file = entry / "meta.json"
            if not meta_file.is_file():
                continue
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
            except Exception:
                continue
            if (
                meta.get("root_id") == vroot.id
                and meta.get("target_dir") == norm_dir
                and meta.get("filename") == clean_name
                and int(meta.get("total_size", -1)) == payload.total_size
            ):
                sid = entry.name[len("vault_") :]
                return VaultUploadInitResponse(
                    status="resumed",
                    session_id=sid,
                    relpath=relpath,
                    chunk_size=int(meta.get("chunk_size", chunk_size)),
                    total_chunks=int(meta.get("total_chunks", total_chunks)),
                    uploaded_chunks=_scan_part_indices(entry),
                )

    session_id = uuid4().hex
    session_dir = _vault_upload_dir(settings, session_id)
    session_dir.mkdir(parents=True, exist_ok=True)
    meta = {
        "root_id": vroot.id,
        "target_dir": norm_dir,
        "filename": clean_name,
        "relpath": relpath,
        "total_size": payload.total_size,
        "chunk_size": chunk_size,
        "total_chunks": total_chunks,
        "created_at": time.time(),
    }
    (session_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return VaultUploadInitResponse(
        status="created",
        session_id=session_id,
        relpath=relpath,
        chunk_size=chunk_size,
        total_chunks=total_chunks,
        uploaded_chunks=[],
    )


@router.put("/uploads/{session_id}/chunks/{chunk_index}", response_model=VaultUploadChunkResponse)
async def upload_vault_chunk(
    session_id: str,
    chunk_index: int,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> VaultUploadChunkResponse:
    session_dir = _vault_upload_dir(settings, session_id)
    meta = _read_vault_upload_meta(session_dir)
    total_chunks = int(meta["total_chunks"])
    chunk_size = int(meta["chunk_size"])
    if chunk_index < 0 or chunk_index >= total_chunks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"chunk_index {chunk_index} out of range [0, {total_chunks}).",
        )
    body = await request.body()
    if not body or len(body) > chunk_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Chunk size {len(body)} invalid (max {chunk_size}).",
        )

    def _write() -> list[int]:
        part_path = session_dir / f"{chunk_index:06d}.part"
        part_path.write_bytes(body)
        return _scan_part_indices(session_dir)

    uploaded = await asyncio.to_thread(_write)
    return VaultUploadChunkResponse(
        session_id=session_id,
        chunk_index=chunk_index,
        received_bytes=len(body),
        uploaded_chunks=uploaded,
    )


@router.post("/uploads/{session_id}/complete", response_model=VaultUploadCompleteResponse)
async def complete_vault_upload(
    session_id: str,
    settings: Settings = Depends(get_settings),
) -> VaultUploadCompleteResponse:
    session_dir = _vault_upload_dir(settings, session_id)
    meta = _read_vault_upload_meta(session_dir)
    vroot = _get_root(settings, str(meta["root_id"]))
    if not vroot.writable:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Root is read-only.")

    target_dir, _norm_dir = _resolve_vault_path(vroot, str(meta["target_dir"]))
    target_dir.mkdir(parents=True, exist_ok=True)
    clean_name = str(meta["filename"])
    dest_path = (target_dir / clean_name).resolve()
    if not dest_path.is_relative_to(vroot.path.resolve()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    total_chunks = int(meta["total_chunks"])
    expected_size = int(meta["total_size"])

    missing = [i for i in range(total_chunks) if not (session_dir / f"{i:06d}.part").exists()]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Missing upload chunks: {missing[:10]}",
        )

    def _merge() -> os.stat_result:
        tmp_dest = target_dir / f".{clean_name}.{uuid4().hex}.uploading"
        total_written = 0
        try:
            with tmp_dest.open("wb") as out_fh:
                for i in range(total_chunks):
                    with (session_dir / f"{i:06d}.part").open("rb") as part_fh:
                        while True:
                            block = part_fh.read(1024 * 1024)
                            if not block:
                                break
                            out_fh.write(block)
                            total_written += len(block)
            if total_written != expected_size:
                tmp_dest.unlink(missing_ok=True)
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"Merged size {total_written} != expected {expected_size}.",
                )
            os.replace(tmp_dest, dest_path)
            _match_vault_ownership(dest_path, vroot.path, is_dir=False)
            st = dest_path.stat()
            return st
        finally:
            if tmp_dest.exists():
                tmp_dest.unlink(missing_ok=True)
            shutil.rmtree(session_dir, ignore_errors=True)

    st = await asyncio.to_thread(_merge)
    return VaultUploadCompleteResponse(
        relpath=str(meta["relpath"]),
        name=clean_name,
        size_bytes=int(st.st_size),
        mtime_ns=int(st.st_mtime_ns),
    )


@router.post("/import", response_model=VaultImportResponse)
async def import_from_vault(
    payload: VaultImportRequest,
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
            src_path, norm = _resolve_vault_path(vroot, raw_path)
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

        try:
            res = await asyncio.to_thread(
                ingest_dng_file_to_roll,
                db,
                settings,
                origin_roll,
                src_path,
                src_path.name,
                mode="link_or_copy",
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
