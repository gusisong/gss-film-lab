"""Tests for Stage 2E AI Darkroom Printer's Note advisor service and API."""

from __future__ import annotations

import asyncio
import io
import json
import struct
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.services import ai_advisor
from app.services.ai_advisor import (
    _build_gemini_payload,
    _build_system_and_user_prompts,
    build_calibration_prompt_summary,
    build_roll_color_contact_sheets,
    build_roll_exif_summary,
    collect_roll_scene_telemetry,
    recommend_roll_stocks,
)
from app.services.dng_validator import extract_color_preview_image
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_color_contact_sheets_chunking_up_to_36_frames(tmp_path: Path) -> None:
    dng_bytes = build_synthetic_m10_dng(captured_at="2026:12:12 16:30:00")
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    dng_file = raw_dir / "L1000001.DNG"
    dng_file.write_bytes(dng_bytes)

    def make_frames(n: int) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(
                frame_index=i,
                frame_number=f"{i:02d}A",
                raw_relpath="raw/L1000001.DNG",
                latent_relpath=None,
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

    for count, expected_sheets in ((1, 1), (10, 2), (36, 4)):
        sheets = build_roll_color_contact_sheets(make_frames(count), tmp_path)  # type: ignore[arg-type]
        assert len(sheets) == expected_sheets
        for sheet_bytes in sheets:
            with Image.open(io.BytesIO(sheet_bytes)) as img:
                assert img.size == (1260, 840)
                assert img.mode == "RGB"

    summary = build_roll_exif_summary("Kyoto Dusk", make_frames(3))  # type: ignore[arg-type]
    assert "Total Frames: 3" in summary
    assert "Golden Hour" in summary
    assert "Per-Day Shooting Timeline:" in summary
    assert "2026-12-12: 3 frames (01A @ 16:30 -> 03A @ 16:30)" in summary

    assert "ISO Telemetry:" in summary
    assert "Shutter Telemetry:" in summary

    sys_prompt, usr_prompt = _build_system_and_user_prompts(
        "Kyoto Dusk", make_frames(3), 1  # type: ignore[arg-type]
    )
    assert "exposure_assessment" in sys_prompt
    assert "frame_notes" not in sys_prompt
    assert "master_journal" in sys_prompt
    # Blind catalog: no preset trait hints and zero anti-classic bias
    assert "Luminous natural skin tones" not in usr_prompt
    assert "beyond obvious defaults" not in sys_prompt
    assert "破圈" not in sys_prompt
    assert "zero bias for or against any classic or niche stock" in sys_prompt
    assert "Kodak Portra Endura" in sys_prompt
    assert "fujifilm_crystal_archive_typeii" in sys_prompt
    assert "fuji_pro_400h (+0.15 EV)" in sys_prompt
    assert "kodak_vision3_500t (+0.25 EV)" in sys_prompt
    assert "kodak_vision3_200t (+0.25 EV)" in sys_prompt
    assert "harman_phoenix_200" in sys_prompt
    assert "prep.exposure_ev" in sys_prompt
    assert "+0.15 EV" in sys_prompt
    assert "0.19.0-800t-5219-crisp-halation" in sys_prompt
    assert "Tungsten WB (2850K):" in sys_prompt
    assert "avoid rolls with multiple dusk/daylight frames" in sys_prompt
    assert "+0.20 EV E-6" in sys_prompt
    assert "AE matrix (+0.45 EV neg, -0.05 EV E-6, zero offsets)" in sys_prompt
    assert "over_2_3 (+0.00 EV), over_1 (+0.00 EV)" in sys_prompt
    assert "Measured Luminance Telemetry" in sys_prompt
    assert "340-390 characters" in sys_prompt
    assert "145-170字" in sys_prompt
    assert len(sys_prompt) < 4000
    assert "fuji_velvia_100" in sys_prompt
    assert "cinestill_50d" in sys_prompt
    assert "VALID 39-STOCK IDs" in usr_prompt
    assert "fuji_velvia_100 | Fujifilm Velvia 100 | E-6 Slide" in usr_prompt
    assert "kodak_kodachrome_64 | Kodak Kodachrome 64 | K-14 Slide" in usr_prompt
    assert "fuji_reala_ace | Fujifilm Reala Ace 100 | C-41 Color Negative" in usr_prompt
    assert "kodak_portra_400nc | Kodak Portra 400NC | C-41 Color Negative" in usr_prompt
    assert "cinestill_50d | CineStill 50D | ECN-2 / Cine Color Negative" in usr_prompt
    assert "kodak_aerocolor_iv_2460 | Kodak Aerocolor 100 | C-41 Color Negative" in usr_prompt


def test_build_calibration_prompt_summary_reads_custom_json_and_falls_back(tmp_path: Path) -> None:
    custom_cal = tmp_path / "custom_cal.json"
    custom_cal.write_text(
        json.dumps(
            {
                "version": "9.9.9-test-cal",
                "camera_baseline": "Leica M11",
                "negative_defaults": {
                    "prep_exposure_ev": 0.5,
                    "scanner": {"chroma_noise_reduction": 42.0},
                },
                "positive_defaults": {
                    "prep_exposure_ev": 0.3,
                    "scanner": {"chroma_noise_reduction": 30.0},
                },
                "stock_prep_exposure_offsets_ev": {"fuji_c200": 0.2},
                "stock_default_papers": {
                    "kodak_portra_400": "kodak_portra_endura",
                    "fuji_c200": "fujifilm_crystal_archive_typeii",
                },
                "stock_film_render_overrides": {
                    "cinestill_800t": {"halation": {"halation_amount": 1.0}},
                },
                "exposure_rating_print_lift_ev": {"over_2_3": 0.15, "over_1": 0.25},
                "process_mode_presets": {"push_1": {"rms_scale": 1.25}, "push_2": {"rms_scale": 1.5}},
                "stock_rms_granularity": {"kodak_portra_400": [9.8, 9.8, 9.8]},
            }
        ),
        encoding="utf-8",
    )
    summary = build_calibration_prompt_summary(custom_cal)
    assert "9.9.9-test-cal" in summary
    assert "Leica M11" in summary
    assert "fuji_c200 (+0.20 EV)" in summary
    assert "fujifilm_crystal_archive_typeii" in summary
    assert "cinestill_800t (1)" in summary

    # Missing file falls back cleanly (either default /app or repo or static fallback)
    missing_summary = build_calibration_prompt_summary(tmp_path / "missing.json")
    assert "House Lab Calibration" in missing_summary


def test_gemini_thinking_config_version_aware() -> None:
    for model in (
        "gemini-4-hydrogen",
        "gemini-4-helium",
        "gemini-3.8-flash",
        "gemini-3-flash-preview",
    ):
        p = _build_gemini_payload([b"jpeg"], "sys", "usr", model, "medium")
        tc = p["generationConfig"]["thinkingConfig"]
        assert tc == {"thinkingLevel": "medium", "includeThoughts": False}
        assert "thinkingBudget" not in tc

    p25_med = _build_gemini_payload([b"jpeg"], "sys", "usr", "gemini-2.5-flash", "medium")
    assert p25_med["generationConfig"]["thinkingConfig"] == {
        "thinkingBudget": 4096,
        "includeThoughts": False,
    }

    p25_low = _build_gemini_payload([b"jpeg"], "sys", "usr", "gemini-2.5-flash", "low")
    assert p25_low["generationConfig"]["thinkingConfig"] == {
        "thinkingBudget": 1024,
        "includeThoughts": False,
    }


def test_settings_defaults_helium_hydrogen_flash_no_deepseek(monkeypatch) -> None:
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_THINKING_LEVEL", raising=False)
    monkeypatch.delenv("AI_ADVISOR_PRIMARY", raising=False)
    monkeypatch.delenv("AI_ADVISOR_TIMEOUT_SECONDS", raising=False)
    s = Settings.from_env()
    assert s.gemini_models == (
        "gemini-4-hydrogen",
        "gemini-4-helium",
        "gemini-3.8-flash",
        "gemini-3-flash-preview",
    )
    assert s.gemini_thinking_level == "medium"
    assert s.ai_advisor_timeout_seconds == 55
    assert s.ai_advisor_primary == "gemini"
    assert not hasattr(s, "deepseek_api_key")

    monkeypatch.setenv("AI_ADVISOR_PRIMARY", "deepseek")
    assert Settings.from_env().ai_advisor_primary == "gemini"


def test_ai_advisor_gemini_chain_failover_retry_and_e6_sanitization(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(ai_advisor, "_TRANSIENT_RETRY_BACKOFF_SECONDS", 0.0)
    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        ai_advisor_primary="gemini",
        gemini_api_key="test-gemini-key",
        gemini_models=(
            "gemini-4-hydrogen",
            "gemini-4-helium",
            "gemini-3.8-flash",
            "gemini-3-flash-preview",
        ),
        gemini_thinking_level="medium",
    )

    calls: list[str] = []
    bodies: list[dict[str, object]] = []
    orig_async_client = httpx.AsyncClient

    valid_json = json.dumps(
        {
            "master_journal": {
                "itinerary_and_light": "跨日行程光影记录。",
                "exposure_assessment": "整卷以 ISO 100 与 1/500s 为主，高光保留充足。",
                "visual_notes": "镜头与画面观察。",
                "selection_logic": "选用 **Fujifilm Provia 100F** 等三卷。",
            },
            "recommendations": [
                {
                    "tier": "primary",
                    "stock_id": "fuji_provia_100f",
                    "exposure_rating": "over_1",
                    "process_mode": "push_2",
                    "note_en": "Crisp noon contrast fits **Fujifilm Provia 100F** cleanly.",
                    "note_zh": "正午反差明快，**Fujifilm Provia 100F** 表现极佳。",
                },
                {
                    "tier": "character",
                    "stock_id": "kodak_aerocolor_iv_2460",
                    "exposure_rating": "box",
                    "process_mode": "normal",
                    "note_en": "Fresh palette with Kodak Aerocolor 100 across streets.",
                    "note_zh": "街景尝试 Kodak Aerocolor 100 会有惊喜。",
                },
                {
                    "tier": "alternate",
                    "stock_id": "ilford_hp5_plus",
                    "exposure_rating": "over_2_3",
                    "process_mode": "push_1",
                    "note_en": "Graphic shadows suit **Ilford HP5 Plus** pushed one stop.",
                    "note_zh": "光影几何感强，可用 **Ilford HP5 Plus** 迫冲一档。",
                },
            ],
        }
    )

    class _MockClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            def _handler(request: httpx.Request) -> httpx.Response:
                url = str(request.url)
                calls.append(url)
                bodies.append(json.loads(request.content.decode("utf-8")))
                if "gemini-4-hydrogen" in url:
                    return httpx.Response(
                        503,
                        json={"error": {"message": "This model is currently experiencing high demand."}},
                    )
                if "gemini-4-helium" in url:
                    raise httpx.RemoteProtocolError("server disconnected", request=request)
                if "gemini-3.8-flash" in url:
                    raise httpx.ReadTimeout("timeout", request=request)
                return httpx.Response(
                    200,
                    json={
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {"thought": True, "text": "internal thought {broken json"},
                                        {"text": valid_json},
                                    ]
                                }
                            }
                        ],
                        "usageMetadata": {"totalTokenCount": 900},
                    },
                )

            kwargs["transport"] = httpx.MockTransport(_handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _MockClient)

    fake_frame = SimpleNamespace(
        frame_index=1,
        frame_number="01A",
        raw_relpath=None,
        latent_relpath=None,
        camera_model="LEICA M10",
        lens_model="35mm",
        lens_code_6bit="11879",
        captured_at="2026:12:12 12:00:00",
        aperture="f/4",
        shutter_speed="1/500s",
        iso=100,
    )

    rec, meta = asyncio.run(
        recommend_roll_stocks(
            settings,
            "Test Failover",
            [fake_frame],  # type: ignore[list-item]
            [b"fake-sheet-jpeg"],
        )
    )

    # hydrogen: 503 fails over immediately (0 retries)
    # helium: fast RemoteProtocolError retries once (2 tries)
    # 3.8-flash: ReadTimeout fails over immediately (0 retries)
    # 3-flash-preview: succeeds and filters thought part
    assert len(calls) == 5
    assert "gemini-4-hydrogen" in calls[0]
    assert "gemini-4-helium" in calls[1]
    assert "gemini-4-helium" in calls[2]
    assert "gemini-3.8-flash" in calls[3]
    assert "gemini-3-flash-preview" in calls[4]
    for body in bodies:
        gen_cfg = body["generationConfig"]
        assert isinstance(gen_cfg, dict)
        assert gen_cfg["thinkingConfig"] == {"thinkingLevel": "medium", "includeThoughts": False}
    assert rec.provider_used == "gemini"
    assert rec.model_used == "gemini-3-flash-preview"
    assert rec.fallback_used is True
    assert len(meta["attempts"]) == 5
    assert rec.master_journal is not None
    assert "ISO 100" in rec.master_journal.exposure_assessment
    assert rec.master_journal.frame_notes == []

    # E-6 slide film must be sanitized to box / normal
    provia = rec.recommendations[0]
    assert provia.stock_id == "fuji_provia_100f"
    assert provia.exposure_rating == "box"
    assert provia.process_mode == "normal"
    # Auto-wrapped highlight when model omitted **...**
    assert "**Kodak Aerocolor 100**" in rec.recommendations[1].note_en


