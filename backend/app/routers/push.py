"""Web Push subscription, persisted event preferences, and diagnostic test endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import get_settings, require_auth
from app.config import Settings
from app.db import get_db
from app.models import PushSubscription
from app.schemas import (
    PushConfigResponse,
    PushPreferencesPatchRequest,
    PushSubscribeRequest,
    PushSubscriptionStatusResponse,
    PushTestRequest,
    PushTestResponse,
    PushUnsubscribeRequest,
)
from app.serializers import to_utc_iso_z
from app.services.push import (
    PushService,
    ensure_vapid_keypair,
    get_default_preferences,
    parse_preferences,
    save_default_preferences,
)

router = APIRouter(
    prefix="/api/v1/push",
    tags=["push"],
    dependencies=[Depends(require_auth)],
)


def _get_push_service(request: Request) -> PushService:
    return request.app.state.push_service


def _subscription_count(db: Session) -> int:
    return int(
        db.scalar(
            select(func.count(PushSubscription.id)).where(PushSubscription.enabled.is_(True))
        )
        or 0
    )


@router.get("/config", response_model=PushConfigResponse)
def get_push_config(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PushConfigResponse:
    pub_key, _priv = ensure_vapid_keypair(db, settings)
    return PushConfigResponse(
        enabled=settings.push_enabled,
        vapid_public_key=pub_key,
        subscription_count=_subscription_count(db),
        default_preferences=get_default_preferences(db),
    )


@router.get("/subscriptions/status", response_model=PushSubscriptionStatusResponse)
def get_subscription_status(
    endpoint: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> PushSubscriptionStatusResponse:
    count = _subscription_count(db)
    if endpoint:
        sub = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == endpoint))
        if sub is not None:
            return PushSubscriptionStatusResponse(
                subscribed=True,
                enabled=bool(sub.enabled),
                device_label=sub.device_label,
                subscription_count=count,
                preferences=parse_preferences(sub.preferences_json),
                last_success_at=to_utc_iso_z(sub.last_success_at) if sub.last_success_at else None,
                last_error=sub.last_error,
            )
    return PushSubscriptionStatusResponse(
        subscribed=False,
        enabled=False,
        device_label="",
        subscription_count=count,
        preferences=get_default_preferences(db),
    )


@router.post("/subscriptions", response_model=PushSubscriptionStatusResponse)
def upsert_subscription(
    payload: PushSubscribeRequest,
    db: Session = Depends(get_db),
) -> PushSubscriptionStatusResponse:
    default_prefs = get_default_preferences(db)
    existing = db.scalar(
        select(PushSubscription).where(PushSubscription.endpoint == payload.endpoint)
    )
    if existing is None:
        prefs = payload.preferences or default_prefs
        sub = PushSubscription(
            endpoint=payload.endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth,
            device_label=payload.device_label.strip(),
            user_agent=payload.user_agent.strip()[:255],
            enabled=payload.enabled,
            preferences_json=prefs.model_dump_json(),
        )
        db.add(sub)
    else:
        existing.p256dh = payload.keys.p256dh
        existing.auth = payload.keys.auth
        if payload.device_label.strip():
            existing.device_label = payload.device_label.strip()
        if payload.user_agent.strip():
            existing.user_agent = payload.user_agent.strip()[:255]
        existing.enabled = payload.enabled
        if payload.preferences is not None:
            existing.preferences_json = payload.preferences.model_dump_json()
        existing.last_error = None
        sub = existing

    if payload.preferences is not None:
        save_default_preferences(db, payload.preferences)
    else:
        db.commit()
    db.refresh(sub)

    return PushSubscriptionStatusResponse(
        subscribed=True,
        enabled=bool(sub.enabled),
        device_label=sub.device_label,
        subscription_count=_subscription_count(db),
        preferences=parse_preferences(sub.preferences_json),
        last_success_at=to_utc_iso_z(sub.last_success_at) if sub.last_success_at else None,
        last_error=sub.last_error,
    )


@router.patch("/subscriptions/preferences", response_model=PushSubscriptionStatusResponse)
def update_preferences(
    payload: PushPreferencesPatchRequest,
    db: Session = Depends(get_db),
) -> PushSubscriptionStatusResponse:
    if payload.preferences is not None:
        save_default_preferences(db, payload.preferences)

    if payload.endpoint:
        sub = db.scalar(
            select(PushSubscription).where(PushSubscription.endpoint == payload.endpoint)
        )
        if sub is not None:
            if payload.enabled is not None:
                sub.enabled = payload.enabled
            if payload.preferences is not None:
                sub.preferences_json = payload.preferences.model_dump_json()
            db.commit()
            db.refresh(sub)
            return PushSubscriptionStatusResponse(
                subscribed=True,
                enabled=bool(sub.enabled),
                device_label=sub.device_label,
                subscription_count=_subscription_count(db),
                preferences=parse_preferences(sub.preferences_json),
                last_success_at=to_utc_iso_z(sub.last_success_at) if sub.last_success_at else None,
                last_error=sub.last_error,
            )

    return PushSubscriptionStatusResponse(
        subscribed=False,
        enabled=False,
        device_label="",
        subscription_count=_subscription_count(db),
        preferences=payload.preferences or get_default_preferences(db),
    )


@router.delete("/subscriptions")
def delete_subscription(
    payload: PushUnsubscribeRequest,
    db: Session = Depends(get_db),
) -> dict[str, object]:
    sub = db.scalar(
        select(PushSubscription).where(PushSubscription.endpoint == payload.endpoint)
    )
    removed = False
    if sub is not None:
        db.delete(sub)
        db.commit()
        removed = True
    return {"removed": removed, "subscription_count": _subscription_count(db)}


@router.post("/test", response_model=PushTestResponse)
async def send_test_push(
    request: Request,
    payload: PushTestRequest | None = None,
) -> PushTestResponse:
    push_service = _get_push_service(request)
    endpoint = payload.endpoint if payload is not None else None
    return await push_service.dispatch_test(endpoint=endpoint)
