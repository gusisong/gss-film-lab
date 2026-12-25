"""Strict schemas, locked 6-stock/5-control catalogs, and Modal rate estimators."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

STAGING_VOLUME_NAME = "gss-film-lab-staging"
STAGING_KEY_RE = re.compile(
    r"^(?:jobs/[A-Za-z0-9._-]{1,80}/)?[A-Za-z0-9._-]{1,128}\.(?:DNG|dng)$"
)
OUTPUT_KEY_RE = re.compile(
    r"^(?:jobs/[A-Za-z0-9._-]{1,80}/)?[A-Za-z0-9._-]{1,128}\.(?:jpg|jpeg)$"
)


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    upstream_name: str
    display_name: str
    is_positive: bool
    badge_color: str
    brand: str
    is_bw: bool = False
    supports_overexposure_rating: bool = True
    supports_push_process: bool = True
    supports_color_temp_filter: bool = True


# Strictly locked 27 film stocks per docs/PRD.md §2.3, ADR-005 & ADR-014.
STOCK_CATALOG: dict[str, StockMeta] = {
    # E-6 · SLIDE (4)
    "fuji_provia_100f": StockMeta(
        stock_id="fuji_provia_100f",
        upstream_name="fujifilm_provia_100f",
        display_name="Fujifilm Provia 100F",
        is_positive=True,
        badge_color="#008B8B",
        brand="fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "kodak_ektachrome_e100": StockMeta(
        stock_id="kodak_ektachrome_e100",
        upstream_name="kodak_ektachrome_100",
        display_name="Kodak E100",
        is_positive=True,
        badge_color="#0055A4",
        brand="kodak",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "fuji_velvia_50": StockMeta(
        stock_id="fuji_velvia_50",
        upstream_name="fujifilm_velvia_50",
        display_name="Fujifilm Velvia 50",
        is_positive=True,
        badge_color="#B22266",
        brand="fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    "fuji_velvia_100": StockMeta(
        stock_id="fuji_velvia_100",
        upstream_name="fujifilm_velvia_100",
        display_name="Fujifilm Velvia 100",
        is_positive=True,
        badge_color="#9E245E",
        brand="fuji",
        supports_overexposure_rating=False,
        supports_push_process=False,
        supports_color_temp_filter=True,
    ),
    # C-41 · NEG (11)
    "kodak_portra_160": StockMeta(
        stock_id="kodak_portra_160",
        upstream_name="kodak_portra_160",
        display_name="Kodak Portra 160",
        is_positive=False,
        badge_color="#E5A93C",
        brand="kodak",
    ),
    "kodak_portra_400": StockMeta(
        stock_id="kodak_portra_400",
        upstream_name="kodak_portra_400",
        display_name="Kodak Portra 400",
        is_positive=False,
        badge_color="#D98A2B",
        brand="kodak",
    ),
    "kodak_portra_800": StockMeta(
        stock_id="kodak_portra_800",
        upstream_name="kodak_portra_800",
        display_name="Kodak Portra 800",
        is_positive=False,
        badge_color="#C47628",
        brand="kodak",
    ),
    "kodak_ektar_100": StockMeta(
        stock_id="kodak_ektar_100",
        upstream_name="kodak_ektar_100",
        display_name="Kodak Ektar 100",
        is_positive=False,
        badge_color="#C83E2B",
        brand="kodak",
    ),
    "kodak_gold_200": StockMeta(
        stock_id="kodak_gold_200",
        upstream_name="kodak_gold_200",
        display_name="Kodak Gold 200",
        is_positive=False,
        badge_color="#DDA026",
        brand="kodak",
    ),
    "kodak_ultramax_400": StockMeta(
        stock_id="kodak_ultramax_400",
        upstream_name="kodak_ultramax_400",
        display_name="Kodak Ultramax 400",
        is_positive=False,
        badge_color="#C95F28",
        brand="kodak",
    ),
    "kodak_aerocolor_iv_2460": StockMeta(
        stock_id="kodak_aerocolor_iv_2460",
        upstream_name="kodak_aerocolor_2460",
        display_name="Kodak Aerocolor 100",
        is_positive=False,
        badge_color="#B5503A",
        brand="kodak",
    ),
    "fuji_pro_400h": StockMeta(
        stock_id="fuji_pro_400h",
        upstream_name="fujifilm_pro_400h",
        display_name="Fujifilm Pro 400H",
        is_positive=False,
        badge_color="#489680",
        brand="fuji",
    ),
    "fuji_superia_xtra_400": StockMeta(
        stock_id="fuji_superia_xtra_400",
        upstream_name="fujifilm_xtra_400",
        display_name="Fujifilm Superia 400",
        is_positive=False,
        badge_color="#2D8A56",
        brand="fuji",
    ),
    "fuji_c200": StockMeta(
        stock_id="fuji_c200",
        upstream_name="fujifilm_c200",
        display_name="Fujifilm C200",
        is_positive=False,
        badge_color="#4FA348",
        brand="fuji",
    ),
    "harman_phoenix_200": StockMeta(
        stock_id="harman_phoenix_200",
        upstream_name="harman_phoenix_200",
        display_name="Harman Phoenix 200",
        is_positive=False,
        badge_color="#B84735",
        brand="harman",
    ),
    # CINE · MOTION (7)
    "cinestill_50d": StockMeta(
        stock_id="cinestill_50d",
        upstream_name="kodak_vision3_50d",
        display_name="CineStill 50D",
        is_positive=False,
        badge_color="#2A7AC4",
        brand="cinestill",
    ),
    "cinestill_400d": StockMeta(
        stock_id="cinestill_400d",
        upstream_name="cinestill_400d",
        display_name="CineStill 400D",
        is_positive=False,
        badge_color="#D66A36",
        brand="cinestill",
    ),
    "cinestill_800t": StockMeta(
        stock_id="cinestill_800t",
        upstream_name="cinestill_800t",
        display_name="CineStill 800T",
        is_positive=False,
        badge_color="#1E90A8",
        brand="cinestill",
    ),
    "kodak_vision3_50d": StockMeta(
        stock_id="kodak_vision3_50d",
        upstream_name="kodak_vision3_50d",
        display_name="Kodak Vision3 50D",
        is_positive=False,
        badge_color="#E6B84C",
        brand="kodak",
    ),
    "kodak_vision3_250d": StockMeta(
        stock_id="kodak_vision3_250d",
        upstream_name="kodak_vision3_250d",
        display_name="Kodak Vision3 250D",
        is_positive=False,
        badge_color="#D4892A",
        brand="kodak",
    ),
    "kodak_vision3_200t": StockMeta(
        stock_id="kodak_vision3_200t",
        upstream_name="kodak_vision3_200t",
        display_name="Kodak Vision3 200T",
        is_positive=False,
        badge_color="#4A8999",
        brand="kodak",
    ),
    "kodak_vision3_500t": StockMeta(
        stock_id="kodak_vision3_500t",
        upstream_name="kodak_vision3_500t",
        display_name="Kodak Vision3 500T",
        is_positive=False,
        badge_color="#2D6E9E",
        brand="kodak",
    ),
    # B&W · SILVER (7)
    "ilford_fp4_plus": StockMeta(
        stock_id="ilford_fp4_plus",
        upstream_name="ilford_fp4_plus",
        display_name="Ilford FP4 Plus",
        is_positive=False,
        badge_color="#8E959E",
        brand="ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "ilford_hp5_plus": StockMeta(
        stock_id="ilford_hp5_plus",
        upstream_name="ilford_hp5_plus",
        display_name="Ilford HP5 Plus",
        is_positive=False,
        badge_color="#7E848C",
        brand="ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "ilford_delta_3200": StockMeta(
        stock_id="ilford_delta_3200",
        upstream_name="ilford_delta_3200",
        display_name="Ilford Delta 3200",
        is_positive=False,
        badge_color="#5C6168",
        brand="ilford",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_tmax_100": StockMeta(
        stock_id="kodak_tmax_100",
        upstream_name="kodak_tmax_100",
        display_name="Kodak T-MAX 100",
        is_positive=False,
        badge_color="#A89F88",
        brand="kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_trix_400": StockMeta(
        stock_id="kodak_trix_400",
        upstream_name="kodak_trix400_d76_8min",
        display_name="Kodak Tri-X 400",
        is_positive=False,
        badge_color="#C9A43B",
        brand="kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "kodak_double_x_5222": StockMeta(
        stock_id="kodak_double_x_5222",
        upstream_name="kodak_doublex",
        display_name="Kodak Double-X 5222",
        is_positive=False,
        badge_color="#7A7368",
        brand="kodak",
        is_bw=True,
        supports_overexposure_rating=True,
        supports_push_process=True,
        supports_color_temp_filter=False,
    ),
    "fuji_acros_100_ii": StockMeta(
        stock_id="fuji_acros_100_ii",
        upstream_name="fujifilm_acros_100_ii",
        display_name="Fujifilm Acros 100 II",
        is_positive=False,
        badge_color="#6B8C7E",
        brand="fuji",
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
OutputMode = Literal["contact", "print"]


class LensFilterParams(BaseModel):
    """Physical lens-mounted filters applied before film exposure."""

    model_config = ConfigDict(extra="forbid")

    diffusion: DiffusionFilterId = "none"
    color_temp: ColorTempFilterId = "none"


class RenderParams(BaseModel):
    """Strictly the 5 physical darkroom/shooting controls + render output mode (ADR-005)."""

    model_config = ConfigDict(extra="forbid")

    stock: StockId = "kodak_portra_160"
    exposure_rating: ExposureRating = "box"
    process_mode: ProcessMode = "normal"
    lens_filter: LensFilterParams = Field(default_factory=LensFilterParams)
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)
    output_mode: OutputMode = "contact"
    use_luts: bool = True

    def stock_meta(self) -> StockMeta:
        return STOCK_CATALOG[self.stock]

    def effective_scan_film(self) -> bool:
        """Reversal films always use direct transmission scan; negatives always use RA-4 paper."""
        return self.stock_meta().is_positive

    def effective_exposure_rating(self) -> ExposureRating:
        """Reversal films (or stocks without overexposure rating) lock to box speed."""
        if not self.stock_meta().supports_overexposure_rating:
            return "box"
        return self.exposure_rating

    def effective_process_mode(self) -> ProcessMode:
        """Reversal films (or stocks without push support) lock to normal processing."""
        if not self.stock_meta().supports_push_process:
            return "normal"
        return self.process_mode

    def effective_color_temp_filter(self) -> ColorTempFilterId:
        """B&W negatives lock out color temperature conversion filters in v1.0."""
        if not self.stock_meta().supports_color_temp_filter:
            return "none"
        return self.lens_filter.color_temp

    def upstream_film_name(self) -> str:
        return self.stock_meta().upstream_name

    def profile_hash(self, paper_name: str | None = None) -> str:
        payload = {
            "stock": self.upstream_film_name(),
            "paper": None if self.effective_scan_film() else paper_name,
            "scan_film": self.effective_scan_film(),
            "exposure_rating": self.effective_exposure_rating(),
            "process_mode": self.effective_process_mode(),
            "lens_filter": {
                "diffusion": self.lens_filter.diffusion,
                "color_temp": self.effective_color_temp_filter(),
            },
            "exposure_ev": round(float(self.exposure_ev), 4),
        }
        return hashlib.sha256(
            json.dumps(payload, sort_keys=True).encode("utf-8")
        ).hexdigest()[:12]


class RenderJobRequest(BaseModel):
    """Two-stage Volume-backed render trigger payload (zero GPU idle during upload)."""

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
#   T4 GPU: $0.000164 / sec
#   L4 GPU: $0.000222 / sec
MODAL_RATES_USD_PER_SEC: dict[str, float] = {
    "cpu_8vcpu_f64": 4.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00008792/s
    "cpu_8vcpu_f32": 4.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00008792/s
    "gpu_t4_cuda": 0.000164 + 2.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00022572/s
    "gpu_l4_cuda": 0.000222 + 2.0 * 0.0000131 + 16.0 * 0.00000222,  # $0.00028372/s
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
