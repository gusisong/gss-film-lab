"""FastAPI application factory and lifespan hooks for GSS Personal Film Lab."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import mimetypes
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from app import __version__
from app.config import Settings
from app.db import Base, create_session_factory, create_sqlite_engine
from app.routers import auth, frames, jobs, offline_sync, push, rolls, system, vault
from app.services.background_jobs import BackgroundJobManager
from app.services.donor_shells import backfill_respooled_donor_shells, discover_available_shell_ids
from app.services.exif import ExifRunner
from app.services.immich_client import ImmichLinkResolver
from app.services.immich_sync import ImmichSyncService
from app.services.linear_proxy import LinearProxyQueue
from app.services.push import MockPushSender, PushSender, PushService, WebPushSender
from app.services.raw_library import ensure_raw_library_dirs, sync_raw_library_index
from app.services.render_provider import RenderProvider, create_render_provider
from app.services.render_queue import RenderQueue, reset_zombie_tasks_on_startup
from app.services.storage import (
    cleanup_empty_rolls,
    cleanup_vault_cache,
    ensure_data_dirs,
)

logger = logging.getLogger(__name__)
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".mjs")


def _configure_app_logging() -> None:
    """Ensure `app.*` INFO logs emit with timestamps in container stdout without duplicating pytest caplog."""
    app_logger = logging.getLogger("app")
    if not app_logger.handlers and not logging.getLogger().handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s")
        )
        app_logger.addHandler(handler)
    if app_logger.level == logging.NOTSET:
        app_logger.setLevel(logging.INFO)


async def _storage_gc_loop(app: FastAPI) -> None:
    """Periodic local-only GC for abandoned empty rolls and stale vault thumbnail cache."""
    while True:
        await asyncio.sleep(3600)
        try:
            with app.state.session_factory() as db:
                cleaned_rolls = cleanup_empty_rolls(db, app.state.settings)
                cleaned_vault = cleanup_vault_cache(app.state.settings)
                if cleaned_rolls or cleaned_vault:
                    logger.info(
                        "GC cleaned %d empty roll(s), %d vault cache item(s).",
                        cleaned_rolls,
                        cleaned_vault,
                    )
        except Exception as exc:
            logger.warning("Storage GC error: %s", exc)


async def _raw_library_sweep_loop(app: FastAPI) -> None:
    """Periodic low-overhead sweep moving settled _Inbox files into RawFiles/Image/YYYY/YYYY-MM-DD/."""
    cfg: Settings = app.state.settings
    while True:
        await asyncio.sleep(cfg.raw_library_sweep_interval_seconds)
        try:
            async with app.state.raw_library_lock:
                with app.state.session_factory() as db:
                    summary = await asyncio.to_thread(sync_raw_library_index, db, cfg)
                    if summary.sweep.archived_relpaths:
                        app.state.linear_proxy_queue.enqueue_library_assets(
                            summary.sweep.archived_relpaths
                        )
                    if (
                        summary.sweep.archived
                        or summary.sweep.duplicates_dropped
                        or summary.pruned
                    ):
                        logger.info(
                            "RawLibrary sweep: archived=%d dup_dropped=%d updated=%d pruned=%d",
                            summary.sweep.archived,
                            summary.sweep.duplicates_dropped,
                            summary.indexed_added_or_updated,
                            summary.pruned,
                        )
        except Exception as exc:
            logger.warning("RawLibrary sweep error: %s", exc)


def create_app(
    *,
    settings: Settings | None = None,
    provider: RenderProvider | None = None,
    exif_runner: ExifRunner | None = None,
    push_sender: PushSender | None = None,
    init_schema: bool = False,
) -> FastAPI:
    cfg = settings or Settings.from_env()
    _configure_app_logging()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        ensure_data_dirs(cfg)
        ensure_raw_library_dirs(cfg)
        engine = create_sqlite_engine(cfg.db_path)
        if init_schema:
            Base.metadata.create_all(bind=engine)
        session_factory = create_session_factory(engine)
        active_provider = provider or create_render_provider(cfg)
        active_push_sender = push_sender or (
            MockPushSender() if cfg.app_env == "test" else WebPushSender()
        )
        push_service = PushService(
            settings=cfg,
            session_factory=session_factory,
            sender=active_push_sender,
        )
        immich_resolver = ImmichLinkResolver()
        immich_sync = ImmichSyncService(
            settings=cfg,
            session_factory=session_factory,
            link_resolver=immich_resolver,
        )
        queue = RenderQueue(
            settings=cfg,
            session_factory=session_factory,
            provider=active_provider,
            exif_runner=exif_runner,
            push_service=push_service,
            immich_sync=immich_sync,
        )
        linear_proxy_queue = LinearProxyQueue(
            settings=cfg,
            session_factory=session_factory,
            max_concurrent=1,
        )
        job_manager = BackgroundJobManager(
            settings=cfg,
            session_factory=session_factory,
            render_queue=queue,
            push_service=push_service,
            linear_proxy_queue=linear_proxy_queue,
            immich_sync=immich_sync,
        )
        running_loop = asyncio.get_running_loop()
        push_service.bind_loop(running_loop)
        immich_sync.bind_loop(running_loop)
        queue.bind_loop(running_loop)
        job_manager.bind_loop(running_loop)
        linear_proxy_queue.bind_loop(running_loop)

        app.state.settings = cfg
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.push_service = push_service
        app.state.render_queue = queue
        app.state.job_manager = job_manager
        app.state.linear_proxy_queue = linear_proxy_queue
        app.state.immich_resolver = immich_resolver
        app.state.immich_sync = immich_sync
        app.state.raw_library_lock = asyncio.Lock()

        with session_factory() as db:
            summary = reset_zombie_tasks_on_startup(db)
            cleanup_empty_rolls(db, cfg)
            cleanup_vault_cache(cfg)
            backfilled_shells = backfill_respooled_donor_shells(
                db, discover_available_shell_ids(cfg)
            )
            if backfilled_shells:
                logger.info(
                    "Donor shell backfill assigned %d historical respooled roll(s).",
                    backfilled_shells,
                )
            logger.info("Startup recovery complete: %s", summary)

        gc_task = asyncio.create_task(_storage_gc_loop(app))
        sweep_task = (
            asyncio.create_task(_raw_library_sweep_loop(app)) if cfg.app_env != "test" else None
        )
        if cfg.app_env != "test":
            linear_proxy_queue.start_backfill()
        try:
            yield
        finally:
            gc_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await gc_task
            if sweep_task is not None:
                sweep_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await sweep_task
            await linear_proxy_queue.shutdown()
            await job_manager.wait_idle()
            await queue.wait_idle()
            await immich_sync.wait_idle()
            await push_service.wait_idle()
            engine.dispose()

    app = FastAPI(
        title="GSS Personal Film Lab API",
        version=__version__,
        lifespan=lifespan,
    )
    app.include_router(auth.router)
    app.include_router(rolls.router)
    app.include_router(vault.router)
    app.include_router(frames.router)
    app.include_router(offline_sync.router)
    app.include_router(jobs.router)
    app.include_router(push.router)
    app.include_router(system.router)

    _mount_spa_if_available(app, cfg.frontend_dist_dir)
    return app


def _mount_spa_if_available(app: FastAPI, frontend_dist_dir: Path | None) -> None:
    """Serve built Vite SPA assets and history-API fallback without masking /api/* 404s."""
    if frontend_dist_dir is None:
        return
    dist_root = frontend_dist_dir.resolve()
    index_file = dist_root / "index.html"
    if not index_file.is_file():
        logger.warning("FRONTEND_DIST_DIR %s missing index.html; SPA serving disabled.", dist_root)
        return

    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        normalized = full_path.lstrip("/")
        if normalized == "api" or normalized.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")

        if normalized:
            candidate = (dist_root / normalized).resolve()
            if not candidate.is_relative_to(dist_root):
                raise HTTPException(status_code=404, detail="Not Found")
            if candidate.is_file():
                if normalized in {
                    "engine/engine-manifest.json",
                    "engine/vogel_defaults.json",
                    "engine/house_calibration.json",
                }:
                    cache_control = "no-cache"
                elif normalized.startswith(("assets/", "canisters/", "fonts/", "icons/", "engine/")):
                    cache_control = "public, max-age=31536000, immutable"
                elif normalized in {"index.html", "manifest.webmanifest", "sw.js"}:
                    cache_control = "no-cache"
                else:
                    cache_control = "public, max-age=86400"
                return FileResponse(candidate, headers={"Cache-Control": cache_control})

        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})


app = create_app()
