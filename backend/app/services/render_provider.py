"""RenderProvider abstraction, MockRenderProvider, and ModalRenderProvider (ADR-001, ADR-002, ADR-007)."""

from __future__ import annotations

import asyncio
import contextlib
import functools
import hashlib
import io
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import httpx
from PIL import Image, ImageCms, ImageDraw

from app.config import Settings
from app.schemas import STOCK_CATALOG, DarkroomParams

OutputMode = Literal["contact", "print"]


class RenderAuthError(RuntimeError):
    """Raised on 401/402/403 from Modal edge/billing — must halt entire queue."""

    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        super().__init__(detail)


class RenderTransientError(RuntimeError):
    """Raised on network/timeout/5xx errors eligible for exponential backoff retry."""


@dataclass(frozen=True)
class RenderResult:
    jpeg_bytes: bytes
    width: int
    height: int
    hardware_profile: str
    backend_used: str
    engine_version: str
    profile_hash: str
    compute_seconds: float
    cold_start_seconds: float
    engine_commit: str = ""


class RenderProvider(ABC):
    """Abstract film rendering backend (Modal Serverless or offline Mock)."""

    @abstractmethod
    async def render(
        self,
        *,
        job_id: str,
        dng_path: Path,
        params: DarkroomParams,
        output_mode: OutputMode,
    ) -> RenderResult:
        """Render a raw DNG file into an sRGB ICC JPEG."""

    @abstractmethod
    async def probe_health(self) -> tuple[bool, float, dict[str, Any]]:
        """Execute a single manual GPU-free health probe and return (ok, latency_ms, payload)."""


@functools.lru_cache(maxsize=1)
def _srgb_icc_bytes() -> bytes:
    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


_STOCK_PREVIEW_RGB: dict[str, tuple[int, int, int]] = {
    "fuji_provia_100f": (72, 118, 124),
    "kodak_ektachrome_e100": (68, 102, 140),
    "fuji_velvia_50": (138, 66, 98),
    "kodak_portra_160": (166, 134, 96),
    "kodak_portra_400": (158, 122, 82),
    "kodak_portra_800": (154, 114, 72),
    "kodak_ektar_100": (176, 84, 62),
    "kodak_gold_200": (174, 136, 74),
    "kodak_ultramax_400": (168, 108, 68),
    "kodak_aerocolor_iv_2460": (156, 94, 78),
    "fuji_pro_400h": (92, 142, 126),
    "fuji_superia_xtra_400": (74, 132, 98),
    "fuji_c200": (96, 144, 88),
    "harman_phoenix_200": (166, 82, 66),
    "cinestill_400d": (168, 114, 78),
    "cinestill_800t": (58, 114, 132),
    "kodak_vision3_50d": (172, 144, 88),
    "kodak_vision3_250d": (150, 118, 84),
    "kodak_vision3_200t": (76, 118, 130),
    "kodak_vision3_500t": (68, 96, 130),
    "ilford_fp4_plus": (118, 120, 122),
    "ilford_hp5_plus": (112, 114, 116),
    "ilford_delta_3200": (92, 94, 98),
    "kodak_tmax_100": (124, 122, 116),
    "kodak_trix_400": (104, 102, 98),
    "kodak_double_x_5222": (108, 106, 100),
    "fuji_acros_100_ii": (110, 118, 114),
}


