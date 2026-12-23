"""Stage 2D-1 tests: lifecycle decoupling, EXIF sort, RE-ROLL, ADD/REMOVE, empty GC, archive stats, Immich hardlinks."""

from __future__ import annotations

import os
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import sqlalchemy as sa
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.auth import hash_pin
from app.config import Settings
from app.db import create_session_factory, create_sqlite_engine
from app.main import create_app
from app.models import Frame, ModalUsageLedger, RenderJob, Roll, UploadSession
from app.services.render_provider import MockRenderProvider
from app.services.storage import cleanup_empty_rolls
from tests.conftest import BACKEND_DIR, build_synthetic_m10_dng, upload_dng_via_api


def test_title_only_create_roll_and_develop_locks_recipe(client: TestClient) -> None:
    resp = client.post("/api/v1/rolls", json={"title": "2026.12.05"})
    assert resp.status_code == 201
    roll = resp.json()
    assert roll["title"] == "2026.12.05"
    assert roll["stock_locked"] is False
    assert roll["exposure_rating"] == "box"
    assert roll["process_mode"] == "normal"

    upload_dng_via_api(
        client,
        roll["id"],
        "L1004001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:05 09:30:00"),
    )

    dev = client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "over_2_3",
            "process_mode": "push_1",
        },
    )
    assert dev.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["stock_locked"] is True
    assert detail["default_stock"] == "kodak_portra_400"
    assert detail["exposure_rating"] == "over_2_3"
    assert detail["process_mode"] == "push_1"
    assert detail["frames"][0]["status"] == "contact_ready"


def test_rolls_sorted_by_exif_datetime_with_empty_fallback(client: TestClient) -> None:
    # Created first, but captured most recently (2026-12)
    r_recent_exif = client.post("/api/v1/rolls", json={"title": "Recent EXIF"}).json()
    upload_dng_via_api(
        client,
        r_recent_exif["id"],
        "L1005001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:04 18:00:00"),
    )

    # Created second, captured earlier (2025-11)
    r_old_exif = client.post("/api/v1/rolls", json={"title": "Old EXIF"}).json()
    upload_dng_via_api(
        client,
        r_old_exif["id"],
        "L1005002.DNG",
        build_synthetic_m10_dng(captured_at="2025:11:10 10:00:00"),
    )

    # Created last (empty roll -> uses created_at in 2026-12)
    r_empty = client.post("/api/v1/rolls", json={"title": "Empty Roll"}).json()

    rolls = client.get("/api/v1/rolls").json()
    ids_in_order = [r["id"] for r in rolls]
    # Empty roll (created now in 2026-12+) > Recent EXIF (2026-12-04) > Old EXIF (2025-11-10)
    assert ids_in_order.index(r_empty["id"]) < ids_in_order.index(r_recent_exif["id"])
    assert ids_in_order.index(r_recent_exif["id"]) < ids_in_order.index(r_old_exif["id"])

    by_id = {r["id"]: r for r in rolls}
    assert by_id[r_recent_exif["id"]]["year_month"] == "2026-12"
    assert by_id[r_recent_exif["id"]]["captured_at"] is not None
    assert by_id[r_old_exif["id"]]["year_month"] == "2025-11"
    assert by_id[r_empty["id"]]["captured_at"] is None


