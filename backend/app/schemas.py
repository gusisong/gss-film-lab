"""Locked domain catalogs and RESTful API v1 Pydantic contracts (docs/PRD.md §2, §6)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    display_name: str
    short_name: str
    category: Literal["positive", "negative"]
    brand: Literal["fuji", "kodak", "cinestill", "ilford"]
    is_bw: bool = False
    supports_overexposure_rating: bool = True
    supports_push_process: bool = True
    supports_color_temp_filter: bool = True


STOCK_CATALOG: dict[str, StockMeta] = {
    "fuji_provia_100f": StockMeta(
        "fuji_provia_100f",
        "Fuji Provia 100F",
        "Provia 100F",
        "positive",
        "fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "kodak_ektachrome_e100": StockMeta(
        "kodak_ektachrome_e100",
        "Kodak Ektachrome E100",
        "Ektachrome E100",
        "positive",
        "kodak",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "fuji_velvia_50": StockMeta(
        "fuji_velvia_50",
        "Fuji Velvia 50",
        "Velvia 50",
        "positive",
        "fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "kodak_portra_160": StockMeta(
        "kodak_portra_160", "Kodak Portra 160", "Portra 160", "negative", "kodak"
    ),
    "kodak_portra_400": StockMeta(
        "kodak_portra_400", "Kodak Portra 400", "Portra 400", "negative", "kodak"
    ),
    "kodak_ektar_100": StockMeta(
        "kodak_ektar_100", "Kodak Ektar 100", "Ektar 100", "negative", "kodak"
    ),
    "cinestill_800t": StockMeta(
        "cinestill_800t", "CineStill 800T", "CineStill 800T", "negative", "cinestill"
    ),
    "kodak_vision3_250d": StockMeta(
        "kodak_vision3_250d", "Kodak Vision3 250D (5207)", "Vision3 250D", "negative", "kodak"
    ),
    "kodak_vision3_500t": StockMeta(
        "kodak_vision3_500t", "Kodak Vision3 500T (5219)", "Vision3 500T", "negative", "kodak"
    ),
    "kodak_vision3_50d": StockMeta(
        "kodak_vision3_50d", "Kodak Vision3 50D (5203)", "Vision3 50D", "negative", "kodak"
    ),
    "ilford_hp5_plus": StockMeta(
        "ilford_hp5_plus",
        "Ilford HP5 Plus 400",
        "HP5 Plus",
        "negative",
        "ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_trix_400": StockMeta(
        "kodak_trix_400",
        "Kodak Tri-X 400 (TX400)",
        "Tri-X 400",
        "negative",
        "kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
}

StockId = Literal[
    "fuji_provia_100f",
    "kodak_ektachrome_e100",
    "fuji_velvia_50",
    "kodak_portra_160",
    "kodak_portra_400",
    "kodak_ektar_100",
    "cinestill_800t",
    "kodak_vision3_250d",
    "kodak_vision3_500t",
    "kodak_vision3_50d",
    "ilford_hp5_plus",
    "kodak_trix_400",
]
ExposureRating = Literal["box", "over_2_3", "over_1"]
ProcessMode = Literal["normal", "push_1", "push_2"]
DiffusionFilterId = Literal["none", "bpm_1_8", "bpm_1_4"]
ColorTempFilterId = Literal["none", "80a", "80b", "85", "85b"]
BorderMode = Literal["35mm", "none"]
FrameStatus = Literal[
    "uploading",
    "latent_ready",
    "contact_queued",
    "contact_ready",
    "print_queued",
    "print_ready",
    "print_dirty",
    "failed",
    "halted",
]
ModalHealthState = Literal["ready", "active", "degraded", "halted"]

MAX_FRAMES_PER_ROLL = 36


class LensFilterParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    diffusion: DiffusionFilterId = "none"
    color_temp: ColorTempFilterId = "none"


class DarkroomParams(BaseModel):
    """Strictly the 5 physical darkroom/shooting decisions (ADR-005)."""

    model_config = ConfigDict(extra="forbid")

    stock: StockId = "kodak_portra_160"
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    lens_filter: LensFilterParams = Field(default_factory=LensFilterParams)
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)

    def normalized(self) -> DarkroomParams:
        """Enforce explicit per-stock capability flags (overexposure rating, push, color temp)."""
        meta = STOCK_CATALOG[self.stock]
        exposure_rating: ExposureRating = (
            self.exposure_rating if meta.supports_overexposure_rating else "box"
        )
        process_mode: ProcessMode = (
            self.process_mode if meta.supports_push_process else "normal"
        )
        color_temp: ColorTempFilterId = (
            self.lens_filter.color_temp if meta.supports_color_temp_filter else "none"
        )
        return DarkroomParams(
            stock=self.stock,
            exposure_rating=exposure_rating,
            process_mode=process_mode,
            lens_filter=LensFilterParams(
                diffusion=self.lens_filter.diffusion,
                color_temp=color_temp,
            ),
            exposure_ev=round(float(self.exposure_ev), 2),
        )


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pin: str = Field(..., min_length=1, max_length=128)


class SessionResponse(BaseModel):
    authenticated: bool


class CreateRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(..., min_length=1, max_length=120)
    default_stock: StockId | None = None


class DevelopRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stock: StockId | None = None
    exposure_rating: ExposureRating | None = None
    process_mode: ProcessMode | None = None


class ApplyStockRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stock: StockId
    scope: Literal["all"] = "all"
    exposure_rating: ExposureRating | None = None
    process_mode: ProcessMode | None = None


class DeleteRawRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: bool = False


class SelectionPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    selected_for_print: bool


class UploadInitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    roll_id: str = Field(..., min_length=1, max_length=64)
    filename: str = Field(..., min_length=1, max_length=255)
    total_size: int = Field(..., gt=0)
    sha256: str | None = Field(default=None, min_length=64, max_length=64)

    @field_validator("sha256")
    @classmethod
    def validate_sha256(cls, v: str | None) -> str | None:
        if v is None:
            return None
        low = v.strip().lower()
        if any(c not in "0123456789abcdef" for c in low):
            raise ValueError("sha256 must be a 64-character hex digest.")
        return low


class UploadInitResponse(BaseModel):
    status: Literal["created", "resumed", "duplicate"]
    session_id: str | None = None
    frame_id: str | None = None
    target_roll_id: str
    target_roll_title: str
    frame_number: str | None = None
    chunk_size: int
    total_chunks: int
    uploaded_chunks: list[int] = Field(default_factory=list)


class UploadChunkResponse(BaseModel):
    session_id: str
    chunk_index: int
    received_bytes: int
    uploaded_chunks: list[int]


class FrameRecord(BaseModel):
    id: str
    roll_id: str
    frame_index: int
    frame_number: str
    original_filename: str
    camera_model: str
    lens_model: str
    lens_code_6bit: str
    shutter_speed: str
    aperture: str
    iso: int
    captured_at: str
    width: int
    height: int
    selected_for_print: bool
    params: DarkroomParams
    status: FrameStatus
    render_generation: int = 1
    border_35mm_status: str = "none"
    latent_url: str | None = None
    latent_thumb_url: str | None = None
    contact_url: str | None = None
    contact_thumb_url: str | None = None
    print_url: str | None = None
    print_dirty: bool
    last_compute_seconds: float | None = None
    last_error: str | None = None


class RollSummary(BaseModel):
    id: str
    slug: str
    title: str
    default_stock: StockId
    stock_locked: bool = False
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    auto_created: bool = False
    raw_purged: bool = False
    created_at: str
    captured_at: str | None = None
    sort_timestamp: str
    year_month: str
    total_frames: int
    max_frames: int = MAX_FRAMES_PER_ROLL
    is_full: bool
    selected_count: int
    latent_count: int
    developing_count: int = 0
    contact_ready_count: int
    printing_count: int = 0
    print_ready_count: int
    preview_urls: list[str]


class ArchiveStockStat(BaseModel):
    stock_id: StockId
    display_name: str
    short_name: str
    roll_count: int
    frame_count: int


class ArchiveStatsResponse(BaseModel):
    valid_roll_count: int
    total_frame_count: int
    earliest_captured_at: str | None = None
    latest_captured_at: str | None = None
    stocks: list[ArchiveStockStat]


class PrintsZipTicketResponse(BaseModel):
    ticket: str
    expires_in: int
    download_url: str


class RollDetail(RollSummary):
    frames: list[FrameRecord]


class CalibrateLedgerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    official_used_usd: float = Field(..., ge=0.0, le=1000.0)


class LastTelemetry(BaseModel):
    job_id: str
    hardware_profile: str
    compute_seconds: float
    cold_start_seconds: float
    output_mode: Literal["contact", "print"]


class ModalStatusResponse(BaseModel):
    health_state: ModalHealthState
    active_containers: int
    max_containers: int
    billing_month: str
    monthly_budget_usd: float
    estimated_used_usd: float
    calibrated_used_usd: float
    remaining_usd: float
    warn_80_triggered: bool
    halted_90_triggered: bool
    circuit_breaker_unlocked: bool
    queue_halted: bool
    halt_reason: str | None = None
    contact_count_month: int
    print_count_month: int
    avg_cost_per_print_usd: float
    billing_dashboard_url: str
    last_probe_at: str | None = None
    last_probe_latency_ms: float | None = None
    last_telemetry: LastTelemetry | None = None


class StorageStatusResponse(BaseModel):
    data_root: str
    total_gb: float
    free_gb: float
    min_free_gb: float
    low_disk_halted: bool
