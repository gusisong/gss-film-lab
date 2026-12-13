"""4 MiB serial chunked DNG uploads, SHA-256 deduplication, and 36-frame roll auto-split."""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import re
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Frame, Roll, UploadSession
from app.schemas import (
    MAX_FRAMES_PER_ROLL,
    DarkroomParams,
    FrameRecord,
    UploadChunkResponse,
    UploadInitRequest,
    UploadInitResponse,
)
from app.serializers import serialize_frame
from app.services.dng_validator import (
    DngMetadata,
    InvalidDngValidationError,
    generate_safelight_latent_jpeg,
    generate_thumb_jpeg,
    validate_and_inspect_dng,
)
from app.services.storage import create_roll_dirs, ensure_min_free_disk, sanitize_roll_slug

router = APIRouter(
    prefix="/api/v1/uploads",
    tags=["uploads"],
    dependencies=[Depends(require_auth)],
)

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_SPLIT_SUFFIX_RE = re.compile(r"^(.*?)(?:\s+#(\d+))?$")


def _safe_filename(name: str) -> str:
    base = Path(name).name
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._")
    return cleaned or "frame.DNG"


def _base_roll_title(title: str) -> str:
    m = _SPLIT_SUFFIX_RE.match(title.strip())
    return (m.group(1) if m else title).strip() or "Roll"


def _find_or_create_target_roll(db: Session, settings: Settings, origin_roll: Roll) -> Roll:
    """Return origin_roll if it has < 36 slots reserved/used, else auto-split to `<title> #2`..."""
    base_title = _base_roll_title(origin_roll.title)

    # Check origin roll and sequential overflow rolls `#2`, `#3`, ...
    candidates: list[Roll] = [origin_roll]
    idx = 2
    while True:
        next_title = f"{base_title} #{idx}"
        existing = db.scalar(
            select(Roll)
            .where(Roll.title == next_title)
            .order_by(Roll.created_at.asc())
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
        active_uploads = int(
            db.scalar(
                select(func.count(UploadSession.id)).where(
                    UploadSession.target_roll_id == candidate.id,
                    UploadSession.status == "uploading",
                )
            )
            or 0
        )
        if max(frame_count, max_idx) + active_uploads < MAX_FRAMES_PER_ROLL:
            return candidate

    # Create next overflow roll
    new_title = f"{base_title} #{idx}"
    existing_slugs = set(db.scalars(select(Roll.slug)).all())
    slug = sanitize_roll_slug(new_title, existing_slugs)
    create_roll_dirs(settings, slug)
    overflow = Roll(
        slug=slug,
        title=new_title,
        default_stock=origin_roll.default_stock,
        stock_locked=origin_roll.stock_locked,
        exposure_rating=origin_roll.exposure_rating,
        process_mode=origin_roll.process_mode,
        auto_created=True,
    )
    db.add(overflow)
    db.commit()
    db.refresh(overflow)
    return overflow


def _roll_family_ids(db: Session, origin_roll: Roll) -> list[str]:
    base_title = _base_roll_title(origin_roll.title)
    return list(
        db.scalars(
            select(Roll.id).where(
                (Roll.id == origin_roll.id) | (Roll.title.like(f"{base_title} #%"))
            )
        ).all()
    )


def _find_duplicate_frame_init(
    db: Session,
    origin_roll: Roll,
    *,
    filename: str,
    total_size: int,
    sha256: str | None,
) -> Frame | None:
    roll_ids = _roll_family_ids(db, origin_roll)
    if not roll_ids:
        return None
    if sha256:
        match_sha = db.scalar(
            select(Frame).where(Frame.roll_id.in_(roll_ids), Frame.sha256 == sha256)
        )
        if match_sha is not None:
            return match_sha
    return db.scalar(
        select(Frame).where(
            Frame.roll_id.in_(roll_ids),
            Frame.original_filename == filename,
            Frame.file_size_bytes == total_size,
        )
    )


def _find_duplicate_frame_sha(db: Session, origin_roll: Roll, sha256: str) -> Frame | None:
    roll_ids = _roll_family_ids(db, origin_roll)
    if not roll_ids:
        return None
    return db.scalar(
        select(Frame).where(Frame.roll_id.in_(roll_ids), Frame.sha256 == sha256)
    )


@router.post("/init", response_model=UploadInitResponse)
def init_upload(
    payload: UploadInitRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> UploadInitResponse:
    ensure_min_free_disk(settings)

    if payload.total_size > settings.max_dng_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File size {payload.total_size} exceeds {settings.max_dng_bytes} byte limit.",
        )

    origin_roll = db.get(Roll, payload.roll_id)
    if origin_roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    if origin_roll.raw_purged:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Roll raw DNGs have been purged; cannot upload new frames.",
        )

    safe_name = _safe_filename(payload.filename)
    dup = _find_duplicate_frame_init(
        db,
        origin_roll,
        filename=safe_name,
        total_size=payload.total_size,
        sha256=payload.sha256,
    )
    if dup is not None:
        dup_roll = db.get(Roll, dup.roll_id) or origin_roll
        return UploadInitResponse(
            status="duplicate",
            session_id=None,
            frame_id=dup.id,
            target_roll_id=dup.roll_id,
            target_roll_title=dup_roll.title,
            frame_number=dup.frame_number,
            chunk_size=settings.upload_chunk_size_bytes,
            total_chunks=math.ceil(payload.total_size / settings.upload_chunk_size_bytes),
            uploaded_chunks=[],
        )

    existing_sess = db.scalar(
        select(UploadSession).where(
            UploadSession.roll_id == origin_roll.id,
            UploadSession.filename == safe_name,
            UploadSession.total_size == payload.total_size,
            UploadSession.status == "uploading",
        )
    )
    if existing_sess is not None:
        target = db.get(Roll, existing_sess.target_roll_id) or origin_roll
        uploaded = sorted(json.loads(existing_sess.uploaded_chunks_json))
        return UploadInitResponse(
            status="resumed",
            session_id=existing_sess.id,
            target_roll_id=target.id,
            target_roll_title=target.title,
            chunk_size=existing_sess.chunk_size,
            total_chunks=existing_sess.total_chunks,
            uploaded_chunks=uploaded,
        )

    target_roll = _find_or_create_target_roll(db, settings, origin_roll)
    chunk_size = settings.upload_chunk_size_bytes
    total_chunks = math.ceil(payload.total_size / chunk_size)
    sess = UploadSession(
        roll_id=origin_roll.id,
        target_roll_id=target_roll.id,
        filename=safe_name,
        total_size=payload.total_size,
        chunk_size=chunk_size,
        total_chunks=total_chunks,
        sha256=payload.sha256,
        uploaded_chunks_json="[]",
        status="uploading",
    )
    db.add(sess)
    db.commit()
    db.refresh(sess)
    (settings.tmp_uploads_dir / sess.id).mkdir(parents=True, exist_ok=True)

    return UploadInitResponse(
        status="created",
        session_id=sess.id,
        target_roll_id=target_roll.id,
        target_roll_title=target_roll.title,
        chunk_size=chunk_size,
        total_chunks=total_chunks,
        uploaded_chunks=[],
    )


