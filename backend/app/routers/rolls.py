"""Roll management, batch develop/print, ticket-based streaming ZIP delivery, and raw cleanup."""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import secrets
import time
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Body, Cookie, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.auth import SESSION_COOKIE_NAME, get_settings, require_auth, verify_session_token
from app.config import Settings
from app.db import get_db
from app.models import RenderJob, Roll, UploadSession
from app.schemas import (
    AiRecommendRollRequest,
    AiRollRecommendation,
    ApplyStockRequest,
    BorderMode,
    CreateRollRequest,
    DarkroomParams,
    DeleteRawRequest,
    DeleteRollRequest,
    DevelopRollRequest,
    PrintsZipTicketResponse,
    RollDetail,
    RollSummary,
    UpdateRollRequest,
)
from app.serializers import (
    ensure_utc,
    parse_ai_recommendation,
    roll_sort_datetime,
    serialize_roll_detail,
    serialize_roll_summary,
)
from app.services.ai_advisor import (
    AiAdvisorError,
    build_roll_color_contact_sheets,
    recommend_roll_stocks,
)
from app.services.border import (
    resolve_border_35mm_assets_dir,
    resolve_print_serving_path,
    unlink_cached_borders,
)
from app.services.render_queue import RenderQueue
from app.services.storage import (
    create_roll_dirs,
    delete_roll_directories,
    iter_zip_entries_file,
    remove_immich_print_hardlink,
    sanitize_roll_slug,
)

router = APIRouter(
    prefix="/api/v1/rolls",
    tags=["rolls"],
)

_SAFE_ARCNAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_ZIP_TICKET_TTL_SECONDS = 60


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


def _load_roll_or_404(db: Session, roll_id: str) -> Roll:
    roll = db.scalar(
        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
    )
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    return roll


def _ensure_raw_not_purged(roll: Roll) -> None:
    if roll.raw_purged:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Raw DNGs have been purged for this roll; only browsing and export remain available.",
        )


def _roll_sort_key(roll: Roll) -> tuple[datetime, datetime]:
    sort_dt, _ = roll_sort_datetime(roll)
    return sort_dt, ensure_utc(roll.created_at)


@router.get("", response_model=list[RollSummary], dependencies=[Depends(require_auth)])
def list_rolls(db: Session = Depends(get_db)) -> list[RollSummary]:
    rolls = db.scalars(
        select(Roll).options(selectinload(Roll.frames))
    ).all()
    rolls.sort(key=_roll_sort_key, reverse=True)
    return [serialize_roll_summary(r) for r in rolls]


@router.post(
    "",
    response_model=RollDetail,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_auth)],
)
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
        default_stock=payload.default_stock or "kodak_portra_160",
        stock_locked=False,
    )
    db.add(roll)
    db.commit()
    db.refresh(roll)
    return serialize_roll_detail(_load_roll_or_404(db, roll.id))


@router.get("/{roll_id}", response_model=RollDetail, dependencies=[Depends(require_auth)])
def get_roll(roll_id: str, db: Session = Depends(get_db)) -> RollDetail:
    roll = _load_roll_or_404(db, roll_id)
    return serialize_roll_detail(roll)


