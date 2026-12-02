"""Single-PIN Argon2id verification and 90-day HMAC-SHA256 HttpOnly Session Cookie."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import sys
import time

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, Depends, HTTPException, Request, Response, status

from app.config import Settings

SESSION_COOKIE_NAME = "film_lab_session"
_PASSWORD_HASHER = PasswordHasher()


def hash_pin(pin: str) -> str:
    """Hash a raw PIN using Argon2id."""
    return _PASSWORD_HASHER.hash(pin)


def verify_pin(pin: str, pin_hash: str) -> bool:
    """Verify a raw PIN against an Argon2id hash."""
    if not pin_hash or pin_hash.startswith("replace_with"):
        return False
    try:
        return bool(_PASSWORD_HASHER.verify(pin_hash, pin))
    except (VerifyMismatchError, ValueError):
        return False


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64u_decode(val: str) -> bytes:
    padding = "=" * (-len(val) % 4)
    return base64.urlsafe_b64decode(val + padding)


def create_session_token(secret: str, ttl_days: int) -> str:
    """Create a signed HMAC-SHA256 session token valid for `ttl_days`."""
    exp = int(time.time()) + max(1, ttl_days) * 86400
    payload = _b64u_encode(json.dumps({"exp": exp, "v": 1}, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(secret.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
    return f"{payload}.{_b64u_encode(sig)}"


def verify_session_token(token: str | None, secret: str) -> bool:
    """Validate token signature and expiration."""
    if not token or not secret or secret.startswith("replace_with") or "." not in token:
        return False
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(
            secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256
        ).digest()
        provided_sig = _b64u_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return False
        data = json.loads(_b64u_decode(payload_b64).decode("utf-8"))
        return int(data.get("exp", 0)) > int(time.time())
    except Exception:
        return False


def set_session_cookie(response: Response, settings: Settings) -> None:
    token = create_session_token(settings.session_secret, settings.session_ttl_days)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=settings.session_ttl_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def require_auth(
    request: Request,
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    settings: Settings = Depends(get_settings),
) -> None:
    """Enforce valid 90-day session cookie on protected /api/v1/* endpoints."""
    if not verify_session_token(session_cookie, settings.session_secret):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python -m app.auth <PIN>", file=sys.stderr)
        raise SystemExit(2)
    print(hash_pin(sys.argv[1]))
