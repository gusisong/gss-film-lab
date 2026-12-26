"""Respooled cinema canister blind-box ('Peel-to-Reveal') domain catalog and draw engine (ADR-039)."""

from __future__ import annotations

import json
import random
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings
from app.models import Roll, ShellCollectionRecord, utcnow
from app.schemas import STOCK_CATALOG

ShellTier = Literal["standard", "uncommon", "discontinued", "chrome", "grail"]
ShellProcess = Literal["C-41", "E-6", "B&W", "K-14"]

# 6 respooled motion-picture / aerial stocks derived from shared/stock_catalog.json (SSOT).
# CineStill 50D/400D/800T use factory-printed commercial canisters and are intentionally excluded.
RESPOOLED_STOCK_IDS: frozenset[str] = frozenset(
    sid for sid, meta in STOCK_CATALOG.items() if meta.is_respooled
)

# Probability of drawing from the cross-ISO "NON-DX MIX" pool instead of the ISO-matched pool.
NON_DX_MIX_PROBABILITY: float = 0.16

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_PUBLIC_SHELLS_DIR = _REPO_ROOT / "frontend" / "public" / "canisters" / "shells"


@dataclass(frozen=True)
class DonorShellSpec:
    shell_id: str
    display_name: str
    short_name: str
    brand: str
    iso_dx: int
    process_label: ShellProcess
    tier: ShellTier
    is_bonus_asset: bool
    introduced_year: str
    discontinued_year: str | None
    status_badge: str
    history_zh: str
    wikipedia_title: str
    badge_color: str

    @property
    def image_url(self) -> str:
        if self.is_bonus_asset:
            return f"/canisters/shells/{self.shell_id}.webp?v=2"
        return f"/canisters/{self.shell_id}.webp?v=2"

    @property
    def thumb_url(self) -> str:
        if self.is_bonus_asset:
            return f"/canisters/shells/thumbs/{self.shell_id}.webp?v=2"
        return f"/canisters/thumbs/{self.shell_id}.webp?v=2"


def _load_donor_shell_catalog() -> dict[str, DonorShellSpec]:
    candidates = (
        Path(__file__).resolve().parents[2] / "shared" / "donor_shells_catalog.json",
        _REPO_ROOT / "shared" / "donor_shells_catalog.json",
        Path("/app/shared/donor_shells_catalog.json"),
    )
    catalog_path = next((p for p in candidates if p.is_file()), None)
    if catalog_path is None:
        raise FileNotFoundError(
            f"shared/donor_shells_catalog.json not found in {[str(p) for p in candidates]}"
        )
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    catalog: dict[str, DonorShellSpec] = {}
    for item in raw:
        sid = str(item["shell_id"])
        catalog[sid] = DonorShellSpec(
            shell_id=sid,
            display_name=str(item["display_name"]),
            short_name=str(item["short_name"]),
            brand=str(item["brand"]),
            iso_dx=int(item["iso_dx"]),
            process_label=item["process_label"],
            tier=item["tier"],
            is_bonus_asset=bool(item["is_bonus_asset"]),
            introduced_year=str(item["introduced_year"]),
            discontinued_year=item.get("discontinued_year"),
            status_badge=str(item["status_badge"]),
            history_zh=str(item["history_zh"]),
            wikipedia_title=str(item["wikipedia_title"]),
            badge_color=str(item["badge_color"]),
        )
    return catalog


DONOR_SHELL_CATALOG: dict[str, DonorShellSpec] = _load_donor_shell_catalog()

