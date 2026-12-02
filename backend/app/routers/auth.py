"""Authentication endpoints (single PIN -> 90-day HttpOnly Session Cookie)."""

from __future__ import annotations

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status

from app.auth import (
    SESSION_COOKIE_NAME,
    clear_session_cookie,
    get_settings,
    set_session_cookie,
    verify_pin,
    verify_session_token,
)
from app.config import Settings
from app.schemas import LoginRequest, SessionResponse

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/login", response_model=SessionResponse)
def login(
    payload: LoginRequest,
    response: Response,
    settings: Settings = Depends(get_settings),
) -> SessionResponse:
    if not verify_pin(payload.pin, settings.lab_pin_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid PIN.",
        )
    set_session_cookie(response, settings)
    return SessionResponse(authenticated=True)


@router.post("/logout", response_model=SessionResponse)
def logout(
    response: Response,
    settings: Settings = Depends(get_settings),
) -> SessionResponse:
    clear_session_cookie(response, settings)
    return SessionResponse(authenticated=False)


@router.get("/session", response_model=SessionResponse)
def get_session(
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    settings: Settings = Depends(get_settings),
) -> SessionResponse:
    ok = verify_session_token(session_cookie, settings.session_secret)
    return SessionResponse(authenticated=ok)
