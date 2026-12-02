"""Frame selection, explicit re-proof, 24MP print trigger, and asset serving."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Frame
from app.schemas import BorderMode, DarkroomParams, FrameRecord, SelectionPatchRequest
from app.serializers import serialize_frame
from app.services.border import get_print_bytes
from app.services.render_queue import RenderQueue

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


@router.post("/{frame_id}/preview", response_model=FrameRecord)
def reproof_frame(
    frame_id: str,
    payload: DarkroomParams,
    request: Request,
    db: Session = Depends(get_db),
) -> FrameRecord:
    """Explicitly trigger 1200px contact sheet re-proof with 5 physical darkroom parameters."""
    frame = _get_frame_or_404(db, frame_id)
    if not frame.raw_relpath:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Raw DNG has been removed from this frame.",
        )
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
    if not frame.raw_relpath:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Raw DNG has been removed from this frame.",
        )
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
def get_latent_jpeg(
    frame_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    if not frame.latent_relpath:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Latent image not ready.")
    path = settings.data_root / frame.latent_relpath
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Latent file missing.")
    return Response(
        content=path.read_bytes(),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/{frame_id}/contact")
def get_contact_jpeg(
    frame_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    if not frame.contact_relpath:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact sheet not ready.")
    path = settings.data_root / frame.contact_relpath
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact file missing.")
    return Response(
        content=path.read_bytes(),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, no-cache"},
    )


@router.get("/{frame_id}/print")
def get_print_jpeg(
    frame_id: str,
    border: BorderMode = Query(default="35mm"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    frame = _get_frame_or_404(db, frame_id)
    if not frame.print_relpath:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="24MP print not ready.")
    master_path = settings.data_root / frame.print_relpath
    if not master_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Print file missing.")

    params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
    jpg_bytes, border_status = get_print_bytes(
        master_path,
        border,
        frame_number=frame.frame_number,
        stock_id=params.stock,
        film35_cli_path=settings.film35_cli_path,
    )
    suffix = "_35mm" if border == "35mm" else ""
    download_name = f"{master_path.stem}{suffix}.jpg"
    return Response(
        content=jpg_bytes,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-cache",
            "Content-Disposition": f'inline; filename="{download_name}"',
            "X-Border-Applied": border_status,
        },
    )
