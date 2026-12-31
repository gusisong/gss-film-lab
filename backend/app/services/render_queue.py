"""Controlled-concurrency render queue with optimistic generation lock and background 35mm compositing."""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import json
import logging
import os
import shutil
import time
from collections.abc import AsyncIterator
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import BackgroundJob, Frame, RenderBatch, RenderJob, Roll
from app.schemas import STOCK_CATALOG, DarkroomParams, is_frame_params_adjusted
from app.services.border import (
    ensure_paper_border,
    resolve_print_serving_path,
    unlink_cached_borders,
)
from app.services.dng_validator import generate_thumb_jpeg
from app.services.exif import ExifRunner, copy_exif_with_film_note, write_recipe_json
from app.services.hdr_config import get_hdr_config
from app.services.ledger import (
    estimate_job_cost_usd,
    is_dispatch_blocked,
    record_ledger_entry,
    record_transient_failure,
    set_queue_halted,
)
from app.services.push import (
    PushService,
    build_frame_print_payload,
    build_roll_develop_payload,
    build_roll_print_payload,
)
from app.services.render_provider import (
    OutputMode,
    RenderAuthError,
    RenderProvider,
    RenderTransientError,
)
from app.services.storage import (
    expected_immich_filename,
    sync_immich_edition_hardlink,
    sync_immich_master_hardlink,
)

if TYPE_CHECKING:
    from app.services.immich_sync import ImmichSyncService

logger = logging.getLogger(__name__)


def _preserve_or_link_baseline(src_path: Path, baseline_path: Path) -> None:
    """Create a zero-copy hardlink (with copy2 fallback) preserving the original contact JPEG."""
    baseline_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = baseline_path.with_name(f".tmp_{uuid4().hex[:8]}_{baseline_path.name}")
    try:
        os.link(src_path, tmp_path)
    except OSError:
        shutil.copy2(src_path, tmp_path)
    tmp_path.replace(baseline_path)


def ensure_frame_baseline_before_mutation(frame: Frame, data_root: Path) -> None:
    """Persist a legacy frame's unadjusted contact JPEG as its permanent A/B baseline before mutating."""
    if frame.baseline_contact_relpath:
        existing = data_root / frame.baseline_contact_relpath
        if existing.is_file():
            return
    if not frame.contact_relpath:
        return
    try:
        cur_params = DarkroomParams.model_validate(json.loads(frame.params_json))
    except Exception:
        return
    if is_frame_params_adjusted(cur_params):
        return
    src = data_root / frame.contact_relpath
    if not src.is_file():
        return
    baseline_path = src.with_name(f"{src.stem}_baseline.jpg")
    _preserve_or_link_baseline(src, baseline_path)
    frame.baseline_contact_relpath = str(baseline_path.relative_to(data_root))
    frame.baseline_generation = max(1, frame.render_generation or 1)


def reset_zombie_tasks_on_startup(db: Session) -> dict[str, int]:
    """Recover interrupted queued/border/background tasks cleanly on server restart (ADR-010)."""
    aborted_uploads = 0

    reset_frames = 0
    for frame in db.scalars(
        select(Frame).where(Frame.status.in_(("uploading", "contact_queued", "print_queued")))
    ).all():
        if frame.status == "print_queued" and frame.contact_relpath:
            frame.status = "contact_ready"
        elif frame.latent_relpath:
            frame.status = "latent_ready"
        else:
            frame.status = "failed"
        frame.last_error = "Interrupted by server restart; ready to retry."
        reset_frames += 1

    for frame in db.scalars(
        select(Frame).where(Frame.border_35mm_status == "pending")
    ).all():
        if frame.print_35mm_relpath is None:
            frame.border_35mm_status = "fallback"

    reset_jobs = 0
    for job in db.scalars(
        select(RenderJob).where(RenderJob.status.in_(("queued", "running")))
    ).all():
        job.status = "failed"
        job.error_message = "Interrupted by server restart."
        reset_jobs += 1

    reset_bg_jobs = 0
    for bg_job in db.scalars(
        select(BackgroundJob).where(BackgroundJob.status.in_(("queued", "running")))
    ).all():
        bg_job.status = "failed"
        bg_job.error_message = "Interrupted by server restart."
        reset_bg_jobs += 1

    db.commit()
    return {
        "aborted_uploads": aborted_uploads,
        "reset_frames": reset_frames,
        "reset_jobs": reset_jobs,
        "reset_background_jobs": reset_bg_jobs,
    }


