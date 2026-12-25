"""Tests for the respooled cinema canister blind-box ('Peel-to-Reveal') easter egg (ADR-039)."""

from __future__ import annotations

import random
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.models import Roll
from app.services.donor_shells import (
    DONOR_SHELL_CATALOG,
    NON_DX_MIX_PROBABILITY,
    RESPOOLED_STOCK_IDS,
    backfill_respooled_donor_shells,
    discover_available_shell_ids,
    draw_donor_shell,
    sync_roll_donor_shell,
)
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def _upload_one_dng(client: TestClient, roll_id: str, filename: str = "L1000001.DNG") -> None:
    upload_dng_via_api(client, roll_id, filename, build_synthetic_m10_dng())


def _wait_for_contacts(client: TestClient, roll_id: str) -> dict:
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    data = client.get(f"/api/v1/rolls/{roll_id}").json()
    assert data["developing_count"] == 0 and data["contact_ready_count"] > 0
    return data


def test_catalog_and_dynamic_bonus_discovery(tmp_path: Path, test_settings: Settings) -> None:
    assert len(RESPOOLED_STOCK_IDS) == 6
    assert "cinestill_50d" not in RESPOOLED_STOCK_IDS
    assert "cinestill_400d" not in RESPOOLED_STOCK_IDS
    assert "cinestill_800t" not in RESPOOLED_STOCK_IDS
    assert len(DONOR_SHELL_CATALOG) == 40

    active = discover_available_shell_ids(test_settings)
    base_active_count = sum(1 for s in DONOR_SHELL_CATALOG.values() if not s.is_bonus_asset)
    assert base_active_count == 20
    # 8 bonus donor shells are shipped on disk under frontend/public/canisters/shells/
    assert len(active) == 28

    # Place one still-pending normalized bonus shell file under frontend_dist_dir/canisters/shells/
    shells_dir = tmp_path / "dist" / "canisters" / "shells"
    shells_dir.mkdir(parents=True)
    (shells_dir / "konica_centuria_200.webp").write_bytes(b"RIFFfake")
    test_settings.frontend_dist_dir = tmp_path / "dist"
    updated = discover_available_shell_ids(test_settings)
    assert "konica_centuria_200" in updated
    assert "kodak_proimage_100" not in updated
    assert len(updated) == 29


def test_draw_distribution_iso_and_mix() -> None:
    active_only = {sid for sid, s in DONOR_SHELL_CATALOG.items() if not s.is_bonus_asset}
    rng = random.Random(42)
    mix_count = 0
    iso_ok = 0
    trials = 1000
    for _ in range(trials):
        sid, is_mix = draw_donor_shell("kodak_vision3_500t", available_shell_ids=active_only, rng=rng)
        assert sid in active_only
        if is_mix:
            mix_count += 1
        elif DONOR_SHELL_CATALOG[sid].iso_dx in (400, 800):
            iso_ok += 1
    ratio = mix_count / trials
    assert NON_DX_MIX_PROBABILITY - 0.06 <= ratio <= NON_DX_MIX_PROBABILITY + 0.06
    assert iso_ok == trials - mix_count


def test_non_respooled_stocks_excluded(client: TestClient) -> None:
    for stock in ("kodak_portra_400", "cinestill_50d", "cinestill_400d", "cinestill_800t"):
        roll = client.post("/api/v1/rolls", json={"title": f"Commercial {stock}"}).json()
        _upload_one_dng(client, roll["id"], f"{stock}.DNG")
        dev = client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": stock})
        assert dev.status_code == 200
        ready = _wait_for_contacts(client, roll["id"])
        assert ready["donor_shell"] is None
        inspect = client.get(f"/api/v1/rolls/{roll['id']}/donor-shell")
        assert inspect.status_code == 404