class MockRenderProvider(RenderProvider):
    """Offline zero-cost RenderProvider for unit tests and local development."""

    def __init__(
        self,
        *,
        print_dimensions: tuple[int, int] = (5976, 3992),
        simulated_compute_seconds: float = 0.05,
    ) -> None:
        self.print_dimensions = print_dimensions
        self.simulated_compute_seconds = simulated_compute_seconds
        self.calls: list[dict[str, Any]] = []
        self.next_error: Exception | None = None

    async def render(
        self,
        *,
        job_id: str,
        dng_path: Path,
        params: DarkroomParams,
        output_mode: OutputMode,
    ) -> RenderResult:
        norm = params.normalized()
        self.calls.append(
            {
                "job_id": job_id,
                "dng_path": str(dng_path),
                "stock": norm.stock,
                "output_mode": output_mode,
            }
        )
        if self.next_error is not None:
            err = self.next_error
            self.next_error = None
            raise err

        width, height = (1200, 800) if output_mode == "contact" else self.print_dimensions
        base_rgb = _STOCK_PREVIEW_RGB.get(norm.stock, (128, 112, 96))
        ev_factor = max(0.35, min(1.65, 1.0 + norm.exposure_ev * 0.22))
        if STOCK_CATALOG[norm.stock].is_bw:
            lum = int(max(16, min(235, sum(base_rgb) / 3 * ev_factor)))
            fill = (lum, lum, lum)
        else:
            fill = tuple(int(max(12, min(240, c * ev_factor))) for c in base_rgb)  # type: ignore[assignment]

        img = Image.new("RGB", (width, height), color=fill)
        draw = ImageDraw.Draw(img)
        draw.rectangle(
            [(width // 10, height // 10), (width * 9 // 10, height * 9 // 10)],
            outline=(235, 224, 200),
            width=max(2, width // 400),
        )
        buf = io.BytesIO()
        quality = 88 if output_mode == "contact" else 92
        img.save(
            buf,
            format="JPEG",
            quality=quality,
            subsampling=0,
            icc_profile=_srgb_icc_bytes(),
        )
        p_hash = hashlib.sha256(norm.model_dump_json().encode("utf-8")).hexdigest()[:12]
        return RenderResult(
            jpeg_bytes=buf.getvalue(),
            width=width,
            height=height,
            hardware_profile="mock_cpu",
            backend_used="mock",
            engine_version="mock/1.0",
            profile_hash=p_hash,
            compute_seconds=self.simulated_compute_seconds,
            cold_start_seconds=0.0,
            engine_commit="mock-91bf26d842",
        )

    async def probe_health(self) -> tuple[bool, float, dict[str, Any]]:
        return True, 1.2, {"status": "ok", "provider": "mock"}


class ModalRenderProvider(RenderProvider):
    """Production stateless Modal Serverless provider using symmetric Volume v2 staging."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._last_gc_monotonic: float = 0.0

    def _headers(self) -> dict[str, str]:
        return {
            "Modal-Key": self.settings.modal_proxy_key,
            "Modal-Secret": self.settings.modal_proxy_secret,
        }

    def _staging_volume(self, *, create_if_missing: bool = False):
        import modal

        return modal.Volume.from_name(
            self.settings.modal_staging_volume,
            create_if_missing=create_if_missing,
            version=2,
        )

    def cleanup_stale_volume_jobs_sync(self, max_age_seconds: int = 7200) -> int:
        """Piggyback cleanup of orphan `/jobs/{job_id}` directories older than 2 hours."""
        removed = 0
        with contextlib.suppress(Exception):
            vol = self._staging_volume(create_if_missing=False)
            now = time.time()
            entries = vol.listdir("/jobs")
            for entry in entries:
                mtime = getattr(entry, "mtime", 0) or 0
                path = getattr(entry, "path", "")
                if path and mtime > 0 and (now - float(mtime)) > max_age_seconds:
                    norm_path = path if path.startswith("/") else f"/{path}"
                    with contextlib.suppress(Exception):
                        vol.remove_file(norm_path, recursive=True)
                        removed += 1
        return removed

    def _upload_sync(self, dng_path: Path, staging_key: str) -> None:
        now = time.monotonic()
        if (now - self._last_gc_monotonic) > 1800.0:
            self._last_gc_monotonic = now
            self.cleanup_stale_volume_jobs_sync(max_age_seconds=7200)

        vol = self._staging_volume(create_if_missing=True)
        with vol.batch_upload(force=True) as batch:
            batch.put_file(str(dng_path), f"/{staging_key}")

    def _download_and_cleanup_sync(self, job_id: str, output_key: str) -> bytes:
        vol = self._staging_volume(create_if_missing=False)
        buf = io.BytesIO()
        try:
            vol.read_file_into_fileobj(f"/{output_key}", buf)
            return buf.getvalue()
        finally:
            with contextlib.suppress(Exception):
                vol.remove_file(f"/jobs/{job_id}", recursive=True)

    def _cleanup_job_sync(self, job_id: str) -> None:
        vol = self._staging_volume(create_if_missing=False)
        with contextlib.suppress(Exception):
            vol.remove_file(f"/jobs/{job_id}", recursive=True)

    async def render(
        self,
        *,
        job_id: str,
        dng_path: Path,
        params: DarkroomParams,
        output_mode: OutputMode,
    ) -> RenderResult:
        if not self.settings.modal_endpoint_url:
            raise RenderAuthError(401, "MODAL_ENDPOINT_URL is not configured.")
        if (
            not self.settings.modal_proxy_key
            or not self.settings.modal_proxy_secret
            or self.settings.modal_proxy_key.startswith("wk-replace")
        ):
            raise RenderAuthError(401, "Modal Proxy Auth credentials are not configured.")

        norm = params.normalized()
        staging_key = f"jobs/{job_id}/input.DNG"
        output_key = f"jobs/{job_id}/output.jpg"

        await asyncio.to_thread(self._upload_sync, dng_path, staging_key)

        payload = {
            "job_id": job_id,
            "staging_key": staging_key,
            "output_key": output_key,
            "params": {
                **norm.model_dump(),
                "output_mode": output_mode,
                "use_luts": True,
            },
            "keep_staged": False,
        }

        try:
            async with httpx.AsyncClient(
                timeout=float(self.settings.modal_timeout_seconds),
                follow_redirects=True,
            ) as client:
                resp = await client.post(
                    self.settings.modal_endpoint_url,
                    headers=self._headers(),
                    json=payload,
                )
        except (httpx.TimeoutException, httpx.RequestError) as exc:
            await asyncio.to_thread(self._cleanup_job_sync, job_id)
            raise RenderTransientError(f"Modal request failed: {exc}") from exc

        if resp.status_code in (401, 402, 403):
            await asyncio.to_thread(self._cleanup_job_sync, job_id)
            raise RenderAuthError(
                resp.status_code,
                f"Modal rejected request with HTTP {resp.status_code}",
            )
        if resp.status_code >= 500:
            await asyncio.to_thread(self._cleanup_job_sync, job_id)
            raise RenderTransientError(
                f"Modal returned HTTP {resp.status_code}: {resp.text[:300]}"
            )
        if resp.status_code >= 400:
            await asyncio.to_thread(self._cleanup_job_sync, job_id)
            raise RenderTransientError(
                f"Modal rejected payload HTTP {resp.status_code}: {resp.text[:300]}"
            )

        body = resp.json()
        jpeg_bytes = await asyncio.to_thread(self._download_and_cleanup_sync, job_id, output_key)
        compute_seconds = float(
            resp.headers.get("X-Compute-Seconds", body.get("compute_seconds", 0.0))
        )
        cold_start_seconds = float(resp.headers.get("X-Cold-Start-Seconds", 0.0))
        return RenderResult(
            jpeg_bytes=jpeg_bytes,
            width=int(body.get("width", 0)),
            height=int(body.get("height", 0)),
            hardware_profile=resp.headers.get("X-Hardware-Profile", "gpu_t4_cuda"),
            backend_used=resp.headers.get("X-Backend-Used", "cuda"),
            engine_version=resp.headers.get("X-Engine-Version", "negs"),
            profile_hash=resp.headers.get("X-Profile-Hash", ""),
            compute_seconds=compute_seconds,
            cold_start_seconds=cold_start_seconds,
            engine_commit=resp.headers.get(
                "X-Engine-Commit", str(body.get("engine_commit", ""))
            ),
        )

    async def probe_health(self) -> tuple[bool, float, dict[str, Any]]:
        if not self.settings.modal_health_url:
            return False, 0.0, {"error": "MODAL_HEALTH_URL is not configured"}
        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                resp = await client.get(self.settings.modal_health_url, headers=self._headers())
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            if resp.status_code == 200:
                return True, latency_ms, resp.json()
            return False, latency_ms, {"status_code": resp.status_code, "detail": resp.text[:200]}
        except Exception as exc:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            return False, latency_ms, {"error": str(exc)}


def create_render_provider(settings: Settings) -> RenderProvider:
    if settings.render_provider == "modal":
        return ModalRenderProvider(settings)
    return MockRenderProvider()