# ISO-matched weighted pools per respooled film stock.
_ISO_MATCHED_POOLS: dict[str, tuple[tuple[str, int], ...]] = {
    "kodak_vision3_50d": (
        ("kodak_ektar_100", 22),
        ("kodak_tmax_100", 18),
        ("ilford_fp4_plus", 16),
        ("fuji_acros_100_ii", 12),
        ("fuji_velvia_50", 10),
        ("fuji_provia_100f", 8),
        ("kodak_ektachrome_e100", 8),
        ("fuji_industrial_100", 18),
        ("kodak_proimage_100", 18),
        ("kodak_plus_x_125", 10),
        ("ilford_pan_f_plus_50", 12),
        ("fuji_velvia_100", 8),
        ("fuji_velvia_100f", 7),
        ("fuji_astia_100f", 6),
        ("kodak_ektachrome_e100vs", 5),
        ("kodak_kodacolor_100", 16),
        ("fuji_reala_ace", 10),
        ("lomo_color_100", 10),
    ),
    "kodak_aerocolor_iv_2460": (
        ("kodak_ektar_100", 24),
        ("kodak_tmax_100", 16),
        ("ilford_fp4_plus", 16),
        ("fuji_acros_100_ii", 10),
        ("kodak_portra_160", 12),
        ("fuji_provia_100f", 7),
        ("kodak_ektachrome_e100", 7),
        ("fuji_industrial_100", 22),
        ("kodak_proimage_100", 20),
        ("kodak_plus_x_125", 10),
        ("fuji_velvia_100", 6),
        ("fuji_velvia_100f", 6),
        ("fuji_astia_100f", 5),
        ("kodak_kodacolor_100", 14),
        ("fuji_reala_ace", 8),
        ("fuji_pro_160ns", 8),
        ("lomo_color_100", 10),
    ),
    "kodak_vision3_250d": (
        ("kodak_gold_200", 30),
        ("fuji_c200", 28),
        ("kodak_portra_160", 10),
        ("fuji_pro_160ns", 8),
        ("harman_phoenix_200", 8),
        ("kodak_colorplus_200", 30),
        ("fuji_superia_200", 16),
        ("agfa_vista_plus_200", 12),
        ("konica_centuria_200", 4),
    ),
    "kodak_vision3_200t": (
        ("kodak_gold_200", 30),
        ("fuji_c200", 28),
        ("kodak_portra_160", 10),
        ("fuji_pro_160ns", 8),
        ("harman_phoenix_200", 8),
        ("kodak_colorplus_200", 30),
        ("fuji_superia_200", 16),
        ("agfa_vista_plus_200", 12),
        ("konica_centuria_200", 4),
    ),
    "kodak_double_x_5222": (
        ("kodak_gold_200", 22),
        ("fuji_c200", 22),
        ("ilford_fp4_plus", 18),
        ("kodak_tmax_100", 16),
        ("kodak_portra_160", 8),
        ("fuji_pro_160ns", 6),
        ("kodak_kodacolor_100", 14),
        ("fuji_reala_ace", 6),
        ("lomo_color_100", 8),
        ("harman_phoenix_200", 6),
        ("kodak_colorplus_200", 24),
        ("kodak_plus_x_125", 14),
        ("fuji_superia_200", 10),
        ("agfa_vista_plus_200", 8),
    ),
    "kodak_vision3_500t": (
        ("kodak_ultramax_400", 30),
        ("fuji_superia_xtra_400", 28),
        ("ilford_hp5_plus", 22),
        ("kodak_trix_400", 20),
        ("kodak_portra_400", 12),
        ("kodak_portra_400nc", 8),
        ("kodak_portra_400vc", 8),
        ("fuji_pro_400h", 10),
        ("fuji_superia_premium_400", 18),
        ("ilford_xp2_super_400", 12),
        ("fomapan_400_action", 14),
        ("agfa_vista_plus_400", 12),
        ("kodak_bw400cn", 10),
        ("fuji_neopan_400_presto", 10),
        ("fuji_provia_400x", 5),
        ("kodak_portra_800", 6),
        ("fuji_superia_venus_800", 6),
        ("lomo_color_400", 14),
        ("lomo_color_800", 8),
    ),
}

