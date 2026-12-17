"""Frame selection, explicit re-proof, 24MP print trigger, and pure-static asset serving."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Frame, Roll
from app.schemas import BorderMode, DarkroomParams, FrameRecord, SelectionPatchRequest
from app.serializers import serialize_frame
from app.services.border import (
    resolve_border_35mm_assets_dir,
    resolve_print_serving_path,
    unlink_cached_borders,
)
from app.services.render_queue import RenderQueue
from app.services.storage import remove_immich_print_hardlink, safe_unlink

router = APIRouter(
    prefix="/api/v1/frames",
    tags=["frames"],
    dependencies=[Depends(require_auth)],
)


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


def _get_frame_or_404(db: Session, frame_id: str) -> Frame:
    frame = db.get(Frame, frame_id)
    if frame is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Frame not found.")
    return frame


def _ensure_frame_mutable(db: Session, frame: Frame) -> None:
    roll = db.get(Roll, frame.roll_id)
    if (roll is not None and roll.raw_purged) or not frame.raw_relpath:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Raw DNG has been removed from this frame/roll.",
        )


def _cache_control_for_version(v: str | None) -> str:
    return "private, max-age=31536000, immutable" if v else "private, no-cache"


@router.patch("/{frame_id}/selection", response_model=FrameRecord)
def update_selection(
    frame_id: str,
    payload: SelectionPatchRequest,
    db: Session = Depends(get_db),
) -> FrameRecord:
    """Toggle red grease-pencil print selection (never frees physical 36-frame slot)."""
    frame = _get_frame_or_404(db, frame_id)
    frame.selected_for_print = payload.selected_for_print
    db.commit()
    db.refresh(frame)
    return serialize_frame(frame)


@router.delete("/{frame_id}")
def remove_frame(
    frame_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Hard-delete a single frame (REMOVE); surviving frame numbers remain immutable (MAX+1)."""
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    roll_id = frame.roll_id
    frame_number = frame.frame_number
    roll_slug = roll.slug if roll is not None else None

    relpaths = [
        rel
        for rel in (
            frame.raw_relpath,
            frame.latent_relpath,
            frame.latent_thumb_relpath,
            frame.contact_relpath,
            frame.contact_thumb_relpath,
            frame.print_relpath,
            frame.print_35mm_relpath,
            frame.recipe_relpath,
        )
        if rel
    ]

    print_master_abs = (
        settings.data_root / frame.print_relpath if frame.print_relpath else None
    )

    db.delete(frame)
    db.commit()

    for rel in relpaths:
        safe_unlink(settings.data_root / rel)
    if print_master_abs is not None:
        unlink_cached_borders(print_master_abs)
    if roll_slug:
        remove_immich_print_hardlink(settings, roll_slug, frame_number)

    return {"frame_id": frame_id, "roll_id": roll_id, "removed": True}


@router.post("/{frame_id}/preview", response_model=FrameRecord)
def reproof_frame(
    frame_id: str,
    payload: DarkroomParams,
    request: Request,
    db: Session = Depends(get_db),
) -> FrameRecord:
    """Explicitly trigger 1200px contact sheet re-proof with 5 physical darkroom parameters."""
    frame = _get_frame_or_404(db, frame_id)
    _ensure_frame_mutable(db, frame)
    queue = _get_queue(request)
    queue.enqueue(
        frame_id=frame.id,
        output_mode="contact",
        params=payload.normalized(),
        batch_size=1,
    )
    db.refresh(frame)
    return serialize_frame(frame)


@router.post("/{frame_id}/print", response_model=FrameRecord)
def print_single_frame(
    frame_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> FrameRecord:
    """Explicitly enqueue/re-print the 24MP master JPEG for a single frame."""
    frame = _get_frame_or_404(db, frame_id)
    _ensure_frame_mutable(db, frame)
    params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
    queue = _get_queue(request)
    queue.enqueue(
        frame_id=frame.id,
        output_mode="print",
        params=params,
        batch_size=1,
    )
    db.refresh(frame)
    return serialize_frame(frame)


@router.get("/{frame_id}/latent")
async def get_latent_jpeg(
    frame_id: str,
    size: Literal["full", "thumb"] = Query(default="full"),
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    rel = (
        frame.latent_thumb_relpath
        if size == "thumb" and frame.latent_thumb_relpath
        else frame.latent_relpath
    )
    if not rel:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Latent image not ready.")
    path = settings.data_root / rel
    if not path.exists() and frame.latent_relpath:
        path = settings.data_root / frame.latent_relpath
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Latent file missing.")
    data = await asyncio.to_thread(path.read_bytes)
    cache_control = (
        "private, no-store"
        if frame.status in ("uploading", "contact_queued")
        else _cache_control_for_version(v)
    )
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": cache_control},
    )


@router.get("/{frame_id}/contact")
async def get_contact_jpeg(
    frame_id: str,
    size: Literal["full", "thumb"] = Query(default="full"),
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    rel = (
        frame.contact_thumb_relpath
        if size == "thumb" and frame.contact_thumb_relpath
        else frame.contact_relpath
    )
    if not rel:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact sheet not ready.")
    path = settings.data_root / rel
    if not path.exists() and frame.contact_relpath:
        path = settings.data_root / frame.contact_relpath
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact file missing.")
    data = await asyncio.to_thread(path.read_bytes)
    cache_control = (
        "private, no-store"
        if frame.status in ("uploading", "contact_queued")
        else _cache_control_for_version(v)
    )
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": cache_control},
    )


@router.get("/{frame_id}/print")
async def get_print_jpeg(
    frame_id: str,
    border: BorderMode = Query(default="none"),
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    if not frame.print_relpath:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="24MP print not ready.")
    master_path = settings.data_root / frame.print_relpath
    if not master_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Print file missing.")

    bordered_path: Path | None = (
        settings.data_root / frame.print_35mm_relpath if frame.print_35mm_relpath else None
    )
    stock_id: str | None = None
    if border == "35mm" and frame.params_json:
        try:
            stock_id = str(json.loads(frame.params_json).get("stock") or "") or None
        except Exception:
            stock_id = None
    border_assets_dir = (
        resolve_border_35mm_assets_dir(settings.frontend_dist_dir)
        if border == "35mm"
        else None
    )
    serving_path, border_status = await asyncio.to_thread(
        resolve_print_serving_path,
        master_path,
        bordered_path,
        border,
        stock_id=stock_id,
        frame_number=frame.frame_number,
        film35_cli_path=settings.film35_cli_path,
        border_assets_dir=border_assets_dir,
    )
    jpg_bytes = await asyncio.to_thread(serving_path.read_bytes)
    if border == "paper" and serving_path != master_path:
        suffix = "_paper"
    elif border == "35mm" and serving_path != master_path:
        suffix = "_35mm"
    else:
        suffix = ""
    download_name = f"{master_path.stem}{suffix}.jpg"
    cache_control = (
        "private, no-store"
        if frame.status in ("uploading", "print_queued")
        else _cache_control_for_version(v)
    )
    return Response(
        content=jpg_bytes,
        media_type="image/jpeg",
        headers={
            "Cache-Control": cache_control,
            "Content-Disposition": f'inline; filename="{download_name}"',
            "X-Border-Applied": border_status,
        },
    )
