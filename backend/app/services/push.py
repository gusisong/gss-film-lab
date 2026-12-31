"""iOS/Desktop PWA Web Push service (VAPID ES256 + pywebpush) and darkroom message templates."""

from __future__ import annotations

import asyncio
import base64
import concurrent.futures
import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal, Protocol

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import ModalUsageLedger, PushSubscription, SystemState
from app.schemas import (
    STOCK_CATALOG,
    AiRollRecommendation,
    PushEventPreferences,
    PushTestResponse,
)

logger = logging.getLogger("app.push")

STATE_VAPID_KEYPAIR = "vapid_keypair"
STATE_PUSH_DEFAULT_PREFS = "push_default_preferences"
STATE_PUSH_BUDGET_ALERT_PREFIX = "push_budget_alerted_"
STATE_PUSH_QUEUE_HALT_ALERTED = "push_queue_halt_alerted"


@dataclass(frozen=True)
class PushPayload:
    title: str
    body: str
    tag: str
    url: str = "/"


@dataclass(frozen=True)
class PushDeliveryResult:
    ok: bool
    expired: bool = False
    status_code: int = 200
    error: str | None = None


class PushSender(Protocol):
    def send(
        self,
        *,
        endpoint: str,
        p256dh: str,
        auth: str,
        payload: PushPayload,
        vapid_private_pem: str,
        vapid_subject: str,
        proxy_url: str = "",
    ) -> PushDeliveryResult: ...


class WebPushSender:
    """Production RFC 8291 Web Push sender using pywebpush (runs off event loop via to_thread)."""

    def send(
        self,
        *,
        endpoint: str,
        p256dh: str,
        auth: str,
        payload: PushPayload,
        vapid_private_pem: str,
        vapid_subject: str,
        proxy_url: str = "",
    ) -> PushDeliveryResult:
        try:
            from py_vapid import Vapid  # type: ignore[import-untyped]
            from pywebpush import WebPushException, webpush  # type: ignore[import-untyped]
        except ImportError as exc:
            return PushDeliveryResult(ok=False, status_code=500, error=f"pywebpush missing: {exc}")

        try:
            vapid_key = (
                Vapid.from_pem(vapid_private_pem.encode("ascii"))
                if "BEGIN" in vapid_private_pem
                else Vapid.from_string(vapid_private_pem)
            )
        except Exception as exc:
            return PushDeliveryResult(ok=False, status_code=500, error=f"Invalid VAPID key: {exc}")

        sub_info = {
            "endpoint": endpoint,
            "keys": {"p256dh": p256dh, "auth": auth},
        }
        data = json.dumps(
            {
                "title": payload.title,
                "body": payload.body,
                "tag": payload.tag,
                "url": payload.url,
            },
            ensure_ascii=False,
        )
        kwargs: dict[str, object] = {
            "subscription_info": sub_info,
            "data": data,
            "vapid_private_key": vapid_key,
            "vapid_claims": {"sub": vapid_subject},
            "ttl": 86400,
            "timeout": 15,
        }
        requests_session = None
        if proxy_url:
            import requests  # type: ignore[import-untyped]

            requests_session = requests.Session()
            requests_session.proxies.update({"https": proxy_url, "http": proxy_url})
            kwargs["requests_session"] = requests_session

        try:
            resp = webpush(**kwargs)
            status_code = int(getattr(resp, "status_code", 201) or 201)
            return PushDeliveryResult(ok=200 <= status_code < 300, status_code=status_code)
        except WebPushException as exc:
            resp = getattr(exc, "response", None)
            status_code = int(getattr(resp, "status_code", 0) or 0)
            if status_code in (404, 410):
                return PushDeliveryResult(
                    ok=False,
                    expired=True,
                    status_code=status_code,
                    error=f"HTTP {status_code} subscription expired",
                )
            return PushDeliveryResult(
                ok=False,
                expired=False,
                status_code=status_code or 502,
                error=str(exc)[:300],
            )
        except Exception as exc:
            return PushDeliveryResult(ok=False, status_code=502, error=str(exc)[:300])
        finally:
            if requests_session is not None:
                requests_session.close()


