"""Modal monthly usage ledger, 80%/90% budget circuit breaker, and 4-state health inference."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import ModalUsageLedger, SystemState
from app.schemas import LastTelemetry, ModalHealthState, ModalStatusResponse

MODAL_RATES_USD_PER_SEC: dict[str, float] = {
    "cpu_16vcpu_vogel": 8.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00014032/s
    "cpu_8vcpu_f64": 4.0 * 0.0000131 + 16.0 * 0.00000222,
    "cpu_8vcpu_f32": 4.0 * 0.0000131 + 16.0 * 0.00000222,
    "gpu_t4_cuda": 0.000164 + 2.0 * 0.0000131 + 16.0 * 0.00000222,
    "gpu_l4_cuda": 0.000222 + 2.0 * 0.0000131 + 16.0 * 0.00000222,
    "mock_cpu": 0.0,
}

_STATE_CALIBRATION_PREFIX = "ledger_calibration_"
_STATE_UNLOCKED_PREFIX = "circuit_breaker_unlocked_"
_STATE_QUEUE_HALTED = "queue_halted"
_STATE_LAST_PROBE = "last_probe"
_STATE_LAST_TELEMETRY = "last_telemetry"
_STATE_LAST_DEGRADED = "last_degraded"


def current_billing_month() -> str:
    """Return current UTC billing month formatted as YYYY-MM."""
    return datetime.now(UTC).strftime("%Y-%m")


def estimate_job_cost_usd(
    hardware_profile: str,
    compute_seconds: float,
    cold_start_seconds: float = 0.0,
    scaledown_seconds: float = 20.0,
    batch_size: int = 1,
) -> float:
    """Estimate Modal cost amortizing scaledown window across batch size."""
    rate = MODAL_RATES_USD_PER_SEC.get(hardware_profile, MODAL_RATES_USD_PER_SEC["gpu_t4_cuda"])
    if rate <= 0.0:
        return 0.0
    amortized = (max(0.0, cold_start_seconds) + max(0.0, scaledown_seconds)) / max(1, batch_size)
    return round((max(0.0, compute_seconds) + amortized) * rate, 6)


def _get_state(db: Session, key: str) -> dict[str, Any] | None:
    row = db.get(SystemState, key)
    if row is None:
        return None
    try:
        val = json.loads(row.value_json)
        return val if isinstance(val, dict) else None
    except Exception:
        return None


def _set_state(db: Session, key: str, value: dict[str, Any]) -> None:
    row = db.get(SystemState, key)
    encoded = json.dumps(value)
    if row is None:
        db.add(SystemState(key=key, value_json=encoded))
    else:
        row.value_json = encoded
    db.commit()


def _delete_state(db: Session, key: str) -> None:
    row = db.get(SystemState, key)
    if row is not None:
        db.delete(row)
        db.commit()


def record_ledger_entry(
    db: Session,
    *,
    job_id: str,
    frame_id: str,
    output_mode: str,
    hardware_profile: str,
    compute_seconds: float,
    cold_start_seconds: float,
    estimated_cost_usd: float,
) -> None:
    """Idempotently record completed job telemetry into monthly ledger."""
    existing = db.scalar(select(ModalUsageLedger).where(ModalUsageLedger.job_id == job_id))
    if existing is None:
        db.add(
            ModalUsageLedger(
                billing_month=current_billing_month(),
                job_id=job_id,
                frame_id=frame_id,
                output_mode=output_mode,
                hardware_profile=hardware_profile,
                compute_seconds=compute_seconds,
                cold_start_seconds=cold_start_seconds,
                estimated_cost_usd=estimated_cost_usd,
            )
        )
    _set_state(
        db,
        _STATE_LAST_TELEMETRY,
        {
            "job_id": job_id,
            "hardware_profile": hardware_profile,
            "compute_seconds": round(compute_seconds, 4),
            "cold_start_seconds": round(cold_start_seconds, 4),
            "output_mode": output_mode,
        },
    )
    _delete_state(db, _STATE_LAST_DEGRADED)
    db.commit()


def calibrate_ledger(db: Session, settings: Settings, official_used_usd: float) -> ModalStatusResponse:
    """Store manual calibration offset against current UTC month's estimated total."""
    month = current_billing_month()
    estimated = _month_estimated_total(db, month)
    offset = round(official_used_usd - estimated, 6)
    _set_state(db, f"{_STATE_CALIBRATION_PREFIX}{month}", {"offset_usd": offset})
    return get_modal_status(db, settings)


def set_queue_halted(db: Session, reason: str) -> None:
    _set_state(db, _STATE_QUEUE_HALTED, {"halted": True, "reason": reason})


def record_transient_failure(db: Session, message: str) -> None:
    _set_state(
        db,
        _STATE_LAST_DEGRADED,
        {"message": message, "at": datetime.now(UTC).isoformat()},
    )


def record_probe_result(db: Session, *, ok: bool, latency_ms: float, detail: str = "") -> None:
    _set_state(
        db,
        _STATE_LAST_PROBE,
        {
            "ok": ok,
            "at": datetime.now(UTC).isoformat(),
            "latency_ms": latency_ms,
            "detail": detail,
        },
    )
    if ok:
        _delete_state(db, _STATE_LAST_DEGRADED)


