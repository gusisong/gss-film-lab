"""Frame selection, explicit re-proof, 24MP print trigger, and pure-static asset serving."""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import shutil
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from PIL import Image
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Frame, Roll
from app.schemas import (
    BackgroundJobRecord,
    BorderMode,
    DarkroomParams,
    EvBracketApplyRequest,
    EvBracketRequest,
    FrameRecord,
    ImmichEditionUpdateRequest,
    ImmichLinkResponse,
    LensFilterParams,
    SelectionPatchRequest,
    TestStripRequest,
    TestStripResponse,
    TestStripVariantResult,
)
from app.serializers import serialize_frame
from app.services.background_jobs import BackgroundJobManager, test_strip_variant_key
from app.services.border import (
    ensure_paper_border,
    resolve_border_35mm_assets_dir,
    resolve_print_serving_path,
    unlink_cached_borders,
)
from app.services.dng_validator import generate_thumb_jpeg
from app.services.immich_client import ImmichLinkResolver
from app.services.immich_sync import ImmichSyncService
from app.services.ledger import estimate_job_cost_usd, record_ledger_entry, set_queue_halted
from app.services.render_provider import RenderAuthError
from app.services.render_queue import RenderQueue, ensure_frame_baseline_before_mutation
from app.services.storage import (
    expected_immich_filename,
    remove_immich_edition_hardlink,
    remove_immich_print_hardlink,
    safe_unlink,
    sync_immich_edition_hardlink,
)

_VARIANT_KEY_RE = re.compile(r"^[a-z0-9_.-]{1,120}$")

router = APIRouter(
    prefix="/api/v1/frames",
    tags=["frames"],
    dependencies=[Depends(require_auth)],
)


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


def _get_job_manager(request: Request) -> BackgroundJobManager:
    return request.app.state.job_manager


def _get_immich_resolver(request: Request) -> ImmichLinkResolver:
    resolver: ImmichLinkResolver | None = getattr(request.app.state, "immich_resolver", None)
    if resolver is None:
        resolver = ImmichLinkResolver()
        request.app.state.immich_resolver = resolver
    return resolver


def _get_immich_sync(request: Request) -> ImmichSyncService | None:
    return getattr(request.app.state, "immich_sync", None)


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
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Hard-delete a single frame (REMOVE); surviving frame numbers remain immutable (MAX+1)."""
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    roll_id = frame.roll_id
    frame_number = frame.frame_number
    roll_slug = roll.slug if roll is not None else None
    immich_names = [
        name
        for ed in ("none", "paper", "35mm")
        if (name := expected_immich_filename(frame, ed)) is not None  # type: ignore[arg-type]
    ]

    relpaths = [
        rel
        for rel in (
            frame.raw_relpath,
            frame.latent_relpath,
            frame.latent_thumb_relpath,
            frame.contact_relpath,
            frame.contact_thumb_relpath,
            frame.baseline_contact_relpath,
            frame.print_relpath,
            frame.print_paper_relpath,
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
        resolver = _get_immich_resolver(request)
        for name in immich_names:
            resolver.invalidate(roll_slug, name)
        immich_sync = _get_immich_sync(request)
        if immich_sync is not None and immich_names:
            immich_sync.schedule_edition_removal(roll_slug, immich_names)
        shutil.rmtree(settings.rolls_dir / roll_slug / "test_strips" / frame_id, ignore_errors=True)
        shutil.rmtree(settings.rolls_dir / roll_slug / "brackets" / frame_id, ignore_errors=True)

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
    current_params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
    params = payload.model_copy(
        update={"auto_exposure": current_params.auto_exposure}
    ).normalized()
    queue = _get_queue(request)
    queue.enqueue(
        frame_id=frame.id,
        output_mode="contact",
        params=params,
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
    roll = db.get(Roll, frame.roll_id)
    params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)
    batch_id = (
        queue.create_batch(
            db,
            roll=roll,
            kind="print_frame",
            stock_id=params.stock,
            exposure_rating=params.exposure_rating,
            process_mode=params.process_mode,
            total_jobs=1,
            frame=frame,
        )
        if roll is not None
        else None
    )
    queue.enqueue(
        frame_id=frame.id,
        output_mode="print",
        params=params,
        batch_size=1,
        batch_id=batch_id,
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


@router.get("/{frame_id}/contact-baseline")
async def get_contact_baseline_jpeg(
    frame_id: str,
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Serve the persisted unadjusted baseline contact JPEG for A/B comparison."""
    frame = _get_frame_or_404(db, frame_id)
    if not frame.baseline_contact_relpath:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Baseline contact image not available.",
        )
    path = settings.data_root / frame.baseline_contact_relpath
    if not path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Baseline contact file missing.",
        )
    data = await asyncio.to_thread(path.read_bytes)
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": _cache_control_for_version(v)},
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