@router.put("/{session_id}/chunks/{chunk_index}", response_model=UploadChunkResponse)
async def upload_chunk(
    session_id: str,
    chunk_index: int,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> UploadChunkResponse:
    sess = db.get(UploadSession, session_id)
    if sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found.")
    if sess.status != "uploading":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Upload session is in '{sess.status}' state.",
        )
    if chunk_index < 0 or chunk_index >= sess.total_chunks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"chunk_index {chunk_index} out of range [0, {sess.total_chunks}).",
        )

    body = await request.body()
    if not body or len(body) > sess.chunk_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Chunk size {len(body)} invalid (max {sess.chunk_size}).",
        )

    chunk_dir = settings.tmp_uploads_dir / sess.id
    part_path = chunk_dir / f"{chunk_index:06d}.part"

    def _write_part_and_scan() -> list[int]:
        chunk_dir.mkdir(parents=True, exist_ok=True)
        part_path.write_bytes(body)
        return sorted(
            int(p.stem)
            for p in chunk_dir.glob("*.part")
            if p.stem.isdigit()
        )

    sorted_chunks = await asyncio.to_thread(_write_part_and_scan)
    sess.uploaded_chunks_json = json.dumps(sorted_chunks)
    db.commit()

    return UploadChunkResponse(
        session_id=sess.id,
        chunk_index=chunk_index,
        received_bytes=len(body),
        uploaded_chunks=sorted_chunks,
    )


class _MissingChunksError(Exception):
    pass


class _MergeMismatchError(Exception):
    pass


def _merge_hash_and_inspect_sync(
    chunk_dir: Path,
    total_chunks: int,
    expected_size: int,
    expected_sha256: str | None,
) -> tuple[Path, int, str, DngMetadata, bytes, bytes]:
    """Stream-merge upload chunks, compute disk SHA-256, validate DNG, and build latent + 320px thumb."""
    missing = [
        idx for idx in range(total_chunks) if not (chunk_dir / f"{idx:06d}.part").exists()
    ]
    if missing:
        raise _MissingChunksError(f"Missing upload chunks: {missing[:10]}")

    merged_tmp = chunk_dir / "merged.tmp"
    hasher = hashlib.sha256()
    total_written = 0
    with merged_tmp.open("wb") as out_fh:
        for idx in range(total_chunks):
            with (chunk_dir / f"{idx:06d}.part").open("rb") as part_fh:
                while True:
                    block = part_fh.read(1024 * 1024)
                    if not block:
                        break
                    out_fh.write(block)
                    hasher.update(block)
                    total_written += len(block)

    if total_written != expected_size:
        merged_tmp.unlink(missing_ok=True)
        raise _MergeMismatchError(f"Merged size {total_written} != expected {expected_size}.")

    actual_sha = hasher.hexdigest()
    if expected_sha256 and actual_sha != expected_sha256:
        merged_tmp.unlink(missing_ok=True)
        raise _MergeMismatchError("SHA-256 checksum mismatch after merging chunks.")

    meta = validate_and_inspect_dng(merged_tmp)
    latent_bytes = generate_safelight_latent_jpeg(
        meta.embedded_preview_jpeg,
        orientation=meta.orientation,
    )
    latent_thumb_bytes = generate_thumb_jpeg(latent_bytes, long_edge=320, quality=80)
    return merged_tmp, total_written, actual_sha, meta, latent_bytes, latent_thumb_bytes


