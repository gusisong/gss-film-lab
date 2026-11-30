"""Stage 0 end-to-end Modal benchmark & calibration harness.

Uses raw binary multipart/form-data (never Base64) and Modal Proxy Auth headers.
Supports:
  --mode auth-check : verify edge 401 without Proxy Auth and 200 on health probe
  --mode hardware   : benchmark 8 vCPU CPU vs NVIDIA T4 vs NVIDIA L4 (cold + warm)
  --mode stocks     : render all 6 locked stocks + grain triptych for visual review
"""

from __future__ import annotations

import argparse
import io
import json
import os
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

import httpx
from PIL import Image, ImageCms

from modal_worker.schema import (
    STOCK_CATALOG,
    RenderParams,
    estimate_render_cost_usd,
)

DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "benchmark_outputs"


@dataclass
class BenchRun:
    label: str
    hardware_profile: str
    output_mode: str
    phase: str  # cold | warm
    wall_seconds: float
    upload_mbps: float
    compute_seconds: float
    decode_seconds: float
    engine_seconds: float
    encode_seconds: float
    cold_start_seconds: float
    container_warm: bool
    dimensions: str
    icc_present: bool
    single_cost_usd: float
    batch20_cost_usd: float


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


def _post_render(
    client: httpx.Client,
    url: str,
    dng_path: Path,
    dng_bytes: bytes,
    params: RenderParams,
    headers: dict[str, str],
) -> tuple[httpx.Response, float]:
    job_id = f"bench-{uuid.uuid4().hex[:12]}"
    files = {"file": (dng_path.name, dng_bytes, "application/octet-stream")}
    data = {
        "params_json": params.model_dump_json(),
        "job_id": job_id,
    }
    t0 = time.perf_counter()
    resp = client.post(url, headers=headers, files=files, data=data, timeout=130.0)
    wall = time.perf_counter() - t0
    resp.raise_for_status()
    return resp, wall


def run_auth_check(probe_url: str, render_url: str | None) -> None:
    headers = _proxy_auth_headers()
    with httpx.Client(timeout=30.0) as client:
        target = render_url or probe_url
        unauth_resp = client.get(target) if target == probe_url else client.post(target)
        print(f"[auth-check] Unauthenticated status on {target}: HTTP {unauth_resp.status_code}")
        if unauth_resp.status_code != 401:
            raise AssertionError(
                f"Expected HTTP 401 without Proxy Auth, got {unauth_resp.status_code}"
            )

        auth_resp = client.get(probe_url, headers=headers)
        print(f"[auth-check] Authenticated health probe status: HTTP {auth_resp.status_code}")
        auth_resp.raise_for_status()
        print("[auth-check] Health payload:", json.dumps(auth_resp.json(), ensure_ascii=False))