# Cross-ISO "NON-DX MIX" pool favoring slide films, discontinued icons, and museum grails.
_NON_DX_MIX_POOL: tuple[tuple[str, int], ...] = (
    ("fuji_velvia_50", 14),
    ("fuji_provia_100f", 14),
    ("kodak_ektachrome_e100", 14),
    ("fuji_pro_400h", 14),
    ("kodak_portra_800", 10),
    ("ilford_delta_3200", 8),
    ("fuji_acros_100_ii", 8),
    ("kodak_ektar_100", 6),
    ("fuji_superia_xtra_400", 6),
    ("fuji_c200", 6),
    ("fuji_natura_1600", 12),
    ("fuji_superia_1600", 10),
    ("fuji_provia_400x", 10),
    ("fuji_astia_100f", 10),
    ("fuji_industrial_100", 12),
    ("fuji_neopan_400_presto", 10),
    ("fuji_superia_venus_800", 9),
    ("fuji_velvia_100", 10),
    ("fuji_velvia_100f", 8),
    ("fuji_reala_ace", 8),
    ("fuji_pro_160ns", 8),
    ("kodak_portra_400nc", 8),
    ("kodak_portra_400vc", 8),
    ("kodak_ektachrome_e100vs", 8),
    ("kodak_plus_x_125", 8),
    ("kodak_bw400cn", 8),
    ("agfa_vista_plus_200", 10),
    ("agfa_vista_plus_400", 8),
    ("konica_centuria_200", 7),
    ("kodak_kodachrome_64", 4),
)


def _shell_asset_exists(shell_dir: Path, shell_id: str) -> bool:
    return (shell_dir / f"{shell_id}.webp").is_file() or (shell_dir / f"{shell_id}.png").is_file()


def discover_available_shell_ids(settings: Settings | None = None) -> frozenset[str]:
    """Return all currently renderable donor shell IDs (19 active + bonus shells present on disk)."""
    available: set[str] = {
        sid for sid, spec in DONOR_SHELL_CATALOG.items() if not spec.is_bonus_asset
    }
    candidate_dirs: list[Path] = []
    if settings is not None and settings.frontend_dist_dir is not None:
        candidate_dirs.append(settings.frontend_dist_dir / "canisters" / "shells")
    candidate_dirs.append(_DEFAULT_PUBLIC_SHELLS_DIR)

    for shell_dir in candidate_dirs:
        if not shell_dir.is_dir():
            continue
        for sid, spec in DONOR_SHELL_CATALOG.items():
            if spec.is_bonus_asset and _shell_asset_exists(shell_dir, sid):
                available.add(sid)
    return frozenset(available)


def _weighted_choice(
    entries: tuple[tuple[str, int], ...],
    allowed: AbstractSet[str],
    rng: random.Random,
) -> str | None:
    filtered = [(sid, w) for sid, w in entries if sid in allowed and w > 0]
    if not filtered:
        return None
    ids = [sid for sid, _ in filtered]
    weights = [w for _, w in filtered]
    return rng.choices(ids, weights=weights, k=1)[0]


def draw_donor_shell(
    source_stock: str,
    available_shell_ids: AbstractSet[str] | None = None,
    rng: random.Random | None = None,
) -> tuple[str, bool]:
    """Draw a donor shell ID and dx_mismatch flag for a respooled stock."""
    allowed = (
        frozenset(available_shell_ids)
        if available_shell_ids is not None
        else discover_available_shell_ids()
    )
    if not allowed:
        allowed = frozenset(
            sid for sid, spec in DONOR_SHELL_CATALOG.items() if not spec.is_bonus_asset
        )
    gen = rng or random.Random()
    is_mix = gen.random() < NON_DX_MIX_PROBABILITY

    if is_mix:
        picked = _weighted_choice(_NON_DX_MIX_POOL, allowed, gen)
        if picked is not None:
            return picked, True

    matched_pool = _ISO_MATCHED_POOLS.get(source_stock, ())
    picked = _weighted_choice(matched_pool, allowed, gen)
    if picked is not None:
        return picked, False

    fallback = sorted(allowed)
    return gen.choice(fallback), True