@router.post("/{session_id}/complete", response_model=FrameRecord)
async def complete_upload(
    session_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FrameRecord:
    sess = db.get(UploadSession, session_id)
    if sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found.")
    if sess.status == "completed" and sess.sha256:
        existing = db.scalar(
            select(Frame).where(
                Frame.roll_id == sess.target_roll_id, Frame.sha256 == sess.sha256
            )
        )
        if existing is not None:
            return serialize_frame(existing)

    chunk_dir = settings.tmp_uploads_dir / sess.id
    try:
        (
            merged_tmp,
            total_written,
            actual_sha,
            meta,
            latent_bytes,
            latent_thumb_bytes,
        ) = await asyncio.to_thread(
            _merge_hash_and_inspect_sync,
            chunk_dir,
            sess.total_chunks,
            sess.total_size,
            sess.sha256,
        )
    except _MissingChunksError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except _MergeMismatchError as exc:
        sess.status = "failed"
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except InvalidDngValidationError as exc:
        (chunk_dir / "merged.tmp").unlink(missing_ok=True)
        sess.status = "failed"
        db.commit()
        await asyncio.to_thread(shutil.rmtree, chunk_dir, True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    origin_roll = db.get(Roll, sess.roll_id)
    if origin_roll is not None:
        dup_frame = _find_duplicate_frame_sha(db, origin_roll, actual_sha)
        if dup_frame is not None:
            sess.sha256 = actual_sha
            sess.target_roll_id = dup_frame.roll_id
            sess.status = "completed"
            db.commit()
            await asyncio.to_thread(shutil.rmtree, chunk_dir, True)
            return serialize_frame(dup_frame)

    target_roll = db.scalar(
        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == sess.target_roll_id)
    )
    if target_roll is None:
        merged_tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=404, detail="Target roll no longer exists.")

    next_index = max((f.frame_index for f in target_roll.frames), default=0) + 1
    if len(target_roll.frames) >= MAX_FRAMES_PER_ROLL or next_index > MAX_FRAMES_PER_ROLL:
        target_roll = _find_or_create_target_roll(db, settings, target_roll)
        target_roll = db.scalar(
            select(Roll).options(selectinload(Roll.frames)).where(Roll.id == target_roll.id)
        )
        assert target_roll is not None
        next_index = max((f.frame_index for f in target_roll.frames), default=0) + 1

    frame_number = f"{next_index:02d}A"
    roll_dir = create_roll_dirs(settings, target_roll.slug)

    raw_dest = roll_dir / "raw" / sess.filename
    if raw_dest.exists():
        raw_dest = roll_dir / "raw" / f"{Path(sess.filename).stem}_{frame_number}.DNG"
    latent_dest = roll_dir / "latent" / f"{raw_dest.stem}.jpg"
    latent_thumb_dest = roll_dir / "latent" / f"{raw_dest.stem}_thumb.jpg"

    def _finalize_files() -> None:
        shutil.move(str(merged_tmp), str(raw_dest))
        latent_dest.write_bytes(latent_bytes)
        latent_thumb_dest.write_bytes(latent_thumb_bytes)
        shutil.rmtree(chunk_dir, ignore_errors=True)

    await asyncio.to_thread(_finalize_files)

    default_params = DarkroomParams(
        stock=target_roll.default_stock,  # type: ignore[arg-type]
        exposure_rating=target_roll.exposure_rating,  # type: ignore[arg-type]
        process_mode=target_roll.process_mode,  # type: ignore[arg-type]
    ).normalized()
    frame = Frame(
        roll_id=target_roll.id,
        frame_index=next_index,
        frame_number=frame_number,
        original_filename=sess.filename,
        sha256=actual_sha,
        file_size_bytes=total_written,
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
    )
    db.add(frame)
    sess.sha256 = actual_sha
    sess.target_roll_id = target_roll.id
    sess.status = "completed"
    db.commit()
    db.refresh(frame)

    return serialize_frame(frame)
