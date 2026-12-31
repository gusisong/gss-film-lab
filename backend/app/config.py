"""Application settings loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return int(raw.strip())


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return float(raw.strip())


@dataclass(frozen=True)
class VaultRoot:
    id: str
    label: str
    path: Path
    writable: bool


@dataclass
class Settings:
    app_env: str
    app_port: int
    data_root: Path
    disk_min_free_gb: float
    upload_chunk_size_bytes: int
    max_dng_bytes: int
    upload_session_ttl_hours: int
    lab_pin_hash: str
    session_secret: str
    session_ttl_days: int
    cookie_secure: bool
    render_provider: str
    modal_endpoint_url: str
    modal_health_url: str
    modal_proxy_key: str
    modal_proxy_secret: str
    modal_staging_volume: str
    modal_max_concurrency: int
    modal_timeout_seconds: int
    modal_scaledown_window_seconds: int
    modal_monthly_budget_usd: float
    modal_warn_ratio: float
    modal_halt_ratio: float
    modal_billing_dashboard_url: str
    frontend_dist_dir: Path | None = None
    immich_export_border: str = "none"
    immich_album_id: str = ""
    immich_api_url: str = ""
    immich_api_key: str = ""
    immich_library_id: str = ""
    immich_external_mount_prefix: str = "/usr/src/app/external/film_lab_prints"
    immich_stack_editions: bool = True
    immich_sync_tags: bool = True
    immich_sync_description: bool = True
    immich_album_include_editions: bool = True
    empty_roll_gc_days: int = 7
    overflow_empty_roll_gc_hours: int = 24
    retry_backoff_seconds: tuple[float, ...] = (5.0, 15.0, 45.0)
    modal_http_proxy: str = ""
    modal_proxy_cooldown_seconds: int = 300
    ai_advisor_primary: str = "gemini"
    gemini_api_key: str = ""
    gemini_models: tuple[str, ...] = (
        "gemini-4-hydrogen",
        "gemini-4-helium",
        "gemini-3.8-flash",
        "gemini-3-flash-preview",
    )
    gemini_api_base: str = "https://generativelanguage.googleapis.com/v1beta"
    gemini_thinking_level: str = "medium"
    gemini_http_proxy: str = ""
    ai_advisor_timeout_seconds: int = 55
    modal_staging_cache_ttl_seconds: int = 2700
    house_calibration_path: Path | None = None
    raw_library_dir: Path | None = None
    raw_library_inbox_settle_seconds: int = 15
    raw_library_sweep_interval_seconds: int = 60
    vault_cache_ttl_days: int = 30
    push_enabled: bool = True
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:gss-film-lab@users.noreply.github.com"
    push_http_proxy: str = ""
    hdr_specular_expand: float = 0.8
    hdr_headroom_stops: float = 1.75
    slide_hdr_output_default: bool = True
    cine_night_hdr_default: bool = False

    @property
    def db_dir(self) -> Path:
        return self.data_root / "db"

    @property
    def db_path(self) -> Path:
        return self.db_dir / "lab.sqlite"

    @property
    def rolls_dir(self) -> Path:
        return self.data_root / "rolls"

    @property
    def tmp_uploads_dir(self) -> Path:
        return self.data_root / "tmp_uploads"

    @property
    def profiles_dir(self) -> Path:
        return self.data_root / "profiles"

    @property
    def immich_prints_dir(self) -> Path:
        return self.data_root / "immich-prints"

    @property
    def effective_raw_library_dir(self) -> Path:
        return self.raw_library_dir or (self.data_root / "raw_library")

    @property
    def vault_cache_dir(self) -> Path:
        return self.data_root / "vault_cache"

    def get_vault_roots(self) -> list[VaultRoot]:
        return [
            VaultRoot(
                id="raw_library",
                label="RAW LIBRARY",
                path=self.effective_raw_library_dir,
                writable=False,
            )
        ]

    @classmethod
    def from_env(cls) -> Settings:
        raw_immich_border = os.environ.get("IMMICH_EXPORT_BORDER", "none").strip().lower()
        immich_export_border = "35mm" if raw_immich_border == "35mm" else "none"
        raw_gemini_models = os.environ.get(
            "GEMINI_MODEL",
            "gemini-4-hydrogen,gemini-4-helium,gemini-3.8-flash,gemini-3-flash-preview",
        )
        gemini_models = tuple(m.strip() for m in raw_gemini_models.split(",") if m.strip()) or (
            "gemini-4-hydrogen",
            "gemini-4-helium",
            "gemini-3.8-flash",
            "gemini-3-flash-preview",
        )
        raw_ai_primary = os.environ.get("AI_ADVISOR_PRIMARY", "gemini").strip().lower()
        ai_advisor_primary = raw_ai_primary if raw_ai_primary in {"gemini", "mock"} else "gemini"
        raw_thinking = os.environ.get("GEMINI_THINKING_LEVEL", "medium").strip().lower()
        gemini_thinking_level = (
            raw_thinking
            if raw_thinking in {"minimal", "low", "medium", "high", "off"}
            else "medium"
        )
        return cls(
            app_env=os.environ.get("APP_ENV", "development").strip(),
            app_port=_env_int("APP_PORT", 8090),
            data_root=Path(os.environ.get("DATA_ROOT", "/data")).resolve(),
            disk_min_free_gb=_env_float("DISK_MIN_FREE_GB", 20.0),
            upload_chunk_size_bytes=_env_int("UPLOAD_CHUNK_SIZE_BYTES", 4 * 1024 * 1024),
            max_dng_bytes=_env_int("MAX_DNG_BYTES", 60 * 1024 * 1024),
            upload_session_ttl_hours=_env_int("UPLOAD_SESSION_TTL_HOURS", 24),
            lab_pin_hash=os.environ.get("LAB_PIN_HASH", "").strip(),
            session_secret=os.environ.get("SESSION_SECRET", "").strip(),
            session_ttl_days=_env_int("SESSION_TTL_DAYS", 90),
            cookie_secure=_env_bool("COOKIE_SECURE", False),
            render_provider=os.environ.get("RENDER_PROVIDER", "mock").strip().lower(),
            modal_endpoint_url=os.environ.get("MODAL_ENDPOINT_URL", "").strip(),
            modal_health_url=os.environ.get("MODAL_HEALTH_URL", "").strip(),
            modal_proxy_key=os.environ.get("MODAL_PROXY_KEY", "").strip(),
            modal_proxy_secret=os.environ.get("MODAL_PROXY_SECRET", "").strip(),
            modal_staging_volume=os.environ.get(
                "MODAL_STAGING_VOLUME", "gss-film-lab-staging"
            ).strip(),
            modal_max_concurrency=_env_int("MODAL_MAX_CONCURRENCY", 4),
            modal_timeout_seconds=_env_int("MODAL_TIMEOUT_SECONDS", 120),
            modal_scaledown_window_seconds=_env_int("MODAL_SCALEDOWN_WINDOW_SECONDS", 20),
            modal_staging_cache_ttl_seconds=max(
                0, _env_int("MODAL_STAGING_CACHE_TTL_SECONDS", 2700)
            ),
            modal_monthly_budget_usd=_env_float("MODAL_MONTHLY_BUDGET_USD", 30.0),
            modal_warn_ratio=_env_float("MODAL_WARN_RATIO", 0.80),
            modal_halt_ratio=_env_float("MODAL_HALT_RATIO", 0.90),
            modal_billing_dashboard_url=os.environ.get(
                "MODAL_BILLING_DASHBOARD_URL", "https://modal.com/settings/usage"
            ).strip(),
            frontend_dist_dir=(
                Path(raw_dist).resolve()
                if (raw_dist := os.environ.get("FRONTEND_DIST_DIR", "").strip())
                else None
            ),
            immich_export_border=immich_export_border,
            immich_album_id=os.environ.get("IMMICH_ALBUM_ID", "").strip(),
            immich_api_url=os.environ.get("IMMICH_API_URL", "").strip().rstrip("/"),
            immich_api_key=os.environ.get("IMMICH_API_KEY", "").strip(),
            immich_library_id=os.environ.get("IMMICH_LIBRARY_ID", "").strip(),
            immich_external_mount_prefix=(
                os.environ.get(
                    "IMMICH_EXTERNAL_MOUNT_PREFIX",
                    "/usr/src/app/external/film_lab_prints",
                )
                .strip()
                .rstrip("/")
                or "/usr/src/app/external/film_lab_prints"
            ),
            immich_stack_editions=_env_bool("IMMICH_STACK_EDITIONS", True),
            immich_sync_tags=_env_bool("IMMICH_SYNC_TAGS", True),
            immich_sync_description=_env_bool("IMMICH_SYNC_DESCRIPTION", True),
            immich_album_include_editions=_env_bool("IMMICH_ALBUM_INCLUDE_EDITIONS", True),
            empty_roll_gc_days=_env_int("EMPTY_ROLL_GC_DAYS", 7),
            overflow_empty_roll_gc_hours=_env_int("OVERFLOW_EMPTY_ROLL_GC_HOURS", 24),
            modal_http_proxy=os.environ.get("MODAL_HTTP_PROXY", "").strip(),
            modal_proxy_cooldown_seconds=max(
                10, _env_int("MODAL_PROXY_COOLDOWN_SECONDS", 300)
            ),
            ai_advisor_primary=ai_advisor_primary,
            gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip(),
            gemini_models=gemini_models,
            gemini_api_base=os.environ.get(
                "GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta"
            )
            .strip()
            .rstrip("/"),
            gemini_thinking_level=gemini_thinking_level,
            gemini_http_proxy=os.environ.get("GEMINI_HTTP_PROXY", "").strip(),
            ai_advisor_timeout_seconds=max(
                5, _env_int("AI_ADVISOR_TIMEOUT_SECONDS", 55)
            ),
            house_calibration_path=(
                Path(raw_cal).resolve()
                if (raw_cal := os.environ.get("HOUSE_CALIBRATION_PATH", "").strip())
                else None
            ),
            raw_library_dir=(
                Path(raw_lib).resolve()
                if (raw_lib := os.environ.get("RAW_LIBRARY_DIR", "").strip())
                else None
            ),
            raw_library_inbox_settle_seconds=max(
                0, _env_int("RAW_LIBRARY_INBOX_SETTLE_SECONDS", 15)
            ),
            raw_library_sweep_interval_seconds=max(
                10, _env_int("RAW_LIBRARY_SWEEP_INTERVAL_SECONDS", 60)
            ),
            vault_cache_ttl_days=max(1, _env_int("VAULT_CACHE_TTL_DAYS", 30)),
            push_enabled=_env_bool("PUSH_ENABLED", True),
            vapid_public_key=os.environ.get("VAPID_PUBLIC_KEY", "").strip(),
            vapid_private_key=os.environ.get("VAPID_PRIVATE_KEY", "").strip(),
            vapid_subject=os.environ.get(
                "VAPID_SUBJECT", "mailto:gss-film-lab@users.noreply.github.com"
            ).strip()
            or "mailto:gss-film-lab@users.noreply.github.com",
            push_http_proxy=os.environ.get("PUSH_HTTP_PROXY", "").strip(),
            hdr_specular_expand=max(0.0, min(2.0, _env_float("HDR_SPECULAR_EXPAND", 0.8))),
            hdr_headroom_stops=max(0.5, min(3.0, _env_float("HDR_HEADROOM_STOPS", 1.75))),
            slide_hdr_output_default=_env_bool("SLIDE_HDR_OUTPUT_DEFAULT", True),
            cine_night_hdr_default=_env_bool("CINE_NIGHT_HDR_DEFAULT", False),
        )
