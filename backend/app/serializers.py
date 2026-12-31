"""ORM-to-Pydantic serializers and EXIF datetime helpers for Roll and Frame responses."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime

from app.models import Frame, Roll
from app.schemas import (
    MAX_FRAMES_PER_ROLL,
    AiRollRecommendation,
    DarkroomParams,
    DonorShellMetaResponse,
    FrameRecord,
    RollDetail,
    RollDonorShellSummary,
    RollSummary,
    is_frame_params_adjusted,
)
from app.services.donor_shells import RESPOOLED_STOCK_IDS, DonorShellSpec
from app.services.linear_proxy import (
    LINEAR_PROXY_EXT_V2,
    LINEAR_PROXY_EXT_V3,
    is_current_linear_proxy_relpath,
)

_EXIF_DATE_PREFIX_RE = re.compile(r"^(\d{4}):(\d{2}):(\d{2})(.*)$")
_PRINT_URL_EXIF_REV = "o1"


def parse_exif_datetime(raw: str | None) -> datetime | None:
    """Parse EXIF DateTimeOriginal or ISO-8601 string into timezone-aware UTC datetime."""
    if not raw:
        return None
    text = raw.strip()
    if not text:
        return None
    match = _EXIF_DATE_PREFIX_RE.match(text)
    if match:
        text = f"{match.group(1)}-{match.group(2)}-{match.group(3)}{match.group(4)}"
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                dt = datetime.strptime(text[:19], fmt)
                break
            except ValueError:
                dt = None
        if dt is None:
            return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def ensure_utc(dt: datetime) -> datetime:
    """Ensure a datetime is timezone-aware in UTC."""
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def to_utc_iso_z(dt: datetime) -> str:
    """Serialize a datetime as explicit UTC ISO-8601 ending in 'Z'."""
    return ensure_utc(dt).isoformat().replace("+00:00", "Z")


def roll_sort_datetime(roll: Roll) -> tuple[datetime, str | None]:
    """Return (sort_datetime_utc, earliest_exif_iso) using EXIF DateTimeOriginal, falling back to created_at."""
    exif_dts = [
        dt
        for frame in roll.frames
        if (dt := parse_exif_datetime(frame.captured_at)) is not None
    ]
    if exif_dts:
        earliest = min(exif_dts)
        # Preserve camera local wall-clock time without a UTC 'Z' suffix so clients do not re-shift EXIF time.
        return earliest, earliest.replace(tzinfo=None).isoformat()
    return ensure_utc(roll.created_at), None


def serialize_frame(frame: Frame) -> FrameRecord:
    raw_params = json.loads(frame.params_json) if frame.params_json else {}
    params = DarkroomParams.model_validate(raw_params).normalized()
    v = frame.render_generation
    # While a re-render is queued/uploading, keep image URLs on the previous generation so the
    # browser does not fetch & immutably cache the stale file under the upcoming ?v=next_gen.
    contact_v = max(0, v - 1) if frame.status in ("uploading", "contact_queued") else v
    print_v = max(0, v - 1) if frame.status in ("uploading", "print_queued") else v
    latent_url = f"/api/v1/frames/{frame.id}/latent?v={v}" if frame.latent_relpath else None
    latent_thumb_url = (
        f"/api/v1/frames/{frame.id}/latent?size=thumb&v={v}" if frame.latent_relpath else None
    )
    contact_url = (
        f"/api/v1/frames/{frame.id}/contact?v={contact_v}" if frame.contact_relpath else None
    )
    contact_thumb_url = (
        f"/api/v1/frames/{frame.id}/contact?size=thumb&v={contact_v}"
        if frame.contact_relpath
        else None
    )
    print_url = (
        f"/api/v1/frames/{frame.id}/print?v={print_v}-{_PRINT_URL_EXIF_REV}"
        if frame.print_relpath
        else None
    )
    baseline_contact_url = (
        f"/api/v1/frames/{frame.id}/contact-baseline?v={frame.baseline_generation or 1}"
        if frame.baseline_contact_relpath
        else None
    )
    linear_proxy_url = (
        f"/api/v1/frames/{frame.id}/linear-proxy?v={v}-flp4"
        if is_current_linear_proxy_relpath(frame.linear_proxy_relpath)
        else f"/api/v1/frames/{frame.id}/linear-proxy?v={v}-flp3"
        if frame.linear_proxy_relpath and frame.linear_proxy_relpath.endswith(LINEAR_PROXY_EXT_V3)
        else f"/api/v1/frames/{frame.id}/linear-proxy?v={v}-flp2"
        if frame.linear_proxy_relpath and frame.linear_proxy_relpath.endswith(LINEAR_PROXY_EXT_V2)
        else f"/api/v1/frames/{frame.id}/linear-proxy?v={v}"
        if frame.linear_proxy_relpath
        else None
    )
    is_adjusted = is_frame_params_adjusted(params)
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
        baseline_contact_url=baseline_contact_url,
        linear_proxy_url=linear_proxy_url,
        as_shot_kelvin=frame.as_shot_kelvin,
        hdr_gainmap_enabled=bool(frame.hdr_gainmap_enabled),
        ai_caption=frame.ai_caption,
        is_adjusted=is_adjusted,
        print_url=print_url,
        print_dirty=frame.print_dirty,
        immich_paper_enabled=bool(frame.immich_paper_enabled),
        immich_35mm_enabled=bool(frame.immich_35mm_enabled),
        last_compute_seconds=frame.last_compute_seconds,
        last_error=frame.last_error,
    )


def _preview_urls(frames: list[Frame]) -> list[str]:
    urls: list[str] = []
    for f in frames:
        v = f.render_generation
        if f.contact_relpath:
            contact_v = max(0, v - 1) if f.status in ("uploading", "contact_queued") else v
            urls.append(f"/api/v1/frames/{f.id}/contact?size=thumb&v={contact_v}")
        elif f.latent_relpath:
            urls.append(f"/api/v1/frames/{f.id}/latent?size=thumb&v={v}")
        if len(urls) >= 4:
            break
    return urls


def serialize_donor_shell_meta(
    spec: DonorShellSpec,
    *,
    reveal: bool = True,
) -> DonorShellMetaResponse:
    if not reveal:
        return DonorShellMetaResponse(
            shell_id=spec.shell_id,
            display_name="UNKNOWN SHELL",
            short_name="???",
            brand="",
            iso_dx=None,
            process_label="—",
            tier=spec.tier,
            is_bonus_asset=spec.is_bonus_asset,
            introduced_year="",
            discontinued_year=None,
            status_badge="LOCKED",
            history_zh="",
            wikipedia_title="",
            badge_color="#5C564C",
            image_url=None,
            thumb_url=None,
        )
    return DonorShellMetaResponse(
        shell_id=spec.shell_id,
        display_name=spec.display_name,
        short_name=spec.short_name,
        brand=spec.brand,
        iso_dx=spec.iso_dx,
        process_label=spec.process_label,
        tier=spec.tier,
        is_bonus_asset=spec.is_bonus_asset,
        introduced_year=spec.introduced_year,
        discontinued_year=spec.discontinued_year,
        status_badge=spec.status_badge,
        history_zh=spec.history_zh,
        wikipedia_title=spec.wikipedia_title,
        badge_color=spec.badge_color,
        image_url=spec.image_url,
        thumb_url=spec.thumb_url,
    )


def _serialize_roll_donor_shell(roll: Roll, contact_ready_count: int) -> RollDonorShellSummary | None:
    if roll.default_stock not in RESPOOLED_STOCK_IDS or not roll.donor_shell_id:
        return None
    peeled = roll.donor_shell_peeled_at is not None
    peel_available = bool(roll.stock_locked and contact_ready_count > 0 and not peeled)
    return RollDonorShellSummary(
        peel_available=peel_available,
        peeled=peeled,
        # Never leak the hidden donor shell before the user peels the sticker.
        shell_id=roll.donor_shell_id if peeled else None,
        dx_mismatch=bool(roll.donor_shell_dx_mismatch) if peeled else False,
        peeled_at=to_utc_iso_z(roll.donor_shell_peeled_at) if roll.donor_shell_peeled_at else None,
    )


def serialize_roll_summary(roll: Roll) -> RollSummary:
    frames = sorted(roll.frames, key=lambda f: f.frame_index)
    sort_dt, captured_iso = roll_sort_datetime(roll)
    contact_ready_count = sum(
        1
        for f in frames
        if f.contact_relpath is not None and f.status not in ("uploading", "contact_queued")
    )
    return RollSummary(
        id=roll.id,
        slug=roll.slug,
        title=roll.title,
        default_stock=roll.default_stock,  # type: ignore[arg-type]
        output_medium=roll.output_medium,  # type: ignore[arg-type]
        stock_locked=roll.stock_locked,
        exposure_rating=roll.exposure_rating,  # type: ignore[arg-type]
        process_mode=roll.process_mode,  # type: ignore[arg-type]
        auto_exposure=bool(roll.auto_exposure),
        auto_created=roll.auto_created,
        raw_purged=roll.raw_purged,
        created_at=to_utc_iso_z(roll.created_at),
        captured_at=captured_iso,
        sort_timestamp=to_utc_iso_z(sort_dt),
        year_month=sort_dt.strftime("%Y-%m"),
        total_frames=len(frames),
        max_frames=MAX_FRAMES_PER_ROLL,
        is_full=len(frames) >= MAX_FRAMES_PER_ROLL,
        selected_count=sum(1 for f in frames if f.selected_for_print),
        latent_count=sum(1 for f in frames if f.status == "latent_ready"),
        developing_count=sum(1 for f in frames if f.status == "contact_queued"),
        contact_ready_count=contact_ready_count,
        printing_count=sum(1 for f in frames if f.status == "print_queued"),
        print_ready_count=sum(
            1
            for f in frames
            if f.print_relpath is not None
            and not f.print_dirty
            and f.status not in ("uploading", "print_queued")
        ),
        dirty_print_count=sum(
            1
            for f in frames
            if f.print_relpath is not None
            and f.print_dirty
            and f.status not in ("uploading", "print_queued")
        ),
        preview_urls=_preview_urls(frames),
        donor_shell=_serialize_roll_donor_shell(roll, contact_ready_count),
    )


def parse_ai_recommendation(raw_json: str | None) -> AiRollRecommendation | None:
    if not raw_json:
        return None
    try:
        return AiRollRecommendation.model_validate_json(raw_json)
    except Exception:
        return None


def serialize_roll_detail(roll: Roll) -> RollDetail:
    summary = serialize_roll_summary(roll)
    ordered = sorted(roll.frames, key=lambda f: f.frame_index)
    return RollDetail(
        **summary.model_dump(),
        frames=[serialize_frame(f) for f in ordered],
        ai_recommendation=parse_ai_recommendation(roll.ai_recommendation_json),
    )