def test_ai_recommend_endpoint_caches_and_refreshes(
    client: TestClient, monkeypatch
) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Printer Note Roll"}).json()

    empty_resp = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert empty_resp.status_code == 400

    upload_dng_via_api(
        client,
        roll["id"],
        "L1009001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:12 17:10:00"),
    )

    monkeypatch.setattr(client.app.state.settings, "ai_advisor_primary", "mock")

    first = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert first.status_code == 200
    body1 = first.json()
    assert body1["provider_used"] == "mock"
    assert body1["frame_count"] == 1
    assert body1["sheet_count"] == 1
    assert len(body1["recommendations"]) == 3

    # Cached response returns identical timestamp without re-running
    second = client.post(f"/api/v1/rolls/{roll['id']}/ai-recommend")
    assert second.status_code == 200
    assert second.json()["generated_at"] == body1["generated_at"]

    # RollDetail includes persisted ai_recommendation
    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["ai_recommendation"]["recommendations"][0]["stock_id"] == body1["recommendations"][0]["stock_id"]

    # Force refresh regenerates
    refreshed = client.post(
        f"/api/v1/rolls/{roll['id']}/ai-recommend", json={"force_refresh": True}
    )
    assert refreshed.status_code == 200
    assert refreshed.json()["generated_at"] != body1["generated_at"]


