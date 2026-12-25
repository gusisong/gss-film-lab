"""Three-stage workflow: 12-stock capabilities, precomposited 35mm + ExifTool ICC, ZIP ticket, raw_purged 409."""

from __future__ import annotations

import io
import json
import os
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.models import Frame
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_full_three_stage_darkroom_workflow(
    client: TestClient,
    test_settings: Settings,
    exif_calls: list[list[str]],
    border_calls: list[list[str]],
) -> None:
    # Enable fake film35 CLI path so background Semaphore(1) + nice -n 15 precomposite runs
    test_settings.film35_cli_path = "/usr/local/bin/film35"

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Tokyo Night", "default_stock": "cinestill_800t"},
    ).json()

    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1002001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:02 19:01:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1002002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:02 19:02:00"),
    )

    # Stage 1 -> 2: Develop roll into 1200px contacts + 320px sleeve thumbnails
    dev_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "cinestill_800t"},
    )
    assert dev_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["contact_ready_count"] == 2
    for fr in detail["frames"]:
        assert fr["status"] == "contact_ready"
        assert "?v=" in fr["contact_url"]
        assert "?size=thumb&v=" in fr["contact_thumb_url"]
        c_resp = client.get(fr["contact_url"])
        assert c_resp.status_code == 200
        assert "immutable" in c_resp.headers["cache-control"]
        t_resp = client.get(fr["contact_thumb_url"])
        assert t_resp.status_code == 200
        with Image.open(io.BytesIO(t_resp.content)) as t_img:
            assert max(t_img.size) <= 320

    # Red grease pencil deselects frame 2 (does not free physical slot)
    sel_resp = client.patch(
        f"/api/v1/frames/{f2['id']}/selection",
        json={"selected_for_print": False},
    )
    assert sel_resp.status_code == 200
    assert sel_resp.json()["selected_for_print"] is False

    # Removed digital params must be strictly rejected
    bad_reproof = client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={"stock": "cinestill_800t", "grain": "standard"},
    )
    assert bad_reproof.status_code == 422

    # B&W stock capability matrix: supports overexposure & push, locks out color_temp filter
    bw_reproof = client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "ilford_hp5_plus",
            "exposure_rating": "over_1",
            "process_mode": "push_2",
            "lens_filter": {"diffusion": "bpm_1_8", "color_temp": "85b"},
            "exposure_ev": 0.2,
        },
    )
    assert bw_reproof.status_code == 200
    assert bw_reproof.json()["params"]["exposure_rating"] == "over_1"
    assert bw_reproof.json()["params"]["process_mode"] == "push_2"
    assert bw_reproof.json()["params"]["lens_filter"]["color_temp"] == "none"
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Explicit reproof with 5 physical controls on cinema stock
    reproof_resp = client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_vision3_500t",
            "exposure_rating": "over_2_3",
            "process_mode": "push_1",
            "lens_filter": {"diffusion": "bpm_1_8", "color_temp": "85"},
            "exposure_ev": 0.4,
        },
    )
    assert reproof_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Reversal stock forces box/normal normalization while keeping color_temp filter
    slide_reproof = client.post(
        f"/api/v1/frames/{f2['id']}/preview",
        json={
            "stock": "fuji_velvia_50",
            "exposure_rating": "over_1",
            "process_mode": "push_2",
            "lens_filter": {"diffusion": "none", "color_temp": "80a"},
            "exposure_ev": -0.3,
        },
    )
    assert slide_reproof.status_code == 200
    assert slide_reproof.json()["params"]["exposure_rating"] == "box"
    assert slide_reproof.json()["params"]["process_mode"] == "normal"
    assert slide_reproof.json()["params"]["lens_filter"]["color_temp"] == "80a"
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Stage 3: Print roll (only selected f1 should print + background film35 precomposite)
    print_resp = client.post(f"/api/v1/rolls/{roll['id']}/print")
    assert print_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    after_print = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert after_print["print_ready_count"] == 1
    fr1, fr2 = after_print["frames"]
    assert fr1["status"] == "print_ready"
    assert fr1["print_dirty"] is False
    assert fr1["border_35mm_status"] == "ready"
    assert fr1["print_url"].endswith("-o1")
    assert fr2["status"] == "contact_ready"
    assert fr2["print_url"] is None

    # ExifTool ran 3 times: 1) master DNG -> print, 2) print master -> 35mm precomposite,
    # 3) PrintFile 35-6B contact-sheet EXIF stamp before Immich auto-cover hardlink
    assert len(exif_calls) == 3
    assert "-TagsFromFile" in exif_calls[0]
    assert "--Orientation" in exif_calls[0]
    assert "--ImageWidth" in exif_calls[0]
    assert "--ImageHeight" in exif_calls[0]
    assert "--ExifImageWidth" in exif_calls[0]
    assert "--ExifImageHeight" in exif_calls[0]
    assert "-Orientation#=1" in exif_calls[0]
    assert "-ICC_Profile" in exif_calls[1]
    assert "--ImageWidth" in exif_calls[1]
    assert "--ImageHeight" in exif_calls[1]
    assert "--Orientation" in exif_calls[1]
    assert "-Orientation#=1" in exif_calls[1]
    assert any(arg.startswith("-DateTimeOriginal=") for arg in exif_calls[2])
    assert len(border_calls) == 1
    assert border_calls[0][:3] == ["nice", "-n", "15"]

    recipe_files = list((test_settings.rolls_dir / detail["slug"] / "prints").glob("*.recipe.json"))
    assert len(recipe_files) == 1
    recipe_data = json.loads(recipe_files[0].read_text(encoding="utf-8"))
    assert recipe_data["darkroom_params"]["stock"] == "kodak_vision3_500t"
    assert recipe_data["engine_commit"] == "mock-91bf26d842"

    # Both border=35mm and border=none deliver pre-built files purely statically
    calls_before_get = len(border_calls)
    p_35mm = client.get(f"/api/v1/frames/{f1['id']}/print?border=35mm&v={fr1['render_generation']}")
    p_none = client.get(f"/api/v1/frames/{f1['id']}/print?border=none&v={fr1['render_generation']}")
    assert p_35mm.status_code == 200
    assert p_35mm.headers["x-border-applied"] == "film35-precomposited"
    assert "immutable" in p_35mm.headers["cache-control"]
    assert p_none.status_code == 200
    assert p_none.headers["x-border-applied"] == "none"
    assert len(border_calls) == calls_before_get  # zero on-demand film35 invocation

    # Re-proofing a printed frame marks print_dirty=True
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_vision3_500t",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.0,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    dirty_roll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert dirty_roll["frames"][0]["status"] == "print_dirty"
    assert dirty_roll["frames"][0]["print_dirty"] is True

    # Single-frame re-print clears print_dirty and re-runs precomposite
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    clean_roll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert clean_roll["frames"][0]["status"] == "print_ready"
    assert clean_roll["frames"][0]["print_dirty"] is False
    assert clean_roll["frames"][0]["border_35mm_status"] == "ready"

    z_raw = client.get(f"/api/v1/rolls/{roll['id']}/raw.zip")
    assert z_raw.status_code == 200
    with zipfile.ZipFile(io.BytesIO(z_raw.content)) as zf:
        assert len(zf.namelist()) == 2

    # DELETE /raw marks raw_purged=True -> 409 Conflict on all mutations, browsing/export still work
    assert client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": False}).status_code == 400
    del_resp = client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": True})
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted_files"] == 2
    assert del_resp.json()["raw_purged"] is True

    purged_roll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert purged_roll["raw_purged"] is True

    assert client.post(f"/api/v1/rolls/{roll['id']}/develop", json={}).status_code == 409
    assert (
        client.post(
            f"/api/v1/rolls/{roll['id']}/apply-stock",
            json={"stock": "kodak_portra_160", "scope": "all"},
        ).status_code
        == 409
    )
    assert client.post(f"/api/v1/rolls/{roll['id']}/print").status_code == 409
    assert client.post(f"/api/v1/frames/{f1['id']}/print").status_code == 409
    assert (
        client.post(
            f"/api/v1/frames/{f1['id']}/preview",
            json={"stock": "kodak_portra_160"},
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/api/v1/uploads/init",
            json={"roll_id": roll["id"], "filename": "NEW.DNG", "total_size": 1024},
        ).status_code
        == 409
    )

    assert client.get(f"/api/v1/frames/{f1['id']}/print?border=none").status_code == 200
    assert list((test_settings.rolls_dir / Path(detail["slug"]) / "raw").glob("*")) == []


