"""Tests for stage timing instrumentation in RenderProvider and run_golden_suite.py."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import time
from dataclasses import replace
from pathlib import Path

import httpx

from app.config import Settings
from app.schemas import DarkroomParams
from app.services.render_provider import MockRenderProvider, ModalRenderProvider

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_mock_render_provider_stage_timings(tmp_path: Path) -> None:
    dng_path = tmp_path / "L1000001.DNG"
    dng_path.write_bytes(b"II*\x00")
    provider = MockRenderProvider(simulated_compute_seconds=0.01)

    res = asyncio.run(
        provider.render(
            job_id="timing-test-1",
            dng_path=dng_path,
            params=DarkroomParams(stock="kodak_portra_160"),
            output_mode="contact",
        )
    )

    assert set(res.stage_timings.keys()) == {
        "gc_s",
        "upload_s",
        "rpc_s",
        "download_s",
        "cleanup_s",
        "total_s",
    }
    assert res.stage_timings["total_s"] >= 0.0
    assert res.stage_timings["rpc_s"] >= 0.0


def test_run_golden_suite_mock_timings_and_logs(tmp_path: Path) -> None:
    out_dir = tmp_path / "golden-out"
    timing_jsonl = tmp_path / "benchmarks" / "golden-timings.jsonl"
    script_path = REPO_ROOT / "scripts" / "run_golden_suite.py"

    proc = subprocess.run(
        [
            sys.executable,
            str(script_path),
            "--provider",
            "mock",
            "--max-cases",
            "2",
            "--golden-dir",
            str(tmp_path / "empty-golden"),
            "--out-dir",
            str(out_dir),
            "--timing-jsonl",
            str(timing_jsonl),
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    assert proc.returncode == 0, f"stderr:\n{proc.stderr}\nstdout:\n{proc.stdout}"

    log_file = out_dir / "golden-run.log"
    assert log_file.is_file()
    log_text = log_file.read_text(encoding="utf-8")
    assert "START golden suite" in log_text
    assert "CASE_START 01_provia_100f_slide" in log_text
    assert "CASE_END 02_velvia_50_portrait" in log_text
    assert "FINISH golden suite" in log_text

    summary_path = out_dir / "summary.json"
    assert summary_path.is_file()
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    assert summary["total_cases"] == 2
    assert summary["passed_cases"] == 2
    assert summary["all_passed"] is True
    assert "timings" in summary
    assert "suite_total_s" in summary["timings"]
    for case in summary["cases"]:
        assert "timings" in case
        assert "contact_render_s" in case["timings"]
        assert "print_render_s" in case["timings"]
        assert "case_total_s" in case["timings"]

    assert (out_dir / "golden-report.html").is_file()
    assert timing_jsonl.is_file()
    lines = [line for line in timing_jsonl.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(lines) == 1
    jsonl_rec = json.loads(lines[0])
    assert jsonl_rec["cases_run"] == 2
    assert jsonl_rec["all_passed"] is True
    assert "suite_total_s" in jsonl_rec["timings"]


def test_modal_render_provider_inline_jpeg_stream(tmp_path: Path, monkeypatch) -> None:
    dng_path = tmp_path / "L1000072.DNG"
    dng_path.write_bytes(b"II*\x00" + b"\x00" * 1024)

    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        modal_endpoint_url="https://modal.example.invalid/render",
        modal_proxy_key="wk-test-key",
        modal_proxy_secret="ws-test-secret",
    )
    provider = ModalRenderProvider(settings)

    monkeypatch.setattr(provider, "_upload_sync", lambda _p, _k: (0.0, 0.25))
    monkeypatch.setenv("MODAL_RETURN_INLINE", "true")

    def _fail_download(*_args, **_kwargs):
        raise AssertionError("_download_and_cleanup_sync must not be called for inline JPEG")

    monkeypatch.setattr(provider, "_download_and_cleanup_sync", _fail_download)

    fake_jpeg = b"\xff\xd8\xff\xe0MOCKJPEGDATA\xff\xd9"
    captured_payload: dict[str, object] = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        captured_payload.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(
            200,
            content=fake_jpeg,
            headers={
                "Content-Type": "image/jpeg",
                "X-Output-Width": "5976",
                "X-Output-Height": "3984",
                "X-Compute-Seconds": "3.456",
                "X-Cold-Start-Seconds": "0.123",
                "X-Engine-Commit": "91bf26d842",
                "X-Hardware-Profile": "gpu_t4_cuda",
                "X-Backend-Used": "cuda",
                "X-Engine-Version": "negs",
                "X-Profile-Hash": "abc123def456",
            },
        )

    transport = httpx.MockTransport(_handler)
    orig_async_client = httpx.AsyncClient

    class _PatchedAsyncClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _PatchedAsyncClient)

    res = asyncio.run(
        provider.render(
            job_id="inline-job-1",
            dng_path=dng_path,
            params=DarkroomParams(stock="fuji_provia_100f"),
            output_mode="print",
        )
    )

    assert captured_payload.get("return_inline") is True
    assert res.jpeg_bytes == fake_jpeg
    assert res.width == 5976
    assert res.height == 3984
    assert res.compute_seconds == 3.456
    assert res.cold_start_seconds == 0.123
    assert res.engine_commit == "91bf26d842"
    assert res.stage_timings["upload_s"] == 0.25
    assert res.stage_timings["cleanup_s"] == 0.0
    assert res.stage_timings["download_s"] >= 0.0


def test_modal_render_provider_defaults_to_volume_v2(tmp_path: Path, monkeypatch) -> None:
    dng_path = tmp_path / "L1000072.DNG"
    dng_path.write_bytes(b"II*\x00" + b"\x00" * 1024)

    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        modal_endpoint_url="https://modal.example.invalid/render",
        modal_proxy_key="wk-test-key",
        modal_proxy_secret="ws-test-secret",
    )
    provider = ModalRenderProvider(settings)

    monkeypatch.delenv("MODAL_RETURN_INLINE", raising=False)
    monkeypatch.setattr(provider, "_upload_sync", lambda _p, _k: (0.0, 0.25))
    fake_jpeg = b"\xff\xd8\xff\xe0VOLV2JPEG\xff\xd9"
    monkeypatch.setattr(provider, "_download_and_cleanup_sync", lambda _j, _k: (fake_jpeg, 1.25, 0.3))

    captured_payload: dict[str, object] = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        captured_payload.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(
            200,
            json={"width": 1200, "height": 800, "compute_seconds": 3.01},
            headers={"X-Compute-Seconds": "3.01", "X-Engine-Commit": "91bf26d842"},
        )

    transport = httpx.MockTransport(_handler)
    orig_async_client = httpx.AsyncClient

    class _PatchedAsyncClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _PatchedAsyncClient)

    res = asyncio.run(
        provider.render(
            job_id="vol-job-1",
            dng_path=dng_path,
            params=DarkroomParams(stock="fuji_provia_100f"),
            output_mode="contact",
        )
    )

    assert captured_payload.get("return_inline") is False
    assert res.jpeg_bytes == fake_jpeg
    assert res.width == 1200
    assert res.height == 800
    assert res.stage_timings["download_s"] == 1.25
    assert res.stage_timings["cleanup_s"] == 0.3
    assert res.stage_timings["via_proxy"] == 0.0


def test_modal_render_provider_proxy_fail_open_fallback(tmp_path: Path, monkeypatch) -> None:
    dng_path = tmp_path / "L1000072.DNG"
    dng_path.write_bytes(b"II*\x00" + b"\x00" * 1024)

    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        modal_endpoint_url="https://modal.example.invalid/render",
        modal_proxy_key="wk-test-key",
        modal_proxy_secret="ws-test-secret",
        modal_http_proxy="http://127.0.0.1:7897",
        modal_proxy_cooldown_seconds=300,
    )
    provider = ModalRenderProvider(settings)

    upload_calls: list[str] = []
    monkeypatch.setattr(
        provider,
        "_upload_sync",
        lambda _p, key: (upload_calls.append(key) or (0.0, 0.2)),
    )
    fake_jpeg = b"\xff\xd8\xff\xe0FALLBACKJPEG\xff\xd9"
    monkeypatch.setattr(
        provider, "_download_and_cleanup_sync", lambda _j, _k: (fake_jpeg, 1.1, 0.2)
    )

    seen_calls: list[tuple[str | None, bool]] = []
    orig_async_client = httpx.AsyncClient

    class _PatchedAsyncClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            self._captured_proxy = kwargs.pop("proxy", None)

            def _handler(request: httpx.Request) -> httpx.Response:
                body_json = json.loads(request.content.decode("utf-8"))
                seen_calls.append((self._captured_proxy, bool(body_json.get("return_inline"))))
                if self._captured_proxy is not None:
                    raise httpx.ConnectError("TLS EOF via dead proxy", request=request)
                return httpx.Response(
                    200,
                    json={"width": 1200, "height": 800, "compute_seconds": 3.01},
                    headers={"X-Compute-Seconds": "3.01", "X-Engine-Commit": "91bf26d842"},
                )

            kwargs["transport"] = httpx.MockTransport(_handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _PatchedAsyncClient)

    res1 = asyncio.run(
        provider.render(
            job_id="proxy-fallback-1",
            dng_path=dng_path,
            params=DarkroomParams(stock="fuji_provia_100f"),
            output_mode="contact",
        )
    )
    assert res1.jpeg_bytes == fake_jpeg
    assert res1.stage_timings["via_proxy"] == 0.0
    assert seen_calls == [
        ("http://127.0.0.1:7897", True),
        (None, False),
    ]
    assert len(upload_calls) == 2
    assert provider._proxy_disabled_until > time.monotonic()

    # Subsequent call during cooldown skips proxy directly.
    res2 = asyncio.run(
        provider.render(
            job_id="proxy-fallback-2",
            dng_path=dng_path,
            params=DarkroomParams(stock="fuji_provia_100f"),
            output_mode="contact",
        )
    )
    assert res2.jpeg_bytes == fake_jpeg
    assert seen_calls == [
        ("http://127.0.0.1:7897", True),
        (None, False),
        (None, False),
    ]
