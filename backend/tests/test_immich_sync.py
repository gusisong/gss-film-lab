"""Comprehensive tests for ImmichSyncService (scan, album sync/cleanup, stacks, tags, descriptions)."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.models import Frame, Roll
from app.schemas import DarkroomParams, LensFilterParams
from app.services.immich_client import ImmichLinkResolver
from app.services.immich_sync import (
    REQUIRED_IMMICH_SYNC_PERMISSIONS,
    ImmichSyncService,
    build_frame_description,
    build_frame_tags,
)
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


class FakeImmichServer:
    """In-memory stateful Immich v3.3.6 simulator behind `httpx.MockTransport`."""

    def __init__(
        self,
        *,
        permissions: list[str] | None = None,
        forbidden_paths: set[str] | None = None,
        fail_timeout: bool = False,
    ) -> None:
        self.library_id = "lib-film-lab-prints"
        self.album_id = "alb-film-lab"
        self.permissions = (
            list(REQUIRED_IMMICH_SYNC_PERMISSIONS) if permissions is None else list(permissions)
        )
        self.forbidden_paths = set(forbidden_paths or ())
        self.fail_timeout = fail_timeout
        self.mount_prefix = "/usr/src/app/external/film_lab_prints"

        self.assets: dict[str, dict[str, Any]] = {}  # id -> {id, originalPath, description, stackId}
        self.path_to_id: dict[str, str] = {}
        self.album_assets: set[str] = set()
        self.stacks: dict[str, dict[str, Any]] = {}  # stack_id -> {id, primaryAssetId, assetIds: list}
        self.tags: dict[str, str] = {}  # value -> tag_id
        self.tag_assets: dict[str, set[str]] = {}  # tag_id -> set[asset_id]

        self.scan_calls = 0
        self.calls: list[tuple[str, str, Any]] = []

    def index_file(
        self,
        roll_slug: str,
        filename: str,
        *,
        asset_id: str | None = None,
        description: str = "",
    ) -> str:
        aid = asset_id or f"asset-{uuid4().hex[:8]}"
        path = f"{self.mount_prefix}/{roll_slug}/{filename}"
        self.assets[aid] = {
            "id": aid,
            "originalPath": path,
            "description": description,
            "stackId": None,
        }
        self.path_to_id[path] = aid
        return aid

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if self.fail_timeout:
            raise httpx.ReadTimeout("simulated timeout", request=request)

        method = request.method
        path = request.url.path
        body: Any = None
        if request.content:
            try:
                body = json.loads(request.content.decode("utf-8"))
            except Exception:
                body = None
        self.calls.append((method, path, body))

        if path in self.forbidden_paths:
            return httpx.Response(403, json={"message": f"Forbidden: {path}"})

        if method == "GET" and path == "/api/server/version":
            return httpx.Response(200, json={"major": 3, "minor": 3, "patch": 6})

        if method == "GET" and path == "/api/api-keys/me":
            return httpx.Response(200, json={"id": "key-1", "permissions": self.permissions})

        if method == "GET" and path == "/api/libraries":
            return httpx.Response(
                200,
                json=[
                    {"id": "lib-raw", "importPaths": ["/usr/src/app/external/raw_assets"]},
                    {"id": self.library_id, "importPaths": [self.mount_prefix]},
                ],
            )

        if method == "POST" and path == f"/api/libraries/{self.library_id}/scan":
            self.scan_calls += 1
            return httpx.Response(204)

        if method == "POST" and path == "/api/search/metadata":
            orig = (body or {}).get("originalPath", "")
            aid = self.path_to_id.get(orig)
            if aid:
                return httpx.Response(200, json={"assets": {"items": [{"id": aid}]}})
            return httpx.Response(200, json={"assets": {"items": []}})

        if method == "PUT" and path == f"/api/albums/{self.album_id}/assets":
            for aid in (body or {}).get("ids", []):
                self.album_assets.add(aid)
            return httpx.Response(200, json=[{"id": a, "success": True} for a in (body or {}).get("ids", [])])

        if method == "DELETE" and path == f"/api/albums/{self.album_id}/assets":
            for aid in (body or {}).get("ids", []):
                self.album_assets.discard(aid)
            return httpx.Response(200, json=[{"id": a, "success": True} for a in (body or {}).get("ids", [])])

        if method == "GET" and path == "/api/stacks":
            primary_id = request.url.params.get("primaryAssetId")
            out = []
            for st in self.stacks.values():
                if primary_id and st["primaryAssetId"] != primary_id:
                    continue
                out.append(
                    {
                        "id": st["id"],
                        "primaryAssetId": st["primaryAssetId"],
                        "assets": [{"id": aid} for aid in st["assetIds"]],
                    }
                )
            return httpx.Response(200, json=out)

        if method == "POST" and path == "/api/stacks":
            ids = list((body or {}).get("assetIds", []))
            if not ids:
                return httpx.Response(400, json={"message": "empty"})
            # Mirror Immich v3.3.6 merging stacks whose primary is inside ids
            merged = set(ids)
            for sid in list(self.stacks.keys()):
                if self.stacks[sid]["primaryAssetId"] in ids:
                    merged.update(self.stacks[sid]["assetIds"])
                    del self.stacks[sid]
            new_sid = f"stack-{uuid4().hex[:6]}"
            ordered = [ids[0], *[i for i in ids[1:] if i != ids[0]], *[i for i in merged if i not in ids]]
            self.stacks[new_sid] = {"id": new_sid, "primaryAssetId": ids[0], "assetIds": ordered}
            for aid in ordered:
                if aid in self.assets:
                    self.assets[aid]["stackId"] = new_sid
            return httpx.Response(201, json={"id": new_sid, "primaryAssetId": ids[0]})

        if method == "DELETE" and path.startswith("/api/stacks/") and "/assets/" in path:
            parts = path.split("/")
            sid, aid = parts[3], parts[5]
            st = self.stacks.get(sid)
            if not st or aid not in st["assetIds"]:
                return httpx.Response(404)
            if st["primaryAssetId"] == aid:
                return httpx.Response(400, json={"message": "Cannot remove stack's primary asset"})
            st["assetIds"] = [x for x in st["assetIds"] if x != aid]
            if aid in self.assets:
                self.assets[aid]["stackId"] = None
            return httpx.Response(204)

        if method == "DELETE" and path.startswith("/api/stacks/"):
            sid = path.split("/")[3]
            st = self.stacks.pop(sid, None)
            if st:
                for aid in st["assetIds"]:
                    if aid in self.assets:
                        self.assets[aid]["stackId"] = None
            return httpx.Response(204)

        if method == "GET" and path == "/api/tags":
            return httpx.Response(200, json=[{"id": tid, "value": val} for val, tid in self.tags.items()])

        if method == "PUT" and path == "/api/tags":
            created = []
            for val in (body or {}).get("tags", []):
                if val not in self.tags:
                    tid = f"tag-{len(self.tags) + 1}"
                    self.tags[val] = tid
                    self.tag_assets[tid] = set()
                created.append({"id": self.tags[val], "value": val})
            return httpx.Response(200, json=created)

        if method == "PUT" and path == "/api/tags/assets":
            tag_ids = (body or {}).get("tagIds", [])
            asset_ids = (body or {}).get("assetIds", [])
            for tid in tag_ids:
                s = self.tag_assets.setdefault(tid, set())
                s.update(asset_ids)
            return httpx.Response(200, json={"count": len(tag_ids) * len(asset_ids)})

        if method == "DELETE" and path.startswith("/api/tags/") and path.endswith("/assets"):
            tid = path.split("/")[3]
            s = self.tag_assets.setdefault(tid, set())
            for aid in (body or {}).get("ids", []):
                s.discard(aid)
            return httpx.Response(200, json=[])

        if method == "GET" and path.startswith("/api/assets/"):
            aid = path.split("/")[3]
            asset = self.assets.get(aid)
            if not asset:
                return httpx.Response(404)
            sid = asset["stackId"]
            return httpx.Response(
                200,
                json={
                    "id": aid,
                    "exifInfo": {"description": asset["description"]},
                    "stack": {"id": sid} if sid else None,
                },
            )

        if method == "PUT" and path.startswith("/api/assets/"):
            aid = path.split("/")[3]
            asset = self.assets.get(aid)
            if not asset:
                return httpx.Response(404)
            if body and "description" in body:
                asset["description"] = body["description"]
            return httpx.Response(200, json={"id": aid})

        return httpx.Response(404, json={"message": f"unhandled {method} {path}"})


def _configure_immich(
    client: TestClient,
    test_settings: Settings,
    fake: FakeImmichServer,
    *,
    library_id: str = "",
) -> ImmichSyncService:
    test_settings.immich_api_url = "http://immich.local:2283"
    test_settings.immich_api_key = "test-key"
    test_settings.immich_album_id = fake.album_id
    test_settings.immich_library_id = library_id
    test_settings.immich_external_mount_prefix = fake.mount_prefix
    resolver = ImmichLinkResolver(transport=fake.transport())
    sync = ImmichSyncService(
        settings=test_settings,
        session_factory=client.app.state.session_factory,  # type: ignore[attr-defined]
        link_resolver=resolver,
        transport=fake.transport(),
        scan_debounce_seconds=0.05,
        poll_delays=(0.01, 0.02),
    )
    loop = getattr(client.app.state.render_queue, "_loop", None)  # type: ignore[attr-defined]
    if loop is not None:
        sync.bind_loop(loop)
    client.app.state.immich_resolver = resolver  # type: ignore[attr-defined]
    client.app.state.immich_sync = sync  # type: ignore[attr-defined]
    client.app.state.render_queue.immich_sync = sync  # type: ignore[attr-defined]
    return sync


def test_helpers_tags_and_managed_description() -> None:
    tags = build_frame_tags("Kyoto / Autumn", "kodak_vision3_500t", "35mm")
    assert tags == [
        "FilmLab/Stock/Kodak Vision3 500T",
        "FilmLab/Process/ECN-2",
        "FilmLab/Roll/Kyoto - Autumn",
        "FilmLab/Edition/35mm",
    ]
    bw_tags = build_frame_tags("Street", "ilford_hp5_plus", "none")
    assert "FilmLab/Process/B&W" in bw_tags
    assert "FilmLab/Edition/Master" in bw_tags

    desc = build_frame_description(
        "Kyoto",
        "14A",
        DarkroomParams(
            stock="kodak_portra_400",
            exposure_rating="over_2_3",
            process_mode="normal",
            exposure_ev=0.3,
            lens_filter=LensFilterParams(diffusion="bpm_1_8", color_temp="85"),
        ),
        "paper",
    )
    assert desc == (
        "Film Lab · Kodak Portra 400 (+2/3 Over · C-41) · Roll: Kyoto · #14A · +0.3 EV · BPM 1/8 · 85 · Paper Border"
    )


def test_print_sync_stack_lifecycle_tags_and_description_guard(
    client: TestClient,
    test_settings: Settings,
    border_calls: list[list[str]],
) -> None:
    test_settings.film35_cli_path = "/fake/film35"
    fake = FakeImmichServer()
    sync = _configure_immich(client, test_settings, fake)

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Kyoto Autumn", "default_stock": "kodak_portra_400"},
    ).json()
    slug = roll["slug"]
    f1 = upload_dng_via_api(client, roll["id"], "L1007001.DNG", build_synthetic_m10_dng())
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Pre-index master asset with empty description
    master_name = "01A_L1007001_kodak_portra_400.jpg"
    paper_name = "01A_L1007001_kodak_portra_400_paper.jpg"
    film35_name = "01A_L1007001_kodak_portra_400_35mm.jpg"
    master_id = fake.index_file(slug, master_name, description="")
    paper_id = fake.index_file(slug, paper_name, description="User handwritten story")
    film35_id = fake.index_file(slug, film35_name, description="Film Lab · old text")

    # 1. Print 24MP master -> auto-discovers library, scans, adds to album, tags, writes managed desc, NO stack
    assert client.post(f"/api/v1/frames/{f1['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    sync.wait_idle_sync()

    assert fake.scan_calls >= 1
    assert master_id in fake.album_assets
    assert len(fake.stacks) == 0
    assert fake.assets[master_id]["description"].startswith("Film Lab · Kodak Portra 400")
    assert master_id in fake.tag_assets[fake.tags["FilmLab/Stock/Kodak Portra 400"]]
    assert master_id in fake.tag_assets[fake.tags["FilmLab/Roll/Kyoto Autumn"]]
    assert master_id in fake.tag_assets[fake.tags["FilmLab/Edition/Master"]]

    # Shared resolver cache is already warmed immediately after sync
    assert client.app.state.immich_resolver.get_cached_asset_id(slug, master_name) == master_id  # type: ignore[attr-defined]

    # 2. Enable PAPER -> creates 2-item stack with master as primary; user handwritten description NOT overwritten
    r_p = client.put(
        f"/api/v1/frames/{f1['id']}/immich-editions",
        json={"edition": "paper", "enabled": True},
    )
    assert r_p.status_code == 200
    sync.wait_idle_sync()

    assert paper_id in fake.album_assets
    assert len(fake.stacks) == 1
    st = next(iter(fake.stacks.values()))
    assert st["primaryAssetId"] == master_id
    assert set(st["assetIds"]) == {master_id, paper_id}
    assert fake.assets[paper_id]["description"] == "User handwritten story"

    # 3. Enable 35MM -> merges into 3-item stack; old managed description IS updated
    r_b = client.put(
        f"/api/v1/frames/{f1['id']}/immich-editions",
        json={"edition": "35mm", "enabled": True},
    )
    assert r_b.status_code == 200
    assert len(border_calls) == 1
    sync.wait_idle_sync()

    assert film35_id in fake.album_assets
    assert len(fake.stacks) == 1
    st = next(iter(fake.stacks.values()))
    assert st["primaryAssetId"] == master_id
    assert set(st["assetIds"]) == {master_id, paper_id, film35_id}
    assert fake.assets[film35_id]["description"].startswith("Film Lab · Kodak Portra 400")

    # 4. Roll rename -> untags old Roll tag, attaches new Roll tag, updates managed desc (leaves handwritten alone)
    assert client.patch(f"/api/v1/rolls/{roll['id']}", json={"title": "Kyoto Dusk"}).status_code == 200
    sync.wait_idle_sync()

    assert master_id not in fake.tag_assets[fake.tags["FilmLab/Roll/Kyoto Autumn"]]
    assert master_id in fake.tag_assets[fake.tags["FilmLab/Roll/Kyoto Dusk"]]
    assert "Roll: Kyoto Dusk" in fake.assets[master_id]["description"]
    assert fake.assets[paper_id]["description"] == "User handwritten story"

    # 5. Disable PAPER -> removed from album and detached from stack (2 items left)
    assert (
        client.put(
            f"/api/v1/frames/{f1['id']}/immich-editions",
            json={"edition": "paper", "enabled": False},
        ).status_code
        == 200
    )
    sync.wait_idle_sync()

    assert paper_id not in fake.album_assets
    assert len(fake.stacks) == 1
    st = next(iter(fake.stacks.values()))
    assert set(st["assetIds"]) == {master_id, film35_id}

    # 6. Disable 35MM -> removed from album and stack dissolved cleanly
    assert (
        client.put(
            f"/api/v1/frames/{f1['id']}/immich-editions",
            json={"edition": "35mm", "enabled": False},
        ).status_code
        == 200
    )
    sync.wait_idle_sync()

    assert film35_id not in fake.album_assets
    assert len(fake.stacks) == 0

    # 7. Delete roll -> master removed from album & scan triggered
    scans_before_del = fake.scan_calls
    del_resp = client.request(
        "DELETE",
        f"/api/v1/rolls/{roll['id']}",
        json={"confirm_title": "Kyoto Dusk"},
    )
    assert del_resp.status_code == 200
    sync.wait_idle_sync()
    assert master_id not in fake.album_assets
    assert fake.scan_calls > scans_before_del


def test_frame_delete_and_status_and_backfill(
    client: TestClient,
    test_settings: Settings,
) -> None:
    fake = FakeImmichServer(permissions=["asset.read"])
    sync = _configure_immich(client, test_settings, fake, library_id=fake.library_id)

    # Status accurately flags 14 missing permissions
    st_partial = client.get("/api/v1/system/immich-status")
    assert st_partial.status_code == 200
    data = st_partial.json()
    assert data["configured"] is True
    assert data["reachable"] is True
    assert data["server_version"] == "v3.3.6"
    assert data["sync_ready"] is False
    assert len(data["missing_permissions"]) == 14
    assert "asset.read" not in data["missing_permissions"]

    # Upgrade permissions -> sync_ready becomes True
    fake.permissions = list(REQUIRED_IMMICH_SYNC_PERMISSIONS)
    st_full = client.get("/api/v1/system/immich-status").json()
    assert st_full["sync_ready"] is True
    assert st_full["missing_permissions"] == []

    # Create two printed frames (one indexed, one unindexed) and backfill
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        roll = Roll(
            slug="2026-12-26_Backfill",
            title="Backfill Roll",
            default_stock="kodak_gold_200",
            stock_locked=True,
        )
        db.add(roll)
        db.flush()
        f_idx = Frame(
            roll_id=roll.id,
            frame_index=1,
            frame_number="01A",
            original_filename="L1008001.DNG",
            sha256="a" * 64,
            file_size_bytes=100,
            params_json=DarkroomParams(stock="kodak_gold_200").model_dump_json(),
            status="print_ready",
            print_relpath="rolls/2026-12-26_Backfill/prints/L1008001_kodak_gold_200.jpg",
        )
        f_unidx = Frame(
            roll_id=roll.id,
            frame_index=2,
            frame_number="02A",
            original_filename="L1008002.DNG",
            sha256="b" * 64,
            file_size_bytes=100,
            params_json=DarkroomParams(stock="kodak_gold_200").model_dump_json(),
            status="print_ready",
            print_relpath="rolls/2026-12-26_Backfill/prints/L1008002_kodak_gold_200.jpg",
        )
        db.add_all([f_idx, f_unidx])
        db.commit()
        f_idx_id = f_idx.id

    aid_1 = fake.index_file("2026-12-26_Backfill", "01A_L1008001_kodak_gold_200.jpg")
    bf = client.post("/api/v1/system/immich-backfill")
    assert bf.status_code == 200
    assert bf.json() == {
        "total_frames": 2,
        "synced_frames": 1,
        "stacked_frames": 0,
        "skipped_unindexed": 1,
        "errors": 0,
    }
    assert aid_1 in fake.album_assets

    # Delete frame -> removes asset from album & triggers scan
    assert client.delete(f"/api/v1/frames/{f_idx_id}").status_code == 200
    sync.wait_idle_sync()
    assert aid_1 not in fake.album_assets
    assert fake.scan_calls >= 1


def test_debounced_scan_coalesces_bursts_and_degrades_on_403_timeout(
    client: TestClient,
    test_settings: Settings,
) -> None:
    fake = FakeImmichServer()
    sync = _configure_immich(client, test_settings, fake, library_id=fake.library_id)

    async def _run_burst() -> None:
        async with httpx.AsyncClient(transport=fake.transport()) as c:
            await asyncio.gather(*[sync._trigger_debounced_scan(c) for _ in range(5)])

    asyncio.run(_run_burst())
    # 5 simultaneous triggers must coalesce into at most 2 scans (1 in-flight + 1 trailing)
    assert 1 <= fake.scan_calls <= 2

    # 403 on write endpoints degrades cleanly without raising
    fake_403 = FakeImmichServer(
        forbidden_paths={
            f"/api/libraries/{fake.library_id}/scan",
            f"/api/albums/{fake.album_id}/assets",
            "/api/tags",
            "/api/stacks",
        }
    )
    sync_403 = _configure_immich(client, test_settings, fake_403, library_id=fake_403.library_id)
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Degrade Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f1 = upload_dng_via_api(client, roll["id"], "L1009001.DNG", build_synthetic_m10_dng())
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    fake_403.index_file(roll["slug"], "01A_L1009001_kodak_portra_400.jpg")
    assert client.post(f"/api/v1/frames/{f1['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    sync_403.wait_idle_sync()

    # Timeout degrades cleanly
    fake_to = FakeImmichServer(fail_timeout=True)
    sync_to = _configure_immich(client, test_settings, fake_to, library_id=fake_to.library_id)
    st = client.get("/api/v1/system/immich-status").json()
    assert st["reachable"] is False
    assert st["sync_ready"] is False
    sync_to.schedule_roll_removal("any", ["01A_foo.jpg"])
    sync_to.wait_idle_sync()


def test_storage_xmp_sidecar_preservation_and_cleanup(test_settings: Settings) -> None:
    from app.services.storage import (
        remove_immich_edition_hardlink,
        remove_immich_print_hardlink,
        sync_immich_edition_hardlink,
        sync_immich_master_hardlink,
    )

    slug = "2026-12-26_XmpTest"
    prints_dir = test_settings.rolls_dir / slug / "prints"
    prints_dir.mkdir(parents=True, exist_ok=True)
    master_p400 = prints_dir / "L1009999_kodak_portra_400.jpg"
    master_p400.write_bytes(b"p400")
    paper_p400 = prints_dir / "L1009999_kodak_portra_400_paper.jpg"
    paper_p400.write_bytes(b"paper")

    frame = Frame(
        roll_id="r1",
        frame_index=1,
        frame_number="01A",
        original_filename="L1009999.DNG",
        sha256="c" * 64,
        file_size_bytes=100,
        params_json="{}",
        print_relpath=f"rolls/{slug}/prints/{master_p400.name}",
    )
    sync_immich_master_hardlink(test_settings, slug, frame)
    sync_immich_edition_hardlink(test_settings, slug, frame, "paper", paper_p400)

    dest_dir = test_settings.immich_prints_dir / slug
    master_xmp = dest_dir / "01A_L1009999_kodak_portra_400.jpg.xmp"
    paper_xmp = dest_dir / "01A_L1009999_kodak_portra_400_paper.jpg.xmp"
    master_xmp.write_text("<xmp>story</xmp>", encoding="utf-8")
    paper_xmp.write_text("<xmp>paper</xmp>", encoding="utf-8")

    # Same-stock re-enlarge preserves matching .jpg.xmp sidecars
    sync_immich_master_hardlink(test_settings, slug, frame)
    sync_immich_edition_hardlink(test_settings, slug, frame, "paper", paper_p400)
    assert master_xmp.exists()
    assert paper_xmp.exists()

    # Disabling PAPER removes both _paper.jpg and _paper.jpg.xmp, leaving master + master.xmp untouched
    remove_immich_edition_hardlink(test_settings, slug, "01A", "paper")
    assert not paper_xmp.exists()
    assert not (dest_dir / "01A_L1009999_kodak_portra_400_paper.jpg").exists()
    assert master_xmp.exists()

    # Stock change re-enlarge cleans stale master .jpg and stale .jpg.xmp
    master_gold = prints_dir / "L1009999_kodak_gold_200.jpg"
    master_gold.write_bytes(b"gold")
    frame.print_relpath = f"rolls/{slug}/prints/{master_gold.name}"
    sync_immich_master_hardlink(test_settings, slug, frame)
    assert not master_xmp.exists()
    assert not (dest_dir / "01A_L1009999_kodak_portra_400.jpg").exists()
    assert (dest_dir / "01A_L1009999_kodak_gold_200.jpg").exists()

    # Full frame removal cleans master + its .xmp and prunes empty roll directory
    new_xmp = dest_dir / "01A_L1009999_kodak_gold_200.jpg.xmp"
    new_xmp.write_text("<xmp>gold</xmp>", encoding="utf-8")
    remove_immich_print_hardlink(test_settings, slug, "01A")
    assert not dest_dir.exists()


def test_build_frame_tags_process_groups_and_e6_fix() -> None:
    """Ensure all 4 E-6 slides map to FilmLab/Process/E-6 (regression for ADR-045 P0 Bug 1)."""
    from app.services.immich_sync import build_frame_tags

    for slide_id in (
        "fuji_provia_100f",
        "kodak_ektachrome_e100",
        "fuji_velvia_50",
        "fuji_velvia_100",
    ):
        tags = build_frame_tags("Kyoto Slide", slide_id, "none")
        assert "FilmLab/Process/E-6" in tags, f"{slide_id} misclassified: {tags}"
        assert "FilmLab/Process/C-41" not in tags

    assert "FilmLab/Process/ECN-2" in build_frame_tags("Cine", "kodak_vision3_500t", "none")
    assert "FilmLab/Process/C-41" in build_frame_tags("Cine", "cinestill_50d", "none")
    assert "FilmLab/Process/C-41" in build_frame_tags("Neg", "kodak_portra_400", "none")
    assert "FilmLab/Process/B&W" in build_frame_tags("Mono", "kodak_trix_400", "none")


def test_plan_test_strip_preserves_auto_exposure(test_settings) -> None:
    """Sync and async test strips share plan_test_strip and preserve roll.auto_exposure (P0 Bug 3)."""
    from app.schemas import DarkroomParams, TestStripItemInput
    from app.services.test_strip import plan_test_strip

    base = DarkroomParams(stock="kodak_portra_400")
    items = [TestStripItemInput(tier="best", stock="kodak_portra_400")]
    roll_ae_on = Roll(id="r1", slug="r1", title="AE ON", auto_exposure=True)
    roll_ae_off = Roll(id="r2", slug="r2", title="AE OFF", auto_exposure=False)
    frame = Frame(
        id="f1",
        roll_id="r1",
        frame_index=1,
        frame_number="01A",
        original_filename="L1000001.DNG",
        sha256="a" * 64,
        params_json=base.model_dump_json(),
    )

    plan_on = plan_test_strip(
        settings=test_settings, roll=roll_ae_on, frame=frame, base_params=base, items=items
    )
    plan_off = plan_test_strip(
        settings=test_settings, roll=roll_ae_off, frame=frame, base_params=base, items=items
    )
    assert plan_on[0][1].auto_exposure is True
    assert plan_off[0][1].auto_exposure is False
    assert plan_on[0][2].endswith("__ae2")
    assert plan_off[0][2].endswith("__ae0")
    assert plan_on[0][2] != plan_off[0][2]

