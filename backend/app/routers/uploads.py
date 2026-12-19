"""4 MiB serial chunked DNG uploads, SHA-256 deduplication, and 36-frame roll auto-split."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Frame, Roll, UploadSession
from app.schemas import (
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
from app.services.ingest import (
    find_duplicate_frame_init,
    find_or_create_target_roll,
    ingest_dng_file_to_roll,
    safe_filename,
)
from app.services.raw_library import archive_file_to_raw_library
from app.services.storage import ensure_min_free_disk

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/uploads",
    tags=["uploads"],
    dependencies=[Depends(require_auth)],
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

    safe_name = safe_filename(payload.filename)
    dup = find_duplicate_frame_init(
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

    target_roll = find_or_create_target_roll(db, settings, origin_roll)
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
    if origin_roll is None:
        merged_tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=404, detail="Origin roll no longer exists.")

    target_roll_hint = db.get(Roll, sess.target_roll_id)
    if target_roll_hint is None:
        merged_tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=404, detail="Target roll no longer exists.")

    def _run_ingest() -> tuple[Frame, str, bool]:
        # Auto-archive authoritative copy into RawFiles/Image/YYYY/YYYY-MM-DD/ before moving into roll
        try:
            archive_file_to_raw_library(
                db,
                settings,
                merged_tmp,
                sess.filename,
                mode="copy",
                precomputed_sha256=actual_sha,
            )
        except Exception as exc:
            logger.warning("Auto-archive of uploaded %s failed (continuing ingest): %s", sess.filename, exc)

        res = ingest_dng_file_to_roll(
            db,
            settings,
            origin_roll,
            merged_tmp,
            sess.filename,
            mode="move",
            target_roll_hint=target_roll_hint,
            precomputed_sha256=actual_sha,
            precomputed_meta=meta,
            precomputed_latent=(latent_bytes, latent_thumb_bytes),
        )
        shutil.rmtree(chunk_dir, ignore_errors=True)
        return res.frame, res.target_roll.id, res.duplicate

    del total_written
    frame, target_roll_id, _is_dup = await asyncio.to_thread(_run_ingest)
    sess.sha256 = actual_sha
    sess.target_roll_id = target_roll_id
    sess.status = "completed"
    db.commit()
    return serialize_frame(frame)