@router.post("/{frame_id}/test-strip", response_model=TestStripResponse)
async def render_frame_test_strip(
    frame_id: str,
    payload: TestStripRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TestStripResponse:
    """Render up to 3 1200px contact variants of a single anchor frame (sha256 DNG cached once)."""
    frame = _get_frame_or_404(db, frame_id)
    _ensure_frame_mutable(db, frame)
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    raw_path = settings.data_root / (frame.raw_relpath or "")
    if not frame.raw_relpath or not raw_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Raw DNG file missing on disk.",
        )

    queue = _get_queue(request)
    queue.ensure_dispatch_allowed(db)

    base_params = DarkroomParams.model_validate(json.loads(frame.params_json))
    strip_dir = settings.rolls_dir / roll.slug / "test_strips" / frame.id
    frame_id_val = frame.id
    frame_number_val = frame.frame_number
    frame_sha256 = frame.sha256

    seen_keys: set[str] = set()
    plan: list[tuple[str, DarkroomParams, str, Path, bool]] = []
    for item in payload.items:
        norm = base_params.model_copy(
            update={
                "stock": item.stock,
                "exposure_rating": item.exposure_rating,
                "process_mode": item.process_mode,
            }
        ).normalized()
        vkey = test_strip_variant_key(norm)
        if vkey in seen_keys:
            continue
        seen_keys.add(vkey)
        out_path = strip_dir / f"{vkey}.jpg"
        is_cached = out_path.is_file() and out_path.stat().st_size > 0
        plan.append((item.tier, norm, vkey, out_path, is_cached))

    missing = [entry for entry in plan if not entry[4]]
    rendered_results: dict[str, tuple[str, object]] = {}

    if missing:
        sem = queue._semaphore or asyncio.Semaphore(max(1, settings.modal_max_concurrency))

        async def _render_variant(
            norm_params: DarkroomParams, vkey: str
        ) -> tuple[str, str, object]:
            job_id = f"strip-{uuid4().hex[:10]}"
            async with sem:
                res = await queue.provider.render(
                    job_id=job_id,
                    dng_path=raw_path,
                    params=norm_params,
                    output_mode="contact",
                    dng_sha256=frame_sha256,
                )
            return vkey, job_id, res

        try:
            outcomes = await asyncio.gather(
                *[_render_variant(entry[1], entry[2]) for entry in missing]
            )
        except RenderAuthError as exc:
            set_queue_halted(db, str(exc))
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Test strip render failed: {exc}",
            ) from exc

        for vkey, job_id, res in outcomes:
            rendered_results[vkey] = (job_id, res)

    batch_size = max(1, len(missing))
    variants: list[TestStripVariantResult] = []
    out_w, out_h = 1200, 800

    for tier, norm, vkey, out_path, is_cached in plan:
        compute_s = 0.0
        if not is_cached:
            job_id, res_obj = rendered_results[vkey]
            # Write rendered JPEG atomically off event loop
            def _write_strip_file(dest: Path = out_path, data: bytes = res_obj.jpeg_bytes) -> None:  # type: ignore[attr-defined]
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_name(f".tmp_{dest.name}")
                tmp.write_bytes(data)
                tmp.replace(dest)

            await asyncio.to_thread(_write_strip_file)
            out_w = int(getattr(res_obj, "width", 1200)) or 1200
            out_h = int(getattr(res_obj, "height", 800)) or 800
            raw_compute_s = float(getattr(res_obj, "compute_seconds", 0.0))
            compute_s = round(raw_compute_s, 3)
            hw = str(getattr(res_obj, "hardware_profile", "gpu_t4_cuda"))
            cold_s = float(getattr(res_obj, "cold_start_seconds", 0.0))
            est_cost = estimate_job_cost_usd(
                hw,
                compute_seconds=raw_compute_s,
                cold_start_seconds=cold_s,
                scaledown_seconds=float(settings.modal_scaledown_window_seconds),
                batch_size=batch_size,
            )
            record_ledger_entry(
                db,
                job_id=job_id,
                frame_id=frame_id_val,
                output_mode="contact",
                hardware_profile=hw,
                compute_seconds=raw_compute_s,
                cold_start_seconds=cold_s,
                estimated_cost_usd=est_cost,
            )
        else:
            def _read_dims(path: Path = out_path) -> tuple[int, int]:
                with Image.open(path) as im:
                    return im.size

            with contextlib.suppress(Exception):
                out_w, out_h = await asyncio.to_thread(_read_dims)

        variants.append(
            TestStripVariantResult(
                tier=tier,
                stock=norm.stock,
                exposure_rating=norm.exposure_rating,
                process_mode=norm.process_mode,
                variant_key=vkey,
                image_url=f"/api/v1/frames/{frame_id_val}/test-strip/{vkey}",
                cached=is_cached,
                compute_seconds=compute_s,
            )
        )

    return TestStripResponse(
        frame_id=frame_id_val,
        frame_number=frame_number_val,
        width=out_w,
        height=out_h,
        variants=variants,
    )


