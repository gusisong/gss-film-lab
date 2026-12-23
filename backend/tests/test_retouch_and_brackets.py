"""Tests for persistent A/B baseline contacts, EV bracket async jobs, zero-cost apply, and cleanup."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import Settings
from app.models import Frame
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_persistent_baseline_survives_multiple_reproofs_and_legacy_backfill(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Baseline Roll"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009001.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:05 10:00:00"),
    )
    f2 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009002.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:05 10:01:00"),
    )

    client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "kodak_portra_400", "exposure_rating": "box", "process_mode": "normal"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    fr1 = detail["frames"][0]
    assert fr1["is_adjusted"] is False
    assert fr1["baseline_contact_url"] is not None

    orig_bytes = client.get(fr1["baseline_contact_url"]).content
    assert len(orig_bytes) > 1000
    assert orig_bytes == client.get(fr1["contact_url"]).content

    # First retouch (+0.7 EV, BPM 1/8)
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "bpm_1_8", "color_temp": "none"},
            "exposure_ev": 0.7,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    after1 = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    assert after1["is_adjusted"] is True
    assert client.get(after1["baseline_contact_url"]).content == orig_bytes
    assert client.get(after1["contact_url"]).content != orig_bytes

    # Second retouch (-0.7 EV) MUST still preserve the original unadjusted baseline bytes!
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": -0.7,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    after2 = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    assert after2["is_adjusted"] is True
    assert client.get(after2["baseline_contact_url"]).content == orig_bytes

    # Simulate legacy frame developed before migration 0007 (baseline_contact_relpath = None)
    with client.app.state.render_queue.session_factory() as db:  # type: ignore[attr-defined]
        orm_f2 = db.get(Frame, f2["id"])
        assert orm_f2 is not None
        old_baseline_rel = orm_f2.baseline_contact_relpath
        assert old_baseline_rel is not None
        (test_settings.data_root / old_baseline_rel).unlink(missing_ok=True)
        orm_f2.baseline_contact_relpath = None
        orm_f2.baseline_generation = 0
        db.commit()
    f2_orig_bytes = client.get(detail["frames"][1]["contact_url"]).content

    client.post(
        f"/api/v1/frames/{f2['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 1.0,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    f2_after = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][1]
    assert f2_after["baseline_contact_url"] is not None
    assert client.get(f2_after["baseline_contact_url"]).content == f2_orig_bytes


def test_ev_bracket_async_cache_instant_apply_and_cleanup(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post("/api/v1/rolls", json={"title": "Bracket Roll"}).json()
    f1 = upload_dng_via_api(
        client,
        roll["id"],
        "L1009101.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:06 12:00:00"),
    )
    client.post(
        f"/api/v1/rolls/{roll['id']}/develop",
        json={"stock": "kodak_portra_400", "exposure_rating": "box", "process_mode": "normal"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Print 24M master first so we can verify bracket apply marks print_dirty
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    provider = client.app.state.render_queue.provider  # type: ignore[attr-defined]
    calls_before = len(provider.calls)

    # First EV bracket run renders 6 non-zero stops + includes 0.0 baseline
    job_resp = client.post(
        f"/api/v1/frames/{f1['id']}/ev-bracket/async",
        json={},
    )
    assert job_resp.status_code == 200
    job = job_resp.json()
    assert job["kind"] == "ev_bracket"
    client.app.state.job_manager.wait_idle_sync()  # type: ignore[attr-defined]

    assert len(provider.calls) - calls_before == 6

    done_job = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done_job["status"] == "succeeded"
    result = done_job["result"]
    evs = [v["exposure_ev"] for v in result["variants"]]
    assert evs == [-1.0, -0.7, -0.3, 0.0, 0.3, 0.7, 1.0]
    plus07 = next(v for v in result["variants"] if v["exposure_ev"] == 0.7)
    assert client.get(plus07["image_url"]).status_code == 200

    # Second run MUST hit cache immediately with 0 extra provider calls
    calls_after_first = len(provider.calls)
    cached_job = client.post(
        f"/api/v1/frames/{f1['id']}/ev-bracket/async",
        json={},
    ).json()
    assert cached_job["status"] == "succeeded"
    assert cached_job["id"].startswith("cached-ev_bracket-")
    assert len(provider.calls) == calls_after_first

    # Instant $0 apply promotes +0.7 EV JPEG with 0 extra provider calls & marks print_dirty
    orig_base = client.get(
        client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]["baseline_contact_url"]
    ).content
    apply_resp = client.post(
        f"/api/v1/frames/{f1['id']}/ev-bracket/apply",
        json={"exposure_ev": 0.7, "diffusion": "none", "variant_key": plus07["variant_key"]},
    )
    assert apply_resp.status_code == 200
    assert len(provider.calls) == calls_after_first
    applied = apply_resp.json()
    assert applied["params"]["exposure_ev"] == 0.7
    assert applied["is_adjusted"] is True
    assert applied["print_dirty"] is True
    assert applied["status"] == "print_dirty"
    assert client.get(applied["baseline_contact_url"]).content == orig_base
    assert client.get(applied["contact_url"]).content == client.get(plus07["image_url"]).content

    # Delete frame cleans up baseline and bracket cache directory
    roll_slug = roll["slug"]
    brackets_dir = test_settings.rolls_dir / roll_slug / "brackets" / f1["id"]
    assert brackets_dir.is_dir()
    del_resp = client.delete(f"/api/v1/frames/{f1['id']}")
    assert del_resp.status_code == 200
    assert not brackets_dir.exists()