def sync_roll_donor_shell(
    roll: Roll,
    available_shell_ids: AbstractSet[str] | None = None,
    rng: random.Random | None = None,
) -> bool:
    """Assign/preserve/clear a roll's donor shell based on its locked stock.

    Returns True if any roll column changed.
    """
    if roll.stock_locked and roll.default_stock in RESPOOLED_STOCK_IDS:
        # Anti-reroll-farming: keep the same shell when tweaking EI/Push/AE on the same stock.
        if roll.donor_shell_id and roll.donor_shell_stock == roll.default_stock:
            return False
        shell_id, dx_mismatch = draw_donor_shell(
            roll.default_stock,
            available_shell_ids=available_shell_ids,
            rng=rng,
        )
        roll.donor_shell_id = shell_id
        roll.donor_shell_stock = roll.default_stock
        roll.donor_shell_dx_mismatch = dx_mismatch
        roll.donor_shell_peeled_at = None
        return True

    if (
        roll.donor_shell_id is not None
        or roll.donor_shell_stock is not None
        or roll.donor_shell_dx_mismatch
        or roll.donor_shell_peeled_at is not None
    ):
        roll.donor_shell_id = None
        roll.donor_shell_stock = None
        roll.donor_shell_dx_mismatch = False
        roll.donor_shell_peeled_at = None
        return True

    return False


def backfill_respooled_donor_shells(
    db: Session,
    available_shell_ids: AbstractSet[str] | None = None,
) -> int:
    """Idempotently assign donor shells to historical developed respooled rolls."""
    rolls = db.scalars(
        select(Roll)
        .options(selectinload(Roll.frames))
        .where(
            Roll.stock_locked.is_(True),
            Roll.default_stock.in_(tuple(RESPOOLED_STOCK_IDS)),
            Roll.donor_shell_id.is_(None),
        )
    ).all()
    changed = 0
    for roll in rolls:
        if not roll.frames:
            continue
        if sync_roll_donor_shell(roll, available_shell_ids=available_shell_ids):
            changed += 1
    if changed:
        db.commit()
    return changed


def peel_roll_donor_shell(db: Session, roll: Roll) -> tuple[bool, int]:
    """Idempotently mark a roll's donor shell peeled and record it in the permanent archive.

    Returns (is_first_discovery, total_collected_count_for_shell).
    """
    assert roll.donor_shell_id is not None
    shell_id = roll.donor_shell_id
    source_stock = roll.donor_shell_stock or roll.default_stock

    existing_for_shell = db.scalars(
        select(ShellCollectionRecord.id).where(ShellCollectionRecord.shell_id == shell_id)
    ).all()
    was_unlocked_before = len(existing_for_shell) > 0

    if roll.donor_shell_peeled_at is None:
        roll.donor_shell_peeled_at = utcnow()

    existing_record = db.scalar(
        select(ShellCollectionRecord).where(
            ShellCollectionRecord.roll_id == roll.id,
            ShellCollectionRecord.shell_id == shell_id,
            ShellCollectionRecord.source_stock == source_stock,
        )
    )
    is_first_discovery = False
    if existing_record is None:
        db.add(
            ShellCollectionRecord(
                shell_id=shell_id,
                roll_id=roll.id,
                roll_title=roll.title,
                source_stock=source_stock,
                dx_mismatch=bool(roll.donor_shell_dx_mismatch),
                peeled_at=roll.donor_shell_peeled_at,
            )
        )
        db.flush()
        is_first_discovery = not was_unlocked_before

    total_count = len(
        db.scalars(
            select(ShellCollectionRecord.id).where(ShellCollectionRecord.shell_id == shell_id)
        ).all()
    )
    return is_first_discovery, total_count
