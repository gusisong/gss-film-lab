"""FastAPI application factory and lifespan hooks for GSS Personal Film Lab."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import __version__
from app.config import Settings
from app.db import Base, create_session_factory, create_sqlite_engine
from app.routers import auth, frames, rolls, system, uploads
from app.services.border import BorderRunner
from app.services.exif import ExifRunner
from app.services.render_provider import RenderProvider, create_render_provider
from app.services.render_queue import RenderQueue, reset_zombie_tasks_on_startup
from app.services.storage import cleanup_orphan_uploads, ensure_data_dirs

logger = logging.getLogger(__name__)


async def _orphan_chunk_gc_loop(app: FastAPI) -> None:
    """Periodic local-only GC for expired >24h upload chunks (never contacts Modal)."""
    while True:
        await asyncio.sleep(3600)
        try:
            with app.state.session_factory() as db:
                cleaned = cleanup_orphan_uploads(db, app.state.settings)
                if cleaned:
                    logger.info("Cleaned up %d expired upload session(s).", cleaned)
        except Exception as exc:
            logger.warning("Orphan upload GC error: %s", exc)


def create_app(
    *,
    settings: Settings | None = None,
    provider: RenderProvider | None = None,
    exif_runner: ExifRunner | None = None,
    border_runner: BorderRunner | None = None,
    init_schema: bool = False,
) -> FastAPI:
    cfg = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        ensure_data_dirs(cfg)
        engine = create_sqlite_engine(cfg.db_path)
        if init_schema:
            Base.metadata.create_all(bind=engine)
        session_factory = create_session_factory(engine)
        active_provider = provider or create_render_provider(cfg)
        queue = RenderQueue(
            settings=cfg,
            session_factory=session_factory,
            provider=active_provider,
            exif_runner=exif_runner,
            border_runner=border_runner,
        )
        queue.bind_loop(asyncio.get_running_loop())

        app.state.settings = cfg
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.render_queue = queue
        app.state.zip_tickets = {}

        with session_factory() as db:
            summary = reset_zombie_tasks_on_startup(db)
            cleanup_orphan_uploads(db, cfg)
            logger.info("Startup recovery complete: %s", summary)

        gc_task = asyncio.create_task(_orphan_chunk_gc_loop(app))
        try:
            yield
        finally:
            gc_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await gc_task
            await queue.wait_idle()
            engine.dispose()

    app = FastAPI(
        title="GSS Personal Film Lab API",
        version=__version__,
        lifespan=lifespan,
    )
    app.include_router(auth.router)
    app.include_router(rolls.router)
    app.include_router(uploads.router)
    app.include_router(frames.router)
    app.include_router(system.router)
    return app


app = create_app()