def test_reroll_sanitizes_filters_purges_prints_and_respects_raw_purged(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Re-Roll Test"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1006001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:01 11:00:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1006002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:01 11:02:00"),
    )

    client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "kodak_portra_160", "exposure_rating": "box", "process_mode": "normal"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Set color_temp + diffusion + exposure_ev on f1 and print f1 to 24MP
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_portra_160",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "bpm_1_8", "color_temp": "80a"},
            "exposure_ev": 0.4,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    pre_reroll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    gen_before = {fr["id"]: fr["render_generation"] for fr in pre_reroll["frames"]}
    assert pre_reroll["frames"][0]["status"] == "print_ready"
    roll_slug = pre_reroll["slug"]
    assert list((test_settings.rolls_dir / roll_slug / "prints").glob("*")) != []
    assert list((test_settings.immich_prints_dir / roll_slug).glob("*")) != []

    # RE-ROLL whole roll to B&W Tri-X 400 (must immediately return queued/cleared state and wipe per-frame EV/BPM/WB + baseline)
    reroll_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={
            "stock": "kodak_trix_400",
            "scope": "all",
            "exposure_rating": "over_1",
            "process_mode": "push_2",
        },
    )
    assert reroll_resp.status_code == 200
    immediate = reroll_resp.json()
    assert immediate["frames"][0]["print_url"] is None
    assert immediate["frames"][0]["status"] in ("contact_queued", "contact_ready")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    after = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert after["default_stock"] == "kodak_trix_400"
    assert after["exposure_rating"] == "over_1"
    assert after["process_mode"] == "push_2"

    a1, a2 = after["frames"]
    assert a1["id"] == f1["id"]
    assert a2["id"] == f2["id"]
    assert a1["render_generation"] > gen_before[f1["id"]]
    assert a2["render_generation"] > gen_before[f2["id"]]
    assert a1["print_dirty"] is False
    assert a1["status"] == "contact_ready"
    assert a1["print_url"] is None
    assert a1["border_35mm_status"] == "none"
    assert list((test_settings.rolls_dir / roll_slug / "prints").glob("*")) == []
    assert not (test_settings.immich_prints_dir / roll_slug).exists()
    assert a1["params"]["stock"] == "kodak_trix_400"
    assert a1["params"]["lens_filter"]["color_temp"] == "none"
    assert a1["params"]["lens_filter"]["diffusion"] == "none"
    assert a1["params"]["exposure_ev"] == 0.0
    assert a1["is_adjusted"] is False
    assert a1["baseline_contact_url"] is not None

    # Purge raw -> RE-ROLL returns 409 Conflict
    client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": True})
    assert (
        client.post(
            f"/api/v1/rolls/{roll['id']}/apply-stock",
            json={"stock": "ilford_hp5_plus", "scope": "all"},
        ).status_code
        == 409
    )


def test_add_dng_after_develop_inherits_recipe_and_dev_plus_n(client: TestClient) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Add DNG Roll"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1007001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:02 10:00:00"),
    )
    client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "over_2_3",
            "process_mode": "push_1",
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    gen_f1_before = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]["render_generation"]

    # ADD DNG during active contact_ready stage
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1007002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:02 10:05:00"),
    )
    assert f2["status"] == "latent_ready"
    assert f2["params"]["stock"] == "kodak_portra_400"
    assert f2["params"]["exposure_rating"] == "over_2_3"
    assert f2["params"]["process_mode"] == "push_1"

    summary = next(r for r in client.get("/api/v1/rolls").json() if r["id"] == roll["id"])
    assert summary["latent_count"] == 1

    # Explicit DEV +1 develops only f2 without re-rendering f1
    dev_plus = client.post(f"/api/v1/rolls/{roll['id']}/develop", json={})
    assert dev_plus.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["latent_count"] == 0
    assert detail["frames"][0]["id"] == f1["id"]
    assert detail["frames"][0]["render_generation"] == gen_f1_before
    assert detail["frames"][1]["status"] == "contact_ready"


def test_remove_frame_preserves_numbers_allocates_max_plus_one_and_keeps_empty_roll(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Remove Frame Roll"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 09:00:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 09:01:00"),
    )
    f3 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008003.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 09:02:00"),
    )
    assert [f1["frame_number"], f2["frame_number"], f3["frame_number"]] == ["01A", "02A", "03A"]

    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_160"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/rolls/{roll['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    immich_dir = test_settings.immich_prints_dir / roll["slug"]
    assert any(p.name.startswith("02A_") for p in immich_dir.iterdir())

    # Remove middle frame 02A -> 01A and 03A keep their numbers, 02A files & hardlink deleted
    rm_resp = client.delete(f"/api/v1/frames/{f2['id']}")
    assert rm_resp.status_code == 200
    assert rm_resp.json()["removed"] is True
    assert not any(p.name.startswith("02A_") for p in immich_dir.iterdir())
    assert not (test_settings.rolls_dir / roll["slug"] / "raw" / "L1008002.DNG").exists()

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert [fr["frame_number"] for fr in detail["frames"]] == ["01A", "03A"]

    # Adding a new frame allocates MAX + 1 = 04A (never reuses 02A)
    f4 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008004.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 09:03:00"),
    )
    assert f4["frame_number"] == "04A"

    # Deleting all remaining frames must NEVER auto-destroy the roll
    for fid in (f1["id"], f3["id"], f4["id"]):
        assert client.delete(f"/api/v1/frames/{fid}").status_code == 200
    empty_roll = client.get(f"/api/v1/rolls/{roll['id']}")
    assert empty_roll.status_code == 200
    assert empty_roll.json()["total_frames"] == 0