class RenderQueue:
    """Bounded async dispatcher enforcing concurrency limits, generation locks, and background 35mm border."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        provider: RenderProvider,
        exif_runner: ExifRunner | None = None,
        push_service: PushService | None = None,
        immich_sync: ImmichSyncService | None = None,
    ) -> None:
        self.settings = settings
        self.session_factory = session_factory
        self.provider = provider
        self.exif_runner = exif_runner
        self.push_service = push_service
        self.immich_sync = immich_sync
        self._semaphore: asyncio.Semaphore | None = None
        self._border_semaphore: asyncio.Semaphore | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._active_count = 0
        self._futures: set[concurrent.futures.Future[None]] = set()

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Bind the application's running asyncio event loop during lifespan startup."""
        self._loop = loop
        self._semaphore = asyncio.Semaphore(max(1, self.settings.modal_max_concurrency))
        self._border_semaphore = asyncio.Semaphore(1)

    @property
    def active_containers(self) -> int:
        return self._active_count

    @contextlib.asynccontextmanager
    async def render_slot(self) -> AsyncIterator[None]:
        """Acquire one controlled Modal render concurrency slot (replaces private _semaphore access)."""
        if self._semaphore is None:
            self.bind_loop(asyncio.get_running_loop())
        assert self._semaphore is not None
        async with self._semaphore:
            yield

    @contextlib.asynccontextmanager
    async def border_slot(self) -> AsyncIterator[None]:
        """Acquire the single local low-priority border compositing slot."""
        if self._border_semaphore is None:
            self.bind_loop(asyncio.get_running_loop())
        assert self._border_semaphore is not None
        async with self._border_semaphore:
            yield

    def ensure_dispatch_allowed(self, db: Session) -> None:
        blocked, reason = is_dispatch_blocked(db, self.settings)
        if blocked:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=reason or "Render queue is halted by budget/auth circuit breaker.",
            )

    def _outer_render_timeout_seconds(self) -> float:
        return max(30.0, float(self.settings.modal_timeout_seconds) + 60.0)

    def _track_coro(self, coro: object) -> None:
        loop = self._loop
        if loop is None:
            loop = asyncio.get_running_loop()
            self.bind_loop(loop)
        fut = asyncio.run_coroutine_threadsafe(coro, loop)  # type: ignore[arg-type]
        self._futures.add(fut)
        fut.add_done_callback(self._futures.discard)

    def create_batch(
        self,
        db: Session,
        *,
        roll: Roll,
        kind: str,
        stock_id: str,
        exposure_rating: str,
        process_mode: str,
        total_jobs: int,
        frame: Frame | None = None,
    ) -> str:
        """Persist a RenderBatch row so completion emits a single aggregated push notification."""
        batch_id = f"batch-{uuid4().hex[:14]}"
        batch = RenderBatch(
            id=batch_id,
            roll_id=roll.id,
            kind=kind,
            roll_title=roll.title,
            stock_id=stock_id,
            exposure_rating=exposure_rating,
            process_mode=process_mode,
            frame_id=frame.id if frame is not None else None,
            frame_number=frame.frame_number if frame is not None else None,
            total_jobs=max(1, total_jobs),
            notified=False,
        )
        db.add(batch)
        db.commit()
        return batch_id

    def enqueue(
        self,
        *,
        frame_id: str,
        output_mode: OutputMode,
        params: DarkroomParams,
        batch_size: int = 1,
        batch_id: str | None = None,
    ) -> str:
        """Persist queued RenderJob & bump optimistic render_generation, then schedule execution."""
        norm = params.normalized()
        job_id = f"{output_mode}-{uuid4().hex[:12]}"

        with self.session_factory() as db:
            self.ensure_dispatch_allowed(db)
            frame = db.get(Frame, frame_id)
            if frame is None:
                raise HTTPException(status_code=404, detail=f"Frame {frame_id} not found.")
            if output_mode == "contact":
                ensure_frame_baseline_before_mutation(frame, self.settings.data_root)
            next_gen = (frame.render_generation or 0) + 1
            frame.render_generation = next_gen
            frame.params_json = norm.model_dump_json()
            frame.status = "contact_queued" if output_mode == "contact" else "print_queued"
            frame.last_error = None
            db.add(
                RenderJob(
                    id=job_id,
                    frame_id=frame_id,
                    batch_id=batch_id,
                    output_mode=output_mode,
                    generation=next_gen,
                    params_json=norm.model_dump_json(),
                    status="queued",
                )
            )
            db.commit()

        self._track_coro(
            self._run_job(
                job_id=job_id,
                frame_id=frame_id,
                output_mode=output_mode,
                generation=next_gen,
                params=norm,
                batch_size=max(1, batch_size),
                batch_id=batch_id,
            )
        )
        return job_id

    def wait_idle_sync(self, timeout: float = 30.0) -> None:
        """Block calling thread until all scheduled render & border futures finish."""
        while True:
            pending = [f for f in list(self._futures) if not f.done()]
            if not pending:
                break
            concurrent.futures.wait(pending, timeout=timeout)

    async def wait_idle(self) -> None:
        """Await all currently scheduled render & border futures on the bound event loop."""
        while True:
            pending = [asyncio.wrap_future(f) for f in list(self._futures) if not f.done()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)

    async def _run_job(
        self,
        *,
        job_id: str,
        frame_id: str,
        output_mode: OutputMode,
        generation: int,
        params: DarkroomParams,
        batch_size: int,
        batch_id: str | None = None,
    ) -> None:
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(max(1, self.settings.modal_max_concurrency))
        async with self._semaphore:
            self._active_count += 1
            try:
                await self._execute_with_retries(
                    job_id=job_id,
                    frame_id=frame_id,
                    output_mode=output_mode,
                    generation=generation,
                    params=params,
                    batch_size=batch_size,
                )
            finally:
                self._active_count = max(0, self._active_count - 1)
                if batch_id is not None:
                    self._finalize_batch_if_done(batch_id)

    def _finalize_batch_if_done(self, batch_id: str) -> None:
        if self.push_service is None:
            return
        with self.session_factory() as db:
            remaining = db.scalar(
                select(RenderJob.id)
                .where(
                    RenderJob.batch_id == batch_id,
                    RenderJob.status.in_(("queued", "running")),
                )
                .limit(1)
            )
            if remaining is not None:
                return
            claim = db.execute(
                update(RenderBatch)
                .where(RenderBatch.id == batch_id, RenderBatch.notified.is_(False))
                .values(notified=True)
            )
            db.commit()
            if claim.rowcount != 1:
                return
            batch = db.get(RenderBatch, batch_id)
            if batch is None or batch.kind == "reproof":
                return
            statuses = list(
                db.scalars(
                    select(RenderJob.status).where(RenderJob.batch_id == batch_id)
                ).all()
            )
            if not statuses:
                return
            succeeded = sum(1 for s in statuses if s == "succeeded")
            failed = sum(1 for s in statuses if s == "failed")
            halted = sum(1 for s in statuses if s == "halted")
            superseded = sum(1 for s in statuses if s == "superseded")
            if superseded == len(statuses):
                return
            if halted > 0 and succeeded == 0 and failed == 0:
                return
            total = max(1, succeeded + failed + halted)

            if batch.kind in ("develop", "reroll"):
                payload = build_roll_develop_payload(
                    kind=batch.kind,
                    roll_id=batch.roll_id,
                    roll_title=batch.roll_title,
                    stock_id=batch.stock_id,
                    exposure_rating=batch.exposure_rating,
                    process_mode=batch.process_mode,
                    ok_count=succeeded,
                    fail_count=failed + halted,
                    total_count=total,
                )
                keys = {"roll_develop"} | ({"system_alert"} if (failed + halted) > 0 else set())
            elif batch.kind == "print_roll":
                payload = build_roll_print_payload(
                    roll_id=batch.roll_id,
                    roll_title=batch.roll_title,
                    ok_count=succeeded,
                    fail_count=failed + halted,
                    total_count=total,
                )
                keys = {"roll_print"} | ({"system_alert"} if (failed + halted) > 0 else set())
            elif batch.kind == "print_frame":
                ok = succeeded > 0 and (failed + halted) == 0
                payload = build_frame_print_payload(
                    roll_id=batch.roll_id,
                    roll_title=batch.roll_title,
                    frame_number=batch.frame_number or "",
                    stock_id=batch.stock_id,
                    succeeded=ok,
                    frame_id=batch.frame_id,
                )
                keys = {"frame_print"} | ({"system_alert"} if not ok else set())
            else:
                return

        self.push_service.schedule_event(keys, payload)

    async def _execute_with_retries(
        self,
        *,
        job_id: str,
        frame_id: str,
        output_mode: OutputMode,
        generation: int,
        params: DarkroomParams,
        batch_size: int,
    ) -> None:
        with self.session_factory() as db:
            blocked, reason = is_dispatch_blocked(db, self.settings)
            if blocked:
                self._mark_halted(db, job_id, frame_id, generation, reason or "Queue halted.")
                return
            frame = db.get(Frame, frame_id)
            job = db.get(RenderJob, job_id)
            if frame is None or job is None or not frame.raw_relpath:
                return
            if frame.render_generation != generation:
                job.status = "superseded"
                job.error_message = f"Superseded before dispatch by generation {frame.render_generation}."
                db.commit()
                return
            roll = db.get(Roll, frame.roll_id)
            if roll is None:
                return
            roll_slug = roll.slug
            raw_path = self.settings.data_root / frame.raw_relpath
            frame_sha256 = frame.sha256
            roll_dir = self.settings.rolls_dir / roll.slug
            orig_stem = Path(frame.original_filename).stem
            frame_number = frame.frame_number
            job.status = "running"
            db.commit()

        if not raw_path.exists():
            with self.session_factory() as db:
                self._mark_failed(
                    db, job_id, frame_id, generation, f"Missing raw DNG at {raw_path}"
                )
            return

        t_job0 = time.perf_counter()
        delays = self.settings.retry_backoff_seconds
        max_attempts = 1 + len(delays)
        last_exc: Exception | None = None
        used_attempts = 0
        render_s = 0.0

        for attempt in range(1, max_attempts + 1):
            used_attempts = attempt
            try:
                with self.session_factory() as db:
                    frame = db.get(Frame, frame_id)
                    job = db.get(RenderJob, job_id)
                    if frame is None or job is None:
                        return
                    if frame.render_generation != generation:
                        job.status = "superseded"
                        job.error_message = (
                            f"Superseded during retry by generation {frame.render_generation}."
                        )
                        db.commit()
                        return
                    hdr_cfg = get_hdr_config(db, self.settings)
                    job.attempts = attempt
                    db.commit()

                t_render0 = time.perf_counter()
                outer_timeout = self._outer_render_timeout_seconds()
                try:
                    result = await asyncio.wait_for(
                        self.provider.render(
                            job_id=job_id,
                            dng_path=raw_path,
                            params=params,
                            output_mode=output_mode,
                            dng_sha256=frame_sha256,
                            hdr_config=hdr_cfg,
                        ),
                        timeout=outer_timeout,
                    )
                except TimeoutError as timeout_exc:
                    raise RenderTransientError(
                        f"Render job timed out after {outer_timeout:.0f}s"
                    ) from timeout_exc
                render_s = round(time.perf_counter() - t_render0, 3)
                break
            except RenderAuthError as exc:
                logger.error(
                    "Render auth/billing halt job=%s frame=%s mode=%s stock=%s status=%d err=%s",
                    job_id,
                    frame_number,
                    output_mode,
                    params.stock,
                    exc.status_code,
                    exc,
                )
                with self.session_factory() as db:
                    set_queue_halted(db, str(exc))
                    self._mark_halted(db, job_id, frame_id, generation, str(exc))
                    if self.push_service is not None:
                        self.push_service.maybe_notify_queue_halt(db, exc.status_code, str(exc))
                return
            except (RenderTransientError, Exception) as exc:
                last_exc = exc
                with self.session_factory() as db:
                    record_transient_failure(db, str(exc))
                if attempt < max_attempts:
                    delay_s = delays[attempt - 1]
                    logger.warning(
                        "Render transient failure job=%s frame=%s mode=%s stock=%s attempt=%d/%d retry_in=%.1fs err=%s",
                        job_id,
                        frame_number,
                        output_mode,
                        params.stock,
                        attempt,
                        max_attempts,
                        delay_s,
                        exc,
                    )
                    await asyncio.sleep(delay_s)
                else:
                    logger.error(
                        "Render failed permanently job=%s frame=%s mode=%s stock=%s attempts=%d err=%s",
                        job_id,
                        frame_number,
                        output_mode,
                        params.stock,
                        attempt,
                        last_exc,
                    )
                    with self.session_factory() as db:
                        self._mark_failed(
                            db,
                            job_id,
                            frame_id,
                            generation,
                            f"Render failed after {attempt} attempts: {last_exc}",
                        )
                    return

        stock_meta = STOCK_CATALOG[params.stock]
        est_cost = estimate_job_cost_usd(
            result.hardware_profile,
            compute_seconds=result.compute_seconds,
            cold_start_seconds=result.cold_start_seconds,
            scaledown_seconds=float(self.settings.modal_scaledown_window_seconds),
            batch_size=batch_size,
        )

        # Prepare thumbnails & staged outputs off the event loop before generation check
        contact_thumb_bytes: bytes | None = None
        thumb_s = 0.0
        if output_mode == "contact":
            t_thumb0 = time.perf_counter()
            contact_thumb_bytes = await asyncio.to_thread(
                generate_thumb_jpeg, result.jpeg_bytes, long_edge=320, quality=80
            )
            thumb_s = round(time.perf_counter() - t_thumb0, 3)

        print_master_dest: Path | None = None
        schedule_border = False
        stale_immich_names: list[str] = []
        t_post0 = time.perf_counter()

        with self.session_factory() as db:
            frame = db.get(Frame, frame_id)
            job = db.get(RenderJob, job_id)
            if frame is None or job is None:
                return

            if frame.render_generation != generation:
                job.status = "superseded"
                job.hardware_profile = result.hardware_profile
                job.compute_seconds = result.compute_seconds
                job.cold_start_seconds = result.cold_start_seconds
                job.estimated_cost_usd = est_cost
                job.error_message = (
                    f"Discarded stale output (job gen {generation} != frame gen {frame.render_generation})."
                )
                db.commit()
                record_ledger_entry(
                    db,
                    job_id=job_id,
                    frame_id=frame_id,
                    output_mode=output_mode,
                    hardware_profile=result.hardware_profile,
                    compute_seconds=result.compute_seconds,
                    cold_start_seconds=result.cold_start_seconds,
                    estimated_cost_usd=est_cost,
                )
                if self.push_service is not None:
                    self.push_service.maybe_notify_budget_alerts(db)
                return

            if output_mode == "contact":
                out_path = roll_dir / "contact" / f"{orig_stem}.jpg"
                thumb_path = roll_dir / "contact" / f"{orig_stem}_thumb.jpg"
                baseline_path = roll_dir / "contact" / f"{orig_stem}_baseline.jpg"
                should_anchor_baseline = (
                    not frame.baseline_contact_relpath
                    and not is_frame_params_adjusted(params)
                )

                def _write_contact_files() -> None:
                    out_path.parent.mkdir(parents=True, exist_ok=True)
                    # Atomic replace creates a new inode so any hardlinked _baseline.jpg stays immutable.
                    tmp_out = out_path.with_name(f".tmp_{uuid4().hex[:8]}_{out_path.name}")
                    tmp_out.write_bytes(result.jpeg_bytes)
                    tmp_out.replace(out_path)
                    if contact_thumb_bytes is not None:
                        tmp_thumb = thumb_path.with_name(f".tmp_{uuid4().hex[:8]}_{thumb_path.name}")
                        tmp_thumb.write_bytes(contact_thumb_bytes)
                        tmp_thumb.replace(thumb_path)
                    if should_anchor_baseline:
                        _preserve_or_link_baseline(out_path, baseline_path)

                await asyncio.to_thread(_write_contact_files)
                frame.contact_relpath = str(out_path.relative_to(self.settings.data_root))
                frame.contact_thumb_relpath = str(thumb_path.relative_to(self.settings.data_root))
                if should_anchor_baseline:
                    frame.baseline_contact_relpath = str(
                        baseline_path.relative_to(self.settings.data_root)
                    )
                    frame.baseline_generation = generation
                if frame.print_relpath:
                    frame.print_dirty = True
                    frame.status = "print_dirty"
                else:
                    frame.status = "contact_ready"
            else:
                out_path = roll_dir / "prints" / f"{orig_stem}_{params.stock}.jpg"
                recipe_path = roll_dir / "prints" / f"{orig_stem}_{params.stock}.recipe.json"
                old_print = (
                    self.settings.data_root / frame.print_relpath if frame.print_relpath else None
                )
                old_print_paper = (
                    self.settings.data_root / frame.print_paper_relpath
                    if frame.print_paper_relpath
                    else None
                )
                old_print_35mm = (
                    self.settings.data_root / frame.print_35mm_relpath
                    if frame.print_35mm_relpath
                    else None
                )

                def _write_print_files() -> None:
                    out_path.parent.mkdir(parents=True, exist_ok=True)
                    if old_print is not None and old_print != out_path and old_print.exists():
                        old_print.unlink(missing_ok=True)
                    if old_print is not None:
                        unlink_cached_borders(old_print)
                    unlink_cached_borders(out_path)
                    if old_print_paper is not None and old_print_paper.exists():
                        old_print_paper.unlink(missing_ok=True)
                    if old_print_35mm is not None and old_print_35mm.exists():
                        old_print_35mm.unlink(missing_ok=True)
                    out_path.write_bytes(result.jpeg_bytes)
                    copy_exif_with_film_note(
                        raw_path,
                        out_path,
                        stock_meta.display_name,
                        runner=self.exif_runner,
                    )
                    write_recipe_json(
                        recipe_path,
                        frame,
                        params,
                        {
                            "job_id": job_id,
                            "hardware_profile": result.hardware_profile,
                            "backend_used": result.backend_used,
                            "engine_version": result.engine_version,
                            "engine_commit": result.engine_commit,
                            "profile_hash": result.profile_hash,
                            "compute_seconds": result.compute_seconds,
                            "cold_start_seconds": result.cold_start_seconds,
                            "estimated_cost_usd": est_cost,
                        },
                    )

                await asyncio.to_thread(_write_print_files)
                old_immich_names = (
                    [
                        name
                        for ed in ("none", "paper", "35mm")
                        if (name := expected_immich_filename(frame, ed)) is not None  # type: ignore[arg-type]
                    ]
                    if frame.print_relpath
                    else []
                )
                frame.print_relpath = str(out_path.relative_to(self.settings.data_root))
                frame.print_paper_relpath = None
                frame.print_35mm_relpath = None
                frame.border_35mm_status = "none"
                frame.recipe_relpath = str(recipe_path.relative_to(self.settings.data_root))
                frame.print_dirty = False
                frame.hdr_gainmap_enabled = bool(result.hdr_enabled)
                frame.status = "print_ready"
                await asyncio.to_thread(
                    sync_immich_master_hardlink, self.settings, roll_slug, frame
                )
                refresh_paper = bool(frame.immich_paper_enabled)
                refresh_35mm = bool(frame.immich_35mm_enabled)
                new_keep_names = {
                    name
                    for ed, active in (("none", True), ("paper", refresh_paper), ("35mm", refresh_35mm))
                    if active and (name := expected_immich_filename(frame, ed)) is not None  # type: ignore[arg-type]
                }
                stale_immich_names = [n for n in old_immich_names if n not in new_keep_names]
                print_master_dest = out_path
                schedule_border = refresh_paper or refresh_35mm

            frame.last_compute_seconds = result.compute_seconds
            frame.last_error = None
            job.status = "succeeded"
            job.hardware_profile = result.hardware_profile
            job.compute_seconds = result.compute_seconds
            job.cold_start_seconds = result.cold_start_seconds
            job.estimated_cost_usd = est_cost
            job.params_json = json.dumps(params.model_dump())
            db.commit()

            record_ledger_entry(
                db,
                job_id=job_id,
                frame_id=frame_id,
                output_mode=output_mode,
                hardware_profile=result.hardware_profile,
                compute_seconds=result.compute_seconds,
                cold_start_seconds=result.cold_start_seconds,
                estimated_cost_usd=est_cost,
            )
            if self.push_service is not None:
                self.push_service.maybe_notify_budget_alerts(db)

        post_s = round(time.perf_counter() - t_post0, 3)
        total_s = round(time.perf_counter() - t_job0, 3)
        logger.info(
            "Render job done job=%s frame=%s mode=%s stock=%s attempts=%d render_s=%.3f thumb_s=%.3f post_s=%.3f total_s=%.3f provider_timings=%s",
            job_id,
            frame_number,
            output_mode,
            params.stock,
            used_attempts,
            render_s,
            thumb_s,
            post_s,
            total_s,
            result.stage_timings,
        )

        if schedule_border and print_master_dest is not None:
            self._track_coro(
                self._refresh_enabled_immich_editions(
                    frame_id=frame_id,
                    generation=generation,
                    master_path=print_master_dest,
                    frame_number=frame_number,
                    stock_id=params.stock,
                    stale_filenames=stale_immich_names,
                    roll_slug=roll_slug,
                )
            )
        elif output_mode == "print" and self.immich_sync is not None:
            self.immich_sync.schedule_frame_sync(
                frame_id,
                stale_filenames=stale_immich_names or None,
                roll_slug=roll_slug,
            )

    async def _refresh_enabled_immich_editions(
        self,
        *,
        frame_id: str,
        generation: int,
        master_path: Path,
        frame_number: str,
        stock_id: str,
        stale_filenames: list[str] | None = None,
        roll_slug: str | None = None,
    ) -> None:
        if self._border_semaphore is None:
            self._border_semaphore = asyncio.Semaphore(1)
        async with self._border_semaphore:
            with self.session_factory() as db:
                frame = db.get(Frame, frame_id)
                if frame is None or frame.render_generation != generation:
                    return
                roll = db.get(Roll, frame.roll_id)
                if roll is None:
                    return
                roll_slug = roll.slug
                roll_id = frame.roll_id
                captured_at = frame.captured_at or roll.created_at.isoformat()
                want_paper = bool(frame.immich_paper_enabled)
                want_35mm = bool(frame.immich_35mm_enabled)

            paper_result: tuple[Path, str] | None = None
            border_result: tuple[Path, str] | None = None
            if want_paper:
                paper_result = await asyncio.to_thread(
                    ensure_paper_border,
                    master_path,
                    exif_runner=self.exif_runner,
                )
            if want_35mm:
                border_result = await asyncio.to_thread(
                    resolve_print_serving_path,
                    master_path,
                    None,
                    "35mm",
                    stock_id=stock_id,
                    frame_number=frame_number,
                    frame_seed=frame_id,
                    roll_seed=roll_id,
                    captured_at=captured_at,
                    exif_runner=self.exif_runner,
                )

            with self.session_factory() as db:
                frame = db.get(Frame, frame_id)
                if frame is None or frame.render_generation != generation:
                    return
                if paper_result is not None:
                    p_path, p_status = paper_result
                    if p_status != "fallback-master" and p_path != master_path and p_path.exists():
                        frame.print_paper_relpath = str(p_path.relative_to(self.settings.data_root))
                        await asyncio.to_thread(
                            sync_immich_edition_hardlink,
                            self.settings,
                            roll_slug,
                            frame,
                            "paper",
                            p_path,
                        )
                if border_result is not None:
                    b_path, b_status = border_result
                    if b_status != "fallback-master" and b_path != master_path and b_path.exists():
                        frame.print_35mm_relpath = str(b_path.relative_to(self.settings.data_root))
                        frame.border_35mm_status = "ready"
                        await asyncio.to_thread(
                            sync_immich_edition_hardlink,
                            self.settings,
                            roll_slug,
                            frame,
                            "35mm",
                            b_path,
                        )
                    else:
                        frame.border_35mm_status = "fallback"
                db.commit()

            if self.immich_sync is not None:
                self.immich_sync.schedule_frame_sync(
                    frame_id,
                    stale_filenames=stale_filenames or None,
                    roll_slug=roll_slug,
                )

    def _mark_failed(
        self, db: Session, job_id: str, frame_id: str, generation: int, reason: str
    ) -> None:
        job = db.get(RenderJob, job_id)
        if job is not None:
            job.status = "failed"
            job.error_message = reason
        frame = db.get(Frame, frame_id)
        if frame is not None and frame.render_generation == generation:
            frame.status = "failed"
            frame.last_error = reason
        db.commit()

    def _mark_halted(
        self, db: Session, job_id: str, frame_id: str, generation: int, reason: str
    ) -> None:
        job = db.get(RenderJob, job_id)
        if job is not None:
            job.status = "halted"
            job.error_message = reason
        frame = db.get(Frame, frame_id)
        if frame is not None and frame.render_generation == generation:
            frame.status = "halted"
            frame.last_error = reason
        db.commit()
