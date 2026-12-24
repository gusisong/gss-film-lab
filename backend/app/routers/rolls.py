"""Roll management, batch develop/print, raw ZIP archival, and raw cleanup."""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import shutil
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import BackgroundJob, RenderJob, Roll, UploadSession
from app.schemas import (
    AiRecommendRollRequest,
    AiRollRecommendation,
    ApplyStockRequest,
    BackgroundJobRecord,
    ContactSheetImmichSyncResponse,
    CreateRollRequest,
    DarkroomParams,
    DeleteRawRequest,
    DeleteRollRequest,
    DevelopRollRequest,
    LensFilterParams,
    PeelDonorShellResponse,
    RollDetail,
    RollDonorShellInspectResponse,
    RollSummary,
    UpdateRollRequest,
)
from app.serializers import (
    ensure_utc,
    parse_ai_recommendation,
    roll_sort_datetime,
    serialize_donor_shell_meta,
    serialize_roll_detail,
    serialize_roll_summary,
    to_utc_iso_z,
)
from app.services.ai_advisor import (
    AiAdvisorError,
    build_roll_color_contact_sheets,
    collect_roll_scene_telemetry,
    recommend_roll_stocks,
)
from app.services.background_jobs import BackgroundJobManager
from app.services.border import unlink_cached_borders
from app.services.contact_sheet import ensure_roll_contact_sheet
from app.services.donor_shells import (
    DONOR_SHELL_CATALOG,
    RESPOOLED_STOCK_IDS,
    discover_available_shell_ids,
    peel_roll_donor_shell,
    sync_roll_donor_shell,
)
from app.services.render_queue import RenderQueue
from app.services.storage import (
    IMMICH_CONTACT_SHEET_FILENAME,
    create_roll_dirs,
    delete_roll_directories,
    iter_zip_entries_file,
    remove_immich_contact_sheet_hardlink,
    remove_immich_print_hardlink,
    sanitize_roll_slug,
    sync_immich_contact_sheet_hardlink,
)

router = APIRouter(
    prefix="/api/v1/rolls",
    tags=["rolls"],
)

_SAFE_ARCNAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


def _get_job_manager(request: Request) -> BackgroundJobManager:
    return request.app.state.job_manager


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
        auto_exposure=True if payload.auto_exposure is None else bool(payload.auto_exposure),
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
        has_active_bg_job = (
            db.scalar(
                select(BackgroundJob.id)
                .where(
                    BackgroundJob.roll_id == roll.id,
                    BackgroundJob.status.in_(("queued", "running")),
                )
                .limit(1)
            )
            is not None
        )
        if has_active_frame or has_active_render_job or has_active_upload or has_active_bg_job:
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
    settings: Settings = Depends(get_settings),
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

    req_auto_exposure = (
        bool(roll.auto_exposure)
        if payload.auto_exposure is None
        else bool(payload.auto_exposure)
    )
    roll.default_stock = norm_roll.stock
    roll.stock_locked = True
    roll.exposure_rating = norm_roll.exposure_rating
    roll.process_mode = norm_roll.process_mode
    roll.auto_exposure = req_auto_exposure
    sync_roll_donor_shell(roll, discover_available_shell_ids(settings))
    db.commit()

    targets = [
        f
        for f in sorted(roll.frames, key=lambda x: x.frame_index)
        if f.status in ("latent_ready", "failed", "halted") and f.raw_relpath
    ]
    batch_size = max(1, len(targets))
    batch_id = (
        queue.create_batch(
            db,
            roll=roll,
            kind="develop",
            stock_id=norm_roll.stock,
            exposure_rating=norm_roll.exposure_rating,
            process_mode=norm_roll.process_mode,
            total_jobs=len(targets),
        )
        if targets
        else None
    )
    for frame in targets:
        current = DarkroomParams.model_validate(json.loads(frame.params_json))
        updated = current.model_copy(
            update={
                "stock": norm_roll.stock,
                "exposure_rating": norm_roll.exposure_rating,
                "process_mode": norm_roll.process_mode,
                "auto_exposure": req_auto_exposure,
            }
        ).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
            batch_id=batch_id,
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

    req_auto_exposure = (
        bool(roll.auto_exposure)
        if payload.auto_exposure is None
        else bool(payload.auto_exposure)
    )
    roll.default_stock = norm_roll.stock
    roll.stock_locked = True
    roll.exposure_rating = norm_roll.exposure_rating
    roll.process_mode = norm_roll.process_mode
    roll.auto_exposure = req_auto_exposure
    sync_roll_donor_shell(roll, discover_available_shell_ids(settings))

    targets = [
        f for f in sorted(roll.frames, key=lambda x: x.frame_index) if f.raw_relpath
    ]
    for frame in targets:
        for rel in (
            frame.print_relpath,
            frame.print_35mm_relpath,
            frame.recipe_relpath,
            frame.baseline_contact_relpath,
        ):
            if rel:
                with contextlib.suppress(FileNotFoundError):
                    (settings.data_root / rel).unlink()
        if frame.print_relpath:
            unlink_cached_borders(settings.data_root / frame.print_relpath)
        remove_immich_print_hardlink(settings, roll.slug, frame.frame_number)
        shutil.rmtree(settings.rolls_dir / roll.slug / "brackets" / frame.id, ignore_errors=True)
        frame.baseline_contact_relpath = None
        frame.baseline_generation = 0
        frame.print_relpath = None
        frame.print_35mm_relpath = None
        frame.recipe_relpath = None
        frame.border_35mm_status = "none"
        frame.print_dirty = False
    remove_immich_contact_sheet_hardlink(settings, roll.slug)
    db.commit()

    batch_size = max(1, len(targets))
    batch_id = (
        queue.create_batch(
            db,
            roll=roll,
            kind="reroll",
            stock_id=norm_roll.stock,
            exposure_rating=norm_roll.exposure_rating,
            process_mode=norm_roll.process_mode,
            total_jobs=len(targets),
        )
        if targets
        else None
    )
    for frame in targets:
        # Clean reset: wipe per-frame EV/BPM/WB retouch so the new stock anchors a pure A/B baseline.
        updated = DarkroomParams(
            stock=norm_roll.stock,
            exposure_rating=norm_roll.exposure_rating,
            process_mode=norm_roll.process_mode,
            lens_filter=LensFilterParams(diffusion="none", color_temp="none"),
            exposure_ev=0.0,
            auto_exposure=req_auto_exposure,
        ).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="contact",
            params=updated,
            batch_size=batch_size,
            batch_id=batch_id,
        )

    db.expire_all()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


