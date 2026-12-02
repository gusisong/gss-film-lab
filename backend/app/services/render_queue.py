"""Controlled-concurrency render queue with exponential backoff, 401/402 halt, and zombie recovery."""

from __future__ import annotations

import asyncio
import concurrent.futures
import json
import logging
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import Frame, RenderJob, Roll, UploadSession
from app.schemas import STOCK_CATALOG, DarkroomParams
from app.services.exif import ExifRunner, copy_exif_with_film_note, write_recipe_json
from app.services.ledger import (
    estimate_job_cost_usd,
    is_dispatch_blocked,
    record_ledger_entry,
    record_transient_failure,
    set_queue_halted,
)
from app.services.render_provider import (
    OutputMode,
    RenderAuthError,
    RenderProvider,
    RenderTransientError,
)

logger = logging.getLogger(__name__)


def reset_zombie_tasks_on_startup(db: Session) -> dict[str, int]:
    """Recover interrupted uploading/queued tasks cleanly on server restart (ADR-010)."""
    aborted_uploads = 0
    for sess in db.scalars(
        select(UploadSession).where(UploadSession.status == "uploading")
    ).all():
        sess.status = "aborted"
        aborted_uploads += 1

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

    reset_jobs = 0
    for job in db.scalars(
        select(RenderJob).where(RenderJob.status.in_(("queued", "running")))
    ).all():
        job.status = "failed"
        job.error_message = "Interrupted by server restart."
        reset_jobs += 1

    db.commit()
    return {
        "aborted_uploads": aborted_uploads,
        "reset_frames": reset_frames,
        "reset_jobs": reset_jobs,
    }


