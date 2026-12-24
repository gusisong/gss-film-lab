"""Unified persisted background job manager for AI Printer's Note, Test Strip, and Vault Import."""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import json
import logging
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.config import Settings
from app.models import BackgroundJob, Frame, RawLibraryAsset, Roll
from app.schemas import (
    DEFAULT_EV_BRACKET_STOPS,
    BackgroundJobRecord,
    DarkroomParams,
    DiffusionFilterId,
    EvBracketResponse,
    EvBracketVariantResult,
    LensFilterParams,
    TestStripItemInput,
    TestStripResponse,
    TestStripVariantResult,
    VaultImportItemResult,
    VaultImportResponse,
    is_frame_params_adjusted,
)
from app.serializers import parse_ai_recommendation, to_utc_iso_z
from app.services.ai_advisor import (
    AiAdvisorError,
    build_roll_color_contact_sheets,
    collect_roll_scene_telemetry,
    recommend_roll_stocks,
)
from app.services.dng_validator import inspect_raw_file_fast
from app.services.ingest import ingest_dng_file_to_roll
from app.services.ledger import estimate_job_cost_usd, record_ledger_entry, set_queue_halted
from app.services.push import (
    PushService,
    build_ai_note_payload,
    build_test_strip_payload,
)
from app.services.render_provider import RenderAuthError
from app.services.render_queue import RenderQueue
from app.services.storage import ensure_min_free_disk

logger = logging.getLogger("app.background_jobs")

_NATURAL_TOKEN_RE = re.compile(r"(\d+)")


def _natural_sort_key(text: str) -> list[int | str]:
    return [int(tok) if tok.isdigit() else tok.lower() for tok in _NATURAL_TOKEN_RE.split(text)]


def test_strip_variant_key(params: DarkroomParams) -> str:
    norm = params.normalized()
    ev_tenths = round(norm.exposure_ev * 10)
    ev_slug = f"ev{'p' if ev_tenths >= 0 else 'm'}{abs(ev_tenths)}"
    ae_slug = "ae2" if norm.auto_exposure else "ae0"
    return (
        f"{norm.stock}__{norm.exposure_rating}__{norm.process_mode}"
        f"__{ev_slug}__{norm.lens_filter.diffusion}__{norm.lens_filter.color_temp}__{ae_slug}"
    )


def serialize_background_job(job: BackgroundJob) -> BackgroundJobRecord:
    parsed_result: dict[str, Any] | None = None
    if job.result_json:
        with contextlib.suppress(Exception):
            raw = json.loads(job.result_json)
            if isinstance(raw, dict):
                parsed_result = raw
    return BackgroundJobRecord(
        id=job.id,
        kind=job.kind,  # type: ignore[arg-type]
        roll_id=job.roll_id,
        frame_id=job.frame_id,
        status=job.status,  # type: ignore[arg-type]
        progress_done=int(job.progress_done or 0),
        progress_total=int(job.progress_total or 0),
        result=parsed_result,
        error_message=job.error_message,
        created_at=to_utc_iso_z(job.created_at),
        updated_at=to_utc_iso_z(job.updated_at),
    )


def _synthetic_succeeded_record(
    *,
    kind: str,
    roll_id: str,
    frame_id: str | None = None,
    result: dict[str, Any],
    total: int = 1,
) -> BackgroundJobRecord:
    now_iso = to_utc_iso_z(datetime.now(UTC))
    return BackgroundJobRecord(
        id=f"cached-{kind}-{uuid4().hex[:10]}",
        kind=kind,  # type: ignore[arg-type]
        roll_id=roll_id,
        frame_id=frame_id,
        status="succeeded",
        progress_done=total,
        progress_total=total,
        result=result,
        error_message=None,
        created_at=now_iso,
        updated_at=now_iso,
    )


