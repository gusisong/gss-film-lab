"""Strict schemas, locked 29-stock catalogs (SSOT: shared/*.json), and Modal Path C rate estimators."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

STAGING_VOLUME_NAME = "gss-film-lab-staging"
STAGING_KEY_RE = re.compile(
    r"^(?:jobs/[A-Za-z0-9._-]{1,80}/)?[A-Za-z0-9._-]{1,128}\.(?:DNG|dng)$"
)
OUTPUT_KEY_RE = re.compile(
    r"^(?:jobs/[A-Za-z0-9._-]{1,80}/)?[A-Za-z0-9._-]{1,128}\.(?:jpg|jpeg)$"
)

ProcessGroup = Literal["E-6", "K-14", "C-41", "ECN-2", "B&W"]


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    upstream_name: str
    display_name: str
    is_positive: bool
    process_group: ProcessGroup
    badge_color: str
    brand: str
    is_bw: bool = False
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
    candidates = (
        Path(__file__).resolve().parents[1] / "shared" / filename,
        Path(f"/opt/vogel/shared/{filename}"),
    )
    path = next((p for p in candidates if p.is_file()), None)
    if path is None:
        raise FileNotFoundError(
            f"shared/{filename} not found in {[str(p) for p in candidates]}"
        )
    return path


def _load_stock_catalog() -> dict[str, StockMeta]:
    raw = json.loads(_shared_file_path("stock_catalog.json").read_text(encoding="utf-8"))
    catalog: dict[str, StockMeta] = {}
    for entry in raw:
        sid = str(entry["id"])
        catalog[sid] = StockMeta(
            stock_id=sid,
            upstream_name=str(entry["upstream_name"]),
            display_name=str(entry["display_name"]),
            is_positive=entry["category"] == "positive",
            process_group=entry["process_group"],
            badge_color=str(entry["badge_color"]),
            brand=str(entry["brand"]),
            is_bw=bool(entry.get("is_bw", False)),
            supports_overexposure_rating=bool(entry.get("supports_overexposure_rating", True)),
            supports_push_process=bool(entry.get("supports_push_process", True)),
            supports_color_temp_filter=bool(entry.get("supports_color_temp_filter", True)),
            default_output_medium=str(entry.get("default_output_medium", "lab_scan")),
        )
    return catalog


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


# Strictly locked 29 pure-native Fotufilm stocks loaded from shared/stock_catalog.json (ADR-057).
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
OutputMode = Literal["contact", "print"]


class LensFilterParams(BaseModel):
    """Physical lens-mounted filters applied before film exposure."""

    model_config = ConfigDict(extra="forbid")

    diffusion: DiffusionFilterId = "none"
    color_temp: ColorTempFilterId = "none"
    bw_contrast: BwContrastFilterId = "none"


class RenderParams(BaseModel):
    """Physical darkroom/shooting controls + Fotufilm output medium & HDR config (ADR-057/ADR-059)."""

    model_config = ConfigDict(extra="forbid")

    stock: StockId = "kodak_portra_400"
    output_medium: OutputMediumId | None = None
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    lens_filter: LensFilterParams = Field(default_factory=LensFilterParams)
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)
    auto_exposure: bool = False
    output_mode: OutputMode = "contact"
    use_luts: bool = True
    hdr_enabled: bool = False
    hdr_specular_expand: float = Field(default=0.8, ge=0.0, le=2.0)
    hdr_headroom_stops: float = Field(default=1.75, ge=0.5, le=3.0)

    def stock_meta(self) -> StockMeta:
        return STOCK_CATALOG[self.stock]

    def effective_output_medium(self) -> OutputMediumMeta:
        meta = self.stock_meta()
        if self.output_medium and self.output_medium in OUTPUT_MEDIA_CATALOG:
            cand = OUTPUT_MEDIA_CATALOG[self.output_medium]
            if meta.process_group in cand.allowed_processes:
                return cand
        return OUTPUT_MEDIA_CATALOG[meta.default_output_medium]

    def effective_exposure_rating(self) -> ExposureRating:
        if not self.stock_meta().supports_overexposure_rating:
            return "box"
        return self.exposure_rating

    def effective_process_mode(self) -> ProcessMode:
        if not self.stock_meta().supports_push_process:
            return "normal"
        return self.process_mode

    def effective_color_temp_filter(self) -> ColorTempFilterId:
        if not self.stock_meta().supports_color_temp_filter:
            return "none"
        return self.lens_filter.color_temp

    def effective_bw_contrast_filter(self) -> BwContrastFilterId:
        if not self.stock_meta().is_bw:
            return "none"
        return self.lens_filter.bw_contrast

    def upstream_film_name(self) -> str:
        return self.stock_meta().upstream_name

    def profile_hash(self) -> str:
        medium = self.effective_output_medium()
        payload = {
            "stock": self.upstream_film_name(),
            "output_medium": medium.medium_id,
            "exposure_rating": self.effective_exposure_rating(),
            "process_mode": self.effective_process_mode(),
            "lens_filter": {
                "diffusion": self.lens_filter.diffusion,
                "color_temp": self.effective_color_temp_filter(),
                "bw_contrast": self.effective_bw_contrast_filter(),
            },
            "exposure_ev": round(float(self.exposure_ev), 4),
            "auto_exposure": bool(self.auto_exposure),
            "hdr_enabled": bool(self.hdr_enabled and medium.supports_hdr),
            "hdr_specular_expand": round(float(self.hdr_specular_expand), 3),
        }
        return hashlib.sha256(
            json.dumps(payload, sort_keys=True).encode("utf-8")
        ).hexdigest()[:12]


class RenderJobRequest(BaseModel):
    """Two-stage Volume-backed render trigger payload (zero container idle during upload)."""

    model_config = ConfigDict(extra="forbid")

    job_id: str = Field(..., min_length=1, max_length=128)
    staging_key: str
    output_key: str
    params: RenderParams
    keep_staged: bool = False
    return_inline: bool = False
    calibration_overrides: dict[str, Any] | None = None

    @field_validator("staging_key")
    @classmethod
    def validate_staging_key(cls, value: str) -> str:
        if not STAGING_KEY_RE.fullmatch(value):
            raise ValueError(
                "staging_key must be a single filename matching ^[A-Za-z0-9._-]{1,128}\\.(DNG|dng)$"
            )
        return value

    @field_validator("output_key")
    @classmethod
    def validate_output_key(cls, value: str) -> str:
        if not OUTPUT_KEY_RE.fullmatch(value):
            raise ValueError(
                "output_key must be a single filename matching ^[A-Za-z0-9._-]{1,128}\\.(jpg|jpeg)$"
            )
        return value


# Modal per-second hardware rates (USD/sec):
#   CPU: $0.0000131 / physical core / sec (1 physical core = 2 vCPUs)
#   Memory: $0.00000222 / GiB / sec
MODAL_RATES_USD_PER_SEC: dict[str, float] = {
    "cpu_16vcpu_vogel": 8.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00014032/s
    "cpu_8vcpu_f64": 4.0 * 0.0000131 + 16.0 * 0.00000222,
    "cpu_8vcpu_f32": 4.0 * 0.0000131 + 16.0 * 0.00000222,
    "gpu_t4_cuda": 0.000164 + 2.0 * 0.0000131 + 16.0 * 0.00000222,
    "gpu_l4_cuda": 0.000222 + 2.0 * 0.0000131 + 16.0 * 0.00000222,
}


def estimate_render_cost_usd(
    hardware_profile: str,
    compute_seconds: float,
    cold_start_seconds: float = 0.0,
    scaledown_seconds: float = 20.0,
    batch_size: int = 1,
) -> float:
    """Estimate Modal compute cost amortizing cold start and scaledown window."""
    if hardware_profile not in MODAL_RATES_USD_PER_SEC:
        raise ValueError(f"Unknown hardware profile: {hardware_profile}")
    if batch_size < 1:
        raise ValueError("batch_size must be >= 1")
    rate = MODAL_RATES_USD_PER_SEC[hardware_profile]
    amortized_overhead = (max(0.0, cold_start_seconds) + max(0.0, scaledown_seconds)) / batch_size
    billable_seconds = max(0.0, compute_seconds) + amortized_overhead
    return billable_seconds * rate