def _ensure_donor_shell_ready(db: Session, roll: Roll, settings: Settings):
    if not roll.stock_locked or roll.default_stock not in RESPOOLED_STOCK_IDS:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="DONOR_SHELL_NOT_APPLICABLE",
        )
    if roll.donor_shell_id is None and roll.frames:
        sync_roll_donor_shell(roll, discover_available_shell_ids(settings))
        db.commit()
    if roll.donor_shell_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="ROLL_NOT_DEVELOPED",
        )
    contact_ready_count = sum(
        1
        for f in roll.frames
        if f.contact_relpath is not None and f.status not in ("uploading", "contact_queued")
    )
    if roll.donor_shell_peeled_at is None and contact_ready_count == 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="ROLL_NOT_DEVELOPED",
        )
    spec = DONOR_SHELL_CATALOG.get(roll.donor_shell_id)
    if spec is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="DONOR_SHELL_UNKNOWN",
        )
    return spec


@router.get(
    "/{roll_id}/donor-shell",
    response_model=RollDonorShellInspectResponse,
    dependencies=[Depends(require_auth)],
)
def get_roll_donor_shell(
    roll_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> RollDonorShellInspectResponse:
    """Preload the hidden donor shell asset & dossier for the Peel Bench without peeling it."""
    roll = _load_roll_or_404(db, roll_id)
    spec = _ensure_donor_shell_ready(db, roll, settings)
    source_stock = roll.donor_shell_stock or roll.default_stock
    return RollDonorShellInspectResponse(
        roll_id=roll.id,
        roll_title=roll.title,
        source_stock=source_stock,  # type: ignore[arg-type]
        peeled=roll.donor_shell_peeled_at is not None,
        dx_mismatch=bool(roll.donor_shell_dx_mismatch),
        peeled_at=to_utc_iso_z(roll.donor_shell_peeled_at) if roll.donor_shell_peeled_at else None,
        shell=serialize_donor_shell_meta(spec, reveal=True),
    )


@router.post(
    "/{roll_id}/donor-shell/peel",
    response_model=PeelDonorShellResponse,
    dependencies=[Depends(require_auth)],
)
def peel_roll_donor_shell_endpoint(
    roll_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PeelDonorShellResponse:
    """Idempotently peel a respooled roll's sticker and record the donor shell in the archive."""
    roll = _load_roll_or_404(db, roll_id)
    spec = _ensure_donor_shell_ready(db, roll, settings)
    is_first_discovery, total_collected_count = peel_roll_donor_shell(db, roll)
    db.commit()
    reloaded = _load_roll_or_404(db, roll_id)
    return PeelDonorShellResponse(
        roll=serialize_roll_detail(reloaded),
        shell=serialize_donor_shell_meta(spec, reveal=True),
        dx_mismatch=bool(reloaded.donor_shell_dx_mismatch),
        is_first_discovery=is_first_discovery,
        total_collected_count=total_collected_count,
    )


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
    batch_id = (
        queue.create_batch(
            db,
            roll=roll,
            kind="print_roll",
            stock_id=roll.default_stock,
            exposure_rating=roll.exposure_rating,
            process_mode=roll.process_mode,
            total_jobs=len(targets),
        )
        if targets
        else None
    )
    for frame in targets:
        params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
        queue.enqueue(
            frame_id=frame.id,
            output_mode="print",
            params=params,
            batch_size=batch_size,
            batch_id=batch_id,
        )

    db.expire_all()
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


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


@router.get("/{roll_id}/contact-sheet", dependencies=[Depends(require_auth)])
async def get_roll_contact_sheet(
    roll_id: str,
    request: Request,
    marks: bool = Query(default=True),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Render or serve cached 3200x4000 PrintFile 35-6B contact sheet JPEG (zero GPU cost)."""
    roll = _load_roll_or_404(db, roll_id)
    if not roll.frames:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload at least one frame before exporting a contact sheet.",
        )

    queue = _get_queue(request)
    sem = queue._border_semaphore or asyncio.Semaphore(1)
    async with sem:
        sheet_path, cached = await asyncio.to_thread(
            ensure_roll_contact_sheet,
            roll,
            settings.data_root,
            marks=marks,
            exif_runner=queue.exif_runner,
        )
    jpg_bytes = await asyncio.to_thread(sheet_path.read_bytes)
    safe_slug = _SAFE_ARCNAME_RE.sub("-", roll.slug)
    suffix = "marked" if marks else "clean"
    return Response(
        content=jpg_bytes,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-cache",
            "Content-Disposition": f'inline; filename="{safe_slug}_contact_sheet_{suffix}.jpg"',
            "X-Contact-Sheet-Cached": "1" if cached else "0",
        },
    )


@router.post(
    "/{roll_id}/contact-sheet/immich",
    response_model=ContactSheetImmichSyncResponse,
    dependencies=[Depends(require_auth)],
)
async def sync_roll_contact_sheet_to_immich(
    roll_id: str,
    request: Request,
    marks: bool = Query(default=True),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ContactSheetImmichSyncResponse:
    """Sync PrintFile 35-6B contact sheet JPEG as zero-space POSIX hardlink into immich-prints/."""
    roll = _load_roll_or_404(db, roll_id)
    if not roll.frames:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload at least one frame before syncing a contact sheet cover.",
        )

    queue = _get_queue(request)
    sem = queue._border_semaphore or asyncio.Semaphore(1)
    async with sem:
        sheet_path, _ = await asyncio.to_thread(
            ensure_roll_contact_sheet,
            roll,
            settings.data_root,
            marks=marks,
            exif_runner=queue.exif_runner,
        )
        linked = await asyncio.to_thread(
            sync_immich_contact_sheet_hardlink,
            settings,
            roll.slug,
            sheet_path,
        )
    if linked is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed writing contact sheet hardlink.",
        )
    return ContactSheetImmichSyncResponse(
        synced=True,
        filename=IMMICH_CONTACT_SHEET_FILENAME,
        marks=marks,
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
    scene_telemetry = await asyncio.to_thread(
        collect_roll_scene_telemetry, ordered_frames, settings.data_root
    )

    try:
        recommendation, _meta = await recommend_roll_stocks(
            settings,
            roll.title,
            ordered_frames,
            sheets,
            scene_telemetry=scene_telemetry,
            auto_exposure=bool(roll.auto_exposure),
        )
    except AiAdvisorError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    roll.ai_recommendation_json = recommendation.model_dump_json()
    db.commit()
    return recommendation


@router.post(
    "/{roll_id}/ai-recommend/async",
    response_model=BackgroundJobRecord,
    dependencies=[Depends(require_auth)],
)
def start_ai_recommend_async(
    roll_id: str,
    request: Request,
    payload: AiRecommendRollRequest = Body(default_factory=AiRecommendRollRequest),
    db: Session = Depends(get_db),
) -> BackgroundJobRecord:
    """Enqueue AI Printer's Note generation so users can lock their screen safely."""
    manager = _get_job_manager(request)
    return manager.submit_ai_recommend(
        db,
        roll_id=roll_id,
        force_refresh=payload.force_refresh,
    )


@router.get(
    "/{roll_id}/ai-recommend/job",
    response_model=BackgroundJobRecord | None,
    dependencies=[Depends(require_auth)],
)
def get_latest_ai_recommend_job(
    roll_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord | None:
    manager = _get_job_manager(request)
    return manager.get_latest_job(db, kind="ai_recommend", roll_id=roll_id)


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