@router.get("/{frame_id}/test-strip/{variant_key}")
async def get_frame_test_strip_image(
    frame_id: str,
    variant_key: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Serve a cached 1200px test-strip variant JPEG."""
    if not _VARIANT_KEY_RE.fullmatch(variant_key):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid test strip variant key.",
        )
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    strip_dir = (settings.rolls_dir / roll.slug / "test_strips" / frame.id).resolve()
    target = (strip_dir / f"{variant_key}.jpg").resolve()
    if not target.is_relative_to(strip_dir) or not target.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Test strip variant not found.",
        )
    data = await asyncio.to_thread(target.read_bytes)
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.post("/{frame_id}/test-strip/async", response_model=BackgroundJobRecord)
def start_frame_test_strip_async(
    frame_id: str,
    payload: TestStripRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord:
    """Enqueue 3-stock test strip rendering in the background (with Push notification)."""
    manager = _get_job_manager(request)
    return manager.submit_test_strip(db, frame_id=frame_id, items=payload.items)


@router.get("/{frame_id}/test-strip/job", response_model=BackgroundJobRecord | None)
def get_latest_frame_test_strip_job(
    frame_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord | None:
    manager = _get_job_manager(request)
    return manager.get_latest_job(db, kind="test_strip", frame_id=frame_id)


@router.post("/{frame_id}/ev-bracket/async", response_model=BackgroundJobRecord)
def start_frame_ev_bracket_async(
    frame_id: str,
    payload: EvBracketRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord:
    """Enqueue 6-stop EV exposure bracket contact renders using cached sha256 DNG."""
    manager = _get_job_manager(request)
    return manager.submit_ev_bracket(
        db,
        frame_id=frame_id,
        ev_stops=payload.ev_stops,
        diffusion=payload.diffusion,
    )


@router.get("/{frame_id}/ev-bracket/job", response_model=BackgroundJobRecord | None)
def get_latest_frame_ev_bracket_job(
    frame_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord | None:
    manager = _get_job_manager(request)
    return manager.get_latest_job(db, kind="ev_bracket", frame_id=frame_id)


@router.get("/{frame_id}/ev-bracket/{variant_key}")
async def get_frame_ev_bracket_image(
    frame_id: str,
    variant_key: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Serve a cached 1200px EV bracket variant JPEG."""
    if not _VARIANT_KEY_RE.fullmatch(variant_key):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid EV bracket variant key.",
        )
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    brackets_dir = (settings.rolls_dir / roll.slug / "brackets" / frame.id).resolve()
    target = (brackets_dir / f"{variant_key}.jpg").resolve()
    if not target.is_relative_to(brackets_dir) or not target.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EV bracket variant not found.",
        )
    data = await asyncio.to_thread(target.read_bytes)
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.post("/{frame_id}/ev-bracket/apply", response_model=FrameRecord)
async def apply_frame_ev_bracket(
    frame_id: str,
    payload: EvBracketApplyRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FrameRecord:
    """Instant $0 apply: promote an already-rendered EV bracket JPEG (or baseline 0.0) to contact."""
    frame = _get_frame_or_404(db, frame_id)
    _ensure_frame_mutable(db, frame)
    if frame.status in ("uploading", "contact_queued", "print_queued"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Frame has an active render job; wait for completion before applying.",
        )
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    current_params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
    ev_rounded = round(float(payload.exposure_ev), 1)
    if abs(ev_rounded) < 0.05:
        ev_rounded = 0.0
    target_params = DarkroomParams(
        stock=current_params.stock,
        exposure_rating=current_params.exposure_rating,
        process_mode=current_params.process_mode,
        lens_filter=LensFilterParams(diffusion=payload.diffusion, color_temp="none"),
        exposure_ev=ev_rounded,
        auto_exposure=current_params.auto_exposure,
    ).normalized()

    brackets_dir = (settings.rolls_dir / roll.slug / "brackets" / frame.id).resolve()
    expected_vkey = test_strip_variant_key(target_params)
    src_path: Path | None = None

    if ev_rounded == 0.0 and payload.diffusion == "none" and frame.baseline_contact_relpath:
        cand = (settings.data_root / frame.baseline_contact_relpath).resolve()
        if cand.is_file():
            src_path = cand
    if src_path is None:
        cand = (brackets_dir / f"{expected_vkey}.jpg").resolve()
        if cand.is_relative_to(brackets_dir) and cand.is_file():
            src_path = cand
    if src_path is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cached EV bracket image not found. Run bracket first.",
        )

    # Preserve unadjusted baseline BEFORE replacing contact_relpath with a new inode.
    ensure_frame_baseline_before_mutation(frame, settings.data_root)

    orig_stem = Path(frame.original_filename).stem
    out_path = settings.rolls_dir / roll.slug / "contact" / f"{orig_stem}.jpg"
    thumb_path = settings.rolls_dir / roll.slug / "contact" / f"{orig_stem}_thumb.jpg"

    def _promote_bracket_jpeg() -> None:
        data = src_path.read_bytes()
        thumb_bytes = generate_thumb_jpeg(data, long_edge=320, quality=80)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_out = out_path.with_name(f".tmp_{uuid4().hex[:8]}_{out_path.name}")
        tmp_out.write_bytes(data)
        tmp_out.replace(out_path)
        tmp_thumb = thumb_path.with_name(f".tmp_{uuid4().hex[:8]}_{thumb_path.name}")
        tmp_thumb.write_bytes(thumb_bytes)
        tmp_thumb.replace(thumb_path)

    await asyncio.to_thread(_promote_bracket_jpeg)

    frame.contact_relpath = str(out_path.relative_to(settings.data_root))
    frame.contact_thumb_relpath = str(thumb_path.relative_to(settings.data_root))
    frame.params_json = target_params.model_dump_json()
    frame.render_generation = (frame.render_generation or 0) + 1
    frame.last_error = None
    if frame.print_relpath:
        frame.print_dirty = True
        frame.status = "print_dirty"
    else:
        frame.status = "contact_ready"
    db.commit()
    db.refresh(frame)
    return serialize_frame(frame)