class RenderQueue:
    """Bounded async dispatcher enforcing concurrency limits, retries, and budget halts."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        provider: RenderProvider,
        exif_runner: ExifRunner | None = None,
    ) -> None:
        self.settings = settings
        self.session_factory = session_factory
        self.provider = provider
        self.exif_runner = exif_runner
        self._semaphore: asyncio.Semaphore | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._active_count = 0
        self._futures: set[concurrent.futures.Future[None]] = set()

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Bind the application's running asyncio event loop during lifespan startup."""
        self._loop = loop
        self._semaphore = asyncio.Semaphore(max(1, self.settings.modal_max_concurrency))

    @property
    def active_containers(self) -> int:
        return self._active_count

    def ensure_dispatch_allowed(self, db: Session) -> None:
        blocked, reason = is_dispatch_blocked(db, self.settings)
        if blocked:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=reason or "Render queue is halted by budget/auth circuit breaker.",
            )

    def enqueue(
        self,
        *,
        frame_id: str,
        output_mode: OutputMode,
        params: DarkroomParams,
        batch_size: int = 1,
    ) -> str:
        """Persist queued RenderJob & Frame status, then schedule background execution."""
        norm = params.normalized()
        job_id = f"{output_mode}-{uuid4().hex[:12]}"

        with self.session_factory() as db:
            self.ensure_dispatch_allowed(db)
            frame = db.get(Frame, frame_id)
            if frame is None:
                raise HTTPException(status_code=404, detail=f"Frame {frame_id} not found.")
            frame.params_json = norm.model_dump_json()
            frame.status = "contact_queued" if output_mode == "contact" else "print_queued"
            frame.last_error = None
            db.add(
                RenderJob(
                    id=job_id,
                    frame_id=frame_id,
                    output_mode=output_mode,
                    params_json=norm.model_dump_json(),
                    status="queued",
                )
            )
            db.commit()

        loop = self._loop
        if loop is None:
            loop = asyncio.get_running_loop()
            self.bind_loop(loop)

        fut = asyncio.run_coroutine_threadsafe(
            self._run_job(
                job_id=job_id,
                frame_id=frame_id,
                output_mode=output_mode,
                params=norm,
                batch_size=max(1, batch_size),
            ),
            loop,
        )
        self._futures.add(fut)
        fut.add_done_callback(self._futures.discard)
        return job_id

    def wait_idle_sync(self, timeout: float = 30.0) -> None:
        """Block calling thread until all scheduled background render futures finish."""
        while True:
            pending = [f for f in list(self._futures) if not f.done()]
            if not pending:
                break
            concurrent.futures.wait(pending, timeout=timeout)

    async def wait_idle(self) -> None:
        """Await all currently scheduled render futures on the bound event loop."""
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
        params: DarkroomParams,
        batch_size: int,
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
                    params=params,
                    batch_size=batch_size,
                )
            finally:
                self._active_count = max(0, self._active_count - 1)

    async def _execute_with_retries(
        self,
        *,
        job_id: str,
        frame_id: str,
        output_mode: OutputMode,
        params: DarkroomParams,
        batch_size: int,
    ) -> None:
        with self.session_factory() as db:
            blocked, reason = is_dispatch_blocked(db, self.settings)
            if blocked:
                self._mark_halted(db, job_id, frame_id, reason or "Queue halted.")
                return
            frame = db.get(Frame, frame_id)
            job = db.get(RenderJob, job_id)
            if frame is None or job is None or not frame.raw_relpath:
                return
            roll = db.get(Roll, frame.roll_id)
            if roll is None:
                return
            raw_path = self.settings.data_root / frame.raw_relpath
            roll_dir = self.settings.rolls_dir / roll.slug
            orig_stem = Path(frame.original_filename).stem
            job.status = "running"
            db.commit()

        if not raw_path.exists():
            with self.session_factory() as db:
                self._mark_failed(db, job_id, frame_id, f"Missing raw DNG at {raw_path}")
            return

        delays = self.settings.retry_backoff_seconds
        max_attempts = 1 + len(delays)
        last_exc: Exception | None = None

        for attempt in range(1, max_attempts + 1):
            try:
                with self.session_factory() as db:
                    job = db.get(RenderJob, job_id)
                    if job is not None:
                        job.attempts = attempt
                        db.commit()

                result = await self.provider.render(
                    job_id=job_id,
                    dng_path=raw_path,
                    params=params,
                    output_mode=output_mode,
                )
                break
            except RenderAuthError as exc:
                with self.session_factory() as db:
                    set_queue_halted(db, str(exc))
                    self._mark_halted(db, job_id, frame_id, str(exc))
                return
            except (RenderTransientError, Exception) as exc:
                last_exc = exc
                with self.session_factory() as db:
                    record_transient_failure(db, str(exc))
                if attempt < max_attempts:
                    await asyncio.sleep(delays[attempt - 1])
                else:
                    with self.session_factory() as db:
                        self._mark_failed(
                            db,
                            job_id,
                            frame_id,
                            f"Render failed after {attempt} attempts: {last_exc}",
                        )
                    return

        # Persist output JPEG + EXIF + recipe.json + ledger
        stock_meta = STOCK_CATALOG[params.stock]
        est_cost = estimate_job_cost_usd(
            result.hardware_profile,
            compute_seconds=result.compute_seconds,
            cold_start_seconds=result.cold_start_seconds,
            scaledown_seconds=float(self.settings.modal_scaledown_window_seconds),
            batch_size=batch_size,
        )

        with self.session_factory() as db:
            frame = db.get(Frame, frame_id)
            job = db.get(RenderJob, job_id)
            if frame is None or job is None:
                return

            if output_mode == "contact":
                out_path = roll_dir / "contact" / f"{orig_stem}.jpg"
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_bytes(result.jpeg_bytes)
                frame.contact_relpath = str(out_path.relative_to(self.settings.data_root))
                if frame.print_relpath:
                    frame.print_dirty = True
                    frame.status = "print_dirty"
                else:
                    frame.status = "contact_ready"
            else:
                out_path = roll_dir / "prints" / f"{orig_stem}_{params.stock}.jpg"
                recipe_path = roll_dir / "prints" / f"{orig_stem}_{params.stock}.recipe.json"
                out_path.parent.mkdir(parents=True, exist_ok=True)

                # Clear stale print_relpath if stock changed
                if frame.print_relpath:
                    old_print = self.settings.data_root / frame.print_relpath
                    if old_print != out_path and old_print.exists():
                        old_print.unlink(missing_ok=True)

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
                        "profile_hash": result.profile_hash,
                        "compute_seconds": result.compute_seconds,
                        "cold_start_seconds": result.cold_start_seconds,
                        "estimated_cost_usd": est_cost,
                    },
                )
                frame.print_relpath = str(out_path.relative_to(self.settings.data_root))
                frame.recipe_relpath = str(recipe_path.relative_to(self.settings.data_root))
                frame.print_dirty = False
                frame.status = "print_ready"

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

    def _mark_failed(self, db: Session, job_id: str, frame_id: str, reason: str) -> None:
        job = db.get(RenderJob, job_id)
        if job is not None:
            job.status = "failed"
            job.error_message = reason
        frame = db.get(Frame, frame_id)
        if frame is not None:
            frame.status = "failed"
            frame.last_error = reason
        db.commit()

    def _mark_halted(self, db: Session, job_id: str, frame_id: str, reason: str) -> None:
        job = db.get(RenderJob, job_id)
        if job is not None:
            job.status = "halted"
            job.error_message = reason
        frame = db.get(Frame, frame_id)
        if frame is not None:
            frame.status = "halted"
            frame.last_error = reason
        db.commit()