def test_respooled_peel_lifecycle_and_anti_farming(client: TestClient) -> None:
    # Cover all 6 respooled stocks
    for stock in sorted(RESPOOLED_STOCK_IDS):
        roll = client.post("/api/v1/rolls", json={"title": f"Respool {stock}"}).json()
        _upload_one_dng(client, roll["id"], f"{stock}.DNG")

        # Before develop -> 404 / no donor shell
        assert client.get(f"/api/v1/rolls/{roll['id']}/donor-shell").status_code == 404

        dev = client.post(
            f"/api/v1/rolls/{roll['id']}/develop",
            json={"stock": stock, "exposure_rating": "box", "process_mode": "normal"},
        )
        assert dev.status_code == 200
        ready = _wait_for_contacts(client, roll["id"])
        ds = ready["donor_shell"]
        assert ds is not None
        assert ds["peel_available"] is True
        assert ds["peeled"] is False
        # Spoiler-free list/detail summary must hide shell_id before peel
        assert ds["shell_id"] is None

    # Test inspect (non-mutating), anti-reroll-farming, peel idempotency, and permanent archive
    roll = client.post("/api/v1/rolls", json={"title": "Shinjuku 5219"}).json()
    _upload_one_dng(client, roll["id"], "L1009999.DNG")
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_vision3_500t"})
    _wait_for_contacts(client, roll["id"])

    inspect1 = client.get(f"/api/v1/rolls/{roll['id']}/donor-shell")
    assert inspect1.status_code == 200
    shell_id_before = inspect1.json()["shell"]["shell_id"]
    assert inspect1.json()["peeled"] is False
    assert inspect1.json()["shell"]["history_zh"]

    # Re-rolling same stock with different EI/Push must NOT reroll the shell
    client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={"stock": "kodak_vision3_500t", "exposure_rating": "over_2_3", "process_mode": "push_1"},
    )
    _wait_for_contacts(client, roll["id"])
    inspect2 = client.get(f"/api/v1/rolls/{roll['id']}/donor-shell")
    assert inspect2.json()["shell"]["shell_id"] == shell_id_before

    # Peel once
    peel1 = client.post(f"/api/v1/rolls/{roll['id']}/donor-shell/peel")
    assert peel1.status_code == 200
    p1 = peel1.json()
    assert p1["shell"]["shell_id"] == shell_id_before
    assert p1["is_first_discovery"] is True
    assert p1["total_collected_count"] == 1
    assert p1["roll"]["donor_shell"]["peeled"] is True
    assert p1["roll"]["donor_shell"]["peel_available"] is False
    assert p1["roll"]["donor_shell"]["shell_id"] == shell_id_before

    # Peel again -> idempotent
    peel2 = client.post(f"/api/v1/rolls/{roll['id']}/donor-shell/peel")
    assert peel2.status_code == 200
    assert peel2.json()["is_first_discovery"] is False
    assert peel2.json()["total_collected_count"] == 1

    # Switch to non-respooled stock -> roll clears donor_shell, archive KEEPS the discovery!
    client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={"stock": "kodak_portra_400"},
    )
    after_switch = _wait_for_contacts(client, roll["id"])
    assert after_switch["donor_shell"] is None

    stats = client.get("/api/v1/stats/shells")
    assert stats.status_code == 200
    sdata = stats.json()
    assert sdata["total_available_shells"] == 28
    assert sdata["pending_bonus_shells"] == 12
    assert sdata["unlocked_shell_count"] == 1
    assert sdata["total_peeled_count"] == 1
    unlocked = [e for e in sdata["shells"] if e["unlocked"]]
    assert len(unlocked) == 1
    assert unlocked[0]["shell_id"] == shell_id_before
    assert unlocked[0]["rolls"][0]["roll_title"] == "Shinjuku 5219"
    # Locked entries hide exact metadata to preserve mystery
    locked = [e for e in sdata["shells"] if not e["unlocked"]]
    assert locked[0]["shell"]["iso_dx"] is None
    assert locked[0]["shell"]["history_zh"] == ""


def test_backfill_historical_respooled_roll(client: TestClient) -> None:
    roll_data = client.post("/api/v1/rolls", json={"title": "Legacy 5207"}).json()
    _upload_one_dng(client, roll_data["id"], "L1005207.DNG")
    client.post(f"/api/v1/rolls/{roll_data['id']}/develop", json={"stock": "kodak_vision3_250d"})
    _wait_for_contacts(client, roll_data["id"])

    # Simulate legacy roll prior to migration 0009
    with client.app.state.session_factory() as db:
        roll = db.get(Roll, roll_data["id"])
        assert roll is not None
        roll.donor_shell_id = None
        roll.donor_shell_stock = None
        roll.donor_shell_dx_mismatch = False
        roll.donor_shell_peeled_at = None
        db.commit()

        count = backfill_respooled_donor_shells(db)
        assert count == 1
        db.refresh(roll)
        assert roll.donor_shell_id is not None
        assert roll.donor_shell_stock == "kodak_vision3_250d"
        # Calling again is idempotent
        assert backfill_respooled_donor_shells(db) == 0
        # Calling sync_roll_donor_shell on same stock does nothing
        assert sync_roll_donor_shell(roll) is False
