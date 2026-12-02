"""Three-stage darkroom workflow: develop, red grease-pencil selection, reproof, print, ZIP, and raw cleanup."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_full_three_stage_darkroom_workflow(
    client: TestClient,
    test_settings: Settings,
    exif_calls: list[list[str]],
) -> None:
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

    # Stage 1 -> 2: Develop roll into 1200px contacts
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
        assert client.get(fr["contact_url"]).status_code == 200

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

    # Explicit reproof with 5 physical controls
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

    # Reversal stock forces box/normal normalization
    slide_reproof = client.post(
        f"/api/v1/frames/{f2['id']}/preview",
        json={
            "stock": "fuji_velvia_50",
            "exposure_rating": "over_1",
            "process_mode": "push_2",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": -0.3,
        },
    )
    assert slide_reproof.status_code == 200
    assert slide_reproof.json()["params"]["exposure_rating"] == "box"
    assert slide_reproof.json()["params"]["process_mode"] == "normal"
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Stage 3: Print roll (only selected f1 should print!)
    print_resp = client.post(f"/api/v1/rolls/{roll['id']}/print")
    assert print_resp.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    after_print = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert after_print["print_ready_count"] == 1
    fr1, fr2 = after_print["frames"]
    assert fr1["status"] == "print_ready"
    assert fr1["print_dirty"] is False
    assert fr2["status"] == "contact_ready"
    assert fr2["print_url"] is None

    # ExifTool and recipe.json sidecar were executed/written
    assert len(exif_calls) == 1
    assert "-TagsFromFile" in exif_calls[0]
    recipe_files = list((test_settings.rolls_dir / detail["slug"] / "prints").glob("*.recipe.json"))
    assert len(recipe_files) == 1
    recipe_data = json.loads(recipe_files[0].read_text(encoding="utf-8"))
    assert recipe_data["darkroom_params"]["stock"] == "kodak_vision3_500t"

    # Both border=35mm and border=none deliver JPEG cleanly
    p_35mm = client.get(f"/api/v1/frames/{f1['id']}/print?border=35mm")
    p_none = client.get(f"/api/v1/frames/{f1['id']}/print?border=none")
    assert p_35mm.status_code == 200
    assert p_none.status_code == 200
    assert p_none.headers["x-border-applied"] == "none"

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

    # Single-frame re-print clears print_dirty
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    clean_roll = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert clean_roll["frames"][0]["status"] == "print_ready"
    assert clean_roll["frames"][0]["print_dirty"] is False

    # Streaming prints.zip and raw.zip
    z_prints = client.get(f"/api/v1/rolls/{roll['id']}/prints.zip?border=none")
    assert z_prints.status_code == 200
    with zipfile.ZipFile(io.BytesIO(z_prints.content)) as zf:
        names = zf.namelist()
        assert any(n.endswith(".jpg") for n in names)
        assert any(n.endswith(".recipe.json") for n in names)

    z_raw = client.get(f"/api/v1/rolls/{roll['id']}/raw.zip")
    assert z_raw.status_code == 200
    with zipfile.ZipFile(io.BytesIO(z_raw.content)) as zf:
        assert len(zf.namelist()) == 2

    # DELETE /raw requires confirm=true and preserves contact & prints
    assert client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": False}).status_code == 400
    del_resp = client.request("DELETE", f"/api/v1/rolls/{roll['id']}/raw", json={"confirm": True})
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted_files"] == 2
    assert client.get(f"/api/v1/frames/{f1['id']}/print?border=none").status_code == 200
    assert list((test_settings.rolls_dir / Path(detail["slug"]) / "raw").glob("*")) == []