def run_hardware_benchmark(
    dng_path: Path,
    endpoints: list[tuple[str, str, str]],  # (label, url, hardware_profile)
    out_dir: Path,
) -> list[BenchRun]:
    headers = _proxy_auth_headers()
    dng_bytes = dng_path.read_bytes()
    size_mb = len(dng_bytes) / (1024.0 * 1024.0)
    print(f"Loaded {dng_path.name} ({size_mb:.2f} MiB)")

    hw_dir = out_dir / "hardware"
    hw_dir.mkdir(parents=True, exist_ok=True)
    results: list[BenchRun] = []

    with httpx.Client(timeout=130.0) as client:
        for label, url, hw_profile in endpoints:
            for mode in ("contact", "print"):
                for phase in ("cold", "warm"):
                    params = RenderParams(
                        stock="kodak_portra_160",
                        halation="off",
                        grain="fine",
                        paper="kodak_endura",
                        output_mode=mode,
                    )
                    print(f"-> Running {label} | mode={mode} | phase={phase} ...")
                    resp, wall = _post_render(client, url, dng_path, dng_bytes, params, headers)
                    dims, icc_ok = _verify_jpeg_srgb(resp.content)

                    compute_s = float(resp.headers.get("X-Compute-Seconds", "0"))
                    decode_s = float(resp.headers.get("X-Decode-Seconds", "0"))
                    engine_s = float(resp.headers.get("X-Engine-Seconds", "0"))
                    encode_s = float(resp.headers.get("X-Encode-Seconds", "0"))
                    cold_s = float(resp.headers.get("X-Cold-Start-Seconds", "0"))
                    warm_flag = resp.headers.get("X-Container-Warm", "false").lower() == "true"

                    transfer_s = max(0.05, wall - compute_s - cold_s)
                    mbps = (len(dng_bytes) * 8.0 / 1e6) / transfer_s

                    single_cost = estimate_render_cost_usd(
                        hw_profile, compute_s, cold_start_seconds=cold_s, scaledown_seconds=20.0, batch_size=1
                    )
                    batch_cost = estimate_render_cost_usd(
                        hw_profile, compute_s, cold_start_seconds=cold_s, scaledown_seconds=20.0, batch_size=20
                    )

                    out_file = hw_dir / f"{label}_{mode}_{phase}.jpg"
                    out_file.write_bytes(resp.content)

                    results.append(
                        BenchRun(
                            label=label,
                            hardware_profile=hw_profile,
                            output_mode=mode,
                            phase=phase,
                            wall_seconds=wall,
                            upload_mbps=mbps,
                            compute_seconds=compute_s,
                            decode_seconds=decode_s,
                            engine_seconds=engine_s,
                            encode_seconds=encode_s,
                            cold_start_seconds=cold_s,
                            container_warm=warm_flag,
                            dimensions=dims,
                            icc_present=icc_ok,
                            single_cost_usd=single_cost,
                            batch20_cost_usd=batch_cost,
                        )
                    )

    report_lines = [
        "# Stage 0 Hardware & Cost Benchmark Report",
        "",
        f"Sample DNG: `{dng_path.name}` ({size_mb:.2f} MiB)",
        "",
        "| Target | Mode | Phase | Wall (s) | Cold (s) | Compute (s) | Engine (s) | Est. Upload (Mbps) | Output | sRGB ICC | 1-Shot ($) | 20-Batch/ea ($) |",
        "| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- | :--- | ---: | ---: |",
    ]
    for r in results:
        report_lines.append(
            f"| {r.label} | {r.output_mode} | {r.phase} | {r.wall_seconds:.2f} | "
            f"{r.cold_start_seconds:.2f} | {r.compute_seconds:.2f} | {r.engine_seconds:.2f} | "
            f"{r.upload_mbps:.1f} | {r.dimensions} | {'Yes' if r.icc_present else 'NO'} | "
            f"${r.single_cost_usd:.5f} | ${r.batch20_cost_usd:.5f} |"
        )
    report_path = out_dir / "hardware_report.md"
    report_path.write_text("\n".join(report_lines) + "\n", encoding="utf-8")
    print(f"\nSaved report -> {report_path}")
    print("\n".join(report_lines))
    return results


