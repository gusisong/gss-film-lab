"""Modal status, manual probe, ledger calibration, circuit breaker unlock, and system health."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import Roll
from app.schemas import (
    STOCK_CATALOG,
    ArchiveStatsResponse,
    ArchiveStockStat,
    CalibrateLedgerRequest,
    ModalStatusResponse,
    StorageStatusResponse,
)
from app.serializers import parse_exif_datetime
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
    "/stats/archive",
    response_model=ArchiveStatsResponse,
    dependencies=[Depends(require_auth)],
)
def archive_stats(db: Session = Depends(get_db)) -> ArchiveStatsResponse:
    """Global archive plaque stats: valid developed rolls (frame_count > 0), total imported frames (incl. culled)."""
    rolls = db.scalars(
        select(Roll)
        .options(selectinload(Roll.frames))
        .where(Roll.stock_locked.is_(True))
    ).all()
    valid_rolls = [r for r in rolls if r.frames]

    total_frames = 0
    all_dts = []
    by_stock: dict[str, list[int]] = {}

    for roll in valid_rolls:
        frame_count = len(roll.frames)
        total_frames += frame_count
        counts = by_stock.setdefault(roll.default_stock, [0, 0])
        counts[0] += 1
        counts[1] += frame_count
        for frame in roll.frames:
            dt = parse_exif_datetime(frame.captured_at)
            if dt is not None:
                all_dts.append(dt)

    stocks: list[ArchiveStockStat] = []
    for stock_id, (roll_cnt, frame_cnt) in by_stock.items():
        meta = STOCK_CATALOG.get(stock_id)
        if meta is None:
            continue
        stocks.append(
            ArchiveStockStat(
                stock_id=stock_id,  # type: ignore[arg-type]
                display_name=meta.display_name,
                short_name=meta.short_name,
                roll_count=roll_cnt,
                frame_count=frame_cnt,
            )
        )
    stocks.sort(key=lambda item: (-item.frame_count, -item.roll_count, item.stock_id))

    earliest = min(all_dts).isoformat() if all_dts else None
    latest = max(all_dts).isoformat() if all_dts else None

    return ArchiveStatsResponse(
        valid_roll_count=len(valid_rolls),
        total_frame_count=total_frames,
        earliest_captured_at=earliest,
        latest_captured_at=latest,
        stocks=stocks,
    )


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