def test_roll_level_develop_and_apply_stock_params(client: TestClient) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Roll Level Consistency"},
    ).json()
    upload_dng_via_api(
        client,
        roll["id"],
        "L1003001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 10:00:00"),
    )
    upload_dng_via_api(
        client,
        roll["id"],
        "L1003002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:03 10:02:00"),
    )

    dev_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "over_2_3",
            "process_mode": "push_1",
        },
    )
    assert dev_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert detail["default_stock"] == "kodak_portra_400"
    for fr in detail["frames"]:
        assert fr["status"] == "contact_ready"
        assert fr["params"]["stock"] == "kodak_portra_400"
        assert fr["params"]["exposure_rating"] == "over_2_3"
        assert fr["params"]["process_mode"] == "push_1"

    # Switching whole roll to E-6 slide stock must sanitize box / normal capabilities roll-wide
    re_resp = client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={
            "stock": "fuji_provia_100f",
            "scope": "all",
            "exposure_rating": "over_1",
            "process_mode": "push_2",
        },
    )
    assert re_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    slide_detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert slide_detail["default_stock"] == "fuji_provia_100f"
    for fr in slide_detail["frames"]:
        assert fr["params"]["stock"] == "fuji_provia_100f"
        assert fr["params"]["exposure_rating"] == "box"
        assert fr["params"]["process_mode"] == "normal"


