"""Shared Test Strip planning and rendering helpers (sync route + BackgroundJobManager)."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from PIL import Image
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import Frame, Roll
from app.schemas import (
    DarkroomParams,
    TestStripItemInput,
    TestStripResponse,
    TestStripVariantResult,
)
from app.services.ledger import estimate_job_cost_usd, record_ledger_entry
from app.services.render_queue import RenderQueue

TestStripPlanEntry = tuple[str, DarkroomParams, str, Path, bool]


def test_strip_variant_key(params: DarkroomParams) -> str:
    """Build deterministic cache key isolated by AE state (`__ae2` / `__ae0`)."""
    norm = params.normalized()
    ev_tenths = round(norm.exposure_ev * 10)
    ev_slug = f"ev{'p' if ev_tenths >= 0 else 'm'}{abs(ev_tenths)}"
    ae_slug = "ae2" if norm.auto_exposure else "ae0"
    return (
        f"{norm.stock}__{norm.exposure_rating}__{norm.process_mode}"
        f"__{ev_slug}__{norm.lens_filter.diffusion}__{norm.lens_filter.color_temp}__{ae_slug}"
    )


@dataclass(frozen=True)
class TestStripRunOutput:
    response: TestStripResponse
    total_compute_seconds: float
    total_estimated_cost_usd: float


def plan_test_strip(
    *,
    settings: Settings,
    roll: Roll,
    frame: Frame,
    base_params: DarkroomParams,
    items: list[TestStripItemInput],
) -> list[TestStripPlanEntry]:
    """Build deduplicated test-strip render plan, always preserving roll.auto_exposure (ADR-037/045)."""
    strip_dir = settings.rolls_dir / roll.slug / "test_strips" / frame.id
    seen_keys: set[str] = set()
    plan: list[TestStripPlanEntry] = []
    for item in items:
        norm = base_params.model_copy(
            update={
                "stock": item.stock,
                "exposure_rating": item.exposure_rating,
                "process_mode": item.process_mode,
                "auto_exposure": bool(roll.auto_exposure),
            }
        ).normalized()
        vkey = test_strip_variant_key(norm)
        if vkey in seen_keys:
            continue
        seen_keys.add(vkey)
        out_path = strip_dir / f"{vkey}.jpg"
        is_cached = out_path.is_file() and out_path.stat().st_size > 0
        plan.append((item.tier, norm, vkey, out_path, is_cached))
    return plan


def write_strip_file_atomic(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".tmp_{dest.name}")
    tmp.write_bytes(data)
    tmp.replace(dest)


def read_image_dims(path: Path) -> tuple[int, int]:
    with Image.open(path) as im:
        return im.size


async def render_missing_strip_variants(
    *,
    render_queue: RenderQueue,
    raw_path: Path,
    frame_sha256: str,
    missing: list[TestStripPlanEntry],
    on_variant_done: Callable[[int], None] | None = None,
) -> dict[str, tuple[str, object]]:
    """Render all uncached test-strip variants through RenderQueue's public concurrency slot."""
    done_count = 0

    async def _render_one(
        norm_params: DarkroomParams, vkey: str
    ) -> tuple[str, str, object]:
        nonlocal done_count
        render_job_id = f"strip-{uuid4().hex[:10]}"
        async with render_queue.render_slot():
            res = await render_queue.provider.render(
                job_id=render_job_id,
                dng_path=raw_path,
                params=norm_params,
                output_mode="contact",
                dng_sha256=frame_sha256,
            )
        done_count += 1
        if on_variant_done is not None:
            on_variant_done(done_count)
        return vkey, render_job_id, res

    outcomes = await asyncio.gather(
        *[_render_one(entry[1], entry[2]) for entry in missing]
    )
    return {vkey: (render_job_id, res) for vkey, render_job_id, res in outcomes}


async def persist_test_strip_results(
    *,
    db: Session,
    settings: Settings,
    frame_id: str,
    frame_number: str,
    plan: list[TestStripPlanEntry],
    rendered_results: dict[str, tuple[str, object]],
    missing_count: int,
) -> TestStripRunOutput:
    """Persist rendered JPEGs atomically, record Modal ledger entries, and build response."""
    batch_size = max(1, missing_count)
    variants: list[TestStripVariantResult] = []
    out_w, out_h = 1200, 800
    total_compute_s = 0.0
    total_cost_usd = 0.0

    for tier, norm, vkey, out_path, is_cached in plan:
        compute_s = 0.0
        if not is_cached:
            render_job_id, res_obj = rendered_results[vkey]
            await asyncio.to_thread(
                write_strip_file_atomic,
                out_path,
                res_obj.jpeg_bytes,  # type: ignore[attr-defined]
            )
            out_w = int(getattr(res_obj, "width", 1200)) or 1200
            out_h = int(getattr(res_obj, "height", 800)) or 800
            raw_compute_s = float(getattr(res_obj, "compute_seconds", 0.0))
            compute_s = round(raw_compute_s, 3)
            total_compute_s += raw_compute_s
            hw = str(getattr(res_obj, "hardware_profile", "gpu_t4_cuda"))
            cold_s = float(getattr(res_obj, "cold_start_seconds", 0.0))
            est_cost = estimate_job_cost_usd(
                hw,
                compute_seconds=raw_compute_s,
                cold_start_seconds=cold_s,
                scaledown_seconds=float(settings.modal_scaledown_window_seconds),
                batch_size=batch_size,
            )
            total_cost_usd += est_cost
            record_ledger_entry(
                db,
                job_id=render_job_id,
                frame_id=frame_id,
                output_mode="contact",
                hardware_profile=hw,
                compute_seconds=raw_compute_s,
                cold_start_seconds=cold_s,
                estimated_cost_usd=est_cost,
            )
        else:
            with contextlib.suppress(Exception):
                out_w, out_h = await asyncio.to_thread(read_image_dims, out_path)

        variants.append(
            TestStripVariantResult(
                tier=tier,
                stock=norm.stock,
                exposure_rating=norm.exposure_rating,
                process_mode=norm.process_mode,
                variant_key=vkey,
                image_url=f"/api/v1/frames/{frame_id}/test-strip/{vkey}",
                cached=is_cached,
                compute_seconds=compute_s,
            )
        )

    return TestStripRunOutput(
        response=TestStripResponse(
            frame_id=frame_id,
            frame_number=frame_number,
            width=out_w,
            height=out_h,
            variants=variants,
        ),
        total_compute_seconds=total_compute_s,
        total_estimated_cost_usd=total_cost_usd,
    )
