"""Modal Serverless stateless spectral rendering endpoints for GSS Personal Film Lab.

Hard operational guardrails enforced here (agent.md §3, ADR-002, ADR-007, ADR-008):
- Two-stage zero-GPU-idle transfer: DNG staged via modal.Volume, then lightweight
  JSON trigger wakes/runs compute and unlinks + commits staged file in finally.
- requires_proxy_auth=True on EVERY FastAPI endpoint (edge-level 401 blocking)
- scaledown_window=20s (locked 15-30s)
- max_containers=4 (locked 3-5)
- timeout=120s (< 150s Modal HTTP limit)
- NO region pinning, NO non_preemptible instances, NO scheduled heartbeat probes
"""

from __future__ import annotations

import contextlib
import time
from pathlib import Path

import modal
from fastapi import HTTPException
from fastapi.responses import JSONResponse, Response

from modal_worker import NEGS_COMMIT, NEGS_REPO, WORKER_VERSION
from modal_worker.pipeline import (
    MAX_UPLOAD_BYTES,
    InvalidDngError,
    PayloadTooLargeError,
    RenderExecutionError,
    render_dng_bytes,
)
from modal_worker.schema import STAGING_VOLUME_NAME, RenderJobRequest

APP_NAME = "gss-film-lab"
SCALEDOWN_WINDOW_SECONDS = 20
MAX_CONTAINERS = 4
TIMEOUT_SECONDS = 120
STAGING_MOUNT_PATH = Path("/staging")

_LOCAL_DIR = Path(__file__).resolve().parent
_CONTAINER_BOOT_MONOTONIC = time.monotonic()
_CONTAINERS_HANDLED = 0

app = modal.App(name=APP_NAME)
staging_vol = modal.Volume.from_name(STAGING_VOLUME_NAME, create_if_missing=True, version=2)

probe_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("fastapi[standard]>=0.115,<1", "pydantic>=2.7,<3")
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "stock_catalog.json"),
        remote_path="/opt/spektrafilm/shared/stock_catalog.json",
        copy=True,
    )
    .add_local_python_source("modal_worker")
)

render_image = (
    modal.Image.from_registry(
        "nvidia/cuda:12.4.1-base-ubuntu22.04", add_python="3.12"
    )
    .apt_install(
        "build-essential",
        "gfortran",
        "cmake",
        "pkg-config",
        "git",
        "curl",
        "ca-certificates",
        "libopenblas-dev",
        "cuda-nvrtc-12-4",
    )
    .run_commands(
        "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal",
        f"git clone {NEGS_REPO} /tmp/negs && cd /tmp/negs && git checkout {NEGS_COMMIT}",
        'export PATH="/root/.cargo/bin:$PATH" && cd /tmp/negs && '
        "cargo build --release -p spektrafilm-cli --bin spektrafilm --features spektrafilm-gpu/cuda-backend && "
        "cargo build --release -p spektrafilm-cli --bin spektrafilm-f64 --features precision-f64 && "
        "cp target/release/spektrafilm /usr/local/bin/spektrafilm && "
        "cp target/release/spektrafilm-f64 /usr/local/bin/spektrafilm-f64 && "
        "mkdir -p /opt/spektrafilm && cp -r data /opt/spektrafilm/data && "
        "rm -rf /tmp/negs /root/.cargo /root/.rustup",
    )
    .pip_install(
        "fastapi[standard]>=0.115,<1",
        "python-multipart>=0.0.9",
        "pydantic>=2.7,<3",
        "Pillow>=10.4",
    )
    .add_local_file(
        str(_LOCAL_DIR / "profiles" / "house_calibration.json"),
        remote_path="/opt/spektrafilm/house_calibration.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "stock_catalog.json"),
        remote_path="/opt/spektrafilm/shared/stock_catalog.json",
        copy=True,
    )
    .add_local_python_source("modal_worker")
)


