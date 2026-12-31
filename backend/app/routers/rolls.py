"""Roll management, batch develop/print, donor shells, AI Printer's Note, and raw cleanup."""

from __future__ import annotations

import asyncio
import contextlib
import json
import shutil
from datetime import datetime

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.deps import get_immich_sync, get_job_manager, get_render_queue
from app.models import BackgroundJob, RenderJob, Roll, UploadSession
from app.schemas import (
    AiRecommendRollRequest,
    AiRollRecommendation,
    ApplyStockRequest,
    BackgroundJobRecord,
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
    recommend_roll_stocks,
)
from app.services.border import unlink_cached_borders
from app.services.donor_shells import (
    DONOR_SHELL_CATALOG,
    RESPOOLED_STOCK_IDS,
    discover_available_shell_ids,
    peel_roll_donor_shell,
    sync_roll_donor_shell,
)
from app.services.immich_client import ImmichLinkResolver
from app.services.storage import (
    collect_active_immich_filenames,
    create_roll_dirs,
    delete_roll_directories,
    remove_immich_print_hardlink,
    sanitize_roll_slug,
)

router = APIRouter(
    prefix="/api/v1/rolls",
    tags=["rolls"],
)


_get_queue = get_render_queue
_get_job_manager = get_job_manager
_get_immich_sync = get_immich_sync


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
    default_stock = payload.default_stock or "kodak_portra_400"
    roll = Roll(
        slug=slug,
        title=payload.title.strip(),
        default_stock=default_stock,
        output_medium=payload.output_medium,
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
    request: Request,
    db: Session = Depends(get_db),
) -> RollDetail:
    """Rename a roll's display title without altering its disk slug or directories."""
    roll = _load_roll_or_404(db, roll_id)
    old_title = roll.title
    new_title = payload.title.strip()
    roll.title = new_title
    has_prints = any(bool(f.print_relpath) for f in roll.frames)
    db.commit()
    immich_sync = _get_immich_sync(request)
    if immich_sync is not None and old_title != new_title and has_prints:
        immich_sync.schedule_roll_rename(roll.id, old_title, new_title)
    return serialize_roll_detail(_load_roll_or_404(db, roll_id))


@router.delete("/{roll_id}", dependencies=[Depends(require_auth)])
def delete_roll(
    roll_id: str,
    request: Request,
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
    removed_immich_names: list[str] = []
    for f in roll.frames:
        removed_immich_names.extend(collect_active_immich_filenames(f))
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
    immich_sync = _get_immich_sync(request)
    if immich_sync is not None and removed_immich_names:
        immich_sync.schedule_roll_removal(slug, removed_immich_names)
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
    req_medium = (
        payload.output_medium if payload.output_medium is not None else roll.output_medium
    )
    req_rating = (
        payload.exposure_rating if payload.exposure_rating is not None else roll.exposure_rating
    )
    req_process = payload.process_mode if payload.process_mode is not None else roll.process_mode
    norm_roll = DarkroomParams(
        stock=chosen_stock,  # type: ignore[arg-type]
        output_medium=req_medium,  # type: ignore[arg-type]
        exposure_rating=req_rating,  # type: ignore[arg-type]
        process_mode=req_process,  # type: ignore[arg-type]
    ).normalized()

    req_auto_exposure = (
        bool(roll.auto_exposure)
        if payload.auto_exposure is None
        else bool(payload.auto_exposure)
    )
    roll.default_stock = norm_roll.stock
    roll.output_medium = norm_roll.output_medium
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
                "output_medium": norm_roll.output_medium,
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

    req_medium = (
        payload.output_medium if payload.output_medium is not None else roll.output_medium
    )
    req_rating = (
        payload.exposure_rating if payload.exposure_rating is not None else roll.exposure_rating
    )
    req_process = payload.process_mode if payload.process_mode is not None else roll.process_mode
    norm_roll = DarkroomParams(
        stock=payload.stock,
        output_medium=req_medium,  # type: ignore[arg-type]
        exposure_rating=req_rating,  # type: ignore[arg-type]
        process_mode=req_process,  # type: ignore[arg-type]
    ).normalized()

    req_auto_exposure = (
        bool(roll.auto_exposure)
        if payload.auto_exposure is None
        else bool(payload.auto_exposure)
    )
    roll.default_stock = norm_roll.stock
    roll.output_medium = norm_roll.output_medium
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
            frame.print_paper_relpath,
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
        frame.print_paper_relpath = None
        frame.print_35mm_relpath = None
        frame.immich_paper_enabled = False
        frame.immich_35mm_enabled = False
        frame.recipe_relpath = None
        frame.border_35mm_status = "none"
        frame.print_dirty = False
    resolver: ImmichLinkResolver | None = getattr(request.app.state, "immich_resolver", None)
    if resolver is not None:
        resolver.invalidate(roll.slug)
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
            output_medium=norm_roll.output_medium,
            exposure_rating=norm_roll.exposure_rating,
            process_mode=norm_roll.process_mode,
            lens_filter=LensFilterParams(diffusion="none", color_temp="none", bw_contrast="none"),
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


@router.post(
    "/{roll_id}/ai-recommend",
    response_model=AiRollRecommendation,
    dependencies=[Depends(require_auth)],
)
async def ai_recommend_roll_stocks(
    roll_id: str,
    request: Request,
    payload: AiRecommendRollRequest = Body(default_factory=AiRecommendRollRequest),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AiRollRecommendation:
    """Compose a Friend's Darkroom Letter from post-development 3x3 contact sheets."""
    roll = _load_roll_or_404(db, roll_id)
    if not roll.frames:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload at least one DNG frame before asking for a letter.",
        )
    has_contact = any(bool(f.contact_relpath or f.contact_thumb_relpath) for f in roll.frames)
    if not roll.stock_locked and not has_contact:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Develop this roll first before asking for a letter.",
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
            settings,
            roll.title,
            ordered_frames,
            sheets,
            stock_id=roll.default_stock,
            output_medium=roll.output_medium,
            exposure_rating=roll.exposure_rating,
            process_mode=roll.process_mode,
            patience_budget_seconds=30.0,
        )
    except AiAdvisorError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    roll.ai_recommendation_json = recommendation.model_dump_json()
    if recommendation.frame_captions:
        caption_map = {
            c.frame_number.strip().upper(): c.caption_zh.strip()
            for c in recommendation.frame_captions
            if c.frame_number and c.caption_zh
        }
        for frame in roll.frames:
            key = (frame.frame_number or f"{frame.frame_index:02d}A").strip().upper()
            if key in caption_map:
                frame.ai_caption = caption_map[key]
    db.commit()
    if recommendation.frame_captions:
        immich_sync = get_immich_sync(request, settings)
        if immich_sync is not None:
            immich_sync.schedule_roll_captions_sync(roll.id)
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
