"""Locked domain catalogs (SSOT: shared/stock_catalog.json) and RESTful API v1 Pydantic contracts."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ProcessGroup = Literal["E-6", "K-14", "C-41", "ECN-2", "B&W"]


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    display_name: str
    short_name: str
    upstream_name: str
    category: Literal["positive", "negative"]
    process_group: ProcessGroup
    brand: Literal["fuji", "kodak", "cinestill", "ilford", "harman"]
    is_bw: bool = False
    is_cinema: bool = False
    is_tungsten: bool = False
    is_respooled: bool = False
    supports_overexposure_rating: bool = True
    supports_push_process: bool = True
    supports_color_temp_filter: bool = True
    default_output_medium: str = "lab_scan"


@dataclass(frozen=True)
class OutputMediumMeta:
    medium_id: str
    display_name: str
    short_label: str
    vogel_medium: str
    print_or_paper_id: str
    allowed_processes: tuple[str, ...]
    supports_hdr: bool = False


def _shared_file_path(filename: str) -> Path:
    resolved = Path(__file__).resolve()
    candidates = [
        Path(f"/app/shared/{filename}"),
        *(parent / "shared" / filename for parent in resolved.parents),
    ]
    path = next((p for p in candidates if p.is_file()), None)
    if path is None:
        raise FileNotFoundError(
            f"shared/{filename} not found in {[str(p) for p in candidates]}"
        )
    return path


def _load_output_media_catalog() -> dict[str, OutputMediumMeta]:
    raw = json.loads(_shared_file_path("output_media_catalog.json").read_text(encoding="utf-8"))
    return {
        str(entry["id"]): OutputMediumMeta(
            medium_id=str(entry["id"]),
            display_name=str(entry["display_name"]),
            short_label=str(entry["short_label"]),
            vogel_medium=str(entry["vogel_medium"]),
            print_or_paper_id=str(entry.get("print_or_paper_id", "")),
            allowed_processes=tuple(str(p) for p in entry.get("allowed_processes", [])),
            supports_hdr=bool(entry.get("supports_hdr", False)),
        )
        for entry in raw
    }


def _load_optical_filters_catalog() -> dict[str, Any]:
    return json.loads(_shared_file_path("optical_filters_catalog.json").read_text(encoding="utf-8"))


def _load_stock_catalog() -> dict[str, StockMeta]:
    catalog_path = _shared_file_path("stock_catalog.json")
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    catalog: dict[str, StockMeta] = {}
    for entry in raw:
        sid = str(entry["id"])
        catalog[sid] = StockMeta(
            stock_id=sid,
            display_name=str(entry["display_name"]),
            short_name=str(entry["short_name"]),
            upstream_name=str(entry["upstream_name"]),
            category=entry["category"],
            process_group=entry["process_group"],
            brand=entry["brand"],
            is_bw=bool(entry.get("is_bw", False)),
            is_cinema=bool(entry.get("is_cinema", False)),
            is_tungsten=bool(entry.get("is_tungsten", False)),
            is_respooled=bool(entry.get("is_respooled", False)),
            supports_overexposure_rating=bool(entry.get("supports_overexposure_rating", True)),
            supports_push_process=bool(entry.get("supports_push_process", True)),
            supports_color_temp_filter=bool(entry.get("supports_color_temp_filter", True)),
            default_output_medium=str(entry.get("default_output_medium", "lab_scan")),
        )
    return catalog


STOCK_CATALOG: dict[str, StockMeta] = _load_stock_catalog()
OUTPUT_MEDIA_CATALOG: dict[str, OutputMediumMeta] = _load_output_media_catalog()
OPTICAL_FILTERS_CATALOG: dict[str, Any] = _load_optical_filters_catalog()

StockId = Literal[
    "fuji_provia_100f",
    "fuji_velvia_50",
    "fuji_astia_100f",
    "kodak_ektachrome_e100",
    "kodak_kodachrome_64",
    "kodak_portra_400",
    "kodak_ektar_100",
    "kodak_kodacolor_100",
    "kodak_gold_200",
    "kodak_ultramax_400",
    "kodak_aerocolor_iv_2460",
    "fuji_pro_160ns",
    "fuji_pro_400h",
    "fuji_reala_ace",
    "fuji_superia_xtra_400",
    "fuji_c200",
    "harman_phoenix_200",
    "kodak_vision3_250d",
    "kodak_vision3_500t",
    "kodak_verita_200d",
    "cinestill_400d",
    "cinestill_800t",
    "ilford_fp4_plus",
    "ilford_hp5_plus",
    "ilford_delta_3200",
    "kodak_tmax_100",
    "kodak_trix_400",
    "kodak_double_x_5222",
    "fuji_acros_100_ii",
]
OutputMediumId = Literal[
    "direct_view",
    "lab_scan",
    "digital_output",
    "endura_premier",
    "crystal_archive",
    "ektacolor_edge",
    "vision_2383",
    "vision_2393",
    "eterna_cp",
    "vc_bw_multigrade",
]
ExposureRating = Literal["box", "over_2_3", "over_1"]
ProcessMode = Literal["normal", "push_1", "push_2"]
DiffusionFilterId = Literal["none", "bpm_1_8", "bpm_1_4"]
ColorTempFilterId = Literal["none", "80a", "80b", "85", "85b"]
BwContrastFilterId = Literal["none", "y8", "g11", "o15", "o21", "r25", "r29"]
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
    bw_contrast: BwContrastFilterId = "none"


def resolve_output_medium_for_stock(stock: str, requested: str | None) -> OutputMediumId:
    """Resolve roll-level output medium respecting the stock's process constraints."""
    meta = STOCK_CATALOG[stock]
    if (
        requested
        and requested in OUTPUT_MEDIA_CATALOG
        and meta.process_group in OUTPUT_MEDIA_CATALOG[requested].allowed_processes
    ):
        return requested  # type: ignore[return-value]
    return meta.default_output_medium  # type: ignore[return-value]


