"""ORM-to-Pydantic serializers for Roll and Frame responses."""

from __future__ import annotations

import json

from app.models import Frame, Roll
from app.schemas import MAX_FRAMES_PER_ROLL, DarkroomParams, FrameRecord, RollDetail, RollSummary


def serialize_frame(frame: Frame) -> FrameRecord:
    raw_params = json.loads(frame.params_json) if frame.params_json else {}
    params = DarkroomParams.model_validate(raw_params).normalized()
    v = frame.render_generation
    latent_url = f"/api/v1/frames/{frame.id}/latent?v={v}" if frame.latent_relpath else None
    latent_thumb_url = (
        f"/api/v1/frames/{frame.id}/latent?size=thumb&v={v}" if frame.latent_relpath else None
    )
    contact_url = f"/api/v1/frames/{frame.id}/contact?v={v}" if frame.contact_relpath else None
    contact_thumb_url = (
        f"/api/v1/frames/{frame.id}/contact?size=thumb&v={v}" if frame.contact_relpath else None
    )
    print_url = f"/api/v1/frames/{frame.id}/print?v={v}" if frame.print_relpath else None
    return FrameRecord(
        id=frame.id,
        roll_id=frame.roll_id,
        frame_index=frame.frame_index,
        frame_number=frame.frame_number,
        original_filename=frame.original_filename,
        camera_model=frame.camera_model,
        lens_model=frame.lens_model,
        lens_code_6bit=frame.lens_code_6bit,
        shutter_speed=frame.shutter_speed,
        aperture=frame.aperture,
        iso=frame.iso,
        captured_at=frame.captured_at,
        width=frame.width,
        height=frame.height,
        selected_for_print=frame.selected_for_print,
        params=params,
        status=frame.status,  # type: ignore[arg-type]
        render_generation=v,
        border_35mm_status=frame.border_35mm_status,
        latent_url=latent_url,
        latent_thumb_url=latent_thumb_url,
        contact_url=contact_url,
        contact_thumb_url=contact_thumb_url,
        print_url=print_url,
        print_dirty=frame.print_dirty,
        last_compute_seconds=frame.last_compute_seconds,
        last_error=frame.last_error,
    )


def _preview_urls(frames: list[Frame]) -> list[str]:
    urls: list[str] = []
    for f in frames:
        v = f.render_generation
        if f.contact_relpath:
            urls.append(f"/api/v1/frames/{f.id}/contact?size=thumb&v={v}")
        elif f.latent_relpath:
            urls.append(f"/api/v1/frames/{f.id}/latent?size=thumb&v={v}")
        if len(urls) >= 4:
            break
    return urls


def serialize_roll_summary(roll: Roll) -> RollSummary:
    frames = sorted(roll.frames, key=lambda f: f.frame_index)
    return RollSummary(
        id=roll.id,
        slug=roll.slug,
        title=roll.title,
        default_stock=roll.default_stock,  # type: ignore[arg-type]
        raw_purged=roll.raw_purged,
        created_at=roll.created_at.isoformat(),
        total_frames=len(frames),
        max_frames=MAX_FRAMES_PER_ROLL,
        is_full=len(frames) >= MAX_FRAMES_PER_ROLL,
        selected_count=sum(1 for f in frames if f.selected_for_print),
        latent_count=sum(1 for f in frames if f.status == "latent_ready"),
        contact_ready_count=sum(1 for f in frames if f.contact_relpath is not None),
        print_ready_count=sum(1 for f in frames if f.print_relpath is not None and not f.print_dirty),
        preview_urls=_preview_urls(frames),
    )


def serialize_roll_detail(roll: Roll) -> RollDetail:
    summary = serialize_roll_summary(roll)
    ordered = sorted(roll.frames, key=lambda f: f.frame_index)
    return RollDetail(
        **summary.model_dump(),
        frames=[serialize_frame(f) for f in ordered],
    )