@router.patch("/{roll_id}", response_model=RollDetail, dependencies=[Depends(require_auth)])
def update_roll(
    roll_id: str,
    payload: UpdateRollRequest,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Rename a roll's display title without altering its disk slug or directories."""
    roll = _load_roll_or_404(db, roll_id)
    roll.title = payload.title.strip()
    db.commit()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.delete("/{roll_id}", dependencies=[Depends(require_auth)])
def delete_roll(
    roll_id: str,
    payload: DeleteRollRequest | None = Body(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Delete an empty roll (DISCARD) or a non-empty roll after exact title confirmation."""
    roll = _load_roll_or_404(db, roll_id)
    frame_ids = [f.id for f in roll.frames]
    frame_count = len(frame_ids)

    if frame_count > 0:
        has_active_frame = any(
            f.status in ("uploading", "contact_queued", "print_queued")
            for f in roll.frames
        )
        has_active_render_job = (
            db.scalar(
                select(RenderJob.id)
                .where(
                    RenderJob.frame_id.in_(frame_ids),
                    RenderJob.status.in_(("queued", "running")),
                )
                .limit(1)
            )
            is not None
        )
        has_active_upload = (
            db.scalar(
                select(UploadSession.id)
                .where(
                    (UploadSession.roll_id == roll.id)
                    | (UploadSession.target_roll_id == roll.id),
                    UploadSession.status == "uploading",
                )
                .limit(1)
            )
            is not None
        )
        if has_active_frame or has_active_render_job or has_active_upload:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="ACTIVE_JOBS_RUNNING",
            )
        if payload is None or payload.confirm_title != roll.title:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="CONFIRM_TITLE_MISMATCH",
            )

    slug = roll.slug
    if frame_ids:
        db.execute(delete(RenderJob).where(RenderJob.frame_id.in_(frame_ids)))
    db.execute(
        delete(UploadSession).where(
            (UploadSession.roll_id == roll.id) | (UploadSession.target_roll_id == roll.id)
        )
    )
    db.delete(roll)
    db.commit()
    delete_roll_directories(settings, slug)
    return {"roll_id": roll_id, "discarded": True, "deleted_frames": frame_count}


@router.post("/{roll_id}/develop", response_model=RollDetail, dependencies=[Depends(require_auth)])
def develop_roll(
    roll_id: str,
    payload: DevelopRollRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Confirm roll film stock and enqueue Modal 1200px contact development for latent frames."""
    roll = _load_roll_or_404(db, roll_id)
    _ensure_raw_not_purged(roll)
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    chosen_stock = payload.stock or roll.default_stock
    req_rating = (
        payload.exposure_rating if payload.exposure_rating is not None else roll.exposure_rating
    )
    req_process = payload.process_mode if payload.process_mode is not None else roll.process_mode
    norm_roll = DarkroomParams(
        stock=chosen_stock,  # type: ignore[arg-type]
        exposure_rating=req_rating,  # type: ignore[arg-type]
        process_mode=req_process,  # type: ignore[arg-type]
    ).normalized()

    roll.default_stock = norm_roll.stock
    roll.stock_locked = True
    roll.exposure_rating = norm_roll.exposure_rating
    roll.process_mode = norm_roll.process_mode
    db.commit()

    targets = [
        f
        for f in sorted(roll.frames, key=lambda x: x.frame_index)
        if f.status in ("latent_ready", "failed", "halted") and f.raw_relpath
    ]
    batch_size = max(1, len(targets))
    for frame in targets:
        current = DarkroomParams.model_validate(json.loads(frame.params_json))
        updated = current.model_copy(
            update={
                "stock": norm_roll.stock,
                "exposure_rating": norm_roll.exposure_rating,
                "process_mode": norm_roll.process_mode,
            }
        ).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
        )

    db.expire_all()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.post(
    "/{roll_id}/apply-stock",
    response_model=RollDetail,
    dependencies=[Depends(require_auth)],
)
def apply_stock_to_roll(
    roll_id: str,
    payload: ApplyStockRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> RollDetail:
    """RE-ROLL whole roll to a new stock/recipe (scope='all', sanitizes filters, purges 24MP prints)."""
    roll = _load_roll_or_404(db, roll_id)
    _ensure_raw_not_purged(roll)
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    req_rating = (
        payload.exposure_rating if payload.exposure_rating is not None else roll.exposure_rating
    )
    req_process = payload.process_mode if payload.process_mode is not None else roll.process_mode
    norm_roll = DarkroomParams(
        stock=payload.stock,
        exposure_rating=req_rating,  # type: ignore[arg-type]
        process_mode=req_process,  # type: ignore[arg-type]
    ).normalized()

    roll.default_stock = norm_roll.stock
    roll.stock_locked = True
    roll.exposure_rating = norm_roll.exposure_rating
    roll.process_mode = norm_roll.process_mode

    targets = [
        f for f in sorted(roll.frames, key=lambda x: x.frame_index) if f.raw_relpath
    ]
    for frame in targets:
        for rel in (frame.print_relpath, frame.print_35mm_relpath, frame.recipe_relpath):
            if rel:
                with contextlib.suppress(FileNotFoundError):
                    (settings.data_root / rel).unlink()
        if frame.print_relpath:
            unlink_cached_borders(settings.data_root / frame.print_relpath)
        remove_immich_print_hardlink(settings, roll.slug, frame.frame_number)
        frame.print_relpath = None
        frame.print_35mm_relpath = None
        frame.recipe_relpath = None
        frame.border_35mm_status = "none"
        frame.print_dirty = False
    db.commit()

    batch_size = max(1, len(targets))
    for frame in targets:
        current = DarkroomParams.model_validate(json.loads(frame.params_json))
        updated = current.model_copy(
            update={
                "stock": norm_roll.stock,
                "exposure_rating": norm_roll.exposure_rating,
                "process_mode": norm_roll.process_mode,
            }
        ).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
        )

    db.expire_all()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.post("/{roll_id}/print", response_model=RollDetail, dependencies=[Depends(require_auth)])
def print_roll(
    roll_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Enqueue 24MP master prints for all selected frames lacking up-to-date prints."""
    roll = _load_roll_or_404(db, roll_id)
    _ensure_raw_not_purged(roll)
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

    db.expire_all()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.post(
    "/{roll_id}/prints-zip-ticket",
    response_model=PrintsZipTicketResponse,
    dependencies=[Depends(require_auth)],
)
def issue_prints_zip_ticket(
    roll_id: str,
    request: Request,
    border: BorderMode = Query(default="none"),
    db: Session = Depends(get_db),
) -> PrintsZipTicketResponse:
    """Issue a 60s single-use download ticket to bypass iOS Standalone PWA Cookie isolation."""
    _load_roll_or_404(db, roll_id)
    tickets: dict[str, tuple[str, float]] = getattr(request.app.state, "zip_tickets", {})
    now = time.monotonic()
    expired_keys = [k for k, (_, exp) in tickets.items() if exp <= now]
    for k in expired_keys:
        tickets.pop(k, None)

    token = secrets.token_urlsafe(32)
    tickets[token] = (roll_id, now + _ZIP_TICKET_TTL_SECONDS)
    request.app.state.zip_tickets = tickets
    return PrintsZipTicketResponse(
        ticket=token,
        expires_in=_ZIP_TICKET_TTL_SECONDS,
        download_url=f"/api/v1/rolls/{roll_id}/prints.zip?border={border}&ticket={token}",
    )


@router.get("/{roll_id}/prints.zip")
def download_prints_zip(
    roll_id: str,
    request: Request,
    border: BorderMode = Query(default="none"),
    ticket: str | None = Query(default=None),
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """Stream a ZIP of all pre-composited 24MP prints (accepts Cookie or 60s single-use ticket)."""
    if ticket is not None:
        tickets: dict[str, tuple[str, float]] = getattr(request.app.state, "zip_tickets", {})
        entry = tickets.pop(ticket, None)
        if entry is None or entry[0] != roll_id or entry[1] <= time.monotonic():
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired ZIP download ticket.",
            )
    elif not verify_session_token(session_cookie, settings.session_secret):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    roll = _load_roll_or_404(db, roll_id)
    border_assets_dir = (
        resolve_border_35mm_assets_dir(settings.frontend_dist_dir)
        if border == "35mm"
        else None
    )
    entries: list[tuple[str, bytes | Path]] = []
    for frame in sorted(roll.frames, key=lambda x: x.frame_index):
        if not frame.print_relpath:
            continue
        master_path = settings.data_root / frame.print_relpath
        if not master_path.exists():
            continue
        bordered_path = (
            settings.data_root / frame.print_35mm_relpath
            if frame.print_35mm_relpath
            else None
        )
        stock_id: str | None = None
        if border == "35mm" and frame.params_json:
            try:
                stock_id = str(json.loads(frame.params_json).get("stock") or "") or None
            except Exception:
                stock_id = None
        serving_path, _ = resolve_print_serving_path(
            master_path,
            bordered_path,
            border,
            stock_id=stock_id,
            border_assets_dir=border_assets_dir,
        )
        if border == "paper" and serving_path != master_path:
            suffix = "_paper"
        elif border == "35mm" and serving_path != master_path:
            suffix = "_35mm"
        else:
            suffix = ""
        arc_jpg = f"{frame.frame_number}_{master_path.stem}{suffix}{master_path.suffix}"
        entries.append((arc_jpg, serving_path))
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


@router.get("/{roll_id}/raw.zip", dependencies=[Depends(require_auth)])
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


@router.post(
    "/{roll_id}/ai-recommend",
    response_model=AiRollRecommendation,
    dependencies=[Depends(require_auth)],
)
async def ai_recommend_roll_stocks(
    roll_id: str,
    payload: AiRecommendRollRequest = Body(default_factory=AiRecommendRollRequest),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AiRollRecommendation:
    """Analyze all roll frames (1-4 color contact sheets) + EXIF and cache 3 film recommendations."""
    roll = _load_roll_or_404(db, roll_id)
    if not roll.frames:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload at least one DNG frame before requesting a Printer's Note.",
        )

    if not payload.force_refresh:
        cached = parse_ai_recommendation(roll.ai_recommendation_json)
        if cached is not None:
            return cached

    ordered_frames = sorted(roll.frames, key=lambda f: f.frame_index)
    sheets = await asyncio.to_thread(
        build_roll_color_contact_sheets, ordered_frames, settings.data_root
    )
    if not sheets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to assemble contact sheets for this roll.",
        )

    try:
        recommendation, _meta = await recommend_roll_stocks(
            settings, roll.title, ordered_frames, sheets
        )
    except AiAdvisorError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    roll.ai_recommendation_json = recommendation.model_dump_json()
    db.commit()
    return recommendation


@router.delete("/{roll_id}/raw", dependencies=[Depends(require_auth)])
def delete_roll_raw(
    roll_id: str,
    payload: DeleteRawRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Delete raw DNGs in a roll and lock roll mutations (`raw_purged = True`)."""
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
    roll.raw_purged = True
    db.commit()
    return {
        "roll_id": roll.id,
        "raw_purged": True,
        "deleted_files": deleted_files,
        "freed_bytes": freed_bytes,
    }
