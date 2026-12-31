"""Persisted backend HDR gain configuration backed by SystemState (ADR-059 / M2.1)."""

from __future__ import annotations

import json

from sqlalchemy.orm import Session

from app.config import Settings
from app.models import SystemState
from app.schemas import HdrConfigResponse, HdrConfigUpdateRequest

STATE_HDR_CONFIG = "hdr_config"


def default_hdr_config(settings: Settings) -> HdrConfigResponse:
    """Build default HDR configuration from environment Settings."""
    return HdrConfigResponse(
        hdr_specular_expand=round(max(0.0, min(1.5, float(settings.hdr_specular_expand))), 2),
        hdr_headroom_stops=round(max(0.5, min(3.0, float(settings.hdr_headroom_stops))), 2),
        slide_hdr_output_default=bool(settings.slide_hdr_output_default),
    )


def get_hdr_config(db: Session, settings: Settings) -> HdrConfigResponse:
    """Read persisted HDR configuration merged over Settings defaults."""
    base = default_hdr_config(settings)
    row = db.get(SystemState, STATE_HDR_CONFIG)
    if row is None or not row.value_json:
        return base
    try:
        raw = json.loads(row.value_json)
        if not isinstance(raw, dict):
            return base
        return HdrConfigResponse(
            hdr_specular_expand=round(
                max(0.0, min(1.5, float(raw.get("hdr_specular_expand", base.hdr_specular_expand)))),
                2,
            ),
            hdr_headroom_stops=round(
                max(0.5, min(3.0, float(raw.get("hdr_headroom_stops", base.hdr_headroom_stops)))),
                2,
            ),
            slide_hdr_output_default=bool(
                raw.get("slide_hdr_output_default", base.slide_hdr_output_default)
            ),
        )
    except Exception:
        return base


def update_hdr_config(
    db: Session,
    settings: Settings,
    payload: HdrConfigUpdateRequest,
) -> HdrConfigResponse:
    """Persist partial or full HDR configuration updates into SystemState."""
    current = get_hdr_config(db, settings)
    updated = HdrConfigResponse(
        hdr_specular_expand=(
            round(float(payload.hdr_specular_expand), 2)
            if payload.hdr_specular_expand is not None
            else current.hdr_specular_expand
        ),
        hdr_headroom_stops=(
            round(float(payload.hdr_headroom_stops), 2)
            if payload.hdr_headroom_stops is not None
            else current.hdr_headroom_stops
        ),
        slide_hdr_output_default=(
            bool(payload.slide_hdr_output_default)
            if payload.slide_hdr_output_default is not None
            else current.slide_hdr_output_default
        ),
    )
    encoded = updated.model_dump_json()
    row = db.get(SystemState, STATE_HDR_CONFIG)
    if row is None:
        db.add(SystemState(key=STATE_HDR_CONFIG, value_json=encoded))
    else:
        row.value_json = encoded
    db.commit()
    return updated