def unlock_circuit_breaker(db: Session, settings: Settings) -> ModalStatusResponse:
    """Manually acknowledge 90% warning or clear queue halt after troubleshooting."""
    month = current_billing_month()
    _set_state(db, f"{_STATE_UNLOCKED_PREFIX}{month}", {"unlocked": True})
    _delete_state(db, _STATE_QUEUE_HALTED)
    _delete_state(db, _STATE_LAST_DEGRADED)
    _delete_state(db, "push_queue_halt_alerted")
    return get_modal_status(db, settings)


def _month_estimated_total(db: Session, month: str) -> float:
    total = db.scalar(
        select(func.coalesce(func.sum(ModalUsageLedger.estimated_cost_usd), 0.0)).where(
            ModalUsageLedger.billing_month == month
        )
    )
    return float(total or 0.0)


def is_dispatch_blocked(db: Session, settings: Settings) -> tuple[bool, str | None]:
    """Check if 90% software halt or auth/billing queue halt currently blocks new renders."""
    halt_state = _get_state(db, _STATE_QUEUE_HALTED)
    if halt_state and halt_state.get("halted"):
        return True, str(halt_state.get("reason") or "Render queue halted.")

    month = current_billing_month()
    estimated = _month_estimated_total(db, month)
    cal_state = _get_state(db, f"{_STATE_CALIBRATION_PREFIX}{month}") or {}
    calibrated = max(0.0, estimated + float(cal_state.get("offset_usd", 0.0)))
    budget = max(0.01, settings.modal_monthly_budget_usd)
    halt_threshold = budget * settings.modal_halt_ratio
    unlocked_state = _get_state(db, f"{_STATE_UNLOCKED_PREFIX}{month}") or {}
    if calibrated >= halt_threshold and not unlocked_state.get("unlocked"):
        return (
            True,
            f"Monthly budget reached {calibrated:.2f}/{budget:.2f} USD (>= {int(settings.modal_halt_ratio * 100)}% limit).",
        )
    return False, None


def get_modal_status(
    db: Session, settings: Settings, *, active_containers: int = 0
) -> ModalStatusResponse:
    """Build Modal health + monthly ledger summary without waking Modal containers."""
    month = current_billing_month()
    estimated = _month_estimated_total(db, month)
    cal_state = _get_state(db, f"{_STATE_CALIBRATION_PREFIX}{month}") or {}
    calibrated = max(0.0, round(estimated + float(cal_state.get("offset_usd", 0.0)), 4))
    budget = settings.modal_monthly_budget_usd
    remaining = max(0.0, round(budget - calibrated, 4))

    warn_80 = calibrated >= budget * settings.modal_warn_ratio
    halted_90 = calibrated >= budget * settings.modal_halt_ratio
    unlocked = bool((_get_state(db, f"{_STATE_UNLOCKED_PREFIX}{month}") or {}).get("unlocked"))

    contact_count = int(
        db.scalar(
            select(func.count(ModalUsageLedger.id)).where(
                ModalUsageLedger.billing_month == month,
                ModalUsageLedger.output_mode == "contact",
            )
        )
        or 0
    )
    print_count = int(
        db.scalar(
            select(func.count(ModalUsageLedger.id)).where(
                ModalUsageLedger.billing_month == month,
                ModalUsageLedger.output_mode == "print",
            )
        )
        or 0
    )
    total_ops = contact_count + print_count
    avg_cost = round(calibrated / total_ops, 5) if total_ops > 0 else 0.0

    halt_state = _get_state(db, _STATE_QUEUE_HALTED)
    queue_halted = bool(halt_state and halt_state.get("halted"))
    halt_reason = str(halt_state.get("reason")) if queue_halted and halt_state else None
    if halted_90 and not unlocked:
        queue_halted = True
        halt_reason = halt_reason or "90% monthly budget software circuit breaker triggered."

    degraded_state = _get_state(db, _STATE_LAST_DEGRADED)
    probe_state = _get_state(db, _STATE_LAST_PROBE)
    telemetry_raw = _get_state(db, _STATE_LAST_TELEMETRY)

    misconfigured = settings.render_provider == "modal" and (
        not settings.modal_endpoint_url
        or not settings.modal_proxy_key
        or settings.modal_proxy_key.startswith("wk-replace")
    )

    health_state: ModalHealthState
    if queue_halted or misconfigured or (probe_state and probe_state.get("ok") is False):
        health_state = "halted"
    elif active_containers > 0:
        health_state = "active"
    elif degraded_state is not None:
        health_state = "degraded"
    else:
        health_state = "ready"

    last_telemetry = LastTelemetry(**telemetry_raw) if telemetry_raw else None
    return ModalStatusResponse(
        health_state=health_state,
        active_containers=active_containers,
        max_containers=settings.modal_max_concurrency,
        billing_month=month,
        monthly_budget_usd=budget,
        estimated_used_usd=round(estimated, 4),
        calibrated_used_usd=calibrated,
        remaining_usd=remaining,
        warn_80_triggered=warn_80,
        halted_90_triggered=halted_90,
        circuit_breaker_unlocked=unlocked,
        queue_halted=queue_halted,
        halt_reason=halt_reason,
        contact_count_month=contact_count,
        print_count_month=print_count,
        avg_cost_per_print_usd=avg_cost,
        billing_dashboard_url=settings.modal_billing_dashboard_url,
        last_probe_at=probe_state.get("at") if probe_state else None,
        last_probe_latency_ms=probe_state.get("latency_ms") if probe_state else None,
        last_telemetry=last_telemetry,
    )