def run_stocks_calibration(dng_path: Path, render_url: str, out_dir: Path) -> None:
    headers = _proxy_auth_headers()
    dng_bytes = dng_path.read_bytes()
    stocks_dir = out_dir / "stocks"
    stocks_dir.mkdir(parents=True, exist_ok=True)

    summary_lines = [
        "# Stage 0 Film Stock & Grain Calibration Outputs",
        "",
        f"Sample DNG: `{dng_path.name}`",
        "",
        "| File | Stock | Halation | Grain | Paper | Dimensions | sRGB ICC | Compute (s) |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | ---: |",
    ]

    with httpx.Client(timeout=130.0) as client:
        # 1. All 6 locked stocks at default calibration (halation=off, grain=fine)
        for stock_id in STOCK_CATALOG:
            params = RenderParams(
                stock=stock_id,  # type: ignore[arg-type]
                halation="off",
                grain="fine",
                paper="kodak_endura",
                output_mode="contact",
            )
            print(f"-> Rendering stock={stock_id} (default calibration) ...")
            resp, _ = _post_render(client, render_url, dng_path, dng_bytes, params, headers)
            dims, icc_ok = _verify_jpeg_srgb(resp.content)
            compute_s = float(resp.headers.get("X-Compute-Seconds", "0"))
            fname = f"{stock_id}_default.jpg"
            (stocks_dir / fname).write_bytes(resp.content)
            summary_lines.append(
                f"| `{fname}` | {stock_id} | off | fine | {params.effective_paper() or 'scan_film'} | "
                f"{dims} | {'Yes' if icc_ok else 'NO'} | {compute_s:.2f} |"
            )

        # 2. Grain triptych (off / fine / standard) on Kodak Portra 160
        for grain_lvl in ("off", "fine", "standard"):
            params = RenderParams(
                stock="kodak_portra_160",
                halation="off",
                grain=grain_lvl,  # type: ignore[arg-type]
                paper="kodak_endura",
                output_mode="print",
            )
            print(f"-> Rendering Portra 160 24MP grain={grain_lvl} ...")
            resp, _ = _post_render(client, render_url, dng_path, dng_bytes, params, headers)
            dims, icc_ok = _verify_jpeg_srgb(resp.content)
            compute_s = float(resp.headers.get("X-Compute-Seconds", "0"))
            fname = f"kodak_portra_160_24mp_grain_{grain_lvl}.jpg"
            (stocks_dir / fname).write_bytes(resp.content)
            summary_lines.append(
                f"| `{fname}` | kodak_portra_160 | off | {grain_lvl} | kodak_endura | "
                f"{dims} | {'Yes' if icc_ok else 'NO'} | {compute_s:.2f} |"
            )

    report_path = out_dir / "stocks_report.md"
    report_path.write_text("\n".join(summary_lines) + "\n", encoding="utf-8")
    print(f"\nSaved stock calibration report -> {report_path}")


def main() -> None:
    _load_dotenv_into_env(Path.cwd() / ".env")

    parser = argparse.ArgumentParser(description="Stage 0 Modal Film Lab benchmark harness.")
    parser.add_argument(
        "--mode",
        choices=["auth-check", "hardware", "stocks"],
        required=True,
        help="Benchmark mode to run.",
    )
    parser.add_argument("--dng", type=Path, help="Path to Leica M10 sample DNG.")
    parser.add_argument("--probe-url", default=os.environ.get("MODAL_HEALTH_URL", ""))
    parser.add_argument("--t4-url", default=os.environ.get("MODAL_ENDPOINT_URL", ""))
    parser.add_argument("--l4-url", default="")
    parser.add_argument("--cpu-url", default="")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args()

    if args.mode == "auth-check":
        if not args.probe_url:
            raise SystemExit("--probe-url (or MODAL_HEALTH_URL) is required for auth-check")
        run_auth_check(args.probe_url, args.t4_url or None)
        return

    if not args.dng or not args.dng.exists():
        raise SystemExit("--dng must point to an existing .DNG file")

    if args.mode == "hardware":
        endpoints: list[tuple[str, str, str]] = []
        if args.t4_url:
            endpoints.append(("t4_cuda", args.t4_url, "gpu_t4_cuda"))
        if args.l4_url:
            endpoints.append(("l4_cuda", args.l4_url, "gpu_l4_cuda"))
        if args.cpu_url:
            endpoints.append(("cpu_8vcpu_f64", args.cpu_url, "cpu_8vcpu_f64"))
        if not endpoints:
            raise SystemExit("Provide at least one of --t4-url, --l4-url, --cpu-url")
        run_hardware_benchmark(args.dng, endpoints, args.out_dir)
    elif args.mode == "stocks":
        if not args.t4_url:
            raise SystemExit("--t4-url (or MODAL_ENDPOINT_URL) is required for stocks mode")
        run_stocks_calibration(args.dng, args.t4_url, args.out_dir)


if __name__ == "__main__":
    main()
