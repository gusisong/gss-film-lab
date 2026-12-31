"""Offline manifest export and collapsed Local-First batch sync endpoints (ADR-049)."""

from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import json
import shutil
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.deps import get_immich_sync, get_render_queue
from app.models import Frame, Roll
from app.schemas import (
    DarkroomParams,
    LensFilterParams,
    OfflineFrameAsset,
    OfflineSyncBatchRequest,
    OfflineSyncBatchResponse,
    RollOfflineManifestResponse,
    resolve_output_medium_for_stock,
)
from app.serializers import parse_ai_recommendation, serialize_frame, to_utc_iso_z
from app.services.border import unlink_cached_borders
from app.services.dng_validator import generate_thumb_jpeg
from app.services.donor_shells import discover_available_shell_ids, sync_roll_donor_shell
from app.services.immich_client import ImmichLinkResolver
from app.services.linear_proxy import has_rawpy_runtime, is_current_linear_proxy_relpath
from app.services.render_queue import ensure_frame_baseline_before_mutation
from app.services.storage import remove_immich_print_hardlink

_MAX_CONTACT_JPEG_BYTES = 4 * 1024 * 1024  # 4 MiB ceiling for 1200px local contact write-back

router = APIRouter(
    prefix="/api/v1",
    tags=["offline-sync"],
    dependencies=[Depends(require_auth)],
)


def _safe_file_size(data_root: Path, relpath: str | None) -> int:
    if not relpath:
        return 0
    try:
        target = data_root / relpath
        if target.is_file():
            return int(target.stat().st_size)
    except OSError:
        pass
    return 0


