"""RenderProvider abstraction, MockRenderProvider, and ModalRenderProvider (ADR-001, ADR-002, ADR-007)."""

from __future__ import annotations

import asyncio
import contextlib
import functools
import hashlib
import io
import json
import logging
import os
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import httpx
from PIL import Image, ImageCms, ImageDraw

from app.config import Settings
from app.schemas import (
    OUTPUT_MEDIA_CATALOG,
    STOCK_CATALOG,
    DarkroomParams,
    HdrConfigResponse,
    resolve_output_medium_for_stock,
)

logger = logging.getLogger(__name__)
OutputMode = Literal["contact", "print"]

_AE_NEG_PREP_EXPOSURE_EV = 0.45
_AE_POS_PREP_EXPOSURE_EV = -0.05
_AE_METERING_METHOD = "matrix"
_ZERO_PRINT_LIFT_EV: dict[str, float] = {
    "box": 0.0,
    "over_2_3": 0.0,
    "over_1": 0.0,
}
_ZERO_STOCK_PREP_OFFSETS_EV: dict[str, float] = {
    "fuji_pro_400h": 0.0,
    "fuji_superia_xtra_400": 0.0,
    "fuji_c200": 0.0,
    "kodak_vision3_500t": 0.0,
}


class RenderAuthError(RuntimeError):
    """Raised on 401/402/403 from Modal edge/billing — must halt entire queue."""

    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        super().__init__(detail)


class RenderTransientError(RuntimeError):
    """Raised on network/timeout/5xx errors eligible for exponential backoff retry."""


class StagingCacheMissError(RenderTransientError):
    """Raised when a cached staged DNG key returns 404 from Modal and needs re-upload."""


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
    stage_timings: dict[str, float] = field(default_factory=dict)
    hdr_enabled: bool = False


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
        dng_sha256: str | None = None,
        hdr_config: HdrConfigResponse | None = None,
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
    "kodak_kodachrome_64": (152, 68, 56),
    "fuji_velvia_50": (138, 66, 98),
    "fuji_astia_100f": (122, 92, 118),
    "kodak_portra_400": (158, 122, 82),
    "kodak_ektar_100": (176, 84, 62),
    "kodak_kodacolor_100": (172, 138, 72),
    "kodak_gold_200": (174, 136, 74),
    "kodak_ultramax_400": (168, 108, 68),
    "kodak_aerocolor_iv_2460": (156, 94, 78),
    "fuji_pro_160ns": (126, 112, 128),
    "fuji_pro_400h": (92, 142, 126),
    "fuji_reala_ace": (84, 136, 118),
    "fuji_superia_xtra_400": (74, 132, 98),
    "fuji_c200": (96, 144, 88),
    "harman_phoenix_200": (166, 82, 66),
    "cinestill_400d": (168, 114, 78),
    "cinestill_800t": (58, 114, 132),
    "kodak_vision3_250d": (150, 118, 84),
    "kodak_vision3_500t": (68, 96, 130),
    "kodak_verita_200d": (164, 126, 76),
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
        dng_sha256: str | None = None,
        hdr_config: HdrConfigResponse | None = None,
    ) -> RenderResult:
        _ = dng_sha256
        t0 = time.perf_counter()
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
        if norm.auto_exposure:
            ev_factor = max(0.35, min(1.75, ev_factor * 1.06))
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
        elapsed = round(time.perf_counter() - t0, 4)
        eff_medium = resolve_output_medium_for_stock(norm.stock, norm.output_medium)
        slide_hdr_default = (
            hdr_config.slide_hdr_output_default if hdr_config is not None else True
        )
        hdr_enabled = bool(
            output_mode == "print"
            and OUTPUT_MEDIA_CATALOG[eff_medium].supports_hdr
            and STOCK_CATALOG[norm.stock].category == "positive"
            and slide_hdr_default
        )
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
            stage_timings={
                "gc_s": 0.0,
                "upload_s": 0.0,
                "rpc_s": elapsed,
                "download_s": 0.0,
                "cleanup_s": 0.0,
                "total_s": elapsed,
            },
            hdr_enabled=hdr_enabled,
        )

    async def probe_health(self) -> tuple[bool, float, dict[str, Any]]:
        return True, 1.2, {"status": "ok", "provider": "mock"}


