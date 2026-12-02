"""Stage 0 end-to-end Modal benchmark & calibration harness.

Uses symmetric two-stage zero-GPU-idle Volume data plane:
  1) Stage DNG via modal.Volume.batch_upload (zero Base64, $0 compute during upload)
  2) Trigger lightweight JSON POST with Modal Proxy Auth headers (Modal-Key / Modal-Secret)
  3) Download output JPEG via modal.Volume.read_file_into_fileobj and immediately delete it

Supports:
  --mode auth-check   : verify edge 401 without Proxy Auth and 200 on health probe
  --mode upload-probe : measure Volume upload throughput ($0 compute) then clean up
  --mode hardware     : benchmark 8 vCPU CPU vs NVIDIA T4 vs NVIDIA L4 (cold + warm)
  --mode stocks       : render all 6 locked stocks with pure Stage 0 defaults
  --mode calibrate    : generate Stage 0 visual calibration comparison suites (wb, slide, paper, process)
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import modal
from PIL import Image, ImageCms

from modal_worker.pipeline import load_calibration, resolve_paper_name
from modal_worker.schema import (
    STAGING_VOLUME_NAME,
    STOCK_CATALOG,
    LensFilterParams,
    RenderJobRequest,
    RenderParams,
    estimate_render_cost_usd,
)

DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "benchmark_outputs"


@dataclass
class BenchRun:
    label: str
    hardware_profile: str
    backend_used: str
    output_mode: str
    phase: str  # cold | warm
    upload_seconds: float
    upload_mbps: float
    trigger_wall_seconds: float
    download_seconds: float
    download_mbps: float
    staging_read_seconds: float
    staging_write_seconds: float
    decode_seconds: float
    engine_seconds: float
    compute_seconds: float
    cold_start_seconds: float
    container_warm: bool
    dimensions: str
    icc_present: bool
    jpeg_mib: float
    single_cost_usd: float
    batch20_cost_usd: float


@dataclass(frozen=True)
class CalibrationCase:
    suite: str
    case_id: str
    description: str
    params: RenderParams
    calibration_overrides: dict[str, Any] | None = None


def _load_dotenv_into_env(dotenv_path: Path) -> None:
    if not dotenv_path.exists():
        return
    for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


def _proxy_auth_headers() -> dict[str, str]:
    key = os.environ.get("MODAL_PROXY_KEY", "").strip()
    secret = os.environ.get("MODAL_PROXY_SECRET", "").strip()
    if not key or not secret or key.startswith("wk-replace") or secret.startswith("ws-replace"):
        raise RuntimeError(
            "MODAL_PROXY_KEY and MODAL_PROXY_SECRET must be set in environment or .env."
        )
    return {
        "Modal-Key": key,
        "Modal-Secret": secret,
    }


def _verify_jpeg_srgb(jpeg_bytes: bytes) -> tuple[str, bool]:
    with Image.open(io.BytesIO(jpeg_bytes)) as img:
        dims = f"{img.width}x{img.height}"
        icc = img.info.get("icc_profile", b"")
        if not icc:
            return dims, False
        desc = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc)))
        icc_ok = "srgb" in desc.lower() or "iec" in desc.lower()
        return dims, icc_ok


def _upload_to_staging(
    dng_path: Path, staging_key: str, volume_name: str
) -> tuple[float, float]:
    size_bytes = dng_path.stat().st_size
    vol = modal.Volume.from_name(volume_name, create_if_missing=True)
    t0 = time.perf_counter()
    with vol.batch_upload(force=True) as batch:
        batch.put_file(str(dng_path), f"/{staging_key}")
    upload_seconds = time.perf_counter() - t0
    upload_mbps = (size_bytes * 8.0 / 1e6) / max(0.001, upload_seconds)
    return upload_seconds, upload_mbps


def _download_from_staging(
    output_key: str, volume_name: str
) -> tuple[bytes, float, float]:
    vol = modal.Volume.from_name(volume_name, create_if_missing=False)
    buf = io.BytesIO()
    t0 = time.perf_counter()
    try:
        vol.read_file_into_fileobj(f"/{output_key}", buf)
        download_seconds = time.perf_counter() - t0
        data = buf.getvalue()
        download_mbps = (len(data) * 8.0 / 1e6) / max(0.001, download_seconds)
        return data, download_seconds, download_mbps
    finally:
        _cleanup_staging(output_key, volume_name)


def _cleanup_staging(staging_key: str, volume_name: str) -> None:
    vol = modal.Volume.from_name(volume_name, create_if_missing=False)
    with contextlib.suppress(Exception):
        vol.remove_file(f"/{staging_key}")


def _post_render(
    client: httpx.Client,
    url: str,
    dng_path: Path,
    params: RenderParams,
    headers: dict[str, str],
    volume_name: str,
    *,
    shared_staging_key: str | None = None,
    calibration_overrides: dict[str, Any] | None = None,
) -> tuple[bytes, httpx.Headers, float, float, float, float, float]:
    job_id = f"bench-{uuid.uuid4().hex[:12]}"
    output_key = f"{job_id}.jpg"
    if shared_staging_key is not None:
        staging_key = shared_staging_key
        upload_s, upload_mbps = 0.0, 0.0
        keep_staged = True
    else:
        staging_key = f"{job_id}.DNG"
        upload_s, upload_mbps = _upload_to_staging(dng_path, staging_key, volume_name)
        keep_staged = False

    payload = RenderJobRequest(
        job_id=job_id,
        staging_key=staging_key,
        output_key=output_key,
        params=params,
        keep_staged=keep_staged,
        calibration_overrides=calibration_overrides,
    )
    t0 = time.perf_counter()
    try:
        resp = client.post(
            url,
            headers=headers,
            json=payload.model_dump(),
            timeout=160.0,
        )
        trigger_wall = time.perf_counter() - t0
        resp.raise_for_status()
        jpeg_bytes, download_s, download_mbps = _download_from_staging(
            output_key, volume_name
        )
        return (
            jpeg_bytes,
            resp.headers,
            upload_s,
            upload_mbps,
            trigger_wall,
            download_s,
            download_mbps,
        )
    except Exception:
        if not keep_staged:
            _cleanup_staging(staging_key, volume_name)
        _cleanup_staging(output_key, volume_name)
        raise


def run_auth_check(probe_url: str, render_url: str | None) -> None:
    headers = _proxy_auth_headers()
    with httpx.Client(timeout=30.0, follow_redirects=True) as client:
        target = render_url or probe_url
        unauth_resp = client.get(target) if target == probe_url else client.post(target, json={})
        print(f"[auth-check] Unauthenticated status on {target}: HTTP {unauth_resp.status_code}")
        if unauth_resp.status_code != 401:
            raise AssertionError(
                f"Expected HTTP 401 without Proxy Auth, got {unauth_resp.status_code}"
            )

        auth_resp = client.get(probe_url, headers=headers)
        print(f"[auth-check] Authenticated health probe status: HTTP {auth_resp.status_code}")
        auth_resp.raise_for_status()
        print("[auth-check] Health payload:", json.dumps(auth_resp.json(), ensure_ascii=False))


def run_upload_probe(dng_path: Path, volume_name: str) -> None:
    size_mb = dng_path.stat().st_size / (1024.0 * 1024.0)
    staging_key = f"probe-{uuid.uuid4().hex[:12]}.DNG"
    upload_s, upload_mbps = _upload_to_staging(dng_path, staging_key, volume_name)
    _cleanup_staging(staging_key, volume_name)
    print(
        f"[upload-probe] {dng_path.name} ({size_mb:.2f} MiB) -> Volume '{volume_name}' "
        f"in {upload_s:.2f}s ({upload_mbps:.2f} Mbps), cleaned up ($0.00 compute)."
    )


def run_hardware_benchmark(
    dng_path: Path,
    endpoints: list[tuple[str, str, str]],
    out_dir: Path,
    volume_name: str,
) -> list[BenchRun]:
    headers = _proxy_auth_headers()
    size_mb = dng_path.stat().st_size / (1024.0 * 1024.0)
    print(f"Target DNG: {dng_path.name} ({size_mb:.2f} MiB)", flush=True)

    hw_dir = out_dir / "hardware"
    hw_dir.mkdir(parents=True, exist_ok=True)
    results: list[BenchRun] = []

    shared_key = f"hwbench-{uuid.uuid4().hex[:10]}.DNG"
    print(f"Staging {dng_path.name} once to '{volume_name}' as {shared_key} ...", flush=True)
    shared_upload_s, shared_upload_mbps = _upload_to_staging(dng_path, shared_key, volume_name)
    print(f"Staged in {shared_upload_s:.2f}s ({shared_upload_mbps:.2f} Mbps).", flush=True)

    try:
        with httpx.Client(timeout=130.0, follow_redirects=True) as client:
            for label, url, hw_profile in endpoints:
                for mode in ("contact", "print"):
                    for phase in ("cold", "warm"):
                        params = RenderParams(
                            stock="kodak_portra_160",
                            exposure_rating="box",
                            process_mode="normal",
                            output_mode=mode,
                        )
                        print(
                            f"-> Running {label} | mode={mode} | phase={phase} ...",
                            flush=True,
                        )
                        (
                            jpeg_bytes,
                            resp_headers,
                            _,
                            _,
                            trigger_wall,
                            download_s,
                            download_mbps,
                        ) = _post_render(
                            client,
                            url,
                            dng_path,
                            params,
                            headers,
                            volume_name,
                            shared_staging_key=shared_key,
                        )
                        dims, icc_ok = _verify_jpeg_srgb(jpeg_bytes)
                        jpeg_mib = len(jpeg_bytes) / (1024.0 * 1024.0)

                        staging_read_s = float(resp_headers.get("X-Staging-Read-Seconds", "0"))
                        staging_write_s = float(resp_headers.get("X-Staging-Write-Seconds", "0"))
                        compute_s = float(resp_headers.get("X-Compute-Seconds", "0"))
                        decode_s = float(resp_headers.get("X-Decode-Seconds", "0"))
                        engine_s = float(resp_headers.get("X-Engine-Seconds", "0"))
                        cold_s = float(resp_headers.get("X-Cold-Start-Seconds", "0"))
                        backend_used = resp_headers.get("X-Backend-Used", "unknown")
                        warm_flag = (
                            resp_headers.get("X-Container-Warm", "false").lower() == "true"
                        )
                        print(
                            f"   done: backend={backend_used}, trigger={trigger_wall:.2f}s, "
                            f"dl={download_s:.2f}s ({download_mbps:.1f} Mbps), "
                            f"compute={compute_s:.2f}s, dims={dims}, size={jpeg_mib:.2f} MiB, icc={icc_ok}",
                            flush=True,
                        )

                        billable_compute = staging_read_s + compute_s + staging_write_s
                        single_cost = estimate_render_cost_usd(
                            hw_profile,
                            billable_compute,
                            cold_start_seconds=cold_s,
                            scaledown_seconds=20.0,
                            batch_size=1,
                        )
                        batch_cost = estimate_render_cost_usd(
                            hw_profile,
                            billable_compute,
                            cold_start_seconds=cold_s,
                            scaledown_seconds=20.0,
                            batch_size=20,
                        )

                        out_file = hw_dir / f"{label}_{mode}_{phase}.jpg"
                        out_file.write_bytes(jpeg_bytes)

                        results.append(
                            BenchRun(
                                label=label,
                                hardware_profile=hw_profile,
                                backend_used=backend_used,
                                output_mode=mode,
                                phase=phase,
                                upload_seconds=shared_upload_s,
                                upload_mbps=shared_upload_mbps,
                                trigger_wall_seconds=trigger_wall,
                                download_seconds=download_s,
                                download_mbps=download_mbps,
                                staging_read_seconds=staging_read_s,
                                staging_write_seconds=staging_write_s,
                                decode_seconds=decode_s,
                                engine_seconds=engine_s,
                                compute_seconds=compute_s,
                                cold_start_seconds=cold_s,
                                container_warm=warm_flag,
                                dimensions=dims,
                                icc_present=icc_ok,
                                jpeg_mib=jpeg_mib,
                                single_cost_usd=single_cost,
                                batch20_cost_usd=batch_cost,
                            )
                        )
    finally:
        _cleanup_staging(shared_key, volume_name)
        print(f"Cleaned up staged file {shared_key}.", flush=True)

    report_lines = [
        "# Stage 0 Hardware & Cost Benchmark Report",
        "",
        f"Sample DNG: `{dng_path.name}` ({size_mb:.2f} MiB) · Staged once in `{shared_upload_s:.2f}s` (`{shared_upload_mbps:.1f} Mbps`)",
        "",
        "| Target | Backend | Mode | Phase | Trigger Wall (s) | Cold (s) | Decode (s) | Engine (s) | Compute (s) | Download (s / Mbps) | Output | Size | sRGB ICC | 1-Shot ($) | 20-Batch/ea ($) |",
        "| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | ---: | :--- | ---: | ---: |",
    ]
    for r in results:
        report_lines.append(
            f"| {r.label} | {r.backend_used} | {r.output_mode} | {r.phase} | "
            f"{r.trigger_wall_seconds:.2f} | {r.cold_start_seconds:.2f} | "
            f"{r.decode_seconds:.2f} | {r.engine_seconds:.2f} | {r.compute_seconds:.2f} | "
            f"{r.download_seconds:.2f}s ({r.download_mbps:.1f}) | "
            f"{r.dimensions} | {r.jpeg_mib:.2f} MiB | {'Yes' if r.icc_present else 'NO'} | "
            f"${r.single_cost_usd:.5f} | ${r.batch20_cost_usd:.5f} |"
        )
    report_path = out_dir / "hardware_report.md"
    report_path.write_text("\n".join(report_lines) + "\n", encoding="utf-8")
    print(f"\nSaved report -> {report_path}", flush=True)
    print("\n".join(report_lines), flush=True)
    return results


def run_stocks_calibration(
    dng_path: Path, render_url: str, out_dir: Path, volume_name: str
) -> None:
    headers = _proxy_auth_headers()
    stocks_dir = out_dir / "stocks"
    stocks_dir.mkdir(parents=True, exist_ok=True)

    summary_lines = [
        "# Stage 0 Pure Baseline Stock Outputs",
        "",
        f"Sample DNG: `{dng_path.name}`",
        "",
        "| File | Stock | Path | Rating | Process | Filter | Backend | Dimensions | sRGB ICC | Compute (s) |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | ---: |",
    ]

    shared_key = f"stocks-{uuid.uuid4().hex[:10]}.DNG"
    print(f"Staging {dng_path.name} once to '{volume_name}' as {shared_key} ...", flush=True)
    up_s, up_mbps = _upload_to_staging(dng_path, shared_key, volume_name)
    print(f"Staged in {up_s:.2f}s ({up_mbps:.2f} Mbps).", flush=True)

    cal = load_calibration()
    try:
        with httpx.Client(timeout=130.0, follow_redirects=True) as client:
            for stock_id in STOCK_CATALOG:
                params = RenderParams(
                    stock=stock_id,  # type: ignore[arg-type]
                    exposure_rating="box",
                    process_mode="normal",
                    output_mode="contact",
                )
                print(f"-> Rendering stock={stock_id} (pure native default) ...", flush=True)
                jpeg_bytes, resp_headers, _, _, _, _, _ = _post_render(
                    client,
                    render_url,
                    dng_path,
                    params,
                    headers,
                    volume_name,
                    shared_staging_key=shared_key,
                )
                dims, icc_ok = _verify_jpeg_srgb(jpeg_bytes)
                compute_s = float(resp_headers.get("X-Compute-Seconds", "0"))
                backend_used = resp_headers.get("X-Backend-Used", "unknown")
                fname = f"{stock_id}_default.jpg"
                (stocks_dir / fname).write_bytes(jpeg_bytes)
                resolved_paper = resolve_paper_name(params, cal)
                path_desc = "scan_film" if resolved_paper is None else resolved_paper
                summary_lines.append(
                    f"| `{fname}` | {stock_id} | {path_desc} | "
                    f"{params.effective_exposure_rating()} | {params.effective_process_mode()} | "
                    f"none | {backend_used} | {dims} | {'Yes' if icc_ok else 'NO'} | {compute_s:.2f} |"
                )
    finally:
        _cleanup_staging(shared_key, volume_name)
        print(f"Cleaned up staged file {shared_key}.", flush=True)

    report_path = out_dir / "stocks_report.md"
    report_path.write_text("\n".join(summary_lines) + "\n", encoding="utf-8")
    print(f"\nSaved stock calibration report -> {report_path}", flush=True)


def build_calibration_cases(suite: str) -> list[CalibrationCase]:
    """Build Stage 0 visual calibration comparison suites per upgrade guide §3."""
    all_cases: list[CalibrationCase] = []

    if suite in ("all", "wb"):
        all_cases.extend(
            [
                CalibrationCase(
                    suite="wb",
                    case_id="portra400_daylight_wb",
                    description="negs daylight WB (bypass AWB, lens_correction=off)",
                    params=RenderParams(stock="kodak_portra_400", output_mode="contact"),
                    calibration_overrides={
                        "raw_decode": {"wb_mode": "daylight", "lens_correction_enabled": False}
                    },
                ),
                CalibrationCase(
                    suite="wb",
                    case_id="portra400_as_shot_wb",
                    description="negs as_shot camera AWB comparison",
                    params=RenderParams(stock="kodak_portra_400", output_mode="contact"),
                    calibration_overrides={
                        "raw_decode": {"wb_mode": "as_shot", "lens_correction_enabled": False}
                    },
                ),
                CalibrationCase(
                    suite="wb",
                    case_id="portra400_daylight_opcodelist_on",
                    description="negs daylight WB + M10 DNG OpcodeList lens_correction=on",
                    params=RenderParams(stock="kodak_portra_400", output_mode="contact"),
                    calibration_overrides={
                        "raw_decode": {"wb_mode": "daylight", "lens_correction_enabled": True}
                    },
                ),
                CalibrationCase(
                    suite="wb",
                    case_id="portra400_daylight_80a",
                    description="negs daylight + 80A (3200K custom WB)",
                    params=RenderParams(
                        stock="kodak_portra_400",
                        lens_filter=LensFilterParams(color_temp="80a"),
                        output_mode="contact",
                    ),
                ),
                CalibrationCase(
                    suite="wb",
                    case_id="portra400_daylight_80b",
                    description="negs daylight + 80B (3400K custom WB)",
                    params=RenderParams(
                        stock="kodak_portra_400",
                        lens_filter=LensFilterParams(color_temp="80b"),
                        output_mode="contact",
                    ),
                ),
            ]
        )

    if suite in ("all", "slide"):
        for stock_id in ("fuji_provia_100f", "fuji_velvia_50", "kodak_ektachrome_e100"):
            all_cases.extend(
                [
                    CalibrationCase(
                        suite="slide",
                        case_id=f"{stock_id}_glare_off_black_off_ae_off",
                        description="D50 lightbox baseline (glare=off, black_corr=off, AE=off)",
                        params=RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
                    ),
                    CalibrationCase(
                        suite="slide",
                        case_id=f"{stock_id}_glare_on_black_off_ae_off",
                        description="Scanner glare ON comparison",
                        params=RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
                        calibration_overrides={"positive_defaults": {"glare": {"active": True}}},
                    ),
                    CalibrationCase(
                        suite="slide",
                        case_id=f"{stock_id}_glare_off_black_on_ae_off",
                        description="Scanner black_correction ON comparison",
                        params=RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
                        calibration_overrides={
                            "positive_defaults": {"scanner": {"black_correction": True}}
                        },
                    ),
                    CalibrationCase(
                        suite="slide",
                        case_id=f"{stock_id}_glare_off_black_off_ae_on",
                        description="Camera auto_exposure ON comparison",
                        params=RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
                        calibration_overrides={"positive_defaults": {"auto_exposure": True}},
                    ),
                ]
            )

    if suite in ("all", "paper"):
        for stock_id in ("kodak_portra_160", "kodak_portra_400"):
            for paper_id, paper_label in (
                ("kodak_portra_endura", "endura"),
                ("fujifilm_crystal_archive_typeii", "crystal_archive"),
            ):
                all_cases.append(
                    CalibrationCase(
                        suite="paper",
                        case_id=f"{stock_id}_{paper_label}",
                        description=f"RA-4 paper comparison: {paper_id}",
                        params=RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
                        calibration_overrides={
                            "stock_default_papers": {stock_id: paper_id},
                            "default_negative_paper": paper_id,
                        },
                    )
                )

    if suite in ("all", "process"):
        for rating in ("box", "over_2_3", "over_1"):
            all_cases.append(
                CalibrationCase(
                    suite="process",
                    case_id=f"portra400_rating_{rating}",
                    description=f"Negative exposure rating: {rating} (auto print comp)",
                    params=RenderParams(
                        stock="kodak_portra_400",
                        exposure_rating=rating,  # type: ignore[arg-type]
                        output_mode="print",
                    ),
                )
            )
        for proc in ("normal", "push_1", "push_2"):
            all_cases.append(
                CalibrationCase(
                    suite="process",
                    case_id=f"portra400_process_{proc}",
                    description=f"C-41 process mode: {proc}",
                    params=RenderParams(
                        stock="kodak_portra_400",
                        process_mode=proc,  # type: ignore[arg-type]
                        output_mode="print",
                    ),
                )
            )
        for diff in ("none", "bpm_1_8", "bpm_1_4"):
            all_cases.append(
                CalibrationCase(
                    suite="process",
                    case_id=f"portra400_diffusion_{diff}",
                    description=f"Camera Black Pro-Mist diffusion: {diff}",
                    params=RenderParams(
                        stock="kodak_portra_400",
                        lens_filter=LensFilterParams(diffusion=diff),  # type: ignore[arg-type]
                        output_mode="print",
                    ),
                )
            )

    return all_cases


def run_visual_calibration(
    dng_path: Path,
    render_url: str,
    out_dir: Path,
    volume_name: str,
    suite: str,
) -> None:
    headers = _proxy_auth_headers()
    cases = build_calibration_cases(suite)
    cal_root = out_dir / "calibration"
    cal_root.mkdir(parents=True, exist_ok=True)

    report_lines = [
        "# Stage 0 Visual Calibration Report",
        "",
        f"Sample DNG: `{dng_path.name}` · Suite: `{suite}` · Cases: `{len(cases)}`",
        "",
        "| Suite | File | Description | Stock | Mode | Backend | Dimensions | sRGB ICC | Compute (s) |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | ---: |",
    ]

    shared_key = f"cal-{uuid.uuid4().hex[:10]}.DNG"
    print(f"Staging {dng_path.name} once to '{volume_name}' as {shared_key} ...", flush=True)
    up_s, up_mbps = _upload_to_staging(dng_path, shared_key, volume_name)
    print(f"Staged in {up_s:.2f}s ({up_mbps:.2f} Mbps).", flush=True)

    try:
        with httpx.Client(timeout=130.0, follow_redirects=True) as client:
            for case in cases:
                suite_dir = cal_root / case.suite
                suite_dir.mkdir(parents=True, exist_ok=True)
                print(
                    f"-> [{case.suite}] {case.case_id} ({case.description}) ...",
                    flush=True,
                )
                jpeg_bytes, resp_headers, _, _, _, _, _ = _post_render(
                    client,
                    render_url,
                    dng_path,
                    case.params,
                    headers,
                    volume_name,
                    shared_staging_key=shared_key,
                    calibration_overrides=case.calibration_overrides,
                )
                dims, icc_ok = _verify_jpeg_srgb(jpeg_bytes)
                compute_s = float(resp_headers.get("X-Compute-Seconds", "0"))
                backend_used = resp_headers.get("X-Backend-Used", "unknown")
                fname = f"{case.case_id}.jpg"
                (suite_dir / fname).write_bytes(jpeg_bytes)
                report_lines.append(
                    f"| {case.suite} | `{case.suite}/{fname}` | {case.description} | "
                    f"{case.params.stock} | {case.params.output_mode} | {backend_used} | "
                    f"{dims} | {'Yes' if icc_ok else 'NO'} | {compute_s:.2f} |"
                )
    finally:
        _cleanup_staging(shared_key, volume_name)
        print(f"Cleaned up staged file {shared_key}.", flush=True)

    report_path = cal_root / "calibration_report.md"
    report_path.write_text("\n".join(report_lines) + "\n", encoding="utf-8")
    print(f"\nSaved visual calibration report -> {report_path}", flush=True)


def main() -> None:
    _load_dotenv_into_env(Path.cwd() / ".env")

    parser = argparse.ArgumentParser(description="Stage 0 Modal Film Lab benchmark harness.")
    parser.add_argument(
        "--mode",
        choices=["auth-check", "upload-probe", "hardware", "stocks", "calibrate"],
        required=True,
        help="Benchmark mode to run.",
    )
    parser.add_argument(
        "--suite",
        choices=["all", "wb", "slide", "paper", "process"],
        default="all",
        help="Calibration suite when --mode calibrate is selected.",
    )
    parser.add_argument("--dng", type=Path, help="Path to Leica M10 sample DNG.")
    parser.add_argument("--probe-url", default=os.environ.get("MODAL_HEALTH_URL", ""))
    parser.add_argument("--t4-url", default=os.environ.get("MODAL_ENDPOINT_URL", ""))
    parser.add_argument("--l4-url", default="")
    parser.add_argument("--cpu-url", default="")
    parser.add_argument(
        "--volume",
        default=os.environ.get("MODAL_STAGING_VOLUME", STAGING_VOLUME_NAME),
    )
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args()

    if args.mode == "auth-check":
        if not args.probe_url:
            raise SystemExit("--probe-url (or MODAL_HEALTH_URL) is required for auth-check")
        run_auth_check(args.probe_url, args.t4_url or None)
        return

    if not args.dng or not args.dng.exists():
        raise SystemExit("--dng must point to an existing .DNG file")

    if args.mode == "upload-probe":
        run_upload_probe(args.dng, args.volume)
    elif args.mode == "hardware":
        endpoints: list[tuple[str, str, str]] = []
        if args.t4_url:
            endpoints.append(("t4_cuda", args.t4_url, "gpu_t4_cuda"))
        if args.l4_url:
            endpoints.append(("l4_cuda", args.l4_url, "gpu_l4_cuda"))
        if args.cpu_url:
            endpoints.append(("cpu_8vcpu_f64", args.cpu_url, "cpu_8vcpu_f64"))
        if not endpoints:
            raise SystemExit("Provide at least one of --t4-url, --l4-url, --cpu-url")
        run_hardware_benchmark(args.dng, endpoints, args.out_dir, args.volume)
    elif args.mode == "stocks":
        if not args.t4_url:
            raise SystemExit("--t4-url (or MODAL_ENDPOINT_URL) is required for stocks mode")
        run_stocks_calibration(args.dng, args.t4_url, args.out_dir, args.volume)
    elif args.mode == "calibrate":
        if not args.t4_url:
            raise SystemExit("--t4-url (or MODAL_ENDPOINT_URL) is required for calibrate mode")
        run_visual_calibration(args.dng, args.t4_url, args.out_dir, args.volume, args.suite)


if __name__ == "__main__":
    main()
