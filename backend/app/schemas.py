"""Locked domain catalogs and RESTful API v1 Pydantic contracts (docs/PRD.md §2, §6)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    display_name: str
    short_name: str
    category: Literal["positive", "negative"]
    brand: Literal["fuji", "kodak", "cinestill", "ilford", "harman"]
    is_bw: bool = False
    supports_overexposure_rating: bool = True
    supports_push_process: bool = True
    supports_color_temp_filter: bool = True


STOCK_CATALOG: dict[str, StockMeta] = {
    # E-6 · SLIDE (4)
    "fuji_provia_100f": StockMeta(
        "fuji_provia_100f",
        "Fujifilm Provia 100F",
        "Provia 100F",
        "positive",
        "fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "kodak_ektachrome_e100": StockMeta(
        "kodak_ektachrome_e100",
        "Kodak E100",
        "E100",
        "positive",
        "kodak",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "fuji_velvia_50": StockMeta(
        "fuji_velvia_50",
        "Fujifilm Velvia 50",
        "Velvia 50",
        "positive",
        "fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "fuji_velvia_100": StockMeta(
        "fuji_velvia_100",
        "Fujifilm Velvia 100",
        "Velvia 100",
        "positive",
        "fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    # C-41 · NEG (11)
    "kodak_portra_160": StockMeta(
        "kodak_portra_160", "Kodak Portra 160", "Portra 160", "negative", "kodak"
    ),
    "kodak_portra_400": StockMeta(
        "kodak_portra_400", "Kodak Portra 400", "Portra 400", "negative", "kodak"
    ),
    "kodak_portra_800": StockMeta(
        "kodak_portra_800", "Kodak Portra 800", "Portra 800", "negative", "kodak"
    ),
    "kodak_ektar_100": StockMeta(
        "kodak_ektar_100", "Kodak Ektar 100", "Ektar 100", "negative", "kodak"
    ),
    "kodak_gold_200": StockMeta(
        "kodak_gold_200", "Kodak Gold 200", "Gold 200", "negative", "kodak"
    ),
    "kodak_ultramax_400": StockMeta(
        "kodak_ultramax_400", "Kodak Ultramax 400", "Ultramax 400", "negative", "kodak"
    ),
    "kodak_aerocolor_iv_2460": StockMeta(
        "kodak_aerocolor_iv_2460",
        "Kodak Aerocolor 100",
        "Aerocolor 100",
        "negative",
        "kodak",
    ),
    "fuji_pro_400h": StockMeta(
        "fuji_pro_400h", "Fujifilm Pro 400H", "Pro 400H", "negative", "fuji"
    ),
    "fuji_superia_xtra_400": StockMeta(
        "fuji_superia_xtra_400", "Fujifilm Superia 400", "Superia 400", "negative", "fuji"
    ),
    "fuji_c200": StockMeta(
        "fuji_c200", "Fujifilm C200", "Fuji C200", "negative", "fuji"
    ),
    "harman_phoenix_200": StockMeta(
        "harman_phoenix_200", "Harman Phoenix 200", "Phoenix 200", "negative", "harman"
    ),
    # CINE · MOTION (7)
    "cinestill_50d": StockMeta(
        "cinestill_50d", "CineStill 50D", "CineStill 50D", "negative", "cinestill"
    ),
    "cinestill_400d": StockMeta(
        "cinestill_400d", "CineStill 400D", "CineStill 400D", "negative", "cinestill"
    ),
    "cinestill_800t": StockMeta(
        "cinestill_800t", "CineStill 800T", "CineStill 800T", "negative", "cinestill"
    ),
    "kodak_vision3_50d": StockMeta(
        "kodak_vision3_50d", "Kodak Vision3 50D", "Vision3 50D", "negative", "kodak"
    ),
    "kodak_vision3_250d": StockMeta(
        "kodak_vision3_250d", "Kodak Vision3 250D", "Vision3 250D", "negative", "kodak"
    ),
    "kodak_vision3_200t": StockMeta(
        "kodak_vision3_200t", "Kodak Vision3 200T", "Vision3 200T", "negative", "kodak"
    ),
    "kodak_vision3_500t": StockMeta(
        "kodak_vision3_500t", "Kodak Vision3 500T", "Vision3 500T", "negative", "kodak"
    ),
    # B&W · SILVER (7)
    "ilford_fp4_plus": StockMeta(
        "ilford_fp4_plus",
        "Ilford FP4 Plus",
        "FP4 Plus",
        "negative",
        "ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "ilford_hp5_plus": StockMeta(
        "ilford_hp5_plus",
        "Ilford HP5 Plus",
        "HP5 Plus",
        "negative",
        "ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "ilford_delta_3200": StockMeta(
        "ilford_delta_3200",
        "Ilford Delta 3200",
        "Delta 3200",
        "negative",
        "ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_tmax_100": StockMeta(
        "kodak_tmax_100",
        "Kodak T-MAX 100",
        "T-MAX 100",
        "negative",
        "kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_trix_400": StockMeta(
        "kodak_trix_400",
        "Kodak Tri-X 400",
        "Tri-X 400",
        "negative",
        "kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_double_x_5222": StockMeta(
        "kodak_double_x_5222",
        "Kodak Double-X 5222",
        "Double-X 5222",
        "negative",
        "kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "fuji_acros_100_ii": StockMeta(
        "fuji_acros_100_ii",
        "Fujifilm Acros 100 II",
        "Acros 100 II",
        "negative",
        "fuji",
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
    "fuji_velvia_100",
    "kodak_portra_160",
    "kodak_portra_400",
    "kodak_portra_800",
    "kodak_ektar_100",
    "kodak_gold_200",
    "kodak_ultramax_400",
    "kodak_aerocolor_iv_2460",
    "fuji_pro_400h",
    "fuji_superia_xtra_400",
    "fuji_c200",
    "harman_phoenix_200",
    "cinestill_50d",
    "cinestill_400d",
    "cinestill_800t",
    "kodak_vision3_50d",
    "kodak_vision3_250d",
    "kodak_vision3_200t",
    "kodak_vision3_500t",
    "ilford_fp4_plus",
    "ilford_hp5_plus",
    "ilford_delta_3200",
    "kodak_tmax_100",
    "kodak_trix_400",
    "kodak_double_x_5222",
    "fuji_acros_100_ii",
]
ExposureRating = Literal["box", "over_2_3", "over_1"]
ProcessMode = Literal["normal", "push_1", "push_2"]
DiffusionFilterId = Literal["none", "bpm_1_8", "bpm_1_4"]
ColorTempFilterId = Literal["none", "80a", "80b", "85", "85b"]
BorderMode = Literal["35mm", "paper", "none"]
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
DEFAULT_EV_BRACKET_STOPS: tuple[float, ...] = (-1.0, -0.7, -0.3, 0.3, 0.7, 1.0)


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
    auto_exposure: bool = False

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
            auto_exposure=bool(self.auto_exposure),
        )


def is_frame_params_adjusted(params: DarkroomParams) -> bool:
    """Return True when a frame deviates from its clean default optical parameters."""
    return (
        abs(float(params.exposure_ev)) >= 0.05
        or params.lens_filter.diffusion != "none"
        or params.lens_filter.color_temp != "none"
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
    auto_exposure: bool | None = None


class UpdateRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(..., min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("title must not be empty or whitespace only.")
        return stripped


class DevelopRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stock: StockId | None = None
    exposure_rating: ExposureRating | None = None
    process_mode: ProcessMode | None = None
    auto_exposure: bool | None = None


class ApplyStockRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stock: StockId
    scope: Literal["all"] = "all"
    exposure_rating: ExposureRating | None = None
    process_mode: ProcessMode | None = None
    auto_exposure: bool | None = None


class DeleteRawRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: bool = False


class DeleteRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm_title: str = Field(..., max_length=256)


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
    baseline_contact_url: str | None = None
    is_adjusted: bool = False
    print_url: str | None = None
    print_dirty: bool
    last_compute_seconds: float | None = None
    last_error: str | None = None


class RollDonorShellSummary(BaseModel):
    peel_available: bool = False
    peeled: bool = False
    shell_id: str | None = None
    dx_mismatch: bool = False
    peeled_at: str | None = None


class DonorShellMetaResponse(BaseModel):
    shell_id: str
    display_name: str
    short_name: str
    brand: str
    iso_dx: int | None = None
    process_label: str
    tier: Literal["standard", "uncommon", "discontinued", "chrome", "grail"]
    is_bonus_asset: bool = False
    introduced_year: str = ""
    discontinued_year: str | None = None
    status_badge: str = ""
    history_zh: str = ""
    wikipedia_title: str = ""
    badge_color: str = "#8E959E"
    image_url: str | None = None
    thumb_url: str | None = None


class RollDonorShellInspectResponse(BaseModel):
    roll_id: str
    roll_title: str
    source_stock: StockId
    peeled: bool
    dx_mismatch: bool
    peeled_at: str | None = None
    shell: DonorShellMetaResponse


class PeelDonorShellResponse(BaseModel):
    roll: RollDetail
    shell: DonorShellMetaResponse
    dx_mismatch: bool
    is_first_discovery: bool
    total_collected_count: int


class ShellCollectionRollRef(BaseModel):
    roll_id: str | None = None
    roll_title: str
    source_stock: StockId
    dx_mismatch: bool = False
    peeled_at: str


class ShellCollectionEntryResponse(BaseModel):
    shell_id: str
    unlocked: bool
    count: int = 0
    dx_mismatch_count: int = 0
    first_peeled_at: str | None = None
    latest_peeled_at: str | None = None
    shell: DonorShellMetaResponse
    rolls: list[ShellCollectionRollRef] = Field(default_factory=list)


class ShellCollectionStatsResponse(BaseModel):
    total_available_shells: int
    unlocked_shell_count: int
    total_peeled_count: int
    non_dx_mix_count: int
    pending_bonus_shells: int = 0
    shells: list[ShellCollectionEntryResponse] = Field(default_factory=list)


class RollSummary(BaseModel):
    id: str
    slug: str
    title: str
    default_stock: StockId
    stock_locked: bool = False
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    auto_exposure: bool = False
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
    donor_shell: RollDonorShellSummary | None = None


class ArchiveStockStat(BaseModel):
    stock_id: StockId
    display_name: str
    short_name: str
    roll_count: int
    frame_count: int
    print_count: int = 0
    keeper_rate: float = 0.0


class ArchiveApertureBucket(BaseModel):
    label: str
    count: int


class ArchiveLensTopStock(BaseModel):
    stock_id: StockId
    short_name: str
    frame_count: int


class ArchiveLensStat(BaseModel):
    lens_key: str
    lens_label: str
    lens_code_6bit: str = ""
    frame_count: int
    print_count: int = 0
    keeper_rate: float = 0.0
    aperture_histogram: list[ArchiveApertureBucket] = Field(default_factory=list)
    top_stocks: list[ArchiveLensTopStock] = Field(default_factory=list)


class ArchiveStatsResponse(BaseModel):
    valid_roll_count: int
    total_frame_count: int
    total_print_count: int = 0
    overall_keeper_rate: float = 0.0
    earliest_captured_at: str | None = None
    latest_captured_at: str | None = None
    stocks: list[ArchiveStockStat]
    lenses: list[ArchiveLensStat] = Field(default_factory=list)


class ContactSheetImmichSyncResponse(BaseModel):
    synced: bool
    filename: str
    marks: bool


AiRecommendationTier = Literal["primary", "character", "alternate"]


class AiStockRecommendationItem(BaseModel):
    tier: AiRecommendationTier
    stock_id: StockId
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    note_en: str
    note_zh: str


class AiFrameAdjustmentNote(BaseModel):
    frame_number: str
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)
    diffusion: DiffusionFilterId = "none"
    color_temp: ColorTempFilterId = "none"
    reason_zh: str


class AiMasterJournal(BaseModel):
    itinerary_and_light: str
    exposure_assessment: str = ""
    visual_notes: str
    selection_logic: str
    frame_notes: list[AiFrameAdjustmentNote] = Field(default_factory=list)


class AiRollRecommendation(BaseModel):
    generated_at: str
    provider_used: str
    model_used: str
    fallback_used: bool = False
    sheet_count: int
    frame_count: int
    master_journal: AiMasterJournal | None = None
    recommendations: list[AiStockRecommendationItem]


class AiRecommendRollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    force_refresh: bool = False


class TestStripItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stock: StockId
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    tier: str = Field(default="", max_length=32)


class TestStripRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[TestStripItemInput] = Field(..., min_length=2, max_length=3)


class TestStripVariantResult(BaseModel):
    tier: str = ""
    stock: StockId
    exposure_rating: ExposureRating
    process_mode: ProcessMode
    variant_key: str
    image_url: str
    cached: bool = False
    compute_seconds: float = 0.0


class TestStripResponse(BaseModel):
    frame_id: str
    frame_number: str
    width: int
    height: int
    variants: list[TestStripVariantResult]


class EvBracketRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ev_stops: list[float] = Field(
        default_factory=lambda: list(DEFAULT_EV_BRACKET_STOPS),
        min_length=1,
        max_length=6,
    )
    diffusion: DiffusionFilterId | None = None

    @field_validator("ev_stops")
    @classmethod
    def validate_ev_stops(cls, value: list[float]) -> list[float]:
        out: list[float] = []
        for raw in value:
            v = round(float(raw), 1)
            if v < -2.0 or v > 2.0:
                raise ValueError("ev_stops values must be within [-2.0, 2.0].")
            if abs(v) < 0.05:
                continue
            if v not in out:
                out.append(v)
        if not out:
            raise ValueError("ev_stops must include at least one non-zero EV offset.")
        return sorted(out)


class EvBracketVariantResult(BaseModel):
    exposure_ev: float
    diffusion: DiffusionFilterId
    is_baseline: bool = False
    variant_key: str
    image_url: str
    cached: bool = False
    compute_seconds: float = 0.0


class EvBracketResponse(BaseModel):
    frame_id: str
    frame_number: str
    stock: StockId
    diffusion: DiffusionFilterId
    width: int
    height: int
    variants: list[EvBracketVariantResult]


class EvBracketApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    exposure_ev: float = Field(..., ge=-2.0, le=2.0)
    diffusion: DiffusionFilterId = "none"
    variant_key: str | None = Field(default=None, max_length=120)


class RollDetail(RollSummary):
    frames: list[FrameRecord]
    ai_recommendation: AiRollRecommendation | None = None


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


class VaultRootRecord(BaseModel):
    id: str
    label: str
    writable: bool
    free_gb: float
    total_gb: float


class VaultBreadcrumb(BaseModel):
    label: str
    relpath: str


class VaultDirEntry(BaseModel):
    name: str
    relpath: str
    item_count: int
    is_empty: bool


class VaultFileEntry(BaseModel):
    name: str
    relpath: str
    ext: str
    size_bytes: int
    mtime_ns: int
    importable: bool
    unsupported_reason: str | None = None
    camera_model: str = ""
    camera_label: str = ""
    captured_at: str = ""
    capture_date: str = ""
    sha256: str | None = None
    has_preview: bool = False
    thumb_url: str | None = None
    preview_url: str | None = None
    imported_in_roll: bool = False
    imported_in_other_roll: bool = False


class VaultCameraOption(BaseModel):
    id: str
    label: str
    count: int
    importable: bool = False


class VaultBrowseResponse(BaseModel):
    root_id: str
    root_label: str
    writable: bool
    current_path: str
    parent_path: str | None = None
    breadcrumbs: list[VaultBreadcrumb]
    dirs: list[VaultDirEntry]
    files: list[VaultFileEntry]
    cameras: list[VaultCameraOption] = Field(default_factory=list)
    total_importable: int
    total_unsupported: int


class VaultTimelineDayGroup(BaseModel):
    date_key: str
    files: list[VaultFileEntry]
    importable_count: int
    new_importable_count: int


class VaultTimelineResponse(BaseModel):
    root_label: str
    inbox_pending_count: int
    archived_on_sync: int
    duplicates_dropped_on_sync: int
    total_files: int
    total_importable: int
    total_unsupported: int
    cameras: list[VaultCameraOption] = Field(default_factory=list)
    days: list[VaultTimelineDayGroup]


class VaultImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    roll_id: str
    root_id: str = "raw_library"
    paths: list[str] = Field(..., min_length=1, max_length=500)


class VaultImportItemResult(BaseModel):
    relpath: str
    name: str
    status: Literal["imported", "duplicate", "rejected"]
    frame_id: str | None = None
    frame_number: str | None = None
    target_roll_id: str | None = None
    target_roll_title: str | None = None
    hardlinked: bool = False
    reason: str | None = None


class VaultImportResponse(BaseModel):
    imported: int
    skipped_duplicates: int
    rejected: int
    hardlinked_count: int
    target_roll_ids: list[str]
    overflow_created: bool
    items: list[VaultImportItemResult]


class PushEventPreferences(BaseModel):
    roll_develop: bool = True
    roll_print: bool = True
    frame_print: bool = True
    ai_note: bool = True
    test_strip: bool = True
    system_alert: bool = True


class PushSubscriptionKeys(BaseModel):
    p256dh: str = Field(..., min_length=16, max_length=256)
    auth: str = Field(..., min_length=8, max_length=128)


class PushSubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=8, max_length=1024)
    keys: PushSubscriptionKeys
    device_label: str = Field(default="", max_length=120)
    user_agent: str = Field(default="", max_length=255)
    enabled: bool = True
    preferences: PushEventPreferences | None = None


class PushPreferencesPatchRequest(BaseModel):
    endpoint: str | None = Field(default=None, max_length=1024)
    enabled: bool | None = None
    preferences: PushEventPreferences | None = None


class PushUnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=8, max_length=1024)


class PushTestRequest(BaseModel):
    endpoint: str | None = Field(default=None, max_length=1024)


class PushConfigResponse(BaseModel):
    enabled: bool
    vapid_public_key: str
    subscription_count: int
    default_preferences: PushEventPreferences


class PushSubscriptionStatusResponse(BaseModel):
    subscribed: bool
    enabled: bool
    device_label: str = ""
    subscription_count: int
    preferences: PushEventPreferences
    last_success_at: str | None = None
    last_error: str | None = None


class PushTestResponse(BaseModel):
    attempted: int
    delivered: int
    expired_removed: int
    errors: list[str] = Field(default_factory=list)


BackgroundJobKind = Literal["ai_recommend", "test_strip", "vault_import", "ev_bracket"]
BackgroundJobStatus = Literal["queued", "running", "succeeded", "failed"]


class BackgroundJobRecord(BaseModel):
    id: str
    kind: BackgroundJobKind
    roll_id: str
    frame_id: str | None = None
    status: BackgroundJobStatus
    progress_done: int = 0
    progress_total: int = 0
    result: dict[str, Any] | None = None
    error_message: str | None = None
    created_at: str
    updated_at: str