def test_extract_color_preview_from_subifd_strip_offsets(tmp_path: Path) -> None:
    """Verify Leica M10-style SubIFD JPEG previews via StripOffsets/StripByteCounts."""
    preview_img = Image.new("RGB", (1440, 960), color=(210, 130, 80))
    buf = io.BytesIO()
    preview_img.save(buf, format="JPEG", quality=80)
    jpeg_bytes = buf.getvalue()

    def entry(tag: int, typ: int, count: int, val: int | bytes) -> bytes:
        if isinstance(val, bytes):
            return struct.pack("<HHI4s", tag, typ, count, val.ljust(4, b"\x00")[:4])
        return struct.pack("<HHII", tag, typ, count, val)

    # IFD0 at 8 (6 entries -> 2 + 72 + 4 = 78 -> ends at 86)
    # SubIFD at 96 (6 entries -> 78 -> ends at 174)
    subifd_off = 96
    jpeg_off = 200
    ifd0_entries = sorted(
        [
            entry(0x0100, 4, 1, 5984),
            entry(0x0101, 4, 1, 3992),
            entry(0x0103, 3, 1, 7),
            entry(0x0106, 3, 1, 32803),
            entry(0x014A, 4, 1, subifd_off),
            entry(0xC612, 1, 4, bytes([1, 4, 0, 0])),
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    ifd0_blob = (struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)).ljust(
        subifd_off - 8, b"\x00"
    )

    sub_entries = sorted(
        [
            entry(0x0100, 4, 1, 1440),
            entry(0x0101, 4, 1, 960),
            entry(0x0103, 3, 1, 7),
            entry(0x0106, 3, 1, 6),
            entry(0x0111, 4, 1, jpeg_off),
            entry(0x0117, 4, 1, len(jpeg_bytes)),
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    sub_blob = (struct.pack("<H", len(sub_entries)) + b"".join(sub_entries) + struct.pack("<I", 0)).ljust(
        jpeg_off - subifd_off, b"\x00"
    )

    dng_path = tmp_path / "M10_SUBIFD.DNG"
    dng_path.write_bytes(b"II\x2a\x00" + struct.pack("<I", 8) + ifd0_blob + sub_blob + jpeg_bytes)

    extracted = extract_color_preview_image(dng_path)
    assert extracted is not None
    assert extracted.size == (1440, 960)
    assert extracted.mode == "RGB"


def test_night_time_buckets_and_scene_telemetry(tmp_path: Path) -> None:
    dark_img = Image.new("RGB", (160, 106), color=(16, 15, 18))
    buf = io.BytesIO()
    dark_img.save(buf, format="JPEG", quality=80)
    jpeg_bytes = buf.getvalue()

    def entry(tag: int, typ: int, count: int, val: int | bytes) -> bytes:
        if isinstance(val, bytes):
            return struct.pack("<HHI4s", tag, typ, count, val.ljust(4, b"\x00")[:4])
        return struct.pack("<HHII", tag, typ, count, val)

    # IFD0: 9 entries -> 2 + 108 + 4 = 114 -> ends at 122
    neutral_off = 128
    jpeg_off = 160
    ifd0_entries = sorted(
        [
            entry(0x0100, 4, 1, 5984),
            entry(0x0101, 4, 1, 3992),
            entry(0x0103, 3, 1, 7),
            entry(0x0106, 3, 1, 32803),
            entry(0x0201, 4, 1, jpeg_off),
            entry(0x0202, 4, 1, len(jpeg_bytes)),
            entry(0xC612, 1, 4, bytes([1, 4, 0, 0])),
            entry(0xC628, 5, 3, neutral_off),  # warm tungsten AsShotNeutral -> ~3000K
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    ifd0_blob = (struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)).ljust(
        neutral_off - 8, b"\x00"
    )
    neutral_blob = struct.pack("<6I", 900, 1000, 1000, 1000, 450, 1000).ljust(jpeg_off - neutral_off, b"\x00")
    dark_dng = b"II\x2a\x00" + struct.pack("<I", 8) + ifd0_blob + neutral_blob + jpeg_bytes

    raw_dir = tmp_path / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "L1000059.DNG").write_bytes(dark_dng)

    frames = [
        SimpleNamespace(
            frame_index=1,
            frame_number="01A",
            raw_relpath="raw/L1000059.DNG",
            latent_relpath=None,
            camera_model="LEICA M10",
            lens_model="Summicron-M 1:2/35 ASPH.",
            lens_code_6bit="11879",
            captured_at="2026:07:25 19:02:34",
            aperture="f/2",
            shutter_speed="1/250s",
            iso=1600,
        ),
        SimpleNamespace(
            frame_index=2,
            frame_number="02A",
            raw_relpath="raw/L1000059.DNG",
            latent_relpath=None,
            camera_model="LEICA M10",
            lens_model="Summicron-M 1:2/35 ASPH.",
            lens_code_6bit="11879",
            captured_at="2026:07:25 20:30:00",
            aperture="f/2",
            shutter_speed="1/250s",
            iso=2500,
        ),
    ]

    telemetry = collect_roll_scene_telemetry(frames, tmp_path)  # type: ignore[arg-type]
    assert telemetry["measured_frames"] == 2
    assert telemetry["dark_frames"] == 2
    assert telemetry["very_dark_frames"] == 2
    assert telemetry["daylight_frames"] == 0
    assert telemetry["kelvin_frames"] == 2
    assert telemetry["warm_artificial_frames"] == 2

    summary = build_roll_exif_summary("Kyoto Night", frames, scene_telemetry=telemetry)  # type: ignore[arg-type]
    assert "Blue Hour" not in summary
    assert "Evening / Dusk-to-Night (18-20): 1" in summary
    assert "Night (20-05): 1" in summary
    assert "Measured Luminance Telemetry (DNG previews):" in summary
    assert "dark/night frames (<45): 2/2" in summary
    assert "As-Shot White Balance Telemetry:" in summary
    assert "warm artificial <=4300K: 2/2" in summary

    _sys, usr = _build_system_and_user_prompts(
        "Kyoto Night", frames, 1, scene_telemetry=telemetry  # type: ignore[arg-type]
    )
    assert "Measured Luminance Telemetry" in usr
    assert "As-Shot White Balance Telemetry" in usr