@router.get("/rolls/{roll_id}/offline-manifest", response_model=RollOfflineManifestResponse)
def get_roll_offline_manifest(
    roll_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> RollOfflineManifestResponse:
    """Return immutable versioned URLs, byte estimates, and AI note for offline roll packing."""
    roll = db.scalar(
        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
    )
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")

    assets: list[OfflineFrameAsset] = []
    total_bytes = 0
    rawpy_available = has_rawpy_runtime()
    all_proxies_ready = True
    ordered_frames = sorted(roll.frames, key=lambda f: f.frame_index)
    for frame in ordered_frames:
        sf = serialize_frame(frame)
        est_bytes = (
            _safe_file_size(settings.data_root, frame.latent_relpath)
            + _safe_file_size(settings.data_root, frame.contact_relpath)
            + _safe_file_size(settings.data_root, frame.contact_thumb_relpath)
            + _safe_file_size(settings.data_root, frame.baseline_contact_relpath)
            + _safe_file_size(settings.data_root, frame.linear_proxy_relpath)
        )
        total_bytes += est_bytes
        frame_proxy_ready = sf.linear_proxy_url is not None and (
            not rawpy_available
            or bool(roll.raw_purged)
            or not frame.raw_relpath
            or is_current_linear_proxy_relpath(frame.linear_proxy_relpath)
        )
        if not frame_proxy_ready:
            all_proxies_ready = False
        assets.append(
            OfflineFrameAsset(
                frame_id=frame.id,
                frame_index=frame.frame_index,
                frame_number=frame.frame_number,
                render_generation=int(frame.render_generation or 1),
                status=frame.status,
                latent_url=sf.latent_url,
                contact_url=sf.contact_url,
                contact_thumb_url=sf.contact_thumb_url,
                baseline_contact_url=sf.baseline_contact_url,
                linear_proxy_url=sf.linear_proxy_url,
                estimated_bytes=est_bytes,
            )
        )

    has_linear_proxies = len(assets) > 0 and all_proxies_ready
    ai_rec = parse_ai_recommendation(roll.ai_recommendation_json)
    return RollOfflineManifestResponse(
        roll_id=roll.id,
        roll_title=roll.title,
        updated_at=to_utc_iso_z(datetime.now(UTC)),
        total_frames=len(assets),
        estimated_total_bytes=total_bytes,
        has_linear_proxies=has_linear_proxies,
        frames=assets,
        ai_recommendation=ai_rec,
    )


@router.post("/rolls/{roll_id}/prepare-offline-proxies")
def prepare_roll_offline_proxies(
    roll_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """Ensure Path A 1200px linear proxies are queued for extraction on this roll."""
    roll = db.get(Roll, roll_id)
    if roll is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
    queue = getattr(request.app.state, "linear_proxy_queue", None)
    if queue is None:
        return {"roll_id": roll.id, "total": 0, "ready": 0, "queued": 0}
    stats = queue.enqueue_roll_missing(db, roll.id)
    return {"roll_id": roll.id, **stats}


def _decode_and_validate_contact_jpeg(b64_payload: str) -> bytes:
    cleaned = b64_payload.strip()
    if "," in cleaned and cleaned.lower().startswith("data:image/jpeg;base64,"):
        cleaned = cleaned.split(",", 1)[1].strip()
    try:
        raw = base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Invalid base64 contact JPEG payload.") from exc
    if len(raw) < 4 or len(raw) > _MAX_CONTACT_JPEG_BYTES:
        raise ValueError("Contact JPEG size must be between 4 bytes and 4 MiB.")
    if raw[:2] != b"\xff\xd8":
        raise ValueError("Contact payload is not a valid JPEG (missing SOI header).")
    return raw


@router.post("/sync/batch", response_model=OfflineSyncBatchResponse)
async def sync_offline_batch(
    payload: OfflineSyncBatchRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> OfflineSyncBatchResponse:
    """Apply collapsed offline edits and optionally enqueue explicitly confirmed 24MP prints."""
    applied_renames = 0
    applied_roll_recipes = 0
    applied_selections = 0
    applied_proofs = 0
    queued_24mp_jobs: list[str] = []
    updated_roll_ids: set[str] = set()
    rerolled_roll_ids: set[str] = set()
    errors: list[str] = []

    immich_sync = get_immich_sync(request)
    resolver: ImmichLinkResolver | None = getattr(request.app.state, "immich_resolver", None)

    # 1. Roll renames
    for item in payload.roll_renames:
        roll = db.scalar(
            select(Roll).options(selectinload(Roll.frames)).where(Roll.id == item.roll_id)
        )
        if roll is None:
            errors.append(f"rename:{item.roll_id}: roll not found")
            continue
        old_title = roll.title
        new_title = item.title.strip()
        if old_title != new_title:
            roll.title = new_title
            applied_renames += 1
            updated_roll_ids.add(roll.id)
            has_prints = any(bool(f.print_relpath) for f in roll.frames)
            if immich_sync is not None and has_prints:
                db.commit()
                immich_sync.schedule_roll_rename(roll.id, old_title, new_title)

    # 1.5 Roll recipes (local-first DEV / RE-ROLL at $0 Modal cost)
    for item in payload.roll_recipes:
        roll = db.scalar(
            select(Roll).options(selectinload(Roll.frames)).where(Roll.id == item.roll_id)
        )
        if roll is None:
            errors.append(f"roll_recipe:{item.roll_id}: roll not found")
            continue
        if roll.raw_purged:
            errors.append(f"roll_recipe:{item.roll_id}: raw DNGs purged")
            continue

        eff_medium = resolve_output_medium_for_stock(item.stock, item.output_medium)
        norm_roll = DarkroomParams(
            stock=item.stock,
            output_medium=eff_medium,
            exposure_rating=item.exposure_rating,
            process_mode=item.process_mode,
        ).normalized()
        req_auto_exposure = bool(item.auto_exposure)
        roll.default_stock = norm_roll.stock
        roll.output_medium = eff_medium
        roll.stock_locked = True
        roll.exposure_rating = norm_roll.exposure_rating
        roll.process_mode = norm_roll.process_mode
        roll.auto_exposure = req_auto_exposure
        sync_roll_donor_shell(roll, discover_available_shell_ids(settings))

        for frame in sorted(roll.frames, key=lambda x: x.frame_index):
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
            frame.params_json = (
                DarkroomParams(
                    stock=norm_roll.stock,
                    output_medium=eff_medium,
                    exposure_rating=norm_roll.exposure_rating,
                    process_mode=norm_roll.process_mode,
                    lens_filter=LensFilterParams(diffusion="none", color_temp="none"),
                    exposure_ev=0.0,
                    auto_exposure=req_auto_exposure,
                )
                .normalized()
                .model_dump_json()
            )

        if resolver is not None:
            resolver.invalidate(roll.slug)
        applied_roll_recipes += 1
        updated_roll_ids.add(roll.id)
        rerolled_roll_ids.add(roll.id)

    # 2. Frame print selections (CULL red grease pencil)
    for item in payload.frame_selections:
        frame = db.get(Frame, item.frame_id)
        if frame is None:
            errors.append(f"selection:{item.frame_id}: frame not found")
            continue
        if bool(frame.selected_for_print) != bool(item.selected_for_print):
            frame.selected_for_print = bool(item.selected_for_print)
            applied_selections += 1
            updated_roll_ids.add(frame.roll_id)

    # 3. Frame parameter proofs + optional local 1200px JPEG write-back
    for item in payload.frame_proofs:
        frame = db.get(Frame, item.frame_id)
        if frame is None:
            errors.append(f"proof:{item.frame_id}: frame not found")
            continue
        roll = db.get(Roll, frame.roll_id)
        if roll is None:
            errors.append(f"proof:{item.frame_id}: roll not found")
            continue
        if roll.raw_purged:
            errors.append(f"proof:{item.frame_id}: raw DNGs purged")
            continue
        if frame.status in ("uploading", "contact_queued", "print_queued"):
            errors.append(f"proof:{item.frame_id}: active job running")
            continue

        norm_params = item.params.normalized()
        if item.contact_jpeg_base64 is not None:
            try:
                jpeg_bytes = _decode_and_validate_contact_jpeg(item.contact_jpeg_base64)
            except ValueError as exc:
                errors.append(f"proof:{item.frame_id}: {exc}")
                continue

            if frame.roll_id not in rerolled_roll_ids and not item.reset_baseline:
                ensure_frame_baseline_before_mutation(frame, settings.data_root)
            orig_stem = Path(frame.original_filename).stem
            out_path = settings.rolls_dir / roll.slug / "contact" / f"{orig_stem}.jpg"
            thumb_path = settings.rolls_dir / roll.slug / "contact" / f"{orig_stem}_thumb.jpg"

            def _write_local_contact(
                data: bytes = jpeg_bytes,
                contact_dest: Path = out_path,
                thumb_dest: Path = thumb_path,
            ) -> None:
                thumb_bytes = generate_thumb_jpeg(data, long_edge=320, quality=80)
                contact_dest.parent.mkdir(parents=True, exist_ok=True)
                tmp_out = contact_dest.with_name(f".tmp_{uuid4().hex[:8]}_{contact_dest.name}")
                tmp_out.write_bytes(data)
                tmp_out.replace(contact_dest)
                tmp_thumb = thumb_dest.with_name(f".tmp_{uuid4().hex[:8]}_{thumb_dest.name}")
                tmp_thumb.write_bytes(thumb_bytes)
                tmp_thumb.replace(thumb_dest)

            try:
                await asyncio.to_thread(_write_local_contact)
            except Exception as exc:
                errors.append(f"proof:{item.frame_id}: failed writing contact JPEG ({exc})")
                continue

            frame.contact_relpath = str(out_path.relative_to(settings.data_root))
            frame.contact_thumb_relpath = str(thumb_path.relative_to(settings.data_root))
            frame.render_generation = (frame.render_generation or 0) + 1
            frame.last_error = None
            frame.params_json = norm_params.model_dump_json()
            if frame.print_relpath:
                frame.print_dirty = True
                frame.status = "print_dirty"
            else:
                frame.status = "contact_ready"
        else:
            frame.params_json = norm_params.model_dump_json()

        applied_proofs += 1
        updated_roll_ids.add(roll.id)

    db.commit()

    # 4. Explicitly confirmed 24MP Modal print dispatches
    if payload.queue_24mp_frame_ids:
        queue = get_render_queue(request)
        try:
            queue.ensure_dispatch_allowed(db)
        except HTTPException as exc:
            errors.append(f"queue_24mp: {exc.detail}")
        else:
            unique_ids = list(dict.fromkeys(payload.queue_24mp_frame_ids))
            by_roll: dict[str, list[Frame]] = defaultdict(list)
            for fid in unique_ids:
                frame = db.get(Frame, fid)
                if frame is None:
                    errors.append(f"queue_24mp:{fid}: frame not found")
                    continue
                roll = db.get(Roll, frame.roll_id)
                if roll is None or roll.raw_purged or not frame.raw_relpath:
                    errors.append(f"queue_24mp:{fid}: raw DNG unavailable")
                    continue
                if frame.status in ("uploading", "contact_queued", "print_queued"):
                    errors.append(f"queue_24mp:{fid}: active job already running")
                    continue
                by_roll[roll.id].append(frame)

            for rid, frames in by_roll.items():
                roll = db.get(Roll, rid)
                if roll is None:
                    continue
                kind = "print_roll" if len(frames) > 1 else "print_frame"
                batch_id = queue.create_batch(
                    db,
                    roll=roll,
                    kind=kind,
                    stock_id=roll.default_stock,
                    exposure_rating=roll.exposure_rating,
                    process_mode=roll.process_mode,
                    total_jobs=len(frames),
                    frame=frames[0] if len(frames) == 1 else None,
                )
                for frame in frames:
                    params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
                    job_id = queue.enqueue(
                        frame_id=frame.id,
                        output_mode="print",
                        params=params,
                        batch_size=len(frames),
                        batch_id=batch_id,
                    )
                    queued_24mp_jobs.append(job_id)
                    updated_roll_ids.add(rid)

    return OfflineSyncBatchResponse(
        applied_renames=applied_renames,
        applied_roll_recipes=applied_roll_recipes,
        applied_selections=applied_selections,
        applied_proofs=applied_proofs,
        queued_24mp_jobs=queued_24mp_jobs,
        updated_roll_ids=sorted(updated_roll_ids),
        errors=errors,
    )
