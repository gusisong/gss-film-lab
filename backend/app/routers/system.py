"""Modal status, manual probe, ledger calibration, circuit breaker unlock, and system health."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.deps import get_immich_sync, get_job_manager, get_render_queue
from app.models import Roll, ShellCollectionRecord
from app.schemas import (
    STOCK_CATALOG,
    ArchiveApertureBucket,
    ArchiveLensStat,
    ArchiveLensTopStock,
    ArchiveStatsResponse,
    ArchiveStockStat,
    BootstrapResponse,
    CalibrateLedgerRequest,
    HdrConfigResponse,
    HdrConfigUpdateRequest,
    ImmichBackfillResponse,
    ImmichStatusResponse,
    ModalStatusResponse,
    ShellCollectionEntryResponse,
    ShellCollectionRollRef,
    ShellCollectionStatsResponse,
    StorageStatusResponse,
)
from app.serializers import (
    parse_exif_datetime,
    serialize_donor_shell_meta,
    serialize_roll_summary,
    to_utc_iso_z,
)
from app.services.donor_shells import DONOR_SHELL_CATALOG, discover_available_shell_ids
from app.services.hdr_config import get_hdr_config, update_hdr_config
from app.services.immich_sync import ImmichSyncService
from app.services.ledger import (
    calibrate_ledger,
    get_modal_status,
    record_probe_result,
    unlock_circuit_breaker,
)
from app.services.storage import get_storage_status

router = APIRouter(prefix="/api/v1", tags=["system"])


_get_queue = get_render_queue


def _get_immich_sync(request: Request, settings: Settings) -> ImmichSyncService:
    svc = get_immich_sync(request, settings, create_if_missing=True)
    assert svc is not None
    return svc


@router.get("/system/ping")
def system_ping() -> dict[str, str]:
    """Unauthenticated local liveness check for Docker healthcheck (zero Modal calls)."""
    return {"status": "ok", "service": "gss-film-lab"}


@router.get(
    "/bootstrap",
    response_model=BootstrapResponse,
    dependencies=[Depends(require_auth)],
)
def get_bootstrap(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> BootstrapResponse:
    """Single-RTT initial & shelf-refresh payload collapsing 5 startup calls into 1."""
    from app.routers.rolls import _roll_sort_key

    rolls_orm = db.scalars(select(Roll).options(selectinload(Roll.frames))).all()
    rolls_orm.sort(key=_roll_sort_key, reverse=True)
    rolls = [serialize_roll_summary(r) for r in rolls_orm]
    stats = archive_stats(db)
    queue = _get_queue(request)
    m_status = get_modal_status(db, settings, active_containers=queue.active_containers)
    s_status = get_storage_status(settings)
    manager = get_job_manager(request)
    jobs = manager.list_active_jobs(db, include_recent=True)
    return BootstrapResponse(
        rolls=rolls,
        archive_stats=stats,
        modal_status=m_status,
        storage_status=s_status,
        active_jobs=jobs,
    )


@router.get(
    "/system/storage",
    response_model=StorageStatusResponse,
    dependencies=[Depends(require_auth)],
)
def system_storage(settings: Settings = Depends(get_settings)) -> StorageStatusResponse:
    return get_storage_status(settings)


_APERTURE_BUCKETS: tuple[str, ...] = (
    "≤ f/1.4",
    "f/2",
    "f/2.8",
    "f/4",
    "f/5.6",
    "≥ f/8",
)
_APERTURE_NUM_RE = re.compile(r"(\d+(?:\.\d+)?)")


def _bucket_aperture(raw: str | None) -> str | None:
    if not raw:
        return None
    m = _APERTURE_NUM_RE.search(raw.strip())
    if not m:
        return None
    try:
        f_num = float(m.group(1))
    except ValueError:
        return None
    if f_num <= 0:
        return None
    if f_num <= 1.6:
        return "≤ f/1.4"
    if f_num <= 2.3:
        return "f/2"
    if f_num <= 3.3:
        return "f/2.8"
    if f_num <= 4.7:
        return "f/4"
    if f_num <= 6.7:
        return "f/5.6"
    return "≥ f/8"


@router.get(
    "/stats/archive",
    response_model=ArchiveStatsResponse,
    dependencies=[Depends(require_auth)],
)
def archive_stats(db: Session = Depends(get_db)) -> ArchiveStatsResponse:
    """Global archive yearbook stats: valid developed rolls, keeper rates, & Leica optics."""
    rolls = db.scalars(
        select(Roll)
        .options(selectinload(Roll.frames))
        .where(Roll.stock_locked.is_(True))
    ).all()
    valid_rolls = [r for r in rolls if r.frames]

    total_frames = 0
    total_prints = 0
    all_dts = []
    by_stock: dict[str, list[int]] = {}
    by_lens: dict[str, dict[str, object]] = {}

    for roll in valid_rolls:
        frame_count = len(roll.frames)
        roll_prints = sum(1 for f in roll.frames if f.print_relpath)
        total_frames += frame_count
        total_prints += roll_prints

        counts = by_stock.setdefault(roll.default_stock, [0, 0, 0])
        counts[0] += 1
        counts[1] += frame_count
        counts[2] += roll_prints

        for frame in roll.frames:
            dt = parse_exif_datetime(frame.captured_at)
            if dt is not None:
                all_dts.append(dt)

            lens_label = (
                frame.lens_model.strip()
                or frame.lens_code_6bit.strip()
                or "UNKNOWN LENS"
            )
            lens_key = lens_label.lower()
            entry = by_lens.get(lens_key)
            if entry is None:
                entry = {
                    "lens_label": lens_label,
                    "lens_code_6bit": frame.lens_code_6bit.strip(),
                    "frame_count": 0,
                    "print_count": 0,
                    "buckets": {label: 0 for label in _APERTURE_BUCKETS},
                    "stocks": {},
                }
                by_lens[lens_key] = entry
            elif not entry["lens_code_6bit"] and frame.lens_code_6bit.strip():
                entry["lens_code_6bit"] = frame.lens_code_6bit.strip()

            entry["frame_count"] = int(entry["frame_count"]) + 1  # type: ignore[arg-type]
            if frame.print_relpath:
                entry["print_count"] = int(entry["print_count"]) + 1  # type: ignore[arg-type]

            bucket = _bucket_aperture(frame.aperture)
            if bucket is not None:
                buckets_map = entry["buckets"]
                assert isinstance(buckets_map, dict)
                buckets_map[bucket] = buckets_map.get(bucket, 0) + 1

            stock_map = entry["stocks"]
            assert isinstance(stock_map, dict)
            stock_map[roll.default_stock] = stock_map.get(roll.default_stock, 0) + 1

    stocks: list[ArchiveStockStat] = []
    for stock_id, (roll_cnt, frame_cnt, print_cnt) in by_stock.items():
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
                print_count=print_cnt,
                keeper_rate=round(print_cnt / frame_cnt, 4) if frame_cnt > 0 else 0.0,
            )
        )
    stocks.sort(key=lambda item: (-item.frame_count, -item.roll_count, item.stock_id))

    lenses: list[ArchiveLensStat] = []
    for lens_key, entry in by_lens.items():
        l_frames = int(entry["frame_count"])  # type: ignore[arg-type]
        l_prints = int(entry["print_count"])  # type: ignore[arg-type]
        buckets_map = entry["buckets"]
        assert isinstance(buckets_map, dict)
        stock_map = entry["stocks"]
        assert isinstance(stock_map, dict)

        top_stocks: list[ArchiveLensTopStock] = []
        for sid, cnt in sorted(stock_map.items(), key=lambda kv: (-kv[1], kv[0]))[:3]:
            meta = STOCK_CATALOG.get(sid)
            if meta is None:
                continue
            top_stocks.append(
                ArchiveLensTopStock(
                    stock_id=sid,  # type: ignore[arg-type]
                    short_name=meta.short_name,
                    frame_count=cnt,
                )
            )

        lenses.append(
            ArchiveLensStat(
                lens_key=lens_key,
                lens_label=str(entry["lens_label"]),
                lens_code_6bit=str(entry["lens_code_6bit"]),
                frame_count=l_frames,
                print_count=l_prints,
                keeper_rate=round(l_prints / l_frames, 4) if l_frames > 0 else 0.0,
                aperture_histogram=[
                    ArchiveApertureBucket(label=b, count=int(buckets_map.get(b, 0)))
                    for b in _APERTURE_BUCKETS
                ],
                top_stocks=top_stocks,
            )
        )
    lenses.sort(key=lambda item: (-item.frame_count, -item.print_count, item.lens_label))

    earliest = min(all_dts).isoformat() if all_dts else None
    latest = max(all_dts).isoformat() if all_dts else None
    overall_keeper = round(total_prints / total_frames, 4) if total_frames > 0 else 0.0

    return ArchiveStatsResponse(
        valid_roll_count=len(valid_rolls),
        total_frame_count=total_frames,
        total_print_count=total_prints,
        overall_keeper_rate=overall_keeper,
        earliest_captured_at=earliest,
        latest_captured_at=latest,
        stocks=stocks,
        lenses=lenses,
    )


@router.get(
    "/stats/shells",
    response_model=ShellCollectionStatsResponse,
    dependencies=[Depends(require_auth)],
)
def shell_collection_stats(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ShellCollectionStatsResponse:
    """Donor shell museum stats: unlocked/locked slots, peel counts, and source roll history."""
    available_ids = discover_available_shell_ids(settings)
    records = db.scalars(
        select(ShellCollectionRecord).order_by(ShellCollectionRecord.peeled_at.desc())
    ).all()

    by_shell: dict[str, list[ShellCollectionRecord]] = {}
    non_dx_mix_count = 0
    for rec in records:
        by_shell.setdefault(rec.shell_id, []).append(rec)
        if rec.dx_mismatch:
            non_dx_mix_count += 1

    active_ids = list(available_ids)
    for sid in by_shell:
        if sid in DONOR_SHELL_CATALOG and sid not in available_ids:
            active_ids.append(sid)

    tier_order = {"grail": 0, "chrome": 1, "discontinued": 2, "uncommon": 3, "standard": 4}
    entries: list[ShellCollectionEntryResponse] = []
    unlocked_count = 0

    for sid in sorted(
        active_ids,
        key=lambda s: (
            0 if by_shell.get(s) else 1,
            tier_order.get(DONOR_SHELL_CATALOG[s].tier, 9),
            DONOR_SHELL_CATALOG[s].brand,
            DONOR_SHELL_CATALOG[s].iso_dx,
            s,
        ),
    ):
        spec = DONOR_SHELL_CATALOG[sid]
        recs = by_shell.get(sid, [])
        unlocked = len(recs) > 0
        if unlocked:
            unlocked_count += 1
        entries.append(
            ShellCollectionEntryResponse(
                shell_id=sid,
                unlocked=unlocked,
                count=len(recs),
                dx_mismatch_count=sum(1 for r in recs if r.dx_mismatch),
                first_peeled_at=to_utc_iso_z(min(r.peeled_at for r in recs)) if recs else None,
                latest_peeled_at=to_utc_iso_z(max(r.peeled_at for r in recs)) if recs else None,
                shell=serialize_donor_shell_meta(spec, reveal=unlocked),
                rolls=[
                    ShellCollectionRollRef(
                        roll_id=r.roll_id,
                        roll_title=r.roll_title,
                        source_stock=r.source_stock,  # type: ignore[arg-type]
                        dx_mismatch=bool(r.dx_mismatch),
                        peeled_at=to_utc_iso_z(r.peeled_at),
                    )
                    for r in recs[:12]
                ],
            )
        )

    pending_bonus = sum(
        1
        for sid, spec in DONOR_SHELL_CATALOG.items()
        if spec.is_bonus_asset and sid not in available_ids
    )
    return ShellCollectionStatsResponse(
        total_available_shells=len(active_ids),
        unlocked_shell_count=unlocked_count,
        total_peeled_count=len(records),
        non_dx_mix_count=non_dx_mix_count,
        pending_bonus_shells=pending_bonus,
        shells=entries,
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


@router.get(
    "/system/immich-status",
    response_model=ImmichStatusResponse,
    dependencies=[Depends(require_auth)],
)
async def system_immich_status(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> ImmichStatusResponse:
    """Report live Immich API reachability and exact 15-scope sync permission completeness."""
    sync = _get_immich_sync(request, settings)
    return await sync.get_status()


@router.post(
    "/system/immich-backfill",
    response_model=ImmichBackfillResponse,
    dependencies=[Depends(require_auth)],
)
async def system_immich_backfill(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ImmichBackfillResponse:
    """Idempotently backfill album membership, stacks, tags, and descriptions for existing prints."""
    sync = _get_immich_sync(request, settings)
    return await sync.backfill_all_prints(db)


@router.get(
    "/system/hdr-config",
    response_model=HdrConfigResponse,
    dependencies=[Depends(require_auth)],
)
def system_get_hdr_config(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> HdrConfigResponse:
    """Return persisted backend HDR gain configuration for reversal slides."""
    return get_hdr_config(db, settings)


@router.put(
    "/system/hdr-config",
    response_model=HdrConfigResponse,
    dependencies=[Depends(require_auth)],
)
def system_update_hdr_config(
    payload: HdrConfigUpdateRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> HdrConfigResponse:
    """Persist backend HDR gain overrides (not exposed as a foreground darkroom slider)."""
    return update_hdr_config(db, settings, payload)