def test_discard_empty_roll_and_gc(client: TestClient, test_settings: Settings) -> None:
    non_empty = client.post("/api/v1/rolls", json={"title": "Non Empty"}).json()
    upload_dng_via_api(
        client,
        non_empty["id"],
        "L1009001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:04 12:00:00"),
    )
    assert client.delete(f"/api/v1/rolls/{non_empty['id']}").status_code == 409

    manual_empty = client.post("/api/v1/rolls", json={"title": "Manual Empty"}).json()
    slug = manual_empty["slug"]
    assert (test_settings.rolls_dir / slug).exists()
    disc_resp = client.delete(f"/api/v1/rolls/{manual_empty['id']}")
    assert disc_resp.status_code == 200
    assert disc_resp.json()["discarded"] is True
    assert not (test_settings.rolls_dir / slug).exists()
    assert client.get(f"/api/v1/rolls/{manual_empty['id']}").status_code == 404

    # Test GC: fresh empty roll kept, 25h auto_created empty roll & 8d abandoned empty roll removed
    fresh_roll = client.post("/api/v1/rolls", json={"title": "Fresh Empty"}).json()
    stale_overflow = client.post("/api/v1/rolls", json={"title": "Stale Overflow #2"}).json()
    stale_user = client.post("/api/v1/rolls", json={"title": "Stale User"}).json()

    now = datetime.now(UTC)
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        ov = db.get(Roll, stale_overflow["id"])
        assert ov is not None
        ov.auto_created = True
        ov.updated_at = now - timedelta(hours=25)

        su = db.get(Roll, stale_user["id"])
        assert su is not None
        su.updated_at = now - timedelta(days=8)
        db.commit()

        cleaned = cleanup_empty_rolls(db, test_settings)
    assert cleaned == 2
    assert client.get(f"/api/v1/rolls/{fresh_roll['id']}").status_code == 200
    assert client.get(f"/api/v1/rolls/{stale_overflow['id']}").status_code == 404
    assert client.get(f"/api/v1/rolls/{stale_user['id']}").status_code == 404


