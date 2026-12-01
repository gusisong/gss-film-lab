"""Strict schemas, locked 6-stock/5-param catalogs, and Modal rate estimators."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

STAGING_VOLUME_NAME = "gss-film-lab-staging"
STAGING_KEY_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}\.(?:DNG|dng)$")
OUTPUT_KEY_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}\.(?:jpg|jpeg)$")


@dataclass(frozen=True)
class StockMeta:
    stock_id: str
    upstream_name: str
    display_name: str
    is_positive: bool
    badge_color: str


# Strictly locked 6 film stocks per docs/PRD.md §2.3 & ADR-005.
STOCK_CATALOG: dict[str, StockMeta] = {
    "fuji_provia_100f": StockMeta(
        stock_id="fuji_provia_100f",
        upstream_name="fujifilm_provia_100f",
        display_name="Fuji Provia 100F",
        is_positive=True,
        badge_color="#008B8B",
    ),
    "kodak_ektachrome_e100": StockMeta(
        stock_id="kodak_ektachrome_e100",
        upstream_name="kodak_ektachrome_100",
        display_name="Kodak Ektachrome E100",
        is_positive=True,
        badge_color="#0055A4",
    ),
    "fuji_velvia_50": StockMeta(
        stock_id="fuji_velvia_50",
        upstream_name="fujifilm_velvia_50",
        display_name="Fuji Velvia 50",
        is_positive=True,
        badge_color="#B22266",
    ),
    "kodak_portra_160": StockMeta(
        stock_id="kodak_portra_160",
        upstream_name="kodak_portra_160",
        display_name="Kodak Portra 160",
        is_positive=False,
        badge_color="#E5A93C",
    ),
    "kodak_portra_400": StockMeta(
        stock_id="kodak_portra_400",
        upstream_name="kodak_portra_400",
        display_name="Kodak Portra 400",
        is_positive=False,
        badge_color="#D98A2B",
    ),
    "kodak_ektar_100": StockMeta(
        stock_id="kodak_ektar_100",
        upstream_name="kodak_ektar_100",
        display_name="Kodak Ektar 100",
        is_positive=False,
        badge_color="#C83E2B",
    ),
}

# Strictly locked 3 paper/scan styles per docs/PRD.md §2.4.
PAPER_CATALOG: dict[str, str | None] = {
    "kodak_endura": "kodak_portra_endura",
    "fuji_crystal_archive": "fujifilm_crystal_archive_typeii",
    "direct_scan": None,
}

StockId = Literal[
    "fuji_provia_100f",
    "kodak_ektachrome_e100",
    "fuji_velvia_50",
    "kodak_portra_160",
    "kodak_portra_400",
    "kodak_ektar_100",
]
HalationLevel = Literal["off", "light", "standard"]
GrainLevel = Literal["off", "fine", "standard"]
PaperId = Literal["kodak_endura", "fuji_crystal_archive", "direct_scan"]
OutputMode = Literal["contact", "print"]


class RenderParams(BaseModel):
    """Strictly the 5 darkroom controls + render output mode (ADR-005)."""

    model_config = ConfigDict(extra="forbid")

    stock: StockId = "kodak_portra_160"
    exposure_ev: float = Field(default=0.0, ge=-2.0, le=2.0)
    temp_shift: float = Field(default=0.0, ge=-30.0, le=30.0)
    tint_shift: float = Field(default=0.0, ge=-30.0, le=30.0)
    halation: HalationLevel = "off"
    grain: GrainLevel = "fine"
    paper: PaperId = "kodak_endura"
    output_mode: OutputMode = "contact"
    use_luts: bool = True

    def stock_meta(self) -> StockMeta:
        return STOCK_CATALOG[self.stock]

    def effective_scan_film(self) -> bool:
        """Reversal films and direct_scan skip the enlarger/RA-4 paper stage."""
        if self.stock_meta().is_positive:
            return True
        return PAPER_CATALOG[self.paper] is None

    def upstream_film_name(self) -> str:
        return self.stock_meta().upstream_name

    def upstream_paper_name(self) -> str | None:
        if self.effective_scan_film():
            return None
        return PAPER_CATALOG[self.paper]

    def effective_paper(self) -> PaperId | None:
        if self.stock_meta().is_positive:
            return None
        return self.paper

    def profile_hash(self) -> str:
        payload = {
            "stock": self.upstream_film_name(),
            "paper": self.upstream_paper_name(),
            "scan_film": self.effective_scan_film(),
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