def test_twenty_nine_stock_catalog_capabilities() -> None:
    from app.schemas import STOCK_CATALOG, DarkroomParams, LensFilterParams

    assert len(STOCK_CATALOG) == 29

    slides = [s for s in STOCK_CATALOG.values() if s.category == "positive"]
    bw_stocks = [s for s in STOCK_CATALOG.values() if s.is_bw]
    color_negs = [s for s in STOCK_CATALOG.values() if s.category == "negative" and not s.is_bw]

    assert len(slides) == 4
    assert len(bw_stocks) == 7
    assert len(color_negs) == 18

    v100 = DarkroomParams(
        stock="fuji_velvia_100",
        exposure_rating="over_1",
        process_mode="push_2",
        lens_filter=LensFilterParams(diffusion="bpm_1_8", color_temp="80a"),
    ).normalized()
    assert v100.exposure_rating == "box"
    assert v100.process_mode == "normal"
    assert v100.lens_filter.color_temp == "80a"

    new_stocks = (
        "kodak_gold_200",
        "kodak_portra_800",
        "kodak_ultramax_400",
        "kodak_aerocolor_iv_2460",
        "fuji_pro_400h",
        "fuji_superia_xtra_400",
        "fuji_c200",
        "harman_phoenix_200",
        "cinestill_50d",
        "cinestill_400d",
        "kodak_vision3_200t",
        "kodak_double_x_5222",
        "fuji_acros_100_ii",
        "ilford_fp4_plus",
        "ilford_delta_3200",
        "kodak_tmax_100",
    )
    for stock_id in new_stocks:
        assert stock_id in STOCK_CATALOG
        p = DarkroomParams(
            stock=stock_id,  # type: ignore[arg-type]
            exposure_rating="over_1",
            process_mode="push_2",
            lens_filter=LensFilterParams(diffusion="bpm_1_8", color_temp="80a"),
            exposure_ev=0.5,
        ).normalized()
        assert p.exposure_rating == "over_1"
        assert p.process_mode == "push_2"
        if STOCK_CATALOG[stock_id].is_bw:
            assert p.lens_filter.color_temp == "none"
        else:
            assert p.lens_filter.color_temp == "80a"


