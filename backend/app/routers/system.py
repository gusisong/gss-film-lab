"""Modal status, manual probe, ledger calibration, circuit breaker unlock, and system health."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.schemas import CalibrateLedgerRequest, ModalStatusResponse, StorageStatusResponse
from app.services.ledger import (
    calibrate_ledger,
    get_modal_status,
    record_probe_result,
    unlock_circuit_breaker,
)
from app.services.render_queue import RenderQueue
from app.services.storage import get_storage_status

router = APIRouter(prefix="/api/v1", tags=["system"])


def _get_queue(request: Request) -> RenderQueue:
    return request.app.state.render_queue


@router.get("/system/ping")
def system_ping() -> dict[str, str]:
    """Unauthenticated local liveness check for Docker healthcheck (zero Modal calls)."""
    return {"status": "ok", "service": "gss-film-lab"}


@router.get(
    "/system/storage",
    response_model=StorageStatusResponse,
    dependencies=[Depends(require_auth)],
)
def system_storage(settings: Settings = Depends(get_settings)) -> StorageStatusResponse:
    return get_storage_status(settings)


@router.get(
    "/modal/status",
    response_model=ModalStatusResponse,
    dependencies=[Depends(require_auth)],
)
def modal_status(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ModalStatusResponse:
    queue = _get_queue(request)
    return get_modal_status(db, settings, active_containers=queue.active_containers)


@router.post(
    "/modal/probe",
    response_model=ModalStatusResponse,
    dependencies=[Depends(require_auth)],
)
async def modal_probe(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ModalStatusResponse:
    """Explicit manual GPU-free health probe triggered only by user click."""
    queue = _get_queue(request)
    ok, latency_ms, detail = await queue.provider.probe_health()
    record_probe_result(db, ok=ok, latency_ms=latency_ms, detail=str(detail))
    return get_modal_status(db, settings, active_containers=queue.active_containers)


@router.post(
    "/modal/ledger/calibrate",
    response_model=ModalStatusResponse,
    dependencies=[Depends(require_auth)],
)
def modal_ledger_calibrate(
    payload: CalibrateLedgerRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ModalStatusResponse:
    return calibrate_ledger(db, settings, payload.official_used_usd)


@router.post(
    "/modal/circuit-breaker/unlock",
    response_model=ModalStatusResponse,
    dependencies=[Depends(require_auth)],
)
def modal_circuit_breaker_unlock(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ModalStatusResponse:
    return unlock_circuit_breaker(db, settings)
