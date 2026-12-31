"""Tests for M2.3 AI Friend's Darkroom Letter service and API."""

from __future__ import annotations

import asyncio
import io
import json
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.services import ai_advisor
from app.services.ai_advisor import (
    _build_friend_letter_prompts,
    _build_gemini_payload,
    _sanitize_tone,
    build_roll_color_contact_sheets,
    recommend_roll_stocks,
)
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def _make_frames(n: int, *, contact_relpath: str | None = None) -> list[SimpleNamespace]:
    return [
        SimpleNamespace(
            frame_index=i,
            frame_number=f"{i:02d}A",
            raw_relpath="raw/L1000001.DNG",
            contact_relpath=contact_relpath,
            contact_thumb_relpath=None,
            latent_relpath=None,
            selected_for_print=(i == 1),
            camera_model="LEICA M10",
            lens_model="Summicron-M 1:2/35 ASPH.",
            lens_code_6bit="11879",
            captured_at="2026:12:12 16:30:00",
            aperture="f/2",
            shutter_speed="1/500s",
            iso=200,
        )
        for i in range(1, n + 1)
    ]


def test_contact_sheets_prefer_developed_print_and_chunk_36_frames(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    contact_dir = tmp_path / "contact"
    raw_dir.mkdir(parents=True, exist_ok=True)
    contact_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "L1000001.DNG").write_bytes(build_synthetic_m10_dng(captured_at="2026:12:12 16:30:00"))

    # Distinct solid green contact image to verify contact_relpath beats raw preview
    contact_img = contact_dir / "01A.jpg"
    Image.new("RGB", (600, 400), (20, 200, 40)).save(contact_img, format="JPEG", quality=90)

    for count, expected_sheets in ((1, 1), (10, 2), (36, 4)):
        sheets = build_roll_color_contact_sheets(
            _make_frames(count, contact_relpath="contact/01A.jpg"), tmp_path  # type: ignore[arg-type]
        )
        assert len(sheets) == expected_sheets
        with Image.open(io.BytesIO(sheets[0])) as img:
            assert img.size == (1260, 840)
            # Sample center of tile 0 -> should be strongly green from developed contact print
            r, g, b = img.getpixel((210, 140))
            assert g > r + 80 and g > b + 80


def test_friend_letter_prompt_drops_engineering_dump_and_cards() -> None:
    sys_prompt, usr_prompt = _build_friend_letter_prompts(
        "Kyoto Dusk",
        _make_frames(3),  # type: ignore[arg-type]
        1,
        stock_id="fuji_provia_100f",
        output_medium="direct_view",
        exposure_rating="box",
        process_mode="normal",
    )
    assert "老友" in sys_prompt
    assert "suggested_title" in sys_prompt
    assert "frame_captions" in sys_prompt
    assert "prep.exposure_ev" not in sys_prompt
    assert "house_calibration" not in sys_prompt
    assert '"recommendations"' not in sys_prompt
    assert "Provia 100F" in usr_prompt
    assert "01A" in usr_prompt
    assert "已打星挑出" in usr_prompt

    # Hard guardrail replaces forbidden term if a model slips up
    assert "\u4e3b\u7406\u4eba" not in _sanitize_tone("你好，\u4e3b\u7406\u4eba")

    payload = _build_gemini_payload([b"jpeg"], sys_prompt, usr_prompt, "gemini-4-hydrogen", "medium")
    assert payload["generationConfig"]["responseMimeType"] == "application/json"


def test_patient_primary_retry_on_429_before_fallback(monkeypatch, tmp_path: Path, test_settings: Settings) -> None:
    monkeypatch.setattr(ai_advisor, "_PRIMARY_RETRY_BACKOFF_SCHEDULE", (0.0, 0.0, 0.0))
    calls: list[str] = []

    async def fake_call_gemini(_settings, model, _thinking, _sheets, _sys, _usr):
        calls.append(model)
        if len(calls) < 3:
            req = httpx.Request("POST", "https://example.test")
            resp = httpx.Response(429, json={"error": {"message": "rate limited"}}, request=req)
            raise httpx.HTTPStatusError("429", request=req, response=resp)
        return (
            {
                "letter": {
                    "greeting": "晚上好，这卷刚看完：",
                    "paragraphs": ["从 01A 到 02A 光线都很舒服。", "整卷节奏克制又耐看。"],
                    "closing": "下卷见。—— 老友",
                },
                "suggested_title": "微风与慢街",
                "frame_captions": [
                    {"frame_number": "01A", "caption_zh": "午后斜光落在墙面"},
                    {"frame_number": "02A", "caption_zh": "转角一阵微风"},
                    {"frame_number": "99A", "caption_zh": "不存在的帧号应被忽略"},
                ],
            },
            {"usage_metadata": {}, "raw_response_text": "{}"},
        )

    monkeypatch.setattr(ai_advisor, "_call_gemini", fake_call_gemini)
    cfg = replace(
        test_settings,
        ai_advisor_primary="gemini",
        gemini_api_key="test-key",
        gemini_models=("gemini-strong", "gemini-fallback"),
    )
    res, meta = asyncio.run(
        recommend_roll_stocks(
            cfg,
            "Test Roll",
            _make_frames(2),  # type: ignore[arg-type]
            [b"sheet"],
            stock_id="fuji_provia_100f",
            patience_budget_seconds=60.0,
        )
    )
    assert calls == ["gemini-strong", "gemini-strong", "gemini-strong"]
    assert res.model_used == "gemini-strong"
    assert res.fallback_used is False
    assert res.letter is not None
    assert res.letter.mentioned_frames == ["01A", "02A"]
    assert res.suggested_title == "微风与慢街"
    assert len(res.frame_captions) == 2
    assert len(meta["attempts"]) == 3


def test_ai_recommend_requires_developed_roll_and_saves_captions(
    client: TestClient,
    monkeypatch,
) -> None:
    monkeypatch.setattr(client.app.state.settings, "ai_advisor_primary", "mock")  # type: ignore[attr-defined]
    roll = client.post("/api/v1/rolls", json={"title": "Letter Roll"}).json()
    assert client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend").status_code == 400

    upload_dng_via_api(client, roll["id"], "L1000001.DNG", build_synthetic_m10_dng())
    # Undeveloped roll must return 409 Conflict
    undev_resp = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert undev_resp.status_code == 409

    # Develop roll first, then request friend letter (mock primary enabled above)
    dev_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "fuji_provia_100f", "output_medium": "direct_view"},
    )
    assert dev_resp.status_code == 200

    first = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert first.status_code == 200
    body1 = first.json()
    assert body1["letter"] is not None
    assert body1["suggested_title"]
    assert len(body1["frame_captions"]) == 1
    assert "01A" in body1["letter"]["mentioned_frames"]
    assert "\u4e3b\u7406\u4eba" not in json.dumps(body1, ensure_ascii=False)

    # Cached response & persisted Frame.ai_caption
    second = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert second.status_code == 200
    assert second.json()["generated_at"] == body1["generated_at"]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["frames"][0]["ai_caption"] == body1["frame_captions"][0]["caption_zh"]
    assert detail["ai_recommendation"]["letter"] is not None
