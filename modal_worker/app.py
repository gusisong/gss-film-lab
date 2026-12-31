"""Modal Serverless stateless spectral rendering endpoints for GSS Personal Film Lab (Path C: Vogel + llvmpipe).

Hard operational guardrails enforced here (agent.md §3, ADR-002, ADR-007, ADR-008, ADR-057):
- Two-stage zero-idle transfer: DNG staged via modal.Volume v2, lightweight JSON trigger
  wakes/runs compute and unlinks + commits staged file in finally.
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

from modal_worker import (
    FLATBUFFERS_VERSION,
    FOTUFILM_COMMIT,
    FOTUFILM_REPO,
    LIBULTRAHDR_TAG,
    SLANG_VERSION,
    WORKER_VERSION,
)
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
_SLANG_URL = f"https://github.com/shader-slang/slang/releases/download/v{SLANG_VERSION}/slang-{SLANG_VERSION}-linux-x86_64-glibc-2.27.tar.gz"
_FLATC_URL = f"https://github.com/google/flatbuffers/releases/download/v{FLATBUFFERS_VERSION}/Linux.flatc.binary.g++-13.zip"
_CONTAINER_BOOT_MONOTONIC = time.monotonic()
_CONTAINERS_HANDLED = 0

app = modal.App(name=APP_NAME)
staging_vol = modal.Volume.from_name(STAGING_VOLUME_NAME, create_if_missing=True, version=2)

probe_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("fastapi[standard]>=0.115,<1", "pydantic>=2.7,<3")
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "stock_catalog.json"),
        remote_path="/opt/vogel/shared/stock_catalog.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "output_media_catalog.json"),
        remote_path="/opt/vogel/shared/output_media_catalog.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "optical_filters_catalog.json"),
        remote_path="/opt/vogel/shared/optical_filters_catalog.json",
        copy=True,
    )
    .add_local_python_source("modal_worker")
)

render_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install(
        "build-essential",
        "clang",
        "cmake",
        "ninja-build",
        "git",
        "curl",
        "unzip",
        "ca-certificates",
        "pkg-config",
        "libvulkan1",
        "libvulkan-dev",
        "mesa-vulkan-drivers",
        "vulkan-tools",
        "libjpeg62-turbo-dev",
        "libimage-exiftool-perl",
    )
    .run_commands(
        f"curl -fsSL '{_SLANG_URL}' -o /tmp/slang.tar.gz && "
        "mkdir -p /opt/slang && tar -xzf /tmp/slang.tar.gz -C /opt/slang && rm /tmp/slang.tar.gz && "
        "ln -sf /opt/slang/bin/slangc /usr/local/bin/slangc",
        f"curl -fsSL '{_FLATC_URL}' -o /tmp/flatc.zip && unzip -q /tmp/flatc.zip -d /usr/local/bin && "
        "chmod +x /usr/local/bin/flatc && rm /tmp/flatc.zip && "
        f"curl -fsSL 'https://github.com/google/flatbuffers/archive/refs/tags/v{FLATBUFFERS_VERSION}.tar.gz' "
        f"| tar -xz -C /tmp && cp -r /tmp/flatbuffers-{FLATBUFFERS_VERSION}/include/flatbuffers /usr/local/include/ && "
        f"rm -rf /tmp/flatbuffers-{FLATBUFFERS_VERSION}",
        f"git clone --depth 1 --branch {LIBULTRAHDR_TAG} https://github.com/google/libultrahdr.git /tmp/uhdr && "
        "cmake -S /tmp/uhdr -B /tmp/uhdr/build -G Ninja -DCMAKE_BUILD_TYPE=Release "
        "-DUHDR_BUILD_EXAMPLES=ON -DUHDR_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=ON "
        "-DUHDR_WRITE_XMP=ON -DUHDR_WRITE_ISO=ON && "
        "cmake --build /tmp/uhdr/build --parallel && "
        "cp /tmp/uhdr/build/ultrahdr_app /usr/local/bin/ultrahdr_app && "
        "cp /tmp/uhdr/build/libuhdr.so* /usr/local/lib/ && "
        "cp /tmp/uhdr/ultrahdr_api.h /usr/local/include/ && ldconfig && "
        "rm -rf /tmp/uhdr",
        f"git clone --filter=blob:none {FOTUFILM_REPO} /opt/ff && cd /opt/ff && git checkout {FOTUFILM_COMMIT} && "
        "cmake -S film-engine -B /opt/vogel/build -G Ninja -DCMAKE_BUILD_TYPE=Release "
        "-DCMAKE_CXX_COMPILER=clang++ -DCMAKE_C_COMPILER=clang "
        "-DFILM_ENABLE_VULKAN=ON -DFILM_BUILD_TOOLS=ON -DFILM_BUILD_TESTS=OFF "
        "-DFILM_OPEN_STOCKS_DIR=/opt/ff/Sources/FotufilmCore/Stocks "
        "-DFILM_V2383_SWIFT=/opt/ff/Sources/FotufilmCore/Vision2383PrintSpectra.swift && "
        "cmake --build /opt/vogel/build --parallel && "
        "mkdir -p /opt/vogel/assets /opt/vogel/shaders && "
        "cp /opt/vogel/build/assets/full_catalog.ffpack /opt/vogel/assets/ && "
        "cp /opt/ff/Sources/FotufilmCore/Resources/rec2020-reflectance-prior.coeff /opt/vogel/assets/ && "
        "cp -r /opt/vogel/build/shaders/spirv /opt/vogel/shaders/",
    )
    .pip_install(
        "fastapi[standard]>=0.115,<1",
        "python-multipart>=0.0.9",
        "pydantic>=2.7,<3",
        "rawpy>=0.23",
        "numpy>=1.26",
        "Pillow>=10.4",
    )
    .add_local_file(
        str(_LOCAL_DIR / "vogel_runner.cpp"),
        remote_path="/opt/vogel/vogel_runner.cpp",
        copy=True,
    )
    .run_commands(
        "clang++ -std=c++20 -O2 /opt/vogel/vogel_runner.cpp "
        "-I/opt/ff/film-engine/include -I/opt/vogel/build/generated/include -I/usr/local/include "
        "-DFILM_ENABLE_VULKAN=1 "
        "/opt/vogel/build/libFilmSession.a /opt/vogel/build/libFilmGraph.a "
        "/opt/vogel/build/libFilmCompute.a /opt/vogel/build/libFilmAssets.a "
        "-lpthread -ldl -o /usr/local/bin/vogel_runner && "
        "rm -rf /opt/ff /opt/vogel/build"
    )
    .add_local_file(
        str(_LOCAL_DIR / "profiles" / "vogel_defaults.json"),
        remote_path="/opt/vogel/vogel_defaults.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "stock_catalog.json"),
        remote_path="/opt/vogel/shared/stock_catalog.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "output_media_catalog.json"),
        remote_path="/opt/vogel/shared/output_media_catalog.json",
        copy=True,
    )
    .add_local_file(
        str(_LOCAL_DIR.parent / "shared" / "optical_filters_catalog.json"),
        remote_path="/opt/vogel/shared/optical_filters_catalog.json",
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
            defaults_path="/opt/vogel/vogel_defaults.json",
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
        "X-Hdr-Gainmap": "true" if out.hdr_enabled else "false",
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
            "hdr_enabled": out.hdr_enabled,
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
    """Lightweight CPU health probe invoked only manually by user."""
    return {
        "status": "ok",
        "app": APP_NAME,
        "worker_version": WORKER_VERSION,
        "engine": "vogel-llvmpipe",
        "fotufilm_commit": FOTUFILM_COMMIT,
    }


@app.function(
    image=render_image,
    cpu=8.0,  # 8 physical cores = 16 vCPUs on Modal (Path C locked in M0.1)
    memory=16384,
    volumes={str(STAGING_MOUNT_PATH): staging_vol},
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    max_containers=MAX_CONTAINERS,
    timeout=TIMEOUT_SECONDS,
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def render_frame(payload: RenderJobRequest) -> Response:
    """Primary stateless render endpoint (Path C: 16 vCPU + Mesa llvmpipe Vulkan + Vogel)."""
    return await _handle_render_request(
        payload,
        hardware_profile="cpu_16vcpu_vogel",
        binary_path="/usr/local/bin/vogel_runner",
        backend="vulkan-llvmpipe",
    )
