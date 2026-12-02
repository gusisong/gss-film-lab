"""Roll management, batch develop/print, streaming ZIP delivery, and raw cleanup."""

from __future__ import annotations

import json
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Roll
from app.schemas import (
    ApplyStockRequest,
    BorderMode,
    CreateRollRequest,
    DarkroomParams,
    DeleteRawRequest,
    DevelopRollRequest,
    RollDetail,
    RollSummary,
)
from app.serializers import serialize_roll_detail, serialize_roll_summary
from app.services.border import get_print_bytes
from app.services.render_queue import RenderQueue
from app.services.storage import create_roll_dirs, iter_zip_entries_file, sanitize_roll_slug

router = APIRouter(
    prefix="/api/v1/rolls",
    tags=["rolls"],
    dependencies=[Depends(require_auth)],
)

_SAFE_ARCNAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


def _load_roll_or_404(db: Session, roll_id: str) -> Roll:
    roll = db.scalar(
        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
    )
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    return roll


@router.get("", response_model=list[RollSummary])
def list_rolls(db: Session = Depends(get_db)) -> list[RollSummary]:
    rolls = db.scalars(
        select(Roll).options(selectinload(Roll.frames)).order_by(Roll.created_at.desc())
    ).all()
    return [serialize_roll_summary(r) for r in rolls]


@router.post("", response_model=RollDetail, status_code=status.HTTP_201_CREATED)
def create_roll(
    payload: CreateRollRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> RollDetail:
    existing_slugs = set(db.scalars(select(Roll.slug)).all())
    slug = sanitize_roll_slug(payload.title, existing_slugs)
    create_roll_dirs(settings, slug)
    roll = Roll(
        slug=slug,
        title=payload.title.strip(),
        default_stock=payload.default_stock,
    )
    db.add(roll)
    db.commit()
    db.refresh(roll)
    return serialize_roll_detail(_load_roll_or_404(db, roll.id))


@router.get("/{roll_id}", response_model=RollDetail)
def get_roll(roll_id: str, db: Session = Depends(get_db)) -> RollDetail:
    roll = _load_roll_or_404(db, roll_id)
    return serialize_roll_detail(roll)


@router.post("/{roll_id}/develop", response_model=RollDetail)
def develop_roll(
    roll_id: str,
    payload: DevelopRollRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Confirm roll film stock and enqueue Modal 1200px contact development for latent frames."""
    roll = _load_roll_or_404(db, roll_id)
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    chosen_stock = payload.stock or roll.default_stock
    roll.default_stock = chosen_stock
    db.commit()

    targets = [
        f
        for f in sorted(roll.frames, key=lambda x: x.frame_index)
        if f.status in ("latent_ready", "failed", "halted") and f.raw_relpath
    ]
    batch_size = max(1, len(targets))
    for frame in targets:
        current = DarkroomParams.model_validate(json.loads(frame.params_json))
        updated = current.model_copy(update={"stock": chosen_stock}).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
        )

    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.post("/{roll_id}/apply-stock", response_model=RollDetail)
def apply_stock_to_roll(
    roll_id: str,
    payload: ApplyStockRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Batch re-proof contact sheets for all or unprinted frames in a roll."""
    roll = _load_roll_or_404(db, roll_id)
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    roll.default_stock = payload.stock
    db.commit()

    targets = []
    for f in sorted(roll.frames, key=lambda x: x.frame_index):
        if not f.raw_relpath:
            continue
        if payload.scope == "unprinted" and f.print_relpath is not None and not f.print_dirty:
            continue
        targets.append(f)

    batch_size = max(1, len(targets))
    for frame in targets:
        current = DarkroomParams.model_validate(json.loads(frame.params_json))
        updated = current.model_copy(update={"stock": payload.stock}).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
        )

    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.post("/{roll_id}/print", response_model=RollDetail)
def print_roll(
    roll_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Enqueue 24MP master prints for all selected frames lacking up-to-date prints."""
    roll = _load_roll_or_404(db, roll_id)
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    targets = [
        f
        for f in sorted(roll.frames, key=lambda x: x.frame_index)
        if f.selected_for_print
        and f.raw_relpath
        and (f.print_relpath is None or f.print_dirty or f.status in ("failed", "halted"))
    ]
    batch_size = max(1, len(targets))
    for frame in targets:
        params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="print",
            params=params,
            batch_size=batch_size,
        )

    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.get("/{roll_id}/prints.zip")
def download_prints_zip(
    roll_id: str,
    border: BorderMode = Query(default="35mm"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """Stream a ZIP of all 24MP prints (default border=35mm via decoupled film35)."""
    roll = _load_roll_or_404(db, roll_id)
    entries: list[tuple[str, bytes | Path]] = []
    for frame in sorted(roll.frames, key=lambda x: x.frame_index):
        if not frame.print_relpath:
            continue
        master_path = settings.data_root / frame.print_relpath
        if not master_path.exists():
            continue
        params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
        jpg_bytes, _ = get_print_bytes(
            master_path,
            border,
            frame_number=frame.frame_number,
            stock_id=params.stock,
            film35_cli_path=settings.film35_cli_path,
        )
        entries.append((f"{frame.frame_number}_{master_path.name}", jpg_bytes))
        if frame.recipe_relpath:
            recipe_path = settings.data_root / frame.recipe_relpath
            if recipe_path.exists():
                entries.append((f"{frame.frame_number}_{recipe_path.name}", recipe_path))

    if not entries:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No completed 24MP prints available in this roll.",
        )

    safe_slug = _SAFE_ARCNAME_RE.sub("-", roll.slug)
    return StreamingResponse(
        iter_zip_entries_file(entries),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_slug}_prints_{border}.zip"'
        },
    )


@router.get("/{roll_id}/raw.zip")
def download_raw_zip(
    roll_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """Stream a ZIP archive of original raw DNGs for archival backup."""
    roll = _load_roll_or_404(db, roll_id)
    entries: list[tuple[str, bytes | Path]] = []
    for frame in sorted(roll.frames, key=lambda x: x.frame_index):
        if not frame.raw_relpath:
            continue
        raw_path = settings.data_root / frame.raw_relpath
        if raw_path.exists():
            entries.append((raw_path.name, raw_path))

    if not entries:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No raw DNG files present in this roll.",
        )

    safe_slug = _SAFE_ARCNAME_RE.sub("-", roll.slug)
    return StreamingResponse(
        iter_zip_entries_file(entries),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}_raw.zip"'},
    )


@router.delete("/{roll_id}/raw")
def delete_roll_raw(
    roll_id: str,
    payload: DeleteRawRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Delete raw DNGs in a roll after explicit confirmation; preserves contact/prints/records."""
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Confirmation required: pass {'confirm': true}.",
        )
    roll = _load_roll_or_404(db, roll_id)
    deleted_files = 0
    freed_bytes = 0
    for frame in roll.frames:
        if frame.raw_relpath:
            raw_path = settings.data_root / frame.raw_relpath
            if raw_path.exists():
                freed_bytes += raw_path.stat().st_size
                raw_path.unlink(missing_ok=True)
                deleted_files += 1
            frame.raw_relpath = None
    db.commit()
    return {
        "roll_id": roll.id,
        "deleted_files": deleted_files,
        "freed_bytes": freed_bytes,
    }