def test_archive_stats_strict_scope_and_cull_inclusion(client: TestClient) -> None:
    # 1. Empty developed/undeveloped roll -> excluded
    empty_r = client.post("/api/v1/rolls", json={"title": "Empty Excluded"}).json()
    client.post(f"/api/v1/rolls/{empty_r['id']}/develop", json={"stock": "kodak_ektar_100"})

    # 2. Un-developed latent roll (stock_locked=False) -> excluded
    latent_r = client.post("/api/v1/rolls", json={"title": "Latent Excluded"}).json()
    upload_dng_via_api(
        client,
        latent_r["id"],
        "L1010001.DNG",
        build_synthetic_m10_dng(captured_at="2026:11:01 09:00:00"),
    )

    # 3. Valid developed roll A (Portra 160, 2 frames including 1 culled, 0 printed)
    valid_a = client.post("/api/v1/rolls", json={"title": "Valid Portra"}).json()
    fa1 = upload_dng_via_api(
        client,
        valid_a["id"],
        "L1010002.DNG",
        build_synthetic_m10_dng(captured_at="2026:01:15 10:00:00"),
    )
    upload_dng_via_api(
        client,
        valid_a["id"],
        "L1010003.DNG",
        build_synthetic_m10_dng(captured_at="2026:01:15 10:05:00"),
    )
    client.patch(f"/api/v1/frames/{fa1['id']}/selection", json={"selected_for_print": False})
    client.post(f"/api/v1/rolls/{valid_a['id']}/develop", json={"stock": "kodak_portra_160"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # 4. Valid developed roll B (Velvia 50, 1 frame)
    valid_b = client.post("/api/v1/rolls", json={"title": "Valid Velvia"}).json()
    upload_dng_via_api(
        client,
        valid_b["id"],
        "L1010004.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:20 16:30:00"),
    )
    client.post(f"/api/v1/rolls/{valid_b['id']}/develop", json={"stock": "fuji_velvia_50"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    stats = client.get("/api/v1/stats/archive").json()
    assert stats["valid_roll_count"] == 2
    assert stats["total_frame_count"] == 3  # includes culled frame, ignores 24MP print count
    assert stats["earliest_captured_at"].startswith("2026-01-15T10:00:00")
    assert stats["latest_captured_at"].startswith("2026-12-20T16:30:00")
    assert [s["stock_id"] for s in stats["stocks"]] == ["kodak_portra_160", "fuji_velvia_50"]
    assert stats["stocks"][0]["roll_count"] == 1
    assert stats["stocks"][0]["frame_count"] == 2
    assert stats["stocks"][1]["frame_count"] == 1


def test_immich_hardlinks_default_border_none_and_reroll_cleanup(
    client: TestClient,
    test_settings: Settings,
) -> None:
    assert test_settings.immich_export_border == "none"

    roll = client.post("/api/v1/rolls", json={"title": "Immich Link Roll"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1011001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:04 14:00:00"),
    )
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_160"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Default GET /print returns border=none
    default_print = client.get(f"/api/v1/frames/{f1['id']}/print")
    assert default_print.status_code == 200
    assert default_print.headers["x-border-applied"] == "none"

    # Hardlink shares inode with borderless 24MP master + auto-synced 00_contact_sheet.jpg cover
    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    master_path = test_settings.rolls_dir / detail["slug"] / "prints" / "L1011001_kodak_portra_160.jpg"
    immich_dir = test_settings.immich_prints_dir / detail["slug"]
    print_links = [p for p in immich_dir.iterdir() if p.name != "00_contact_sheet.jpg"]
    assert len(print_links) == 1
    assert print_links[0].name == "01A_L1011001_kodak_portra_160.jpg"
    assert os.stat(print_links[0]).st_ino == os.stat(master_path).st_ino
    assert (immich_dir / "00_contact_sheet.jpg").is_file()

    # RE-ROLL + re-print replaces old hardlink cleanly (no duplicate file)
    client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={"stock": "kodak_ektar_100", "scope": "all"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    print_links_after = [p for p in immich_dir.iterdir() if p.name != "00_contact_sheet.jpg"]
    assert len(print_links_after) == 1
    assert print_links_after[0].name == "01A_L1011001_kodak_ektar_100.jpg"
    assert (immich_dir / "00_contact_sheet.jpg").is_file()


def test_alembic_upgrade_from_0002_backfills_stock_locked(tmp_path: Path) -> None:
    data_root = tmp_path / "alembic-data"
    (data_root / "db").mkdir(parents=True)
    db_path = data_root / "db" / "lab.sqlite"

    alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")

    prev = os.environ.get("DATA_ROOT")
    os.environ["DATA_ROOT"] = str(data_root)
    try:
        command.upgrade(alembic_cfg, "0002_stage1_2_guardrails")
        engine = create_sqlite_engine(db_path)
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    """
                    INSERT INTO rolls (id, slug, title, default_stock, raw_purged, created_at, updated_at)
                    VALUES
                      ('r_dev', '2026-12-01_dev', 'Developed', 'kodak_portra_160', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ('r_lat', '2026-12-01_lat', 'Latent', 'kodak_portra_160', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """
                )
            )
            conn.execute(
                sa.text(
                    """
                    INSERT INTO frames (
                      id, roll_id, frame_index, frame_number, original_filename, sha256,
                      file_size_bytes, camera_model, lens_model, lens_code_6bit, shutter_speed,
                      aperture, iso, captured_at, width, height, selected_for_print, params_json,
                      status, print_dirty, render_generation, border_35mm_status, contact_relpath,
                      created_at, updated_at
                    ) VALUES
                      ('f1', 'r_dev', 1, '01A', 'A.DNG', 'sha1', 100, 'M10', '', '', '', '', 100, '', 5976, 3992, 1, '{}', 'contact_ready', 0, 1, 'none', 'rolls/2026-12-01_dev/contact/A.jpg', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ('f2', 'r_lat', 1, '01A', 'B.DNG', 'sha2', 100, 'M10', '', '', '', '', 100, '', 5976, 3992, 1, '{}', 'latent_ready', 0, 1, 'none', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """
                )
            )
        engine.dispose()

        command.upgrade(alembic_cfg, "head")
        engine2 = create_sqlite_engine(db_path)
        sf = create_session_factory(engine2)
        with sf() as db:
            dev_roll = db.get(Roll, "r_dev")
            lat_roll = db.get(Roll, "r_lat")
            assert dev_roll is not None and dev_roll.stock_locked is True
            assert lat_roll is not None and lat_roll.stock_locked is False
        engine2.dispose()
    finally:
        if prev is None:
            os.environ.pop("DATA_ROOT", None)
        else:
            os.environ["DATA_ROOT"] = prev


def test_immich_hardlinks_respect_35mm_config(
    test_settings: Settings,
    mock_provider: MockRenderProvider,
    tmp_path: Path,
) -> None:
    cfg_35mm = replace(
        test_settings,
        data_root=tmp_path / "data-35mm",
        immich_export_border="35mm",
        lab_pin_hash=hash_pin("2468"),
    )
    app = create_app(
        settings=cfg_35mm,
        provider=mock_provider,
        init_schema=True,
    )
    with TestClient(app) as tc:
        assert tc.post("/api/v1/auth/login", json={"pin": "2468"}).status_code == 200
        roll = tc.post("/api/v1/rolls", json={"title": "35mm Link"}).json()
        f1 = upload_dng_via_api(
            tc,
            roll["id"],
            "L1012001.DNG",
            build_synthetic_m10_dng(captured_at="2026:12:04 15:00:00"),
        )
        tc.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_160"})
        tc.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
        tc.post(f"/api/v1/frames/{f1['id']}/print")
        tc.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

        # Even without external film35 binary, fallback gracefully hardlinks the master print
        immich_dir = cfg_35mm.immich_prints_dir / roll["slug"]
        assert any(p.name.startswith("01A_") for p in immich_dir.iterdir())
        # Verify Frame table still clean
        with tc.app.state.session_factory() as db:  # type: ignore[attr-defined]
            assert db.get(Frame, f1["id"]) is not None


def test_roll_timestamps_utc_z_and_exif_local_wall_clock(client: TestClient) -> None:
    empty_roll = client.post("/api/v1/rolls", json={"title": "2026.12.08"}).json()
    assert empty_roll["created_at"].endswith("Z")
    assert empty_roll["sort_timestamp"].endswith("Z")
    assert empty_roll["captured_at"] is None

    upload_dng_via_api(
        client,
        empty_roll["id"],
        "L1009901.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:08 01:15:00"),
    )
    detail = client.get(f"/api/v1/rolls/{empty_roll['id']}").json()
    assert detail["created_at"].endswith("Z")
    assert detail["captured_at"] == "2026-12-08T01:15:00"
    assert not detail["captured_at"].endswith("Z")
    assert "+00:00" not in detail["captured_at"]


def test_rename_roll_updates_title_and_rejects_blank(client: TestClient) -> None:
    created = client.post("/api/v1/rolls", json={"title": "Kyoto Roll"}).json()
    orig_slug = created["slug"]

    renamed = client.patch(
        f"/api/v1/rolls/{created['id']}",
        json={"title": "  Tokyo Night Walk  "},
    )
    assert renamed.status_code == 200
    body = renamed.json()
    assert body["title"] == "Tokyo Night Walk"
    assert body["slug"] == orig_slug

    bad = client.patch(f"/api/v1/rolls/{created['id']}", json={"title": "   "})
    assert bad.status_code == 422


def test_delete_non_empty_roll_exact_confirm_active_guard_and_ledger_preserved(
    client: TestClient, test_settings: Settings
) -> None:
    mixed_title = "京都秋色 · Kyoto 2026"
    roll = client.post("/api/v1/rolls", json={"title": mixed_title}).json()
    slug = roll["slug"]

    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1013001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:08 10:00:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1013002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:08 10:01:00"),
    )

    # Develop + print f1 so we generate ModalUsageLedger, RenderJob, and immich-prints hardlink
    assert (
        client.post(
            f"/api/v1/rolls/{roll['id']}/develop",
            json={"stock": "kodak_portra_400"},
        ).status_code
        == 200
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    assert client.post(f"/api/v1/frames/{f1['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Cull f2 so culled frames are verified as counted in frame_count
    assert (
        client.patch(
            f"/api/v1/frames/{f2['id']}/selection",
            json={"selected_for_print": False},
        ).status_code
        == 200
    )

    assert (test_settings.rolls_dir / slug).exists()
    assert (test_settings.immich_prints_dir / slug).exists()

    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        ledger_before = db.scalars(
            sa.select(ModalUsageLedger).where(
                ModalUsageLedger.frame_id.in_([f1["id"], f2["id"]])
            )
        ).all()
        assert len(ledger_before) >= 3  # 2 contact + 1 print

    # 1. No body on non-empty roll -> 409 CONFIRM_TITLE_MISMATCH
    no_body = client.delete(f"/api/v1/rolls/{roll['id']}")
    assert no_body.status_code == 409
    assert no_body.json()["detail"] == "CONFIRM_TITLE_MISMATCH"

    # 2. Wrong / fuzzy title -> 409 CONFIRM_TITLE_MISMATCH
    wrong_title = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": "京都秋色 · kyoto 2026"},
    )
    assert wrong_title.status_code == 409
    assert wrong_title.json()["detail"] == "CONFIRM_TITLE_MISMATCH"

    # 3. Active job guard -> 409 ACTIVE_JOBS_RUNNING even with exact title
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        db_f2 = db.get(Frame, f2["id"])
        assert db_f2 is not None
        db_f2.status = "contact_queued"
        db.commit()

    active_resp = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": mixed_title},
    )
    assert active_resp.status_code == 409
    assert active_resp.json()["detail"] == "ACTIVE_JOBS_RUNNING"

    # Also verify active UploadSession blocks deletion
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        db_f2 = db.get(Frame, f2["id"])
        assert db_f2 is not None
        db_f2.status = "contact_ready"
        db.add(
            UploadSession(
                roll_id=roll["id"],
                target_roll_id=roll["id"],
                filename="L1013003.DNG",
                total_size=1024,
                chunk_size=1024,
                total_chunks=1,
                status="uploading",
            )
        )
        db.commit()

    active_upload_resp = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": mixed_title},
    )
    assert active_upload_resp.status_code == 409
    assert active_upload_resp.json()["detail"] == "ACTIVE_JOBS_RUNNING"

    # Mark upload session completed, then execute exact-title DELETE ROLL
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        for sess in db.scalars(
            sa.select(UploadSession).where(UploadSession.target_roll_id == roll["id"])
        ).all():
            sess.status = "completed"
        db.commit()

    ok_resp = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": mixed_title},
    )
    assert ok_resp.status_code == 200
    ok_body = ok_resp.json()
    assert ok_body["discarded"] is True
    assert ok_body["deleted_frames"] == 2

    # Roll, frames, upload_sessions, render_jobs and disk directories are all wiped; ledger intact
    assert client.get(f"/api/v1/rolls/{roll['id']}").status_code == 404
    assert not (test_settings.rolls_dir / slug).exists()
    assert not (test_settings.immich_prints_dir / slug).exists()
    assert not any(p.name.startswith(".deleting_") for p in test_settings.rolls_dir.iterdir())
    assert not any(
        p.name.startswith(".deleting_") for p in test_settings.immich_prints_dir.iterdir()
    )

    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        assert db.get(Roll, roll["id"]) is None
        assert db.scalars(sa.select(Frame).where(Frame.roll_id == roll["id"])).all() == []
        assert (
            db.scalars(
                sa.select(RenderJob).where(RenderJob.frame_id.in_([f1["id"], f2["id"]]))
            ).all()
            == []
        )
        assert (
            db.scalars(
                sa.select(UploadSession).where(
                    (UploadSession.roll_id == roll["id"])
                    | (UploadSession.target_roll_id == roll["id"])
                )
            ).all()
            == []
        )
        ledger_after = db.scalars(
            sa.select(ModalUsageLedger).where(
                ModalUsageLedger.frame_id.in_([f1["id"], f2["id"]])
            )
        ).all()
        assert len(ledger_after) == len(ledger_before)


def test_delete_culled_only_roll_requires_exact_title(client: TestClient) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Culled Only"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1014001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:08 11:00:00"),
    )
    assert (
        client.patch(
            f"/api/v1/frames/{f1['id']}/selection",
            json={"selected_for_print": False},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/v1/rolls/{roll['id']}").status_code == 409
    ok = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": "Culled Only"},
    )
    assert ok.status_code == 200
    assert ok.json()["deleted_frames"] == 1