@router.put("/{frame_id}/immich-editions", response_model=FrameRecord)
async def update_frame_immich_edition(
    frame_id: str,
    payload: ImmichEditionUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FrameRecord:
    """Toggle a coexisting PAPER or 35MM specialty edition hardlink in immich-prints/ on demand."""
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    if not frame.print_relpath:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="24MP master print is not ready for this frame.",
        )
    master_path = settings.data_root / frame.print_relpath
    if not master_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="24MP master print file is missing on disk.",
        )

    queue = _get_queue(request)
    resolver = _get_immich_resolver(request)
    sem = queue._border_semaphore or asyncio.Semaphore(1)
    edition = payload.edition
    immich_filename = expected_immich_filename(frame, edition)

    async with sem:
        if payload.enabled:
            if edition == "paper":
                paper_path, status_tag = await asyncio.to_thread(
                    ensure_paper_border,
                    master_path,
                    exif_runner=queue.exif_runner,
                )
                if status_tag == "fallback-master" or paper_path == master_path:
                    raise HTTPException(
                        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                        detail="Failed compositing PAPER border.",
                    )
                await asyncio.to_thread(
                    sync_immich_edition_hardlink,
                    settings,
                    roll.slug,
                    frame,
                    "paper",
                    paper_path,
                )
                frame.print_paper_relpath = str(paper_path.relative_to(settings.data_root))
                frame.immich_paper_enabled = True
            else:
                stock_id: str | None = None
                if frame.params_json:
                    try:
                        stock_id = str(json.loads(frame.params_json).get("stock") or "") or None
                    except Exception:
                        stock_id = None
                existing_35mm = (
                    settings.data_root / frame.print_35mm_relpath
                    if frame.print_35mm_relpath
                    else None
                )
                border_assets_dir = resolve_border_35mm_assets_dir(settings.frontend_dist_dir)
                bordered_path, status_tag = await asyncio.to_thread(
                    resolve_print_serving_path,
                    master_path,
                    existing_35mm,
                    "35mm",
                    stock_id=stock_id,
                    frame_number=frame.frame_number,
                    film35_cli_path=settings.film35_cli_path,
                    border_assets_dir=border_assets_dir,
                    border_runner=queue.border_runner,
                    exif_runner=queue.exif_runner,
                )
                if status_tag == "fallback-master" or bordered_path == master_path:
                    raise HTTPException(
                        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                        detail="Failed compositing 35MM border.",
                    )
                await asyncio.to_thread(
                    sync_immich_edition_hardlink,
                    settings,
                    roll.slug,
                    frame,
                    "35mm",
                    bordered_path,
                )
                frame.print_35mm_relpath = str(bordered_path.relative_to(settings.data_root))
                frame.border_35mm_status = "ready"
                frame.immich_35mm_enabled = True
        else:
            await asyncio.to_thread(
                remove_immich_edition_hardlink,
                settings,
                roll.slug,
                frame.frame_number,
                edition,
            )
            if edition == "paper":
                frame.immich_paper_enabled = False
            else:
                frame.immich_35mm_enabled = False

    if immich_filename:
        resolver.invalidate(roll.slug, immich_filename)
    db.commit()
    db.refresh(frame)
    immich_sync = _get_immich_sync(request)
    if immich_sync is not None:
        if payload.enabled:
            immich_sync.schedule_frame_sync(frame.id)
        elif immich_filename:
            remaining_master = expected_immich_filename(frame, "none")
            remaining_editions: list[str] = []
            if frame.immich_paper_enabled:
                p_name = expected_immich_filename(frame, "paper")
                if p_name:
                    remaining_editions.append(p_name)
            if frame.immich_35mm_enabled:
                b_name = expected_immich_filename(frame, "35mm")
                if b_name:
                    remaining_editions.append(b_name)
            immich_sync.schedule_edition_removal(
                roll.slug,
                [immich_filename],
                remaining_master_filename=remaining_master,
                remaining_edition_filenames=remaining_editions,
            )
    return serialize_frame(frame)


@router.get("/{frame_id}/immich-link", response_model=ImmichLinkResponse)
async def get_frame_immich_link(
    frame_id: str,
    request: Request,
    edition: BorderMode = Query(default="none"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ImmichLinkResponse:
    """Resolve an `immich://asset?id=...` deep link (or `immich://album?id=...` fallback)."""
    frame = _get_frame_or_404(db, frame_id)
    roll = db.get(Roll, frame.roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    resolver = _get_immich_resolver(request)
    is_synced = (
        bool(frame.print_relpath)
        if edition == "none"
        else bool(frame.print_relpath and frame.immich_paper_enabled)
        if edition == "paper"
        else bool(frame.print_relpath and frame.immich_35mm_enabled)
    )
    filename = expected_immich_filename(frame, edition) if is_synced else None
    return await resolver.resolve(
        settings,
        roll_slug=roll.slug,
        filename=filename,
        edition=edition,
    )