class BackgroundJobManager:
    """Bounded async runner for AI review, 3-stock test strip, and RAW Library batch import."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        render_queue: RenderQueue,
        push_service: PushService | None = None,
    ) -> None:
        self.settings = settings
        self.session_factory = session_factory
        self.render_queue = render_queue
        self.push_service = push_service
        self._loop: asyncio.AbstractEventLoop | None = None
        self._futures: set[concurrent.futures.Future[object]] = set()

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def _track_coro(self, coro: object) -> None:
        loop = self._loop
        if loop is None:
            loop = asyncio.get_running_loop()
            self._loop = loop
        fut = asyncio.run_coroutine_threadsafe(coro, loop)  # type: ignore[arg-type]
        self._futures.add(fut)
        fut.add_done_callback(self._futures.discard)

    async def wait_idle(self) -> None:
        while True:
            pending = [asyncio.wrap_future(f) for f in list(self._futures) if not f.done()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)

    def wait_idle_sync(self, timeout: float = 30.0) -> None:
        while True:
            pending = [f for f in list(self._futures) if not f.done()]
            if not pending:
                break
            concurrent.futures.wait(pending, timeout=timeout)

    def get_job(self, db: Session, job_id: str) -> BackgroundJobRecord:
        job = db.get(BackgroundJob, job_id)
        if job is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
        return serialize_background_job(job)

    def list_active_jobs(
        self,
        db: Session,
        *,
        roll_id: str | None = None,
        kind: str | None = None,
        include_recent: bool = False,
    ) -> list[BackgroundJobRecord]:
        stmt = select(BackgroundJob)
        if roll_id:
            stmt = stmt.where(BackgroundJob.roll_id == roll_id)
        if kind:
            stmt = stmt.where(BackgroundJob.kind == kind)
        if include_recent:
            cutoff = datetime.now(UTC) - timedelta(hours=24)
            stmt = stmt.where(
                BackgroundJob.status.in_(("queued", "running"))
                | (BackgroundJob.updated_at >= cutoff)
            )
        else:
            stmt = stmt.where(BackgroundJob.status.in_(("queued", "running")))
        stmt = stmt.order_by(BackgroundJob.created_at.desc()).limit(50)
        rows = db.scalars(stmt).all()
        return [serialize_background_job(r) for r in rows]

    def get_latest_job(
        self,
        db: Session,
        *,
        kind: str,
        roll_id: str | None = None,
        frame_id: str | None = None,
    ) -> BackgroundJobRecord | None:
        stmt = select(BackgroundJob).where(BackgroundJob.kind == kind)
        if roll_id:
            stmt = stmt.where(BackgroundJob.roll_id == roll_id)
        if frame_id:
            stmt = stmt.where(BackgroundJob.frame_id == frame_id)
        stmt = stmt.order_by(BackgroundJob.created_at.desc()).limit(1)
        row = db.scalar(stmt)
        return serialize_background_job(row) if row is not None else None

    def _find_active_by_dedup(self, db: Session, dedup_key: str) -> BackgroundJob | None:
        return db.scalar(
            select(BackgroundJob)
            .where(
                BackgroundJob.dedup_key == dedup_key,
                BackgroundJob.status.in_(("queued", "running")),
            )
            .order_by(BackgroundJob.created_at.desc())
            .limit(1)
        )

    def submit_ai_recommend(
        self,
        db: Session,
        *,
        roll_id: str,
        force_refresh: bool = False,
    ) -> BackgroundJobRecord:
        roll = db.scalar(
            select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
        )
        if roll is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
        if not roll.frames:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Upload at least one DNG frame before requesting a Printer's Note.",
            )

        if not force_refresh:
            cached = parse_ai_recommendation(roll.ai_recommendation_json)
            if cached is not None:
                return _synthetic_succeeded_record(
                    kind="ai_recommend",
                    roll_id=roll.id,
                    result=cached.model_dump(),
                    total=4,
                )

        dedup_key = f"ai_recommend:{roll.id}"
        existing = self._find_active_by_dedup(db, dedup_key)
        if existing is not None:
            return serialize_background_job(existing)

        job_id = f"ai-{uuid4().hex[:14]}"
        job = BackgroundJob(
            id=job_id,
            kind="ai_recommend",
            roll_id=roll.id,
            dedup_key=dedup_key,
            status="queued",
            progress_done=0,
            progress_total=4,
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        self._track_coro(self._run_ai_recommend(job_id=job_id, roll_id=roll.id))
        return serialize_background_job(job)

    async def _run_ai_recommend(self, *, job_id: str, roll_id: str) -> None:
        roll_title = ""
        roll_auto_exposure = False
        try:
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                roll = db.scalar(
                    select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
                )
                if job is None or roll is None:
                    return
                roll_title = roll.title
                roll_auto_exposure = bool(roll.auto_exposure)
                ordered_frames = sorted(roll.frames, key=lambda f: f.frame_index)
                job.status = "running"
                job.progress_done = 0
                db.commit()
                # Detach lightweight frame fields by expiring cleanly after work
                frame_copies = list(ordered_frames)

            sheets = await asyncio.to_thread(
                build_roll_color_contact_sheets, frame_copies, self.settings.data_root
            )
            if not sheets:
                raise AiAdvisorError("Unable to assemble contact sheets for this roll.")

            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.progress_done = 1
                    db.commit()

            scene_telemetry = await asyncio.to_thread(
                collect_roll_scene_telemetry, frame_copies, self.settings.data_root
            )

            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.progress_done = 2
                    db.commit()

            recommendation, _meta = await recommend_roll_stocks(
                self.settings,
                roll_title,
                frame_copies,
                sheets,
                scene_telemetry=scene_telemetry,
                auto_exposure=roll_auto_exposure,
            )

            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                roll = db.get(Roll, roll_id)
                if roll is not None:
                    roll.ai_recommendation_json = recommendation.model_dump_json()
                if job is not None:
                    job.status = "succeeded"
                    job.progress_done = 4
                    job.result_json = recommendation.model_dump_json()
                    job.error_message = None
                db.commit()

            if self.push_service is not None:
                self.push_service.schedule_event(
                    {"ai_note"},
                    build_ai_note_payload(
                        roll_id=roll_id,
                        roll_title=roll_title,
                        recommendation=recommendation,
                    ),
                )
        except Exception as exc:
            logger.warning("Async AI recommend failed job=%s roll=%s err=%s", job_id, roll_id, exc)
            err_msg = str(exc)[:300]
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "failed"
                    job.error_message = err_msg
                    db.commit()
            if self.push_service is not None:
                self.push_service.schedule_event(
                    {"ai_note", "system_alert"},
                    build_ai_note_payload(
                        roll_id=roll_id,
                        roll_title=roll_title or "ROLL",
                        error=err_msg,
                    ),
                )

    def submit_test_strip(
        self,
        db: Session,
        *,
        frame_id: str,
        items: list[TestStripItemInput],
    ) -> BackgroundJobRecord:
        frame = db.get(Frame, frame_id)
        if frame is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Frame not found.")
        roll = db.get(Roll, frame.roll_id)
        if roll is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
        if roll.raw_purged or not frame.raw_relpath:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Raw DNG has been removed from this frame/roll.",
            )
        raw_path = self.settings.data_root / frame.raw_relpath
        if not raw_path.exists():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Raw DNG file missing on disk.",
            )
        self.render_queue.ensure_dispatch_allowed(db)

        base_params = DarkroomParams.model_validate(json.loads(frame.params_json))
        strip_dir = self.settings.rolls_dir / roll.slug / "test_strips" / frame.id

        seen_keys: set[str] = set()
        plan: list[tuple[str, DarkroomParams, str, Path, bool]] = []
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

        missing = [entry for entry in plan if not entry[4]]
        if not missing:
            out_w, out_h = 1200, 800
            first_path = plan[0][3] if plan else None
            if first_path is not None:
                with contextlib.suppress(Exception), Image.open(first_path) as im:
                    out_w, out_h = im.size
            variants = [
                TestStripVariantResult(
                    tier=tier,
                    stock=norm.stock,
                    exposure_rating=norm.exposure_rating,
                    process_mode=norm.process_mode,
                    variant_key=vkey,
                    image_url=f"/api/v1/frames/{frame.id}/test-strip/{vkey}",
                    cached=True,
                    compute_seconds=0.0,
                )
                for tier, norm, vkey, _out_path, _is_cached in plan
            ]
            cached_resp = TestStripResponse(
                frame_id=frame.id,
                frame_number=frame.frame_number,
                width=out_w,
                height=out_h,
                variants=variants,
            )
            return _synthetic_succeeded_record(
                kind="test_strip",
                roll_id=roll.id,
                frame_id=frame.id,
                result=cached_resp.model_dump(),
                total=max(1, len(variants)),
            )

        dedup_key = f"test_strip:{frame.id}:{'|'.join(entry[2] for entry in plan)}"
        existing = self._find_active_by_dedup(db, dedup_key)
        if existing is not None:
            return serialize_background_job(existing)

        job_id = f"stripjob-{uuid4().hex[:12]}"
        job = BackgroundJob(
            id=job_id,
            kind="test_strip",
            roll_id=roll.id,
            frame_id=frame.id,
            dedup_key=dedup_key,
            status="queued",
            progress_done=0,
            progress_total=len(missing),
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        self._track_coro(
            self._run_test_strip(
                job_id=job_id,
                roll_id=roll.id,
                roll_title=roll.title,
                frame_id=frame.id,
                frame_number=frame.frame_number,
                frame_sha256=frame.sha256,
                raw_path=raw_path,
                plan=plan,
            )
        )
        return serialize_background_job(job)

    async def _run_test_strip(
        self,
        *,
        job_id: str,
        roll_id: str,
        roll_title: str,
        frame_id: str,
        frame_number: str,
        frame_sha256: str,
        raw_path: Path,
        plan: list[tuple[str, DarkroomParams, str, Path, bool]],
    ) -> None:
        missing = [entry for entry in plan if not entry[4]]
        try:
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is None:
                    return
                job.status = "running"
                db.commit()

            sem = self.render_queue._semaphore or asyncio.Semaphore(
                max(1, self.settings.modal_max_concurrency)
            )
            done_count = 0
            rendered_results: dict[str, tuple[str, object]] = {}

            async def _render_variant(
                norm_params: DarkroomParams, vkey: str
            ) -> tuple[str, str, object]:
                nonlocal done_count
                render_job_id = f"strip-{uuid4().hex[:10]}"
                async with sem:
                    res = await self.render_queue.provider.render(
                        job_id=render_job_id,
                        dng_path=raw_path,
                        params=norm_params,
                        output_mode="contact",
                        dng_sha256=frame_sha256,
                    )
                done_count += 1
                with self.session_factory() as db:
                    jrow = db.get(BackgroundJob, job_id)
                    if jrow is not None:
                        jrow.progress_done = done_count
                        db.commit()
                return vkey, render_job_id, res

            outcomes = await asyncio.gather(
                *[_render_variant(entry[1], entry[2]) for entry in missing]
            )
            for vkey, render_job_id, res in outcomes:
                rendered_results[vkey] = (render_job_id, res)

            batch_size = max(1, len(missing))
            variants: list[TestStripVariantResult] = []
            out_w, out_h = 1200, 800

            with self.session_factory() as db:
                for tier, norm, vkey, out_path, is_cached in plan:
                    compute_s = 0.0
                    if not is_cached:
                        render_job_id, res_obj = rendered_results[vkey]

                        def _write_strip_file(
                            dest: Path = out_path,
                            data: bytes = res_obj.jpeg_bytes,  # type: ignore[attr-defined]
                        ) -> None:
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
                            scaledown_seconds=float(self.settings.modal_scaledown_window_seconds),
                            batch_size=batch_size,
                        )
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
                            image_url=f"/api/v1/frames/{frame_id}/test-strip/{vkey}",
                            cached=is_cached,
                            compute_seconds=compute_s,
                        )
                    )

                if self.push_service is not None:
                    self.push_service.maybe_notify_budget_alerts(db)

                resp = TestStripResponse(
                    frame_id=frame_id,
                    frame_number=frame_number,
                    width=out_w,
                    height=out_h,
                    variants=variants,
                )
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "succeeded"
                    job.progress_done = len(missing)
                    job.result_json = resp.model_dump_json()
                    job.error_message = None
                    db.commit()

            if self.push_service is not None:
                self.push_service.schedule_event(
                    {"test_strip"},
                    build_test_strip_payload(
                        roll_id=roll_id,
                        roll_title=roll_title,
                        frame_id=frame_id,
                        frame_number=frame_number,
                        variant_count=len(variants),
                        stock_ids=[v.stock for v in variants],
                    ),
                )
        except RenderAuthError as exc:
            err_msg = str(exc)[:300]
            with self.session_factory() as db:
                set_queue_halted(db, err_msg)
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "failed"
                    job.error_message = err_msg
                    db.commit()
                if self.push_service is not None:
                    self.push_service.maybe_notify_queue_halt(db, exc.status_code, err_msg)
        except Exception as exc:
            err_msg = str(exc)[:300]
            logger.warning("Async test strip failed job=%s frame=%s err=%s", job_id, frame_id, exc)
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "failed"
                    job.error_message = err_msg
                    db.commit()
            if self.push_service is not None:
                self.push_service.schedule_event(
                    {"test_strip", "system_alert"},
                    build_test_strip_payload(
                        roll_id=roll_id,
                        roll_title=roll_title,
                        frame_id=frame_id,
                        frame_number=frame_number,
                        variant_count=0,
                        error=err_msg,
                    ),
                )

    def submit_vault_import(
        self,
        db: Session,
        *,
        roll_id: str,
        root_id: str,
        paths: list[str],
    ) -> BackgroundJobRecord:
        ensure_min_free_disk(self.settings)
        origin_roll = db.get(Roll, roll_id)
        if origin_roll is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
        if origin_roll.raw_purged:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Roll raw DNGs have been purged; cannot import new frames.",
            )
        normalized_root = "raw_library" if root_id in {"raw_library", "raw_files", "vault"} else root_id
        vroot = next((r for r in self.settings.get_vault_roots() if r.id == normalized_root), None)
        if vroot is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown library root: {root_id}",
            )

        ordered_paths = sorted(paths, key=lambda p: _natural_sort_key(Path(p).name))
        job_id = f"import-{uuid4().hex[:12]}"
        job = BackgroundJob(
            id=job_id,
            kind="vault_import",
            roll_id=origin_roll.id,
            dedup_key=f"vault_import:{origin_roll.id}:{uuid4().hex[:6]}",
            status="queued",
            progress_done=0,
            progress_total=len(ordered_paths),
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        self._track_coro(
            self._run_vault_import(
                job_id=job_id,
                roll_id=origin_roll.id,
                root_path=vroot.path.resolve(),
                ordered_paths=ordered_paths,
            )
        )
        return serialize_background_job(job)

    async def _run_vault_import(
        self,
        *,
        job_id: str,
        roll_id: str,
        root_path: Path,
        ordered_paths: list[str],
    ) -> None:
        # Intentionally silent: Tier 3 RAW Library import runs async without Web Push.
        try:
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is None:
                    return
                job.status = "running"
                db.commit()

            imported = 0
            skipped_duplicates = 0
            rejected = 0
            hardlinked_count = 0
            target_roll_ids: list[str] = []
            seen_roll_ids: set[str] = set()
            items: list[VaultImportItemResult] = []

            for idx, raw_path in enumerate(ordered_paths, start=1):
                cleaned = raw_path.replace("\\", "/").strip()
                parts = [p for p in cleaned.split("/") if p and p != "."]
                if not parts or ".." in parts or cleaned.startswith("/") or "\x00" in cleaned:
                    rejected += 1
                    items.append(
                        VaultImportItemResult(
                            relpath=raw_path,
                            name=Path(raw_path).name,
                            status="rejected",
                            reason="Invalid path.",
                        )
                    )
                else:
                    norm = "/".join(parts)
                    src_path = (root_path / norm).resolve()
                    if not src_path.is_relative_to(root_path):
                        rejected += 1
                        items.append(
                            VaultImportItemResult(
                                relpath=norm,
                                name=Path(norm).name,
                                status="rejected",
                                reason="Access outside library root denied.",
                            )
                        )
                    elif not src_path.exists() or not src_path.is_file():
                        rejected += 1
                        items.append(
                            VaultImportItemResult(
                                relpath=norm,
                                name=src_path.name,
                                status="rejected",
                                reason="File not found.",
                            )
                        )
                    elif src_path.suffix.lower() != ".dng":
                        rejected += 1
                        items.append(
                            VaultImportItemResult(
                                relpath=norm,
                                name=src_path.name,
                                status="rejected",
                                reason="UNSUPPORTED_FORMAT",
                            )
                        )
                    else:
                        fast_info = await asyncio.to_thread(inspect_raw_file_fast, src_path)
                        if not fast_info.importable:
                            rejected += 1
                            items.append(
                                VaultImportItemResult(
                                    relpath=norm,
                                    name=src_path.name,
                                    status="rejected",
                                    reason=fast_info.unsupported_reason or "UNSUPPORTED_FORMAT",
                                )
                            )
                        else:
                            def _ingest_one(
                                path_obj: Path = src_path,
                                norm_rel: str = norm,
                            ) -> VaultImportItemResult:
                                with self.session_factory() as local_db:
                                    origin = local_db.get(Roll, roll_id)
                                    if origin is None:
                                        return VaultImportItemResult(
                                            relpath=norm_rel,
                                            name=path_obj.name,
                                            status="rejected",
                                            reason="Roll not found.",
                                        )
                                    st = path_obj.stat()
                                    cached_row = local_db.get(RawLibraryAsset, norm_rel)
                                    pre_sha = (
                                        cached_row.sha256
                                        if (
                                            cached_row is not None
                                            and cached_row.sha256
                                            and int(cached_row.mtime_ns) == int(st.st_mtime_ns)
                                            and int(cached_row.file_size_bytes) == int(st.st_size)
                                        )
                                        else None
                                    )
                                    res = ingest_dng_file_to_roll(
                                        local_db,
                                        self.settings,
                                        origin,
                                        path_obj,
                                        path_obj.name,
                                        mode="link_or_copy",
                                        precomputed_sha256=pre_sha,
                                    )
                                    if res.duplicate:
                                        return VaultImportItemResult(
                                            relpath=norm_rel,
                                            name=path_obj.name,
                                            status="duplicate",
                                            frame_id=res.frame.id,
                                            frame_number=res.frame.frame_number,
                                            target_roll_id=res.target_roll.id,
                                            target_roll_title=res.target_roll.title,
                                            hardlinked=False,
                                        )
                                    return VaultImportItemResult(
                                        relpath=norm_rel,
                                        name=path_obj.name,
                                        status="imported",
                                        frame_id=res.frame.id,
                                        frame_number=res.frame.frame_number,
                                        target_roll_id=res.target_roll.id,
                                        target_roll_title=res.target_roll.title,
                                        hardlinked=res.hardlinked,
                                    )

                            try:
                                item_res = await asyncio.to_thread(_ingest_one)
                            except HTTPException as exc:
                                item_res = VaultImportItemResult(
                                    relpath=norm,
                                    name=src_path.name,
                                    status="rejected",
                                    reason=str(exc.detail),
                                )
                            except Exception as exc:
                                item_res = VaultImportItemResult(
                                    relpath=norm,
                                    name=src_path.name,
                                    status="rejected",
                                    reason=str(exc)[:180],
                                )
                            items.append(item_res)
                            if item_res.target_roll_id and item_res.target_roll_id not in seen_roll_ids:
                                seen_roll_ids.add(item_res.target_roll_id)
                                target_roll_ids.append(item_res.target_roll_id)
                            if item_res.status == "imported":
                                imported += 1
                                if item_res.hardlinked:
                                    hardlinked_count += 1
                            elif item_res.status == "duplicate":
                                skipped_duplicates += 1
                            else:
                                rejected += 1

                with self.session_factory() as db:
                    jrow = db.get(BackgroundJob, job_id)
                    if jrow is not None:
                        jrow.progress_done = idx
                        db.commit()

            overflow_created = any(rid != roll_id for rid in target_roll_ids)
            response_obj = VaultImportResponse(
                imported=imported,
                skipped_duplicates=skipped_duplicates,
                rejected=rejected,
                hardlinked_count=hardlinked_count,
                target_roll_ids=target_roll_ids,
                overflow_created=overflow_created,
                items=items,
            )
            with self.session_factory() as db:
                jrow = db.get(BackgroundJob, job_id)
                if jrow is not None:
                    jrow.status = "succeeded"
                    jrow.progress_done = len(ordered_paths)
                    jrow.result_json = response_obj.model_dump_json()
                    jrow.error_message = None
                    db.commit()
        except Exception as exc:
            logger.warning("Async vault import failed job=%s roll=%s err=%s", job_id, roll_id, exc)
            with self.session_factory() as db:
                jrow = db.get(BackgroundJob, job_id)
                if jrow is not None:
                    jrow.status = "failed"
                    jrow.error_message = str(exc)[:300]
                    db.commit()

    def submit_ev_bracket(
        self,
        db: Session,
        *,
        frame_id: str,
        ev_stops: list[float] | None = None,
        diffusion: DiffusionFilterId | None = None,
    ) -> BackgroundJobRecord:
        """Render up to 6 EV bracket contact variants (with local 0.0 baseline) using sha256 DNG cache."""
        frame = db.get(Frame, frame_id)
        if frame is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Frame not found.")
        roll = db.get(Roll, frame.roll_id)
        if roll is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roll not found.")
        if roll.raw_purged or not frame.raw_relpath:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Raw DNG has been removed from this frame/roll.",
            )
        raw_path = self.settings.data_root / frame.raw_relpath
        if not raw_path.exists():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Raw DNG file missing on disk.",
            )
        self.render_queue.ensure_dispatch_allowed(db)

        base_params = DarkroomParams.model_validate(json.loads(frame.params_json)).normalized()
        eff_diffusion: DiffusionFilterId = (
            diffusion if diffusion is not None else base_params.lens_filter.diffusion
        )
        raw_stops = ev_stops if ev_stops else list(DEFAULT_EV_BRACKET_STOPS)
        target_stops: list[float] = []
        for s in raw_stops:
            val = round(max(-2.0, min(2.0, float(s))), 1)
            if abs(val) < 0.05:
                continue
            if val not in target_stops:
                target_stops.append(val)
        target_stops.sort()

        brackets_dir = self.settings.rolls_dir / roll.slug / "brackets" / frame.id

        # Check whether we already have a local 0.0 EV reference image matching eff_diffusion.
        baseline_ev0_entry: tuple[float, DarkroomParams, str, str, bool] | None = None
        if eff_diffusion == "none":
            if (
                frame.baseline_contact_relpath
                and (self.settings.data_root / frame.baseline_contact_relpath).is_file()
            ):
                b_ver = frame.baseline_generation or 1
                baseline_ev0_entry = (
                    0.0,
                    base_params.model_copy(
                        update={
                            "exposure_ev": 0.0,
                            "lens_filter": LensFilterParams(diffusion="none", color_temp="none"),
                        }
                    ).normalized(),
                    "baseline_ev0",
                    f"/api/v1/frames/{frame.id}/contact-baseline?v={b_ver}",
                    True,
                )
            elif (
                not is_frame_params_adjusted(base_params)
                and frame.contact_relpath
                and (self.settings.data_root / frame.contact_relpath).is_file()
            ):
                baseline_ev0_entry = (
                    0.0,
                    base_params.model_copy(
                        update={
                            "exposure_ev": 0.0,
                            "lens_filter": LensFilterParams(diffusion="none", color_temp="none"),
                        }
                    ).normalized(),
                    "current_ev0",
                    f"/api/v1/frames/{frame.id}/contact?v={frame.render_generation}",
                    True,
                )
        elif (
            abs(base_params.exposure_ev) < 0.05
            and base_params.lens_filter.diffusion == eff_diffusion
            and frame.contact_relpath
            and (self.settings.data_root / frame.contact_relpath).is_file()
        ):
            baseline_ev0_entry = (
                0.0,
                base_params,
                "current_ev0",
                f"/api/v1/frames/{frame.id}/contact?v={frame.render_generation}",
                True,
            )

        all_ev_values = sorted(set(target_stops + ([0.0] if baseline_ev0_entry is None else [])))
        plan: list[tuple[float, DarkroomParams, str, Path, bool]] = []
        for ev_val in all_ev_values:
            norm = DarkroomParams(
                stock=base_params.stock,
                exposure_rating=base_params.exposure_rating,
                process_mode=base_params.process_mode,
                lens_filter=LensFilterParams(diffusion=eff_diffusion, color_temp="none"),
                exposure_ev=ev_val,
                auto_exposure=base_params.auto_exposure,
            ).normalized()
            vkey = test_strip_variant_key(norm)
            out_path = brackets_dir / f"{vkey}.jpg"
            is_cached = out_path.is_file() and out_path.stat().st_size > 0
            plan.append((ev_val, norm, vkey, out_path, is_cached))

        missing = [entry for entry in plan if not entry[4]]
        if not missing:
            out_w, out_h = 1200, 800
            probe_path = plan[0][3] if plan else None
            if probe_path is not None:
                with contextlib.suppress(Exception), Image.open(probe_path) as im:
                    out_w, out_h = im.size
            variants: list[EvBracketVariantResult] = []
            for ev_val, norm, vkey, _out_path, _is_cached in plan:
                variants.append(
                    EvBracketVariantResult(
                        exposure_ev=ev_val,
                        diffusion=norm.lens_filter.diffusion,
                        is_baseline=abs(ev_val) < 0.05,
                        variant_key=vkey,
                        image_url=f"/api/v1/frames/{frame.id}/ev-bracket/{vkey}",
                        cached=True,
                        compute_seconds=0.0,
                    )
                )
            if baseline_ev0_entry is not None:
                b_ev, b_norm, b_vkey, b_url, b_is_base = baseline_ev0_entry
                variants.append(
                    EvBracketVariantResult(
                        exposure_ev=b_ev,
                        diffusion=b_norm.lens_filter.diffusion,
                        is_baseline=b_is_base,
                        variant_key=b_vkey,
                        image_url=b_url,
                        cached=True,
                        compute_seconds=0.0,
                    )
                )
            variants.sort(key=lambda v: v.exposure_ev)
            cached_resp = EvBracketResponse(
                frame_id=frame.id,
                frame_number=frame.frame_number,
                stock=base_params.stock,
                diffusion=eff_diffusion,
                width=out_w,
                height=out_h,
                variants=variants,
            )
            return _synthetic_succeeded_record(
                kind="ev_bracket",
                roll_id=roll.id,
                frame_id=frame.id,
                result=cached_resp.model_dump(),
                total=max(1, len(variants)),
            )

        dedup_key = f"ev_bracket:{frame.id}:{base_params.stock}:{eff_diffusion}:{'|'.join(entry[2] for entry in plan)}"
        existing = self._find_active_by_dedup(db, dedup_key)
        if existing is not None:
            return serialize_background_job(existing)

        job_id = f"brkjob-{uuid4().hex[:12]}"
        job = BackgroundJob(
            id=job_id,
            kind="ev_bracket",
            roll_id=roll.id,
            frame_id=frame.id,
            dedup_key=dedup_key,
            status="queued",
            progress_done=0,
            progress_total=len(missing),
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        self._track_coro(
            self._run_ev_bracket(
                job_id=job_id,
                roll_id=roll.id,
                frame_id=frame.id,
                frame_number=frame.frame_number,
                frame_sha256=frame.sha256,
                stock=base_params.stock,
                diffusion=eff_diffusion,
                raw_path=raw_path,
                plan=plan,
                baseline_ev0_entry=baseline_ev0_entry,
            )
        )
        return serialize_background_job(job)

    async def _run_ev_bracket(
        self,
        *,
        job_id: str,
        roll_id: str,
        frame_id: str,
        frame_number: str,
        frame_sha256: str,
        stock: str,
        diffusion: DiffusionFilterId,
        raw_path: Path,
        plan: list[tuple[float, DarkroomParams, str, Path, bool]],
        baseline_ev0_entry: tuple[float, DarkroomParams, str, str, bool] | None,
    ) -> None:
        missing = [entry for entry in plan if not entry[4]]
        try:
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is None:
                    return
                job.status = "running"
                db.commit()

            sem = self.render_queue._semaphore or asyncio.Semaphore(
                max(1, self.settings.modal_max_concurrency)
            )
            done_count = 0
            rendered_results: dict[str, tuple[str, object]] = {}

            async def _render_variant(
                norm_params: DarkroomParams, vkey: str
            ) -> tuple[str, str, object]:
                nonlocal done_count
                render_job_id = f"brk-{uuid4().hex[:10]}"
                async with sem:
                    res = await self.render_queue.provider.render(
                        job_id=render_job_id,
                        dng_path=raw_path,
                        params=norm_params,
                        output_mode="contact",
                        dng_sha256=frame_sha256,
                    )
                done_count += 1
                with self.session_factory() as db:
                    jrow = db.get(BackgroundJob, job_id)
                    if jrow is not None:
                        jrow.progress_done = done_count
                        db.commit()
                return vkey, render_job_id, res

            outcomes = await asyncio.gather(
                *[_render_variant(entry[1], entry[2]) for entry in missing]
            )
            for vkey, render_job_id, res in outcomes:
                rendered_results[vkey] = (render_job_id, res)

            batch_size = max(1, len(missing))
            variants: list[EvBracketVariantResult] = []
            out_w, out_h = 1200, 800

            with self.session_factory() as db:
                for ev_val, norm, vkey, out_path, is_cached in plan:
                    compute_s = 0.0
                    if not is_cached:
                        render_job_id, res_obj = rendered_results[vkey]

                        def _write_bracket_file(
                            dest: Path = out_path,
                            data: bytes = res_obj.jpeg_bytes,  # type: ignore[attr-defined]
                        ) -> None:
                            dest.parent.mkdir(parents=True, exist_ok=True)
                            tmp = dest.with_name(f".tmp_{uuid4().hex[:8]}_{dest.name}")
                            tmp.write_bytes(data)
                            tmp.replace(dest)

                        await asyncio.to_thread(_write_bracket_file)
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
                            scaledown_seconds=float(self.settings.modal_scaledown_window_seconds),
                            batch_size=batch_size,
                        )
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
                        def _read_dims(path: Path = out_path) -> tuple[int, int]:
                            with Image.open(path) as im:
                                return im.size

                        with contextlib.suppress(Exception):
                            out_w, out_h = await asyncio.to_thread(_read_dims)

                    variants.append(
                        EvBracketVariantResult(
                            exposure_ev=ev_val,
                            diffusion=norm.lens_filter.diffusion,
                            is_baseline=abs(ev_val) < 0.05,
                            variant_key=vkey,
                            image_url=f"/api/v1/frames/{frame_id}/ev-bracket/{vkey}",
                            cached=is_cached,
                            compute_seconds=compute_s,
                        )
                    )

                if baseline_ev0_entry is not None:
                    b_ev, b_norm, b_vkey, b_url, b_is_base = baseline_ev0_entry
                    variants.append(
                        EvBracketVariantResult(
                            exposure_ev=b_ev,
                            diffusion=b_norm.lens_filter.diffusion,
                            is_baseline=b_is_base,
                            variant_key=b_vkey,
                            image_url=b_url,
                            cached=True,
                            compute_seconds=0.0,
                        )
                    )
                variants.sort(key=lambda v: v.exposure_ev)

                if self.push_service is not None:
                    self.push_service.maybe_notify_budget_alerts(db)

                resp = EvBracketResponse(
                    frame_id=frame_id,
                    frame_number=frame_number,
                    stock=stock,  # type: ignore[arg-type]
                    diffusion=diffusion,
                    width=out_w,
                    height=out_h,
                    variants=variants,
                )
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "succeeded"
                    job.progress_done = len(missing)
                    job.result_json = resp.model_dump_json()
                    job.error_message = None
                    db.commit()
        except RenderAuthError as exc:
            err_msg = str(exc)[:300]
            with self.session_factory() as db:
                set_queue_halted(db, err_msg)
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "failed"
                    job.error_message = err_msg
                    db.commit()
                if self.push_service is not None:
                    self.push_service.maybe_notify_queue_halt(db, exc.status_code, err_msg)
        except Exception as exc:
            err_msg = str(exc)[:300]
            logger.warning("Async EV bracket failed job=%s frame=%s err=%s", job_id, frame_id, exc)
            with self.session_factory() as db:
                job = db.get(BackgroundJob, job_id)
                if job is not None:
                    job.status = "failed"
                    job.error_message = err_msg
                    db.commit()
