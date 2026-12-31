"""Tests for M2.1 Gain Map HDR pipeline, backend HDR config, safe EXIF copy, and Immich v4+."""

from __future__ import annotations

import asyncio
import io
import struct
from dataclasses import replace
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.models import Frame, Roll
from app.schemas import DarkroomParams, HdrConfigResponse
from app.services.border import ensure_35mm_border, ensure_paper_border
from app.services.exif import copy_exif_and_icc_from_master, copy_exif_with_film_note
from app.services.gainmap_jpeg import (
    _MPF_PREFIX,
    _XMP_PREFIX,
    build_mpf_app2_segment,
    extract_gainmap_bundle,
    is_gainmap_jpeg,
)
from app.services.immich_client import ImmichLinkResolver
from app.services.immich_sync import ImmichSyncService, build_frame_description, write_frame_xmp_sidecar
from app.services.render_provider import ModalRenderProvider


def _make_synthetic_gainmap_jpeg(
    width: int = 300,
    height: int = 200,
    *,
    gm_min: float = -0.5,
    gm_max: float = 1.5,
    gamma: float = 1.0,
) -> bytes:
    """Build a valid dual-frame Ultra HDR / ISO 21496-1 MPF JPEG for compositor verification."""
    # Primary SDR base
    primary_buf = io.BytesIO()
    Image.new("RGB", (width, height), (120, 140, 160)).save(primary_buf, format="JPEG", quality=92)
    primary_raw = primary_buf.getvalue()

    # Secondary grayscale Gain Map (bright specular value 220 across frame)
    gm_w, gm_h = max(16, width // 4), max(16, height // 4)
    gm_buf = io.BytesIO()
    Image.new("L", (gm_w, gm_h), 220).save(gm_buf, format="JPEG", quality=85)
    gm_raw = gm_buf.getvalue()

    sec_xmp = (
        _XMP_PREFIX
        + (
            f'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
            f'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            f'<rdf:Description xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" '
            f'hdrgm:Version="1.0" hdrgm:GainMapMin="{gm_min}" hdrgm:GainMapMax="{gm_max}" '
            f'hdrgm:Gamma="{gamma}" hdrgm:OffsetSDR="0.015625" hdrgm:OffsetHDR="0.015625" '
            f'hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="1.5"/>'
            f"</rdf:RDF></x:xmpmeta>"
        ).encode("utf-8")
    )
    sec_app1 = b"\xff\xe1" + struct.pack(">H", len(sec_xmp) + 2) + sec_xmp
    gainmap_full = b"\xff\xd8" + sec_app1 + gm_raw[2:]

    pri_xmp = (
        _XMP_PREFIX
        + (
            f'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
            f'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            f'<rdf:Description xmlns:Container="http://ns.google.com/photos/1.0/container/" '
            f'xmlns:Item="http://ns.google.com/photos/1.0/container/item/" '
            f'xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0">'
            f"<Container:Directory><rdf:Seq>"
            f'<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li>'
            f'<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="{len(gainmap_full)}"/></rdf:li>'
            f"</rdf:Seq></Container:Directory>"
            f"</rdf:Description></rdf:RDF></x:xmpmeta>"
        ).encode("utf-8")
    )
    pri_app1 = b"\xff\xe1" + struct.pack(">H", len(pri_xmp) + 2) + pri_xmp
    mpf_tiff_off = 2 + len(pri_app1) + 2 + 2 + len(_MPF_PREFIX)
    placeholder = build_mpf_app2_segment(0, len(gainmap_full), 0)
    primary_size = len(primary_raw) + len(pri_app1) + len(placeholder)
    real_mpf = build_mpf_app2_segment(primary_size, len(gainmap_full), primary_size - mpf_tiff_off)
    return b"\xff\xd8" + pri_app1 + real_mpf + primary_raw[2:] + gainmap_full


def _verify_mpf_offsets_and_gcontainer(data: bytes) -> bytes:
    """Independently verify CIPA DC-007 MPF offset points to exact secondary SOI..EOI."""
    assert data[:2] == b"\xff\xd8"
    pos = 2
    mpf_found = False
    sec_bytes = b""
    gcontainer_len = None
    while pos + 4 <= len(data):
        if data[pos] != 0xFF:
            break
        marker = data[pos + 1]
        if marker == 0xDA:
            break
        seg_len = struct.unpack(">H", data[pos + 2 : pos + 4])[0]
        payload = data[pos + 4 : pos + 2 + seg_len]
        if marker == 0xE2 and payload.startswith(_MPF_PREFIX):
            mpf_found = True
            tiff_off = pos + 4 + len(_MPF_PREFIX)
            tiff = payload[4:]
            entry1_off = 50 + 16
            _attr, gm_size, gm_offset, _d1, _d2 = struct.unpack(">IIIHH", tiff[entry1_off : entry1_off + 16])
            abs_start = tiff_off + gm_offset
            sec_bytes = data[abs_start : abs_start + gm_size]
            assert sec_bytes[:2] == b"\xff\xd8"
            assert sec_bytes[-2:] == b"\xff\xd9"
        elif marker == 0xE1 and payload.startswith(_XMP_PREFIX):
            xml_text = payload[len(_XMP_PREFIX) :].decode("utf-8", errors="replace")
            if "GainMap" in xml_text and 'Item:Length="' in xml_text:
                part = xml_text.split('Item:Semantic="GainMap"', 1)[1]
                gcontainer_len = int(part.split('Item:Length="', 1)[1].split('"', 1)[0])
        pos += 2 + seg_len
    assert mpf_found, "Missing MPF APP2 segment"
    assert gcontainer_len == len(sec_bytes), f"XMP Item:Length {gcontainer_len} != {len(sec_bytes)}"
    return sec_bytes


def test_hdr_config_api_persists_and_validates(client: TestClient) -> None:
    initial = client.get("/api/v1/system/hdr-config")
    assert initial.status_code == 200
    assert initial.json() == {
        "hdr_specular_expand": 0.8,
        "hdr_headroom_stops": 1.75,
        "slide_hdr_output_default": True,
    }

    bad = client.put("/api/v1/system/hdr-config", json={"hdr_specular_expand": 2.5})
    assert bad.status_code == 422

    updated = client.put(
        "/api/v1/system/hdr-config",
        json={"hdr_specular_expand": 1.0, "slide_hdr_output_default": False},
    )
    assert updated.status_code == 200
    assert updated.json() == {
        "hdr_specular_expand": 1.0,
        "hdr_headroom_stops": 1.75,
        "slide_hdr_output_default": False,
    }

    refetched = client.get("/api/v1/system/hdr-config")
    assert refetched.status_code == 200
    assert refetched.json()["hdr_specular_expand"] == 1.0
    assert refetched.json()["slide_hdr_output_default"] is False


def test_exif_copy_narrows_tags_and_protects_gainmap_segments(tmp_path: Path) -> None:
    raw = tmp_path / "L1000001.DNG"
    dst = tmp_path / "print.jpg"
    raw.write_bytes(b"dng")
    dst.write_bytes(b"jpg")

    captured: list[list[str]] = []

    def fake_runner(cmd: list[str]):
        captured.append(cmd)

        class _Proc:
            returncode = 0
            stderr = ""

        return _Proc()

    assert copy_exif_with_film_note(raw, dst, "Provia 100F", runner=fake_runner) is True
    assert copy_exif_and_icc_from_master(raw, dst, runner=fake_runner) is True
    assert len(captured) == 2
    for cmd in captured:
        assert "-all:all" not in cmd
        assert "-EXIF:all" in cmd
        assert "-GPS:all" in cmd
        assert "--MPF:all" in cmd
        assert "--XMP-hdrgm:all" in cmd
        assert "--XMP-GContainer:all" in cmd
    assert "--ICC_Profile:all" in captured[0]
    assert "-ICC_Profile" in captured[1]


def test_paper_and_35mm_borders_preserve_gainmap_and_clamp_sdr(tmp_path: Path) -> None:
    # Neutral byte for min=-0.5, max=1.5, gamma=1.0 is round((0.5 / 2.0) * 255) = 64
    for name, size in (("landscape", (360, 240)), ("portrait", (240, 360))):
        master = tmp_path / f"{name}.jpg"
        master.write_bytes(_make_synthetic_gainmap_jpeg(*size, gm_min=-0.5, gm_max=1.5, gamma=1.0))
        assert is_gainmap_jpeg(master.read_bytes()) is True

        bundle = extract_gainmap_bundle(master.read_bytes())
        assert bundle is not None
        assert bundle.neutral_byte == 64

        paper_path, paper_status = ensure_paper_border(master)
        assert paper_status == "paper-composited"
        paper_bytes = paper_path.read_bytes()
        assert is_gainmap_jpeg(paper_bytes) is True
        paper_gm = _verify_mpf_offsets_and_gcontainer(paper_bytes)
        with Image.open(io.BytesIO(paper_gm)) as gm_img:
            corner_val = gm_img.convert("L").getpixel((0, 0))
            center_val = gm_img.convert("L").getpixel((gm_img.width // 2, gm_img.height // 2))
            assert abs(corner_val - 64) <= 2, f"{name} paper border not SDR clamped: {corner_val}"
            assert center_val >= 200, f"{name} paper center lost HDR gain: {center_val}"

        strip_path, strip_status = ensure_35mm_border(
            master, stock_id="fuji_provia_100f", frame_number="01A"
        )
        assert strip_status == "ssot-35mm-composited"
        strip_bytes = strip_path.read_bytes()
        assert is_gainmap_jpeg(strip_bytes) is True
        strip_gm = _verify_mpf_offsets_and_gcontainer(strip_bytes)
        with Image.open(io.BytesIO(strip_gm)) as gm_img:
            corner_val = gm_img.convert("L").getpixel((0, 0))
            center_val = gm_img.convert("L").getpixel((gm_img.width // 2, gm_img.height // 2))
            assert abs(corner_val - 64) <= 2, f"{name} 35mm rebate not SDR clamped: {corner_val}"
            assert center_val >= 200, f"{name} 35mm center lost HDR gain: {center_val}"


def test_modal_provider_sends_hdr_config_and_parses_header(tmp_path: Path, test_settings: Settings) -> None:
    dng = tmp_path / "L1000001.DNG"
    dng.write_bytes(b"fake-dng")
    captured_payload: dict = {}

    cfg = replace(
        test_settings,
        modal_endpoint_url="https://modal.example/render",
        modal_health_url="https://modal.example/health",
        modal_proxy_key="wk-test",
        modal_proxy_secret="ws-test",
        modal_staging_cache_ttl_seconds=0,
    )
    provider = ModalRenderProvider(cfg)

    async def fake_ensure_staged(*_args, **_kwargs):
        return 0.0, 0.01, False

    async def fake_cleanup(_job_id: str) -> None:
        return None

    class _FakeStreamResp:
        status_code = 200
        headers = httpx.Headers(
            {
                "content-type": "image/jpeg",
                "X-Output-Width": "1200",
                "X-Output-Height": "800",
                "X-Compute-Seconds": "1.2",
                "X-Hdr-Gainmap": "true",
            }
        )

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def aread(self) -> bytes:
            return b"\xff\xd8\xff\xd9"

    orig_stream = httpx.AsyncClient.stream

    def fake_stream(self, method: str, url: str, **kwargs):
        if method == "POST" and url == cfg.modal_endpoint_url:
            captured_payload.update(kwargs.get("json") or {})
            return _FakeStreamResp()
        return orig_stream(self, method, url, **kwargs)

    provider._ensure_staged = fake_ensure_staged  # type: ignore[method-assign]
    provider._run_cleanup_job = fake_cleanup  # type: ignore[method-assign]
    httpx.AsyncClient.stream = fake_stream  # type: ignore[method-assign]
    try:
        res = asyncio.run(
            provider.render(
                job_id="j1",
                dng_path=dng,
                params=DarkroomParams(stock="fuji_provia_100f", output_medium="direct_view"),
                output_mode="print",
                hdr_config=HdrConfigResponse(
                    hdr_specular_expand=1.0,
                    hdr_headroom_stops=2.0,
                    slide_hdr_output_default=True,
                ),
            )
        )
    finally:
        httpx.AsyncClient.stream = orig_stream  # type: ignore[method-assign]

    assert res.hdr_enabled is True
    assert captured_payload["params"]["hdr_enabled"] is True
    assert captured_payload["params"]["hdr_specular_expand"] == 1.0
    assert captured_payload["params"]["hdr_headroom_stops"] == 2.0


def test_immich_xmp_sidecar_and_v4_hdr_capability(tmp_path: Path, test_settings: Settings) -> None:
    jpg = tmp_path / "01A_L1000001_fuji_provia_100f.jpg"
    jpg.write_bytes(b"\xff\xd8\xff\xd9")

    desc = build_frame_description(
        "Kyoto Slide",
        "01A",
        DarkroomParams(stock="fuji_provia_100f"),
        "none",
        ai_caption="晨光穿过廊柱，地面很静",
    )
    assert desc.startswith("Film Lab ·")
    assert "晨光穿过廊柱，地面很静" in desc
    assert write_frame_xmp_sidecar(jpg, desc) is True
    xmp = jpg.with_name(f"{jpg.name}.xmp")
    assert xmp.exists()
    assert "晨光穿过廊柱，地面很静" in xmp.read_text(encoding="utf-8")

    # Never overwrite user-authored story
    xmp.write_text(
        "<dc:description><rdf:Alt><rdf:li>My hand-written story</rdf:li></rdf:Alt></dc:description>",
        encoding="utf-8",
    )
    assert write_frame_xmp_sidecar(jpg, desc) is False
    assert "My hand-written story" in xmp.read_text(encoding="utf-8")

    def make_status(major: int) -> bool:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/server/version":
                return httpx.Response(200, json={"major": major, "minor": 0, "patch": 0})
            if request.url.path == "/api/api-keys/me":
                return httpx.Response(200, json={"permissions": ["all"]})
            return httpx.Response(200, json=[])

        cfg = replace(
            test_settings,
            immich_api_url="http://immich.local",
            immich_api_key="key",
            immich_album_id="album",
            immich_library_id="lib",
        )
        svc = ImmichSyncService(
            settings=cfg,
            session_factory=lambda: None,  # type: ignore[arg-type,return-value]
            link_resolver=ImmichLinkResolver(),
            transport=httpx.MockTransport(handler),
        )
        st = asyncio.run(svc.get_status())
        return st.hdr_gainmap_supported

    assert make_status(3) is False
    assert make_status(4) is True
