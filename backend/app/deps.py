"""Shared FastAPI app.state dependency accessors (ADR-045)."""

from __future__ import annotations

from fastapi import Request

from app.config import Settings
from app.services.background_jobs import BackgroundJobManager
from app.services.immich_sync import ImmichSyncService
from app.services.render_queue import RenderQueue


def get_render_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue  # type: ignore[no-any-return]


def get_job_manager(request: Request) -> BackgroundJobManager:
    return request.app.state.job_manager  # type: ignore[no-any-return]


def get_immich_sync(
    request: Request,
    settings: Settings | None = None,
    *,
    create_if_missing: bool = False,
) -> ImmichSyncService | None:
    svc = getattr(request.app.state, "immich_sync", None)
    if svc is not None:
        return svc  # type: ignore[no-any-return]
    if not create_if_missing:
        return None
    cfg = settings or request.app.state.settings
    created = ImmichSyncService(
        settings=cfg,
        session_factory=request.app.state.session_factory,
        link_resolver=getattr(request.app.state, "immich_resolver", None),
    )
    request.app.state.immich_sync = created
    return created