class MockPushSender:
    """In-memory push sender for deterministic unit tests (zero network traffic)."""

    def __init__(self, *, expired_endpoints: set[str] | None = None) -> None:
        self.sent: list[tuple[str, PushPayload]] = []
        self.expired_endpoints: set[str] = set(expired_endpoints or ())
        self.failing_endpoints: dict[str, str] = {}

    def send(
        self,
        *,
        endpoint: str,
        p256dh: str,
        auth: str,
        payload: PushPayload,
        vapid_private_pem: str,
        vapid_subject: str,
        proxy_url: str = "",
    ) -> PushDeliveryResult:
        del p256dh, auth, vapid_private_pem, vapid_subject, proxy_url
        if endpoint in self.expired_endpoints:
            return PushDeliveryResult(
                ok=False,
                expired=True,
                status_code=410,
                error="HTTP 410 Gone",
            )
        if endpoint in self.failing_endpoints:
            return PushDeliveryResult(
                ok=False,
                expired=False,
                status_code=502,
                error=self.failing_endpoints[endpoint],
            )
        self.sent.append((endpoint, payload))
        return PushDeliveryResult(ok=True, status_code=201)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(raw: str) -> bytes:
    padding = "=" * ((4 - len(raw) % 4) % 4)
    return base64.urlsafe_b64decode(raw + padding)


def _normalize_vapid_private_pem(raw_private: str) -> str:
    text = raw_private.strip()
    if "BEGIN" in text and "PRIVATE KEY" in text:
        return text.replace("\\n", "\n")
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    raw_bytes = _b64url_decode(text)
    if len(raw_bytes) == 32:
        priv_val = int.from_bytes(raw_bytes, "big")
        priv_key = ec.derive_private_key(priv_val, ec.SECP256R1())
    else:
        priv_key = serialization.load_der_private_key(raw_bytes, password=None)  # type: ignore[assignment]
    pem_bytes = priv_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    return pem_bytes.decode("ascii")