def test_queued_reproof_does_not_poison_immutable_cache(client: TestClient) -> None:
    from app.models import Frame
    from app.serializers import serialize_frame

    roll = client.post("/api/v1/rolls", json={"title": "Cache Safety"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1004001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:04 11:00:00"),
    )
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    session_factory = client.app.state.render_queue.session_factory  # type: ignore[attr-defined]
    with session_factory() as db:
        frame = db.get(Frame, f1["id"])
        assert frame is not None
        gen_before = frame.render_generation
        # Simulate in-flight reproof where render_generation bumped before output overwrites contact
        frame.render_generation = gen_before + 1
        frame.status = "contact_queued"
        db.commit()
        db.refresh(frame)
        serialized = serialize_frame(frame)
        assert serialized.contact_url == f"/api/v1/frames/{frame.id}/contact?v={gen_before}"
        assert (
            serialized.contact_thumb_url
            == f"/api/v1/frames/{frame.id}/contact?size=thumb&v={gen_before}"
        )

    in_flight_resp = client.get(f"/api/v1/frames/{f1['id']}/contact?v={gen_before + 1}")
    assert in_flight_resp.status_code == 200
    assert in_flight_resp.headers["cache-control"] == "private, no-store"


def test_paper_border_composition_cache_and_zip(client: TestClient) -> None:
    from PIL import Image

    from app.services.border import ensure_paper_border, expected_paper_path

    roll = client.post("/api/v1/rolls", json={"title": "Optical Paper"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1005001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:05 12:00:00"),
    )
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_160"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/rolls/{roll['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    fr = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    p1 = client.get(f"/api/v1/frames/{f1['id']}/print?border=paper&v={fr['render_generation']}")
    assert p1.status_code == 200
    assert p1.headers["x-border-applied"] == "paper-composited"
    assert "_paper.jpg" in p1.headers["content-disposition"]

    with Image.open(io.BytesIO(p1.content)) as out_im:
        w, h = out_im.size
        assert w > 0 and h > 0
        # Warm acid-free cotton paper corner (#F6F4EE)
        r, g, b = out_im.getpixel((2, 2))
        assert r > 235 and g > 230 and b > 220

    # Second request hits cached *_paper.jpg
    p2 = client.get(f"/api/v1/frames/{f1['id']}/print?border=paper&v={fr['render_generation']}")
    assert p2.status_code == 200
    assert p2.headers["x-border-applied"] == "paper-cached"

    # Direct service helper sanity on portrait dimensions
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        master = Path(td) / "portrait.jpg"
        Image.new("RGB", (1000, 1500), (40, 60, 80)).save(master, format="JPEG", quality=95)
        paper_path, status_str = ensure_paper_border(master)
        assert status_str == "paper-composited"
        assert paper_path == expected_paper_path(master)
        with Image.open(paper_path) as pim:
            # 6% of 1000 = 60 each side/top, 8% = 80 bottom -> 1120 x 1640
            assert pim.size == (1120, 1640)


def test_pillow_35mm_border_composition_landscape_portrait_and_concurrent_chunks(
    client: TestClient,
) -> None:
    import tempfile

    from PIL import Image

    from app.services.border import (
        ensure_35mm_border,
        expected_pillow_35mm_path,
        resolve_border_35mm_assets_dir,
    )

    assets_dir = resolve_border_35mm_assets_dir()
    assert assets_dir is not None and (assets_dir / "kodak_vision3_250d.webp").exists()

    with tempfile.TemporaryDirectory() as td:
        land = Path(td) / "landscape.jpg"
        Image.new("RGB", (1500, 1000), (80, 110, 140)).save(land, format="JPEG", quality=95)
        land_out, land_status = ensure_35mm_border(
            land, stock_id="kodak_vision3_250d", border_assets_dir=assets_dir
        )
        assert land_status == "pillow-35mm-composited"
        assert land_out == expected_pillow_35mm_path(land, "kodak_vision3_250d")
        with Image.open(land_out) as lim:
            assert lim.width > 1500 and lim.height > 1000
            # Outer film strip corner is dark #14100d-ish film rebate
            assert max(lim.getpixel((4, 4))) < 45

        land_out_cached, cached_status = ensure_35mm_border(
            land, stock_id="kodak_vision3_250d", border_assets_dir=assets_dir
        )
        assert land_out_cached == land_out
        assert cached_status == "pillow-35mm-cached"

        port = Path(td) / "portrait.jpg"
        Image.new("RGB", (1000, 1500), (90, 80, 70)).save(port, format="JPEG", quality=95)
        port_out, port_status = ensure_35mm_border(
            port, stock_id="kodak_portra_400", border_assets_dir=assets_dir
        )
        assert port_status == "pillow-35mm-composited"
        with Image.open(port_out) as pim:
            assert pim.height > pim.width

    # Verify HTTP out-of-order / concurrent chunk tracking via disk .part scan
    roll = client.post("/api/v1/rolls", json={"title": "Chunk Order"}).json()
    dng_bytes = build_synthetic_m10_dng(captured_at="2026:12:06 10:00:00")
    init = client.post(
        "/api/v1/uploads/init",
        json={"roll_id": roll["id"], "filename": "L1009999.DNG", "total_size": len(dng_bytes)},
    ).json()
    assert init["total_chunks"] == 1
    put_resp = client.put(
        f"/api/v1/uploads/{init['session_id']}/chunks/0",
        content=dng_bytes,
        headers={"Content-Type": "application/octet-stream"},
    )
    assert put_resp.status_code == 200
    assert put_resp.json()["uploaded_chunks"] == [0]
    done = client.post(f"/api/v1/uploads/{init['session_id']}/complete")
    assert done.status_code == 200

    # Verify HTTP ?border=35mm uses Pillow fallback cleanly when film35_cli_path is empty
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_vision3_250d"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/rolls/{roll['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    fr = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    p35 = client.get(f"/api/v1/frames/{fr['id']}/print?border=35mm&v={fr['render_generation']}")
    assert p35.status_code == 200
    assert p35.headers["x-border-applied"] == "pillow-35mm-composited"
    assert "_35mm.jpg" in p35.headers["content-disposition"]


def test_roll_summary_progress_counts_exclude_requeued_frames(client: TestClient) -> None:
    """When RE-ROLL queues frames with existing contact/print artifacts, ready counts stay 0 until re-done."""
    from datetime import UTC, datetime

    from app.models import Frame, Roll
    from app.serializers import serialize_roll_summary

    now = datetime.now(UTC)
    roll = Roll(
        id="r-progress-test",
        slug="r-progress-test",
        title="2026.12.17",
        default_stock="kodak_portra_400",
        stock_locked=True,
        exposure_rating="box",
        process_mode="normal",
        auto_created=False,
        raw_purged=False,
        created_at=now,
        updated_at=now,
    )
    roll.frames = [
        Frame(
            id="f1",
            roll_id="r-progress-test",
            frame_index=1,
            frame_number="01A",
            original_filename="L1000001.DNG",
            sha256="a" * 64,
            file_size_bytes=100,
            raw_relpath="raw/L1000001.DNG",
            contact_relpath="contact/L1000001.jpg",
            print_relpath="prints/L1000001_portra.jpg",
            status="contact_queued",
            render_generation=1,
            print_dirty=True,
            selected_for_print=True,
        ),
        Frame(
            id="f2",
            roll_id="r-progress-test",
            frame_index=2,
            frame_number="02A",
            original_filename="L1000002.DNG",
            sha256="b" * 64,
            file_size_bytes=100,
            raw_relpath="raw/L1000002.DNG",
            contact_relpath="contact/L1000002.jpg",
            print_relpath="prints/L1000002_portra.jpg",
            status="contact_ready",
            render_generation=1,
            print_dirty=False,
            selected_for_print=True,
        ),
        Frame(
            id="f3",
            roll_id="r-progress-test",
            frame_index=3,
            frame_number="03A",
            original_filename="L1000003.DNG",
            sha256="c" * 64,
            file_size_bytes=100,
            raw_relpath="raw/L1000003.DNG",
            contact_relpath="contact/L1000003.jpg",
            print_relpath="prints/L1000003_portra.jpg",
            status="print_queued",
            render_generation=1,
            print_dirty=False,
            selected_for_print=True,
        ),
    ]
    summary = serialize_roll_summary(roll)
    assert summary.developing_count == 1
    assert summary.contact_ready_count == 2  # f1 excluded while contact_queued
    assert summary.printing_count == 1
    assert summary.print_ready_count == 1  # f1 excluded (contact_queued) & f3 excluded (print_queued)


def test_film35_upstream_mapping_and_ondemand_upgrade() -> None:
    import subprocess
    import tempfile

    from app.schemas import STOCK_CATALOG
    from app.services.border import (
        STOCK_TO_UPSTREAM_FILM,
        expected_35mm_path,
        resolve_print_serving_path,
        resolve_upstream_film_name,
    )

    assert set(STOCK_TO_UPSTREAM_FILM).issubset(set(STOCK_CATALOG))
    assert resolve_upstream_film_name("cinestill_50d") == "kodak_vision3_50d"
    assert resolve_upstream_film_name("fuji_pro_400h") == "fujifilm_pro_400h"
    assert resolve_upstream_film_name("kodak_trix_400") == "kodak_trix400_d76_8min"
    assert resolve_upstream_film_name("kodak_double_x_5222") == "kodak_doublex"
    assert resolve_upstream_film_name("kodak_portra_400") == "kodak_portra_400"
    assert resolve_upstream_film_name(None) == "generic"

    with tempfile.TemporaryDirectory() as td:
        master = Path(td) / "L1000284_fuji_pro_400h.jpg"
        Image.new("RGB", (1500, 1000), (90, 100, 110)).save(master, format="JPEG", quality=95)
        cli_calls: list[list[str]] = []

        def fake_border_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
            cli_calls.append(cmd)
            out_idx = cmd.index("-o") + 1
            Image.new("RGB", (1584, 1458), (20, 16, 13)).save(
                Path(cmd[out_idx]), format="JPEG", quality=95
            )
            return subprocess.CompletedProcess(cmd, 0, "", "")

        def fake_exif_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(cmd, 0, "", "")

        out1, status1 = resolve_print_serving_path(
            master,
            None,
            "35mm",
            stock_id="fuji_pro_400h",
            frame_number="07A",
            film35_cli_path="/usr/local/bin/film35",
            border_runner=fake_border_runner,
            exif_runner=fake_exif_runner,
        )
        assert status1 == "film35-ondemand"
        assert out1 == expected_35mm_path(master, "07A")
        assert len(cli_calls) == 1
        assert cli_calls[0][cli_calls[0].index("--stock") + 1] == "fujifilm_pro_400h"
        assert cli_calls[0][cli_calls[0].index("--frame") + 1] == "07A"

        out2, status2 = resolve_print_serving_path(
            master,
            None,
            "35mm",
            stock_id="fuji_pro_400h",
            frame_number="07A",
            film35_cli_path="/usr/local/bin/film35",
            border_runner=fake_border_runner,
            exif_runner=fake_exif_runner,
        )
        assert status2 == "film35-cached"
        assert out2 == out1
        assert len(cli_calls) == 1


def test_frame_three_stock_test_strip_caches_and_records_ledger(
    client: TestClient,
    mock_provider,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Test Strip Roll"},
    ).json()
    f = upload_dng_via_api(
        client,
        roll["id"],
        "L1007001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:18 15:00:00"),
    )

    items = [
        {
            "tier": "character",
            "stock": "kodak_aerocolor_iv_2460",
            "exposure_rating": "box",
            "process_mode": "normal",
        },
        {
            "tier": "primary",
            "stock": "kodak_vision3_50d",
            "exposure_rating": "over_2_3",
            "process_mode": "normal",
        },
        {
            "tier": "alternate",
            "stock": "fuji_provia_100f",
            "exposure_rating": "over_1",  # must normalize to box for E-6
            "process_mode": "push_2",  # must normalize to normal for E-6
        },
    ]

    calls_before = len(mock_provider.calls)
    resp1 = client.post(f"/api/v1/frames/{f['id']}/test-strip", json={"items": items})
    assert resp1.status_code == 200
    body1 = resp1.json()
    assert body1["frame_id"] == f["id"]
    assert body1["frame_number"] == "01A"
    assert len(body1["variants"]) == 3
    assert all(v["cached"] is False for v in body1["variants"])
    assert body1["variants"][2]["exposure_rating"] == "box"
    assert body1["variants"][2]["process_mode"] == "normal"
    assert len(mock_provider.calls) - calls_before == 3

    for v in body1["variants"]:
        img_resp = client.get(v["image_url"])
        assert img_resp.status_code == 200
        assert img_resp.headers["content-type"] == "image/jpeg"
        with Image.open(io.BytesIO(img_resp.content)) as im:
            assert im.size == (1200, 800)

    # Ledger recorded 3 contact renders
    modal_status = client.get("/api/v1/modal/status").json()
    assert modal_status["contact_count_month"] >= 3

    # Second call hits disk cache with zero new provider invocations
    calls_before_second = len(mock_provider.calls)
    resp2 = client.post(f"/api/v1/frames/{f['id']}/test-strip", json={"items": items})
    assert resp2.status_code == 200
    body2 = resp2.json()
    assert all(v["cached"] is True for v in body2["variants"])
    assert len(mock_provider.calls) == calls_before_second

    # Invalid variant key rejected cleanly
    assert client.get(f"/api/v1/frames/{f['id']}/test-strip/BAD$KEY").status_code == 400

    # raw_purged returns 409
    assert (
        client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": True}).status_code
        == 200
    )
    assert client.post(f"/api/v1/frames/{f['id']}/test-strip", json={"items": items}).status_code == 409


def test_roll_contact_sheet_export_marks_cutout_and_cache(client: TestClient) -> None:
    empty_roll = client.post("/api/v1/rolls", json={"title": "Empty Sheet"}).json()
    assert client.get(f"/api/v1/rolls/{empty_roll['id']}/contact-sheet").status_code == 400

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "京都夜行 Kyoto Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:18 10:00:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:18 10:02:00"),
    )
    f3 = upload_dng_via_api(
        client,
        roll["id"],
        "L1008003.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:18 10:05:00"),
    )

    assert (
        client.post(
            f"/api/v1/rolls/{roll['id']}/develop",
            json={"stock": "kodak_portra_400", "exposure_rating": "over_2_3"},
        ).status_code
        == 200
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Middle CUT slot (02A removed) + culled frame (03A) + printed frame (01A)
    assert client.delete(f"/api/v1/frames/{f2['id']}").status_code == 200
    assert (
        client.patch(
            f"/api/v1/frames/{f3['id']}/selection",
            json={"selected_for_print": False},
        ).status_code
        == 200
    )
    assert client.post(f"/api/v1/rolls/{roll['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Print already auto-rendered and cached marks=true sheet for Immich cover sync
    resp_marked = client.get(f"/api/v1/rolls/{roll['id']}/contact-sheet?marks=true")
    assert resp_marked.status_code == 200
    assert resp_marked.headers["content-type"] == "image/jpeg"
    assert resp_marked.headers["x-contact-sheet-cached"] == "1"
    with Image.open(io.BytesIO(resp_marked.content)) as img:
        assert img.size == (3200, 4000)
        assert img.mode == "RGB"
        assert img.info.get("icc_profile")
        # D50 backlit sheet corridor between rows should be visibly brighter than matte desk
        corridor_px = img.getpixel((1600, 2000))
        assert isinstance(corridor_px, tuple)
        assert sum(corridor_px) / 3.0 > 48.0
        # Empty row 5 pocket tray (#090909 / recessed #11100e bay) should be dark, not bare sheet grey
        empty_tray_px = img.getpixel((1600, 3500))
        assert isinstance(empty_tray_px, tuple)
        assert sum(empty_tray_px) / 3.0 < 24.0

    resp_marked_cached = client.get(f"/api/v1/rolls/{roll['id']}/contact-sheet?marks=true")
    assert resp_marked_cached.status_code == 200
    assert resp_marked_cached.headers["x-contact-sheet-cached"] == "1"

    resp_clean = client.get(f"/api/v1/rolls/{roll['id']}/contact-sheet?marks=false")
    assert resp_clean.status_code == 200
    assert resp_clean.headers["x-contact-sheet-cached"] == "0"
    assert resp_clean.content != resp_marked.content
    with Image.open(io.BytesIO(resp_clean.content)) as img_clean:
        assert img_clean.size == (3200, 4000)

    # Verify f1 survived & budget halt blocks test-strip cleanly
    assert (
        client.post("/api/v1/modal/ledger/calibrate", json={"official_used_usd": 28.0}).status_code
        == 200
    )
    halted_strip = client.post(
        f"/api/v1/frames/{f1['id']}/test-strip",
        json={
            "items": [
                {"stock": "kodak_portra_400"},
                {"stock": "kodak_ektar_100"},
            ]
        },
    )
    assert halted_strip.status_code == 402


def test_stage2k_archive_yearbook_and_immich_contact_sheet_sync(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Yearbook Optics Roll", "default_stock": "kodak_portra_400"},
    ).json()

    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009001.DNG",
        build_synthetic_m10_dng(
            captured_at="2026:12:19 10:00:00",
            lens_model="Summicron-M 1:2/35 ASPH.",
        ),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009002.DNG",
        build_synthetic_m10_dng(
            captured_at="2026:12:19 10:05:00",
            lens_model="Summilux-M 1:1.4/50 ASPH.",
        ),
    )
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        db.get(Frame, f1["id"]).aperture = "f/2"
        db.get(Frame, f2["id"]).aperture = "f/1.4"
        db.commit()
    assert client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"}).status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Print only f1 so keeper_rate = 0.5 globally and 1.0 on 35mm vs 0.0 on 50mm
    assert client.patch(f"/api/v1/frames/{f2['id']}/selection", json={"selected_for_print": False}).status_code == 200
    assert client.post(f"/api/v1/rolls/{roll['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    stats_resp = client.get("/api/v1/stats/archive")
    assert stats_resp.status_code == 200
    stats = stats_resp.json()
    assert stats["total_frame_count"] == 2
    assert stats["total_print_count"] == 1
    assert stats["overall_keeper_rate"] == 0.5
    assert len(stats["stocks"]) == 1
    assert stats["stocks"][0]["print_count"] == 1
    assert stats["stocks"][0]["keeper_rate"] == 0.5

    lenses = {item["lens_label"]: item for item in stats["lenses"]}
    assert "Summicron-M 1:2/35 ASPH." in lenses
    assert "Summilux-M 1:1.4/50 ASPH." in lenses
    cron = lenses["Summicron-M 1:2/35 ASPH."]
    lux = lenses["Summilux-M 1:1.4/50 ASPH."]
    assert cron["keeper_rate"] == 1.0
    assert lux["keeper_rate"] == 0.0
    assert any(b["label"] == "f/2" and b["count"] == 1 for b in cron["aperture_histogram"])
    assert any(b["label"] == "≤ f/1.4" and b["count"] == 1 for b in lux["aperture_histogram"])
    assert cron["top_stocks"][0]["stock_id"] == "kodak_portra_400"

    # Auto-synced 00_contact_sheet.jpg exists in immich-prints/<slug>/
    roll_detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    roll_slug = roll_detail["slug"]
    immich_cover = test_settings.immich_prints_dir / roll_slug / "00_contact_sheet.jpg"
    assert immich_cover.is_file()

    # Manual sync with marks=false hardlinks the clean contact sheet (_contact_sheet_m0_*.jpg)
    sync_clean = client.post(f"/api/v1/rolls/{roll['id']}/contact-sheet/immich?marks=false")
    assert sync_clean.status_code == 200
    assert sync_clean.json() == {"synced": True, "filename": "00_contact_sheet.jpg", "marks": False}
    clean_files = list((test_settings.rolls_dir / roll_slug / "contact").glob("_contact_sheet_m0_*.jpg"))
    assert len(clean_files) == 1
    assert os.stat(immich_cover).st_ino == os.stat(clean_files[0]).st_ino

    # Deleting the only printed frame prunes cover-only immich-prints/<slug>/ cleanly
    assert client.delete(f"/api/v1/frames/{f1['id']}").status_code == 200
    assert not (test_settings.immich_prints_dir / roll_slug).exists()