class DarkroomParams(BaseModel):
    """Strictly the physical darkroom/shooting decisions (ADR-005, ADR-057)."""

    model_config = ConfigDict(extra="forbid")

    stock: StockId = "kodak_portra_400"
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    lens_filter: LensFilterParams = Field(default_factory=LensFilterParams)
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)
    auto_exposure: bool = False
    output_medium: OutputMediumId | None = None

    def normalized(self) -> DarkroomParams:
        """Enforce explicit per-stock capability flags (overexposure rating, push, color temp, B&W contrast, medium)."""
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
        bw_contrast: BwContrastFilterId = (
            self.lens_filter.bw_contrast if meta.is_bw else "none"
        )
        output_medium = (
            resolve_output_medium_for_stock(self.stock, self.output_medium)
            if self.output_medium is not None
            else None
        )
        return DarkroomParams(
            stock=self.stock,
            exposure_rating=exposure_rating,
            process_mode=process_mode,
            lens_filter=LensFilterParams(
                diffusion=self.lens_filter.diffusion,
                color_temp=color_temp,
                bw_contrast=bw_contrast,
            ),
            exposure_ev=round(float(self.exposure_ev), 2),
            auto_exposure=bool(self.auto_exposure),
            output_medium=output_medium,
        )


def is_frame_params_adjusted(params: DarkroomParams) -> bool:
    """Return True when a frame deviates from its clean default optical parameters."""
    return (
        abs(float(params.exposure_ev)) >= 0.05
        or params.lens_filter.diffusion != "none"
        or params.lens_filter.color_temp != "none"
        or params.lens_filter.bw_contrast != "none"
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
    output_medium: OutputMediumId | None = None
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
    output_medium: OutputMediumId | None = None
    exposure_rating: ExposureRating | None = None
    process_mode: ProcessMode | None = None
    auto_exposure: bool | None = None


class ApplyStockRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stock: StockId
    scope: Literal["all"] = "all"
    output_medium: OutputMediumId | None = None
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


ImmichEditionKind = Literal["paper", "35mm"]


class ImmichEditionUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    edition: ImmichEditionKind
    enabled: bool


class ImmichLinkResponse(BaseModel):
    configured: bool
    status: Literal["indexed", "pending", "unconfigured"]
    album_url: str | None = None
    asset_url: str | None = None
    edition: BorderMode = "none"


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
    linear_proxy_url: str | None = None
    as_shot_kelvin: float | None = None
    hdr_gainmap_enabled: bool = False
    ai_caption: str | None = None
    is_adjusted: bool = False
    print_url: str | None = None
    print_dirty: bool
    immich_paper_enabled: bool = False
    immich_35mm_enabled: bool = False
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
    output_medium: OutputMediumId | None = None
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
    dirty_print_count: int = 0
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


class AiFrameCaptionItem(BaseModel):
    frame_number: str
    caption_zh: str


class AiFriendLetter(BaseModel):
    greeting: str
    paragraphs: list[str]
    closing: str
    mentioned_frames: list[str] = Field(default_factory=list)


class AiRollRecommendation(BaseModel):
    generated_at: str
    provider_used: str
    model_used: str
    fallback_used: bool = False
    sheet_count: int
    frame_count: int
    master_journal: AiMasterJournal | None = None
    recommendations: list[AiStockRecommendationItem] = Field(default_factory=list)
    letter: AiFriendLetter | None = None
    suggested_title: str | None = None
    frame_captions: list[AiFrameCaptionItem] = Field(default_factory=list)
    stock_used: str | None = None
    output_medium_used: str | None = None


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


class HdrConfigResponse(BaseModel):
    hdr_specular_expand: float = Field(default=0.8, ge=0.0, le=1.5)
    hdr_headroom_stops: float = Field(default=1.75, ge=0.5, le=3.0)
    slide_hdr_output_default: bool = True


class HdrConfigUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hdr_specular_expand: float | None = Field(default=None, ge=0.0, le=1.5)
    hdr_headroom_stops: float | None = Field(default=None, ge=0.5, le=3.0)
    slide_hdr_output_default: bool | None = None


class ImmichStatusResponse(BaseModel):
    configured: bool
    reachable: bool
    server_version: str | None = None
    library_id: str | None = None
    album_configured: bool = False
    sync_ready: bool = False
    hdr_gainmap_supported: bool = False
    granted_permissions: list[str] = Field(default_factory=list)
    missing_permissions: list[str] = Field(default_factory=list)
    error: str | None = None


class ImmichBackfillResponse(BaseModel):
    total_frames: int
    synced_frames: int
    stacked_frames: int
    skipped_unindexed: int
    errors: int


class OfflineFrameAsset(BaseModel):
    frame_id: str
    frame_index: int
    frame_number: str
    render_generation: int
    status: str
    latent_url: str | None = None
    contact_url: str | None = None
    contact_thumb_url: str | None = None
    baseline_contact_url: str | None = None
    linear_proxy_url: str | None = None
    estimated_bytes: int = 0


class RollOfflineManifestResponse(BaseModel):
    roll_id: str
    roll_title: str
    updated_at: str
    total_frames: int
    estimated_total_bytes: int
    has_linear_proxies: bool = False
    frames: list[OfflineFrameAsset] = Field(default_factory=list)
    ai_recommendation: AiRollRecommendation | None = None


class SyncRollRenameItem(BaseModel):
    roll_id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def strip_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Roll title must not be empty.")
        return cleaned


class SyncRollRecipeItem(BaseModel):
    roll_id: str = Field(..., min_length=1, max_length=64)
    stock: StockId
    output_medium: OutputMediumId | None = None
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    auto_exposure: bool = False


class SyncFrameSelectionItem(BaseModel):
    frame_id: str = Field(..., min_length=1, max_length=64)
    selected_for_print: bool


class SyncFrameProofItem(BaseModel):
    frame_id: str = Field(..., min_length=1, max_length=64)
    params: DarkroomParams
    contact_jpeg_base64: str | None = None
    engine_commit: str | None = Field(default=None, max_length=64)
    calibration_version: str | None = Field(default=None, max_length=64)
    reset_baseline: bool = False


class OfflineSyncBatchRequest(BaseModel):
    roll_renames: list[SyncRollRenameItem] = Field(default_factory=list)
    roll_recipes: list[SyncRollRecipeItem] = Field(default_factory=list)
    frame_selections: list[SyncFrameSelectionItem] = Field(default_factory=list)
    frame_proofs: list[SyncFrameProofItem] = Field(default_factory=list)
    queue_24mp_frame_ids: list[str] = Field(default_factory=list)


class OfflineSyncBatchResponse(BaseModel):
    applied_renames: int = 0
    applied_roll_recipes: int = 0
    applied_selections: int = 0
    applied_proofs: int = 0
    queued_24mp_jobs: list[str] = Field(default_factory=list)
    updated_roll_ids: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


class BootstrapResponse(BaseModel):
    rolls: list[RollSummary]
    archive_stats: ArchiveStatsResponse
    modal_status: ModalStatusResponse
    storage_status: StorageStatusResponse
    active_jobs: list[BackgroundJobRecord]
