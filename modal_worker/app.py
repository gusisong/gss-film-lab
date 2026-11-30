"""Modal Serverless stateless spectral rendering endpoints for GSS Personal Film Lab.

Hard operational guardrails enforced here (agent.md §3, ADR-002, ADR-008):
- requires_proxy_auth=True on EVERY FastAPI endpoint (edge-level 401 blocking)
- scaledown_window=20s (locked 15-30s)
- max_containers=4 (locked 3-5)
- timeout=120s (< 150s Modal HTTP limit)
- NO region pinning, NO non_preemptible instances, NO scheduled heartbeat probes
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Annotated

import modal
from fastapi import File, Form, HTTPException, Response, UploadFile
from pydantic import ValidationError

from modal_worker import SPEKTRAFILM_COMMIT, SPEKTRAFILM_REPO, WORKER_VERSION
from modal_worker.pipeline import (
    MAX_UPLOAD_BYTES,
    InvalidDngError,
    PayloadTooLargeError,
    RenderExecutionError,
    render_dng_bytes,
)
from modal_worker.schema import RenderParams

APP_NAME = "gss-film-lab"
SCALEDOWN_WINDOW_SECONDS = 20
MAX_CONTAINERS = 4
TIMEOUT_SECONDS = 120

_LOCAL_DIR = Path(__file__).resolve().parent
_CONTAINER_BOOT_MONOTONIC = time.monotonic()
_CONTAINERS_HANDLED = 0

app = modal.App(name=APP_NAME)

probe_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("fastapi[standard]>=0.115,<1", "pydantic>=2.7,<3")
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
        "libraw-dev",
        "libopenblas-dev",
        "cuda-nvrtc-12-4",
    )
    .run_commands(
        "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal",
        f"git clone {SPEKTRAFILM_REPO} /tmp/spektrafilm-rs && cd /tmp/spektrafilm-rs && git checkout {SPEKTRAFILM_COMMIT}",
        'export PATH="/root/.cargo/bin:$PATH" && cd /tmp/spektrafilm-rs && '
        "cargo build --release -p spektrafilm-cli --bin spektrafilm --features spektrafilm-gpu/cuda-backend && "
        "cargo build --release -p spektrafilm-cli --bin spektrafilm-f64 --features precision-f64 && "
        "cp target/release/spektrafilm /usr/local/bin/spektrafilm && "
        "cp target/release/spektrafilm-f64 /usr/local/bin/spektrafilm-f64 && "
        "mkdir -p /opt/spektrafilm && cp -r data /opt/spektrafilm/data && "
        "rm -rf /tmp/spektrafilm-rs /root/.cargo /root/.rustup",
    )
    .pip_install(
        "fastapi[standard]>=0.115,<1",
        "python-multipart>=0.0.9",
        "pydantic>=2.7,<3",
        "rawpy>=0.21",
        "numpy>=1.26,<3",
        "Pillow>=10.4",
        "tifffile>=2024.5.22",
    )
    .add_local_file(
        str(_LOCAL_DIR / "profiles" / "fujifilm_velvia_50.json"),
        remote_path="/opt/spektrafilm/data/profiles/fujifilm_velvia_50.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR / "profiles" / "house_calibration.json"),
        remote_path="/opt/spektrafilm/house_calibration.json",
        copy=True,
    )
    .add_local_python_source("modal_worker")
)


async def _handle_render_request(
    file: UploadFile,
    params_json: str,
    job_id: str,
    *,
    hardware_profile: str,
    binary_path: str,
    backend: str,
) -> Response:
    global _CONTAINERS_HANDLED

    clean_job_id = job_id.strip()
    if not clean_job_id or len(clean_job_id) > 128:
        raise HTTPException(status_code=422, detail="job_id must be 1..128 chars.")

    try:
        raw_params = json.loads(params_json)
        params = RenderParams.model_validate(raw_params)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid params_json: {exc}") from exc

    dng_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(dng_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Upload exceeds {MAX_UPLOAD_BYTES} bytes (60 MiB) limit.",
        )

    is_warm = _CONTAINERS_HANDLED > 0
    cold_start_seconds = 0.0 if is_warm else max(0.0, time.monotonic() - _CONTAINER_BOOT_MONOTONIC)
    _CONTAINERS_HANDLED += 1

    try:
        out = render_dng_bytes(
            dng_bytes,
            params,
            binary_path=binary_path,
            backend=backend,
            data_dir="/opt/spektrafilm/data",
            calibration_path="/opt/spektrafilm/house_calibration.json",
        )
    except PayloadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except InvalidDngError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RenderExecutionError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    headers = {
        "X-Compute-Seconds": f"{out.compute_seconds:.4f}",
        "X-Decode-Seconds": f"{out.decode_seconds:.4f}",
        "X-Engine-Seconds": f"{out.engine_seconds:.4f}",
        "X-Encode-Seconds": f"{out.encode_seconds:.4f}",
        "X-Cold-Start-Seconds": f"{cold_start_seconds:.4f}",
        "X-Container-Warm": "true" if is_warm else "false",
        "X-Hardware-Profile": hardware_profile,
        "X-Backend-Used": out.backend_used,
        "X-Engine-Version": out.engine_version,
        "X-Profile-Hash": out.profile_hash,
        "X-Job-Id": clean_job_id,
        "X-Output-Dimensions": f"{out.width}x{out.height}",
    }
    return Response(content=out.jpeg_bytes, media_type="image/jpeg", headers=headers)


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
        "spektrafilm_commit": SPEKTRAFILM_COMMIT,
    }


@app.function(
    image=render_image,
    gpu="T4",
    cpu=2.0,
    memory=16384,
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def render_frame(
    file: Annotated[UploadFile, File(...)],
    params_json: Annotated[str, Form(...)],
    job_id: Annotated[str, Form(...)],
) -> Response:
    """Primary stateless render endpoint (NVIDIA T4 + CUDA f32 backend)."""
    return await _handle_render_request(
        file,
        params_json,
        job_id,
        hardware_profile="gpu_t4_cuda",
        binary_path="/usr/local/bin/spektrafilm",
        backend="cuda",
    )


@app.function(
    image=render_image,
    cpu=4.0,  # 4 physical cores = 8 vCPUs on Modal
    memory=16384,
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def bench_cpu_8vcpu(
    file: Annotated[UploadFile, File(...)],
    params_json: Annotated[str, Form(...)],
    job_id: Annotated[str, Form(...)],
) -> Response:
    """Stage 0 comparison endpoint: 8 vCPU (4 physical cores) f64 CPU backend."""
    return await _handle_render_request(
        file,
        params_json,
        job_id,
        hardware_profile="cpu_8vcpu_f64",
        binary_path="/usr/local/bin/spektrafilm-f64",
        backend="cpu",
    )


@app.function(
    image=render_image,
    gpu="L4",
    cpu=2.0,
    memory=16384,
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def bench_gpu_l4(
    file: Annotated[UploadFile, File(...)],
    params_json: Annotated[str, Form(...)],
    job_id: Annotated[str, Form(...)],
) -> Response:
    """Stage 0 comparison endpoint: NVIDIA L4 + CUDA f32 backend."""
    return await _handle_render_request(
        file,
        params_json,
        job_id,
        hardware_profile="gpu_l4_cuda",
        binary_path="/usr/local/bin/spektrafilm",
        backend="cuda",
    )