async def _handle_render_request(
    payload: RenderJobRequest,
    *,
    hardware_profile: str,
    binary_path: str,
    backend: str,
) -> Response:
    global _CONTAINERS_HANDLED

    clean_job_id = payload.job_id.strip()
    if not clean_job_id:
        raise HTTPException(status_code=422, detail="job_id must not be empty.")

    is_warm = _CONTAINERS_HANDLED > 0
    cold_start_seconds = (
        0.0 if is_warm else max(0.0, time.monotonic() - _CONTAINER_BOOT_MONOTONIC)
    )
    _CONTAINERS_HANDLED += 1

    staged_path = STAGING_MOUNT_PATH / payload.staging_key
    output_path = STAGING_MOUNT_PATH / payload.output_key
    t_stage0 = time.perf_counter()
    await staging_vol.reload.aio()

    try:
        if not staged_path.exists():
            raise HTTPException(
                status_code=404,
                detail=f"Staged DNG not found: {payload.staging_key}",
            )

        staged_size = staged_path.stat().st_size
        if staged_size > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"Staged file exceeds {MAX_UPLOAD_BYTES} bytes (60 MiB) limit.",
            )

        dng_bytes = staged_path.read_bytes()
        staging_read_seconds = time.perf_counter() - t_stage0

        out = render_dng_bytes(
            dng_bytes,
            payload.params,
            binary_path=binary_path,
            backend=backend,
            data_dir="/opt/spektrafilm/data",
            calibration_path="/opt/spektrafilm/house_calibration.json",
            calibration_overrides=payload.calibration_overrides,
        )

        t_write0 = time.perf_counter()
        if payload.return_inline:
            if not payload.keep_staged:
                staged_path.unlink(missing_ok=True)
                with contextlib.suppress(OSError):
                    staged_path.parent.rmdir()
                await staging_vol.commit.aio()
        else:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_bytes(out.jpeg_bytes)
            if not payload.keep_staged:
                staged_path.unlink(missing_ok=True)
            await staging_vol.commit.aio()
        staging_write_seconds = time.perf_counter() - t_write0
    except PayloadTooLargeError as exc:
        if not payload.keep_staged:
            staged_path.unlink(missing_ok=True)
            await staging_vol.commit.aio()
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except InvalidDngError as exc:
        if not payload.keep_staged:
            staged_path.unlink(missing_ok=True)
            await staging_vol.commit.aio()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RenderExecutionError as exc:
        if not payload.keep_staged:
            staged_path.unlink(missing_ok=True)
            await staging_vol.commit.aio()
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    headers = {
        "X-Staging-Read-Seconds": f"{staging_read_seconds:.4f}",
        "X-Staging-Write-Seconds": f"{staging_write_seconds:.4f}",
        "X-Compute-Seconds": f"{out.compute_seconds:.4f}",
        "X-Decode-Seconds": f"{out.decode_seconds:.4f}",
        "X-Engine-Seconds": f"{out.engine_seconds:.4f}",
        "X-Encode-Seconds": f"{out.encode_seconds:.4f}",
        "X-Cold-Start-Seconds": f"{cold_start_seconds:.4f}",
        "X-Container-Warm": "true" if is_warm else "false",
        "X-Hardware-Profile": hardware_profile,
        "X-Backend-Used": out.backend_used,
        "X-Engine-Version": out.engine_version,
        "X-Engine-Commit": out.engine_commit,
        "X-Profile-Hash": out.profile_hash,
        "X-Job-Id": clean_job_id,
        "X-Output-Dimensions": f"{out.width}x{out.height}",
        "X-Output-Width": str(out.width),
        "X-Output-Height": str(out.height),
    }
    if payload.return_inline:
        return Response(
            content=out.jpeg_bytes,
            media_type="image/jpeg",
            headers=headers,
        )
    return JSONResponse(
        content={
            "job_id": clean_job_id,
            "output_key": payload.output_key,
            "width": out.width,
            "height": out.height,
            "jpeg_bytes": len(out.jpeg_bytes),
            "backend_used": out.backend_used,
            "engine_commit": out.engine_commit,
            "compute_seconds": round(out.compute_seconds, 4),
            "staging_read_seconds": round(staging_read_seconds, 4),
            "staging_write_seconds": round(staging_write_seconds, 4),
        },
        headers=headers,
    )


@app.function(
    image=probe_image,
    cpu=0.25,
    memory=256,
    scaledown_window=15,
    max_containers=1,
    timeout=30,
)
@modal.fastapi_endpoint(method="GET", requires_proxy_auth=True)
async def health_probe() -> dict[str, object]:
    """Lightweight GPU-free health probe invoked only manually by user."""
    return {
        "status": "ok",
        "app": APP_NAME,
        "worker_version": WORKER_VERSION,
        "negs_commit": NEGS_COMMIT,
    }


@app.function(
    image=render_image,
    gpu="T4",
    cpu=2.0,
    memory=16384,
    volumes={str(STAGING_MOUNT_PATH): staging_vol},
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def render_frame(payload: RenderJobRequest) -> Response:
    """Primary stateless render endpoint (NVIDIA T4 + CUDA f32 backend)."""
    return await _handle_render_request(
        payload,
        hardware_profile="gpu_t4_cuda",
        binary_path="/usr/local/bin/spektrafilm",
        backend="cuda",
    )


@app.function(
    image=render_image,
    cpu=4.0,  # 4 physical cores = 8 vCPUs on Modal
    memory=16384,
    volumes={str(STAGING_MOUNT_PATH): staging_vol},
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def bench_cpu_8vcpu(payload: RenderJobRequest) -> Response:
    """Stage 0 comparison endpoint: 8 vCPU (4 physical cores) f64 CPU backend."""
    return await _handle_render_request(
        payload,
        hardware_profile="cpu_8vcpu_f64",
        binary_path="/usr/local/bin/spektrafilm-f64",
        backend="cpu",
    )


@app.function(
    image=render_image,
    gpu="L4",
    cpu=2.0,
    memory=16384,
    volumes={str(STAGING_MOUNT_PATH): staging_vol},
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def bench_gpu_l4(payload: RenderJobRequest) -> Response:
    """Stage 0 comparison endpoint: NVIDIA L4 + CUDA f32 backend."""
    return await _handle_render_request(
        payload,
        hardware_profile="gpu_l4_cuda",
        binary_path="/usr/local/bin/spektrafilm",
        backend="cuda",
    )