_CACHE_SHA_RE = re.compile(r"^[0-9a-f]{16,64}$")


def _normalize_cache_sha(dng_sha256: str | None) -> str | None:
    if not dng_sha256:
        return None
    clean = dng_sha256.strip().lower()
    if not _CACHE_SHA_RE.fullmatch(clean):
        return None
    return clean[:24]


class ModalRenderProvider(RenderProvider):
    """Production stateless Modal Serverless provider using symmetric Volume v2 staging."""

    _UPLOAD_TIMEOUT_SECONDS: float = 60.0
    _LOCK_WAIT_TIMEOUT_SECONDS: float = 65.0
    _DOWNLOAD_TIMEOUT_SECONDS: float = 45.0
    _CLEANUP_TIMEOUT_SECONDS: float = 15.0
    _GC_TIMEOUT_SECONDS: float = 15.0
    _UPLOAD_CONCURRENCY: int = 2

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._last_gc_monotonic: float = 0.0
        self._proxy_disabled_until: float = 0.0
        self._staged_dng_cache: dict[str, float] = {}
        self._staging_locks: dict[str, asyncio.Lock] = {}
        self._upload_semaphore: asyncio.Semaphore | None = None
        self._gc_task: asyncio.Task[None] | None = None

    def _get_upload_semaphore(self) -> asyncio.Semaphore:
        if self._upload_semaphore is None:
            self._upload_semaphore = asyncio.Semaphore(max(1, self._UPLOAD_CONCURRENCY))
        return self._upload_semaphore

    def _active_proxy_url(self) -> str | None:
        proxy = self.settings.modal_http_proxy.strip()
        if not proxy:
            return None
        if time.monotonic() < self._proxy_disabled_until:
            return None
        return proxy

    def _mark_proxy_unhealthy(self, reason: str) -> None:
        cooldown = max(10, self.settings.modal_proxy_cooldown_seconds)
        self._proxy_disabled_until = time.monotonic() + cooldown
        logger.warning(
            "Modal proxy failed (%s); cooling down for %ds and falling back to direct Volume v2",
            reason[:200],
            cooldown,
        )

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

    async def _cleanup_stale_volume_jobs_async(self, max_age_seconds: int = 7200) -> None:
        """Best-effort bounded background cleanup of orphan `/jobs/*` directories."""
        with contextlib.suppress(Exception):
            vol = self._staging_volume(create_if_missing=False)
            now = time.time()
            entries = await vol.listdir.aio("/jobs")
            for entry in entries:
                mtime = getattr(entry, "mtime", 0) or 0
                path = getattr(entry, "path", "")
                if path and mtime > 0 and (now - float(mtime)) > max_age_seconds:
                    norm_path = path if path.startswith("/") else f"/{path}"
                    with contextlib.suppress(Exception):
                        await vol.remove_file.aio(norm_path, recursive=True)

    def _maybe_schedule_background_gc(self) -> None:
        if "_upload_sync" in self.__dict__ or not self.settings.modal_endpoint_url:
            return
        now = time.monotonic()
        if (now - self._last_gc_monotonic) <= 1800.0:
            return
        if self._gc_task is not None and not self._gc_task.done():
            return
        self._last_gc_monotonic = now

        async def _runner() -> None:
            with contextlib.suppress(Exception):
                await asyncio.wait_for(
                    self._cleanup_stale_volume_jobs_async(max_age_seconds=7200),
                    timeout=self._GC_TIMEOUT_SECONDS,
                )

        with contextlib.suppress(RuntimeError):
            self._gc_task = asyncio.get_running_loop().create_task(_runner())

    def _upload_sync(self, dng_path: Path, staging_key: str) -> tuple[float, float]:
        t_up0 = time.perf_counter()
        vol = self._staging_volume(create_if_missing=True)
        with vol.batch_upload(force=True) as batch:
            batch.put_file(str(dng_path), f"/{staging_key}")
        upload_s = round(time.perf_counter() - t_up0, 3)
        return 0.0, upload_s

    async def _upload_async(self, dng_path: Path, staging_key: str) -> tuple[float, float]:
        t_up0 = time.perf_counter()
        vol = self._staging_volume(create_if_missing=True)
        async with vol.batch_upload.aio(force=True) as batch:
            batch.put_file(str(dng_path), f"/{staging_key}")
        upload_s = round(time.perf_counter() - t_up0, 3)
        return 0.0, upload_s

    async def _run_upload(self, dng_path: Path, staging_key: str) -> tuple[float, float]:
        sem = self._get_upload_semaphore()
        try:
            await asyncio.wait_for(sem.acquire(), timeout=self._LOCK_WAIT_TIMEOUT_SECONDS)
        except TimeoutError as exc:
            raise RenderTransientError(
                f"Timed out waiting for upload slot ({staging_key})"
            ) from exc
        try:
            if "_upload_sync" in self.__dict__:
                coro = asyncio.to_thread(self._upload_sync, dng_path, staging_key)
            else:
                coro = self._upload_async(dng_path, staging_key)
            return await asyncio.wait_for(coro, timeout=self._UPLOAD_TIMEOUT_SECONDS)
        except TimeoutError as exc:
            logger.warning(
                "Modal DNG upload timed out after %.1fs key=%s",
                self._UPLOAD_TIMEOUT_SECONDS,
                staging_key,
            )
            raise RenderTransientError(
                f"Modal DNG upload timed out after {self._UPLOAD_TIMEOUT_SECONDS:.0f}s"
            ) from exc
        finally:
            sem.release()

    def _download_and_cleanup_sync(
        self, job_id: str, output_key: str
    ) -> tuple[bytes, float, float]:
        vol = self._staging_volume(create_if_missing=False)
        buf = io.BytesIO()
        t_dl0 = time.perf_counter()
        try:
            vol.read_file_into_fileobj(f"/{output_key}", buf)
            download_s = round(time.perf_counter() - t_dl0, 3)
            data = buf.getvalue()
        finally:
            t_cl0 = time.perf_counter()
            with contextlib.suppress(Exception):
                vol.remove_file(f"/jobs/{job_id}", recursive=True)
            cleanup_s = round(time.perf_counter() - t_cl0, 3)
        return data, download_s, cleanup_s

    async def _download_and_cleanup_async(
        self, job_id: str, output_key: str
    ) -> tuple[bytes, float, float]:
        vol = self._staging_volume(create_if_missing=False)
        buf = io.BytesIO()
        t_dl0 = time.perf_counter()
        try:
            await asyncio.wait_for(
                vol.read_file_into_fileobj.aio(f"/{output_key}", buf),
                timeout=self._DOWNLOAD_TIMEOUT_SECONDS,
            )
            download_s = round(time.perf_counter() - t_dl0, 3)
            data = buf.getvalue()
        finally:
            t_cl0 = time.perf_counter()
            with contextlib.suppress(Exception):
                await asyncio.wait_for(
                    vol.remove_file.aio(f"/jobs/{job_id}", recursive=True),
                    timeout=self._CLEANUP_TIMEOUT_SECONDS,
                )
            cleanup_s = round(time.perf_counter() - t_cl0, 3)
        return data, download_s, cleanup_s

    async def _run_download_and_cleanup(
        self, job_id: str, output_key: str
    ) -> tuple[bytes, float, float]:
        try:
            if "_download_and_cleanup_sync" in self.__dict__:
                return await asyncio.wait_for(
                    asyncio.to_thread(self._download_and_cleanup_sync, job_id, output_key),
                    timeout=self._DOWNLOAD_TIMEOUT_SECONDS,
                )
            return await self._download_and_cleanup_async(job_id, output_key)
        except TimeoutError as exc:
            logger.warning(
                "Modal output download timed out after %.1fs job=%s",
                self._DOWNLOAD_TIMEOUT_SECONDS,
                job_id,
            )
            raise RenderTransientError(
                f"Modal output download timed out after {self._DOWNLOAD_TIMEOUT_SECONDS:.0f}s"
            ) from exc

    def _cleanup_job_sync(self, job_id: str) -> None:
        vol = self._staging_volume(create_if_missing=False)
        with contextlib.suppress(Exception):
            vol.remove_file(f"/jobs/{job_id}", recursive=True)

    async def _run_cleanup_job(self, job_id: str) -> None:
        with contextlib.suppress(Exception):
            if "_cleanup_job_sync" in self.__dict__:
                await asyncio.wait_for(
                    asyncio.to_thread(self._cleanup_job_sync, job_id),
                    timeout=self._CLEANUP_TIMEOUT_SECONDS,
                )
            else:
                vol = self._staging_volume(create_if_missing=False)
                await asyncio.wait_for(
                    vol.remove_file.aio(f"/jobs/{job_id}", recursive=True),
                    timeout=self._CLEANUP_TIMEOUT_SECONDS,
                )

    async def _ensure_staged(
        self,
        dng_path: Path,
        staging_key: str,
        *,
        use_cache: bool,
        ttl_seconds: int,
        force_upload: bool = False,
    ) -> tuple[float, float, bool]:
        self._maybe_schedule_background_gc()
        if not use_cache:
            gc_s, upload_s = await self._run_upload(dng_path, staging_key)
            return gc_s, upload_s, False

        lock = self._staging_locks.setdefault(staging_key, asyncio.Lock())
        try:
            await asyncio.wait_for(lock.acquire(), timeout=self._LOCK_WAIT_TIMEOUT_SECONDS)
        except TimeoutError as exc:
            raise RenderTransientError(
                f"Timed out waiting for DNG staging lock ({staging_key})"
            ) from exc
        try:
            now = time.monotonic()
            cached_at = self._staged_dng_cache.get(staging_key)
            if not force_upload and cached_at is not None and (now - cached_at) < ttl_seconds:
                return 0.0, 0.0, True
            gc_s, upload_s = await self._run_upload(dng_path, staging_key)
            self._staged_dng_cache[staging_key] = time.monotonic()
            return gc_s, upload_s, False
        finally:
            lock.release()

    async def _invoke_endpoint(
        self,
        *,
        job_id: str,
        staging_key: str,
        output_key: str,
        norm: DarkroomParams,
        output_mode: OutputMode,
        keep_staged: bool,
        return_inline: bool,
        proxy_url: str | None,
        timeout: httpx.Timeout,
        hdr_config: HdrConfigResponse | None = None,
    ) -> tuple[bytes, int, int, httpx.Headers, dict[str, Any], float, float, float]:
        eff_medium = resolve_output_medium_for_stock(norm.stock, norm.output_medium)
        medium_meta = OUTPUT_MEDIA_CATALOG[eff_medium]
        hdr_specular_expand = (
            hdr_config.hdr_specular_expand
            if hdr_config is not None
            else self.settings.hdr_specular_expand
        )
        hdr_headroom_stops = (
            hdr_config.hdr_headroom_stops
            if hdr_config is not None
            else self.settings.hdr_headroom_stops
        )
        slide_hdr_default = (
            hdr_config.slide_hdr_output_default
            if hdr_config is not None
            else self.settings.slide_hdr_output_default
        )
        hdr_enabled = bool(
            output_mode == "print"
            and medium_meta.supports_hdr
            and STOCK_CATALOG[norm.stock].category == "positive"
            and slide_hdr_default
        )
        payload: dict[str, Any] = {
            "job_id": job_id,
            "staging_key": staging_key,
            "output_key": output_key,
            "params": {
                **norm.model_dump(),
                "output_medium": eff_medium,
                "output_mode": output_mode,
                "use_luts": True,
                "hdr_enabled": hdr_enabled,
                "hdr_specular_expand": hdr_specular_expand,
                "hdr_headroom_stops": hdr_headroom_stops,
            },
            "keep_staged": keep_staged,
            "return_inline": return_inline,
        }
        if norm.auto_exposure:
            payload["calibration_overrides"] = {
                "negative_defaults": {
                    "auto_exposure": True,
                    "auto_exposure_method": _AE_METERING_METHOD,
                    "ae_prep_exposure_ev": _AE_NEG_PREP_EXPOSURE_EV,
                    "prep_exposure_ev": _AE_NEG_PREP_EXPOSURE_EV,
                },
                "positive_defaults": {
                    "auto_exposure": True,
                    "auto_exposure_method": _AE_METERING_METHOD,
                    "ae_prep_exposure_ev": _AE_POS_PREP_EXPOSURE_EV,
                    "prep_exposure_ev": _AE_POS_PREP_EXPOSURE_EV,
                },
                "stock_prep_exposure_offsets_ev": dict(_ZERO_STOCK_PREP_OFFSETS_EV),
                "exposure_rating_print_lift_ev": dict(_ZERO_PRINT_LIFT_EV),
            }
        else:
            payload["calibration_overrides"] = {
                "exposure_rating_print_lift_ev": dict(_ZERO_PRINT_LIFT_EV),
            }
        client_kwargs: dict[str, Any] = {
            "timeout": timeout,
            "follow_redirects": True,
        }
        if proxy_url:
            client_kwargs["proxy"] = proxy_url

        t_rpc0 = time.perf_counter()
        async with (
            httpx.AsyncClient(**client_kwargs) as client,
            client.stream(
                "POST",
                self.settings.modal_endpoint_url,
                headers=self._headers(),
                json=payload,
            ) as resp,
        ):
            rpc_s = round(time.perf_counter() - t_rpc0, 3)
            resp_headers = resp.headers
            status_code = resp.status_code

            if status_code in (401, 402, 403):
                await self._run_cleanup_job(job_id)
                raise RenderAuthError(
                    status_code,
                    f"Modal rejected request with HTTP {status_code}",
                )
            if status_code == 404 and keep_staged:
                err_bytes = await resp.aread()
                err_text = err_bytes.decode("utf-8", errors="replace")[:300]
                await self._run_cleanup_job(job_id)
                raise StagingCacheMissError(
                    f"Modal staged DNG cache miss HTTP 404: {err_text}"
                )
            if status_code >= 500:
                err_bytes = await resp.aread()
                err_text = err_bytes.decode("utf-8", errors="replace")[:300]
                await self._run_cleanup_job(job_id)
                raise RenderTransientError(
                    f"Modal returned HTTP {status_code}: {err_text}"
                )
            if status_code >= 400:
                err_bytes = await resp.aread()
                err_text = err_bytes.decode("utf-8", errors="replace")[:300]
                await self._run_cleanup_job(job_id)
                raise RenderTransientError(
                    f"Modal rejected payload HTTP {status_code}: {err_text}"
                )

            content_type = resp_headers.get("content-type", "").lower()
            if content_type.startswith("image/jpeg"):
                t_dl0 = time.perf_counter()
                jpeg_bytes = await resp.aread()
                download_s = round(time.perf_counter() - t_dl0, 3)
                cleanup_s = 0.0
                body: dict[str, Any] = {}
                width_str = resp_headers.get("X-Output-Width")
                height_str = resp_headers.get("X-Output-Height")
                if width_str and height_str:
                    width, height = int(width_str), int(height_str)
                else:
                    dims = resp_headers.get("X-Output-Dimensions", "0x0")
                    w_part, _, h_part = dims.lower().partition("x")
                    width = int(w_part) if w_part.isdigit() else 0
                    height = int(h_part) if h_part.isdigit() else 0
            else:
                body_bytes = await resp.aread()
                body = json.loads(body_bytes.decode("utf-8"))
                width = int(body.get("width", 0))
                height = int(body.get("height", 0))
                jpeg_bytes, download_s, cleanup_s = await self._run_download_and_cleanup(
                    job_id, output_key
                )
        return jpeg_bytes, width, height, resp_headers, body, rpc_s, download_s, cleanup_s

    async def _invoke_with_transport(
        self,
        *,
        job_id: str,
        dng_path: Path,
        staging_key: str,
        output_key: str,
        norm: DarkroomParams,
        output_mode: OutputMode,
        keep_staged: bool,
        use_cache: bool,
        ttl: int,
        dng_mb: float,
        gc_s: float,
        upload_s: float,
        hdr_config: HdrConfigResponse | None = None,
    ) -> tuple[bytes, int, int, httpx.Headers, dict[str, Any], float, float, float, float, bool]:
        env_inline = os.environ.get("MODAL_RETURN_INLINE", "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        direct_timeout = httpx.Timeout(float(self.settings.modal_timeout_seconds))
        proxy_url = self._active_proxy_url()
        used_proxy = False

        if proxy_url:
            try:
                (
                    jpeg_bytes,
                    width,
                    height,
                    resp_headers,
                    body,
                    rpc_s,
                    download_s,
                    cleanup_s,
                ) = await self._invoke_endpoint(
                    job_id=job_id,
                    staging_key=staging_key,
                    output_key=output_key,
                    norm=norm,
                    output_mode=output_mode,
                    keep_staged=keep_staged,
                    return_inline=True,
                    proxy_url=proxy_url,
                    timeout=httpx.Timeout(connect=10.0, read=60.0, write=15.0, pool=10.0),
                    hdr_config=hdr_config,
                )
                used_proxy = True
            except (httpx.TimeoutException, httpx.RequestError) as exc:
                self._mark_proxy_unhealthy(str(exc))
                # Re-stage input DNG in case the remote worker already unlinked it before the stream dropped.
                _, reupload_s, _ = await self._ensure_staged(
                    dng_path,
                    staging_key,
                    use_cache=use_cache,
                    ttl_seconds=ttl,
                    force_upload=True,
                )
                upload_s = round(upload_s + reupload_s, 3)
                try:
                    (
                        jpeg_bytes,
                        width,
                        height,
                        resp_headers,
                        body,
                        rpc_s,
                        download_s,
                        cleanup_s,
                    ) = await self._invoke_endpoint(
                        job_id=job_id,
                        staging_key=staging_key,
                        output_key=output_key,
                        norm=norm,
                        output_mode=output_mode,
                        keep_staged=keep_staged,
                        return_inline=False,
                        proxy_url=None,
                        timeout=direct_timeout,
                        hdr_config=hdr_config,
                    )
                except (httpx.TimeoutException, httpx.RequestError) as direct_exc:
                    await self._run_cleanup_job(job_id)
                    raise RenderTransientError(
                        f"Modal request failed after proxy fallback: {direct_exc}"
                    ) from direct_exc
        else:
            try:
                (
                    jpeg_bytes,
                    width,
                    height,
                    resp_headers,
                    body,
                    rpc_s,
                    download_s,
                    cleanup_s,
                ) = await self._invoke_endpoint(
                    job_id=job_id,
                    staging_key=staging_key,
                    output_key=output_key,
                    norm=norm,
                    output_mode=output_mode,
                    keep_staged=keep_staged,
                    return_inline=env_inline,
                    proxy_url=None,
                    timeout=direct_timeout,
                    hdr_config=hdr_config,
                )
            except (httpx.TimeoutException, httpx.RequestError) as exc:
                await self._run_cleanup_job(job_id)
                logger.warning(
                    "Modal render transport error job=%s mode=%s stock=%s dng_mb=%.2f gc_s=%.3f upload_s=%.3f err=%s",
                    job_id,
                    output_mode,
                    norm.stock,
                    dng_mb,
                    gc_s,
                    upload_s,
                    exc,
                )
                raise RenderTransientError(f"Modal request failed: {exc}") from exc

        return (
            jpeg_bytes,
            width,
            height,
            resp_headers,
            body,
            rpc_s,
            download_s,
            cleanup_s,
            upload_s,
            used_proxy,
        )

    async def render(
        self,
        *,
        job_id: str,
        dng_path: Path,
        params: DarkroomParams,
        output_mode: OutputMode,
        dng_sha256: str | None = None,
        hdr_config: HdrConfigResponse | None = None,
    ) -> RenderResult:
        if not self.settings.modal_endpoint_url:
            raise RenderAuthError(401, "MODAL_ENDPOINT_URL is not configured.")
        if (
            not self.settings.modal_proxy_key
            or not self.settings.modal_proxy_secret
            or self.settings.modal_proxy_key.startswith("wk-replace")
        ):
            raise RenderAuthError(401, "Modal Proxy Auth credentials are not configured.")

        t_total0 = time.perf_counter()
        norm = params.normalized()
        cache_hash = _normalize_cache_sha(dng_sha256)
        ttl = max(0, int(self.settings.modal_staging_cache_ttl_seconds))
        use_cache = cache_hash is not None and ttl > 0
        staging_key = (
            f"jobs/dng-{cache_hash}/input.DNG" if use_cache else f"jobs/{job_id}/input.DNG"
        )
        output_key = f"jobs/{job_id}/output.jpg"
        keep_staged = use_cache
        dng_mb = round(dng_path.stat().st_size / (1024 * 1024), 2) if dng_path.exists() else 0.0

        gc_s, upload_s, cache_hit = await self._ensure_staged(
            dng_path,
            staging_key,
            use_cache=use_cache,
            ttl_seconds=ttl,
        )

        try:
            (
                jpeg_bytes,
                width,
                height,
                resp_headers,
                body,
                rpc_s,
                download_s,
                cleanup_s,
                upload_s,
                used_proxy,
            ) = await self._invoke_with_transport(
                job_id=job_id,
                dng_path=dng_path,
                staging_key=staging_key,
                output_key=output_key,
                norm=norm,
                output_mode=output_mode,
                keep_staged=keep_staged,
                use_cache=use_cache,
                ttl=ttl,
                dng_mb=dng_mb,
                gc_s=gc_s,
                upload_s=upload_s,
                hdr_config=hdr_config,
            )
        except StagingCacheMissError:
            if not use_cache:
                raise
            self._staged_dng_cache.pop(staging_key, None)
            gc_re, up_re, _ = await self._ensure_staged(
                dng_path,
                staging_key,
                use_cache=True,
                ttl_seconds=ttl,
                force_upload=True,
            )
            gc_s = round(gc_s + gc_re, 3)
            upload_s = round(upload_s + up_re, 3)
            cache_hit = False
            (
                jpeg_bytes,
                width,
                height,
                resp_headers,
                body,
                rpc_s,
                download_s,
                cleanup_s,
                upload_s,
                used_proxy,
            ) = await self._invoke_with_transport(
                job_id=job_id,
                dng_path=dng_path,
                staging_key=staging_key,
                output_key=output_key,
                norm=norm,
                output_mode=output_mode,
                keep_staged=keep_staged,
                use_cache=use_cache,
                ttl=ttl,
                dng_mb=dng_mb,
                gc_s=gc_s,
                upload_s=upload_s,
                hdr_config=hdr_config,
            )

        compute_seconds = float(
            resp_headers.get("X-Compute-Seconds", body.get("compute_seconds", 0.0))
        )
        cold_start_seconds = float(resp_headers.get("X-Cold-Start-Seconds", 0.0))
        raw_hdr_flag = resp_headers.get("X-Hdr-Gainmap")
        if raw_hdr_flag is not None:
            hdr_gainmap_enabled = raw_hdr_flag.strip().lower() in {"1", "true", "yes"}
        else:
            hdr_gainmap_enabled = bool(body.get("hdr_enabled", body.get("hdr_gainmap", False)))
        total_s = round(time.perf_counter() - t_total0, 3)
        jpeg_mb = round(len(jpeg_bytes) / (1024 * 1024), 2)
        stage_timings = {
            "gc_s": gc_s,
            "upload_s": upload_s,
            "rpc_s": rpc_s,
            "download_s": download_s,
            "cleanup_s": cleanup_s,
            "total_s": total_s,
            "via_proxy": 1.0 if used_proxy else 0.0,
            "cache_hit": 1.0 if cache_hit else 0.0,
        }
        logger.info(
            "Modal render done job=%s mode=%s stock=%s cache_hit=%s via_proxy=%s dng_mb=%.2f jpeg_mb=%.2f gc_s=%.3f upload_s=%.3f rpc_s=%.3f compute_s=%.3f cold_start_s=%.3f download_s=%.3f cleanup_s=%.3f total_s=%.3f",
            job_id,
            output_mode,
            norm.stock,
            cache_hit,
            used_proxy,
            dng_mb,
            jpeg_mb,
            gc_s,
            upload_s,
            rpc_s,
            compute_seconds,
            cold_start_seconds,
            download_s,
            cleanup_s,
            total_s,
        )
        return RenderResult(
            jpeg_bytes=jpeg_bytes,
            width=width,
            height=height,
            hardware_profile=resp_headers.get("X-Hardware-Profile", "gpu_t4_cuda"),
            backend_used=resp_headers.get("X-Backend-Used", "cuda"),
            engine_version=resp_headers.get("X-Engine-Version", "negs"),
            profile_hash=resp_headers.get("X-Profile-Hash", ""),
            compute_seconds=compute_seconds,
            cold_start_seconds=cold_start_seconds,
            engine_commit=resp_headers.get(
                "X-Engine-Commit", str(body.get("engine_commit", ""))
            ),
            stage_timings=stage_timings,
            hdr_enabled=hdr_gainmap_enabled,
        )

    async def probe_health(self) -> tuple[bool, float, dict[str, Any]]:
        if not self.settings.modal_health_url:
            return False, 0.0, {"error": "MODAL_HEALTH_URL is not configured"}

        proxy_url = self._active_proxy_url()
        if proxy_url:
            t0 = time.perf_counter()
            try:
                async with httpx.AsyncClient(
                    timeout=10.0, follow_redirects=True, proxy=proxy_url
                ) as client:
                    resp = await client.get(
                        self.settings.modal_health_url, headers=self._headers()
                    )
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                ok = resp.status_code == 200
                logger.info(
                    "Modal health probe via_proxy=True ok=%s status=%d latency_ms=%.2f",
                    ok,
                    resp.status_code,
                    latency_ms,
                )
                if ok:
                    return True, latency_ms, resp.json()
                return False, latency_ms, {
                    "status_code": resp.status_code,
                    "detail": resp.text[:200],
                }
            except (httpx.TimeoutException, httpx.RequestError) as exc:
                self._mark_proxy_unhealthy(str(exc))

        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                resp = await client.get(self.settings.modal_health_url, headers=self._headers())
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            ok = resp.status_code == 200
            logger.info(
                "Modal health probe via_proxy=False ok=%s status=%d latency_ms=%.2f",
                ok,
                resp.status_code,
                latency_ms,
            )
            if ok:
                return True, latency_ms, resp.json()
            return False, latency_ms, {"status_code": resp.status_code, "detail": resp.text[:200]}
        except Exception as exc:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            logger.warning("Modal health probe ok=False latency_ms=%.2f err=%s", latency_ms, exc)
            return False, latency_ms, {"error": str(exc)}


def create_render_provider(settings: Settings) -> RenderProvider:
    if settings.render_provider == "modal":
        return ModalRenderProvider(settings)
    return MockRenderProvider()