def generate_vapid_keypair() -> tuple[str, str]:
    """Generate a standard P-256 VAPID keypair returning (public_b64url, private_pem)."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    private_key = ec.generate_private_key(ec.SECP256R1())
    public_bytes = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("ascii")
    return _b64url_encode(public_bytes), private_pem


def ensure_vapid_keypair(db: Session, settings: Settings) -> tuple[str, str]:
    """Load VAPID keypair from env or SQLite system_state; auto-generate & persist if absent."""
    if settings.vapid_public_key and settings.vapid_private_key:
        return settings.vapid_public_key.strip(), _normalize_vapid_private_pem(
            settings.vapid_private_key
        )

    row = db.get(SystemState, STATE_VAPID_KEYPAIR)
    if row is not None:
        try:
            data = json.loads(row.value_json)
            pub = str(data.get("public_key") or "").strip()
            priv = str(data.get("private_pem") or "").strip()
            if pub and priv:
                return pub, priv
        except Exception:
            logger.warning("Stored VAPID keypair unreadable; regenerating.")

    pub, priv = generate_vapid_keypair()
    encoded = json.dumps({"public_key": pub, "private_pem": priv})
    if row is None:
        db.add(SystemState(key=STATE_VAPID_KEYPAIR, value_json=encoded))
    else:
        row.value_json = encoded
    db.commit()
    logger.info("Generated and persisted new P-256 VAPID keypair in system_state.")
    return pub, priv


def parse_preferences(raw_json: str | None) -> PushEventPreferences:
    if not raw_json:
        return PushEventPreferences()
    try:
        return PushEventPreferences.model_validate_json(raw_json)
    except Exception:
        return PushEventPreferences()


def get_default_preferences(db: Session) -> PushEventPreferences:
    row = db.get(SystemState, STATE_PUSH_DEFAULT_PREFS)
    if row is None:
        return PushEventPreferences()
    return parse_preferences(row.value_json)


def save_default_preferences(db: Session, prefs: PushEventPreferences) -> None:
    row = db.get(SystemState, STATE_PUSH_DEFAULT_PREFS)
    encoded = prefs.model_dump_json()
    if row is None:
        db.add(SystemState(key=STATE_PUSH_DEFAULT_PREFS, value_json=encoded))
    else:
        row.value_json = encoded
    db.commit()


def _format_stock_short(stock_id: str) -> str:
    meta = STOCK_CATALOG.get(stock_id)
    return meta.short_name if meta else stock_id


def _format_dial(exposure_rating: str, process_mode: str) -> str:
    parts: list[str] = []
    if exposure_rating == "over_2_3":
        parts.append("+⅔ EI")
    elif exposure_rating == "over_1":
        parts.append("+1 EI")
    if process_mode == "push_1":
        parts.append("Push +1")
    elif process_mode == "push_2":
        parts.append("Push +2")
    return " · ".join(parts)


def _format_stock_recipe(stock_id: str, exposure_rating: str, process_mode: str) -> str:
    stock = _format_stock_short(stock_id)
    dial = _format_dial(exposure_rating, process_mode)
    return f"{stock} ({dial})" if dial else stock


def build_roll_develop_payload(
    *,
    kind: str,
    roll_id: str,
    roll_title: str,
    stock_id: str,
    exposure_rating: str,
    process_mode: str,
    ok_count: int,
    fail_count: int,
    total_count: int,
) -> PushPayload:
    if kind == "reroll":
        title = "Re-Roll Incomplete" if fail_count > 0 else "Re-Roll Complete"
    else:
        title = "Develop Incomplete" if fail_count > 0 else "Roll Developed"
    if fail_count > 0:
        detail = f"{_format_stock_short(stock_id)} · {ok_count}/{total_count} ready, {fail_count} failed"
    else:
        recipe = _format_stock_recipe(stock_id, exposure_rating, process_mode)
        detail = f"{recipe} · {ok_count}/{total_count} frames"
    return PushPayload(
        title=title,
        body=f"{roll_title}\n{detail}",
        tag=f"dev-{roll_id}",
        url=f"/?roll={roll_id}&tab=contact",
    )


def build_roll_print_payload(
    *,
    roll_id: str,
    roll_title: str,
    ok_count: int,
    fail_count: int,
    total_count: int,
) -> PushPayload:
    title = "24MP Prints Incomplete" if fail_count > 0 else "24MP Prints Ready"
    if fail_count > 0:
        detail = f"{ok_count}/{total_count} ready, {fail_count} failed"
    else:
        detail = f"{ok_count}/{total_count} prints · Synced to Immich"
    return PushPayload(
        title=title,
        body=f"{roll_title}\n{detail}",
        tag=f"print-{roll_id}",
        url=f"/?roll={roll_id}",
    )


def build_frame_print_payload(
    *,
    roll_id: str,
    roll_title: str,
    frame_number: str,
    stock_id: str,
    succeeded: bool,
    frame_id: str | None = None,
) -> PushPayload:
    num = frame_number or "--"
    if succeeded:
        target_url = (
            f"/?roll={roll_id}&frame={frame_id}&inspect=24m"
            if frame_id
            else f"/?roll={roll_id}"
        )
        return PushPayload(
            title=f"24MP Ready · #{num}",
            body=f"{roll_title}\n{_format_stock_short(stock_id)} · Synced to Immich",
            tag=f"frame-print-{roll_id}-{num}",
            url=target_url,
        )
    return PushPayload(
        title=f"24MP Failed · #{num}",
        body=f"{roll_title}\n{_format_stock_short(stock_id)} · Open loupe to retry",
        tag=f"frame-print-{roll_id}-{num}",
        url=f"/?roll={roll_id}&tab=contact",
    )


def build_ai_note_payload(
    *,
    roll_id: str,
    roll_title: str,
    recommendation: AiRollRecommendation | None = None,
    error: str | None = None,
) -> PushPayload:
    if error or recommendation is None:
        return PushPayload(
            title="老友来信未寄达",
            body=f"{roll_title}\nAI 回信失败 · 点击重试",
            tag=f"note-{roll_id}",
            url=f"/?roll={roll_id}&drawer=note",
        )
    if recommendation.letter is not None:
        lines = [roll_title]
        snippet = recommendation.letter.paragraphs[0] if recommendation.letter.paragraphs else ""
        if snippet:
            lines.append(snippet[:48] + ("…" if len(snippet) > 48 else ""))
        elif recommendation.suggested_title:
            lines.append(f"建议卷名：《{recommendation.suggested_title}》")
        return PushPayload(
            title="老友来信已到",
            body="\n".join(lines),
            tag=f"note-{roll_id}",
            url=f"/?roll={roll_id}&drawer=note",
        )
    primary = next(
        (r for r in recommendation.recommendations if r.tier == "primary"),
        recommendation.recommendations[0] if recommendation.recommendations else None,
    )
    lines = [roll_title]
    if primary is not None:
        lines.append(
            f"★ {_format_stock_recipe(primary.stock_id, primary.exposure_rating, primary.process_mode)}"
        )
        alts = [r for r in recommendation.recommendations if r is not primary][:2]
        if alts:
            lines.append(f"Alt: {' · '.join(_format_stock_short(a.stock_id) for a in alts)}")
    else:
        lines.append("暗房手记已就绪")
    return PushPayload(
        title="Printer's Note Ready",
        body="\n".join(lines),
        tag=f"note-{roll_id}",
        url=f"/?roll={roll_id}&drawer=note",
    )


def build_test_strip_payload(
    *,
    roll_id: str,
    roll_title: str,
    frame_id: str,
    frame_number: str,
    variant_count: int,
    stock_ids: list[str] | None = None,
    error: str | None = None,
) -> PushPayload:
    num = frame_number or "--"
    if error:
        return PushPayload(
            title=f"Test Strip #{num} Failed",
            body=f"{roll_title}\nRender failed · Tap to retry",
            tag=f"strip-{frame_id}",
            url=f"/?roll={roll_id}&drawer=test-strip&frame={frame_id}",
        )
    if stock_ids:
        detail = " · ".join(_format_stock_short(s) for s in stock_ids[:3])
    else:
        detail = f"{variant_count} stocks rendered · Ready to compare"
    return PushPayload(
        title=f"Test Strip #{num} Ready",
        body=f"{roll_title}\n{detail}",
        tag=f"strip-{frame_id}",
        url=f"/?roll={roll_id}&drawer=test-strip&frame={frame_id}",
    )


def build_budget_alert_payload(
    *,
    level: Literal["warn_80", "halt_90"],
    used_usd: float,
    budget_usd: float,
    billing_month: str,
) -> PushPayload:
    if level == "halt_90":
        return PushPayload(
            title="Modal Budget Locked",
            body=f"Used ${used_usd:.2f} of ${budget_usd:.2f} (90% limit)\nRender queue paused · Open ledger",
            tag=f"alert-budget-{billing_month}-90",
            url="/?drawer=status",
        )
    return PushPayload(
        title="Modal Budget at 80%",
        body=f"Used ${used_usd:.2f} of ${budget_usd:.2f} this month\nApproaching monthly limit",
        tag=f"alert-budget-{billing_month}-80",
        url="/?drawer=status",
    )


def build_queue_halt_payload(*, status_code: int | None, reason: str) -> PushPayload:
    del reason
    code_label = f"HTTP {status_code}" if status_code else "Auth"
    return PushPayload(
        title="Render Queue Halted",
        body=f"{code_label} · Quota or auth error\nOpen ledger to resume",
        tag="alert-queue-halt",
        url="/?drawer=status",
    )


def build_test_payload() -> PushPayload:
    return PushPayload(
        title="Push Channel Ready",
        body="Lock-screen notifications active\nTap to open status ledger",
        tag="filmlab-test",
        url="/?drawer=status",
    )


class PushService:
    """Thread-safe async Web Push dispatcher with event preferences and alert deduplication."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        sender: PushSender | None = None,
    ) -> None:
        self.settings = settings
        self.session_factory = session_factory
        self.sender: PushSender = sender or WebPushSender()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._futures: set[concurrent.futures.Future[object]] = set()

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def _track_coro(self, coro: object) -> None:
        loop = self._loop
        if loop is None:
            try:
                loop = asyncio.get_running_loop()
                self._loop = loop
            except RuntimeError:
                logger.warning("PushService has no bound event loop; dropping push task.")
                return
        fut = asyncio.run_coroutine_threadsafe(coro, loop)  # type: ignore[arg-type]
        self._futures.add(fut)
        fut.add_done_callback(self._futures.discard)

    def schedule_event(self, event_keys: set[str], payload: PushPayload) -> None:
        if not self.settings.push_enabled or not event_keys:
            return
        self._track_coro(self.dispatch_event(event_keys, payload))

    async def wait_idle(self) -> None:
        while True:
            pending = [asyncio.wrap_future(f) for f in list(self._futures) if not f.done()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)

    def wait_idle_sync(self, timeout: float = 15.0) -> None:
        while True:
            pending = [f for f in list(self._futures) if not f.done()]
            if not pending:
                break
            concurrent.futures.wait(pending, timeout=timeout)

    def _should_deliver(self, prefs: PushEventPreferences, event_keys: set[str]) -> bool:
        pref_dict = prefs.model_dump()
        return any(bool(pref_dict.get(key, False)) for key in event_keys)

    async def dispatch_event(
        self,
        event_keys: set[str],
        payload: PushPayload,
        *,
        target_endpoint: str | None = None,
        ignore_preferences: bool = False,
    ) -> PushTestResponse:
        if not self.settings.push_enabled:
            return PushTestResponse(attempted=0, delivered=0, expired_removed=0, errors=[])

        with self.session_factory() as db:
            _pub, vapid_private_pem = ensure_vapid_keypair(db, self.settings)
            stmt = select(PushSubscription).where(PushSubscription.enabled.is_(True))
            if target_endpoint:
                stmt = select(PushSubscription).where(PushSubscription.endpoint == target_endpoint)
            subs = db.scalars(stmt).all()
            targets: list[tuple[str, str, str, str]] = []
            for sub in subs:
                if ignore_preferences or self._should_deliver(
                    parse_preferences(sub.preferences_json), event_keys
                ):
                    targets.append((sub.id, sub.endpoint, sub.p256dh, sub.auth))

        if not targets:
            return PushTestResponse(attempted=0, delivered=0, expired_removed=0, errors=[])

        delivered = 0
        expired_removed = 0
        errors: list[str] = []

        for sub_id, endpoint, p256dh, auth in targets:
            result = await asyncio.to_thread(
                self.sender.send,
                endpoint=endpoint,
                p256dh=p256dh,
                auth=auth,
                payload=payload,
                vapid_private_pem=vapid_private_pem,
                vapid_subject=self.settings.vapid_subject,
                proxy_url=self.settings.push_http_proxy,
            )
            with self.session_factory() as db:
                row = db.get(PushSubscription, sub_id)
                if result.expired:
                    if row is not None:
                        db.delete(row)
                        db.commit()
                    expired_removed += 1
                    logger.info("Removed expired push subscription id=%s", sub_id)
                elif result.ok:
                    if row is not None:
                        row.last_success_at = datetime.now(UTC)
                        row.last_error = None
                        db.commit()
                    delivered += 1
                else:
                    msg = result.error or f"HTTP {result.status_code}"
                    errors.append(msg)
                    if row is not None:
                        row.last_error = msg
                        db.commit()
                    logger.warning("Push delivery failed id=%s err=%s", sub_id, msg)

        return PushTestResponse(
            attempted=len(targets),
            delivered=delivered,
            expired_removed=expired_removed,
            errors=errors,
        )

    async def dispatch_test(self, endpoint: str | None = None) -> PushTestResponse:
        return await self.dispatch_event(
            {"system_alert"},
            build_test_payload(),
            target_endpoint=endpoint,
            ignore_preferences=True,
        )

    def maybe_notify_budget_alerts(self, db: Session) -> None:
        """Check monthly calibrated spend and emit deduplicated 80% / 90% alerts."""
        if not self.settings.push_enabled:
            return
        month = datetime.now(UTC).strftime("%Y-%m")
        estimated = float(
            db.scalar(
                select(func.coalesce(func.sum(ModalUsageLedger.estimated_cost_usd), 0.0)).where(
                    ModalUsageLedger.billing_month == month
                )
            )
            or 0.0
        )
        cal_row = db.get(SystemState, f"ledger_calibration_{month}")
        offset = 0.0
        if cal_row is not None:
            try:
                offset = float(json.loads(cal_row.value_json).get("offset_usd", 0.0))
            except Exception:
                offset = 0.0
        calibrated = max(0.0, estimated + offset)
        budget = max(0.01, self.settings.modal_monthly_budget_usd)

        alert_key = f"{STATE_PUSH_BUDGET_ALERT_PREFIX}{month}"
        state_row = db.get(SystemState, alert_key)
        alerted: dict[str, bool] = {}
        if state_row is not None:
            try:
                parsed = json.loads(state_row.value_json)
                if isinstance(parsed, dict):
                    alerted = {k: bool(v) for k, v in parsed.items()}
            except Exception:
                alerted = {}

        level: Literal["warn_80", "halt_90"] | None = None
        if calibrated >= budget * self.settings.modal_halt_ratio and not alerted.get("halt_90"):
            alerted["halt_90"] = True
            alerted["warn_80"] = True
            level = "halt_90"
        elif calibrated >= budget * self.settings.modal_warn_ratio and not alerted.get("warn_80"):
            alerted["warn_80"] = True
            level = "warn_80"

        if level is None:
            return

        encoded = json.dumps(alerted)
        if state_row is None:
            db.add(SystemState(key=alert_key, value_json=encoded))
        else:
            state_row.value_json = encoded
        db.commit()
        self.schedule_event(
            {"system_alert"},
            build_budget_alert_payload(
                level=level,
                used_usd=calibrated,
                budget_usd=budget,
                billing_month=month,
            ),
        )

    def maybe_notify_queue_halt(self, db: Session, status_code: int | None, reason: str) -> None:
        """Emit deduplicated queue-halt alert until unlocked via circuit breaker."""
        if not self.settings.push_enabled:
            return
        row = db.get(SystemState, STATE_PUSH_QUEUE_HALT_ALERTED)
        if row is not None:
            return
        db.add(
            SystemState(
                key=STATE_PUSH_QUEUE_HALT_ALERTED,
                value_json=json.dumps({"halted": True, "at": datetime.now(UTC).isoformat()}),
            )
        )
        db.commit()
        self.schedule_event(
            {"system_alert"},
            build_queue_halt_payload(status_code=status_code, reason=reason),
        )
