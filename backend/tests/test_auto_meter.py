"""Tests for Roll-level AUTO METER (Condition C), Modal payload safety, and cache partitioning."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.schemas import DarkroomParams, is_frame_params_adjusted
from app.services.background_jobs import test_strip_variant_key as make_variant_key
from app.services.render_provider import ModalRenderProvider
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_auto_meter_not_counted_as_manual_adjustment() -> None:
    params_ae = DarkroomParams(stock="kodak_portra_400", auto_exposure=True, exposure_ev=0.0)
    assert is_frame_params_adjusted(params_ae) is False
    params_ev = DarkroomParams(stock="kodak_portra_400", auto_exposure=True, exposure_ev=0.3)
    assert is_frame_params_adjusted(params_ev) is True


def test_variant_key_partitions_by_auto_exposure() -> None:
    p_off = DarkroomParams(stock="kodak_portra_400", auto_exposure=False, exposure_ev=0.0)
    p_on = DarkroomParams(stock="kodak_portra_400", auto_exposure=True, exposure_ev=0.0)
    k_off = make_variant_key(p_off)
    k_on = make_variant_key(p_on)
    assert k_off.endswith("__ae0")
    assert k_on.endswith("__ae2")
    assert k_off != k_on


def test_modal_provider_strips_auto_exposure_and_injects_calibration_overrides(
    test_settings: Settings,
    monkeypatch: Any,
) -> None:
    captured_payloads: list[dict[str, Any]] = []

    class _FakeResponse:
        status_code = 200
        headers = {
            "content-type": "image/jpeg",
            "X-Output-Width": "1200",
            "X-Output-Height": "800",
        }

        async def __aenter__(self) -> _FakeResponse:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def aread(self) -> bytes:
            return b"\xff\xd8\xff\xe0MOCKJPEG"

    class _FakeAsyncClient:
        def __init__(self, **kwargs: object) -> None:
            self.kwargs = kwargs

        async def __aenter__(self) -> _FakeAsyncClient:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        def stream(self, method: str, url: str, headers: dict[str, str], json: dict[str, Any]) -> _FakeResponse:
            _ = (method, url, headers)
            captured_payloads.append(json)
            return _FakeResponse()

    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)
    test_settings.modal_endpoint_url = "https://example.modal.run"
    test_settings.modal_key = "mk"
    test_settings.modal_secret = "ms"
    provider = ModalRenderProvider(test_settings)

    async def _run_both() -> None:
        for ae in (False, True):
            await provider._invoke_endpoint(
                job_id=f"job-{int(ae)}",
                staging_key="test.DNG",
                output_key="out.jpg",
                norm=DarkroomParams(stock="kodak_portra_400", auto_exposure=ae),
                output_mode="contact",
                keep_staged=False,
                return_inline=True,
                proxy_url=None,
                timeout=httpx.Timeout(10.0),
            )

    asyncio.run(_run_both())
    assert len(captured_payloads) == 2

    payload_off, payload_on = captured_payloads
    # Path C modal_worker accepts auto_exposure, output_medium, and backend-configured HDR fields
    assert payload_off["params"]["auto_exposure"] is False
    assert payload_off["params"]["output_medium"] == "lab_scan"
    assert payload_off["params"]["hdr_specular_expand"] == 0.8
    assert payload_off["calibration_overrides"] == {
        "exposure_rating_print_lift_ev": {
            "box": 0.0,
            "over_2_3": 0.0,
            "over_1": 0.0,
        }
    }

    assert payload_on["params"]["auto_exposure"] is True
    assert payload_on["calibration_overrides"] == {
        "negative_defaults": {
            "auto_exposure": True,
            "auto_exposure_method": "matrix",
            "ae_prep_exposure_ev": 0.45,
            "prep_exposure_ev": 0.45,
        },
        "positive_defaults": {
            "auto_exposure": True,
            "auto_exposure_method": "matrix",
            "ae_prep_exposure_ev": -0.05,
            "prep_exposure_ev": -0.05,
        },
        "stock_prep_exposure_offsets_ev": {
            "fuji_pro_400h": 0.0,
            "fuji_superia_xtra_400": 0.0,
            "fuji_c200": 0.0,
            "kodak_vision3_500t": 0.0,
        },
        "exposure_rating_print_lift_ev": {
            "box": 0.0,
            "over_2_3": 0.0,
            "over_1": 0.0,
        },
    }


def test_roll_auto_meter_lifecycle_propagation_and_bracket_parity(
    client: TestClient,
) -> None:
    # Newly created roll defaults auto_exposure = True
    roll = client.post("/api/v1/rolls", json={"title": "AE Default Roll"}).json()
    assert roll["auto_exposure"] is True

    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009101.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:10 11:00:00"),
    )
    assert f1["params"]["auto_exposure"] is True

    # Develop inherits auto_exposure=True and keeps is_adjusted=False
    client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "kodak_portra_400", "exposure_rating": "box", "process_mode": "normal"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["auto_exposure"] is True
    assert detail["frames"][0]["params"]["auto_exposure"] is True
    assert detail["frames"][0]["is_adjusted"] is False

    # Reproof preserves roll auto_exposure even if caller sends auto_exposure=False
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.3,
            "auto_exposure": False,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    after_reproof = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    assert after_reproof["params"]["auto_exposure"] is True
    assert after_reproof["params"]["exposure_ev"] == 0.3
    assert after_reproof["is_adjusted"] is True

    # EV bracket partitions variant_key with __ae2 and apply preserves auto_exposure=True
    brk_job = client.post(
        f"/api/v1/frames/{f1['id']}/ev-bracket/async",
        json={"ev_stops": [-0.3, 0.3], "diffusion": "none"},
    ).json()
    brk_result = None
    for _ in range(30):
        polled = client.get(f"/api/v1/jobs/{brk_job['id']}").json()
        if polled["status"] == "succeeded":
            brk_result = polled["result"]
            break
    assert brk_result is not None
    non_base_keys = [v["variant_key"] for v in brk_result["variants"] if not v["is_baseline"]]
    assert non_base_keys and all(k.endswith("__ae2") for k in non_base_keys)

    applied = client.post(
        f"/api/v1/frames/{f1['id']}/ev-bracket/apply",
        json={"exposure_ev": -0.3, "diffusion": "none"},
    ).json()
    assert applied["params"]["auto_exposure"] is True
    assert applied["params"]["exposure_ev"] == -0.3

    # RE-ROLL can toggle AUTO METER OFF and reset EV cleanly
    reroll_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={
            "stock": "fuji_provia_100f",
            "scope": "all",
            "auto_exposure": False,
        },
    ).json()
    assert reroll_resp["auto_exposure"] is False
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    after_reroll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert after_reroll["auto_exposure"] is False
    assert after_reroll["frames"][0]["params"]["auto_exposure"] is False
    assert after_reroll["frames"][0]["params"]["exposure_ev"] == 0.0
    assert after_reroll["frames"][0]["is_adjusted"] is False

    # Verify JSON compatibility when auto_exposure key is omitted (legacy DB row)
    legacy = DarkroomParams.model_validate(
        json.loads('{"stock":"kodak_portra_400","exposure_rating":"box","process_mode":"normal","exposure_ev":0.0}')
    )
    assert legacy.auto_exposure is False
