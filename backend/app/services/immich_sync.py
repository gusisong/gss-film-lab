"""Async Immich v3.3.6 gallery sync engine: scan, album sync/cleanup, stacks, tags, descriptions."""

from __future__ import annotations

import asyncio
import concurrent.futures
import html
import json
import logging
import re
import time
from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.config import Settings
from app.models import Frame, Roll
from app.schemas import (
    STOCK_CATALOG,
    BorderMode,
    DarkroomParams,
    ImmichBackfillResponse,
    ImmichStatusResponse,
    StockMeta,
)
from app.services.immich_client import ImmichLinkResolver, build_external_asset_path
from app.services.storage import expected_immich_filename

logger = logging.getLogger(__name__)

_REQUEST_TIMEOUT_SECONDS = 8.0
MANAGED_DESCRIPTION_PREFIX = "Film Lab ·"

# Exact minimal 15 scopes verified against Immich v3.3.6 server controllers & services.
REQUIRED_IMMICH_SYNC_PERMISSIONS: tuple[str, ...] = (
    "asset.read",
    "asset.update",
    "asset.share",
    "album.read",
    "albumAsset.create",
    "albumAsset.delete",
    "library.read",
    "library.update",
    "stack.create",
    "stack.read",
    "stack.update",
    "stack.delete",
    "tag.create",
    "tag.read",
    "tag.asset",
)

_EDITION_TAG_LABELS: dict[BorderMode, str] = {
    "none": "Master",
    "paper": "Paper",
    "35mm": "35mm",
}
_EDITION_DESC_LABELS: dict[BorderMode, str] = {
    "paper": "Paper Border",
    "35mm": "35mm Frame",
}
_RATING_DESC_LABELS: dict[str, str] = {
    "box": "Box",
    "over_2_3": "+2/3 Over",
    "over_1": "+1 Over",
}
_PROCESS_MODE_DESC_LABELS: dict[str, str] = {
    "push_1": "+1 Push",
    "push_2": "+2 Push",
}
_DIFFUSION_DESC_LABELS: dict[str, str] = {
    "bpm_1_8": "BPM 1/8",
    "bpm_1_4": "BPM 1/4",
}
_COLOR_TEMP_DESC_LABELS: dict[str, str] = {
    "80a": "80A",
    "80b": "80B",
    "85": "85",
    "85b": "85B",
}


def sanitize_tag_segment(raw: str) -> str:
    """Keep Immich hierarchical tag values clean without embedded path separators."""
    cleaned = re.sub(r"\s+", " ", raw.replace("/", "-")).strip()
    return cleaned or "Untitled Roll"


def stock_process_label(stock_meta: StockMeta | None, stock_id: str) -> str:
    if stock_meta is not None:
        return stock_meta.process_group
    if stock_id.startswith("kodak_vision3_"):
        return "ECN-2"
    return "C-41"


_ALL_PROCESS_TAGS: tuple[str, ...] = (
    "FilmLab/Process/E-6",
    "FilmLab/Process/K-14",
    "FilmLab/Process/C-41",
    "FilmLab/Process/ECN-2",
    "FilmLab/Process/B&W",
)


def build_frame_tags(roll_title: str, stock_id: str, edition: BorderMode) -> list[str]:
    """Return hierarchical `FilmLab/*` tag values for a single synced frame edition."""
    stock_meta = STOCK_CATALOG.get(stock_id)
    stock_name = stock_meta.display_name if stock_meta is not None else stock_id
    process_label = stock_process_label(stock_meta, stock_id)
    safe_title = sanitize_tag_segment(roll_title)
    edition_label = _EDITION_TAG_LABELS[edition]
    return [
        f"FilmLab/Stock/{sanitize_tag_segment(stock_name)}",
        f"FilmLab/Process/{process_label}",
        f"FilmLab/Roll/{safe_title}",
        f"FilmLab/Edition/{edition_label}",
    ]


def build_frame_description(
    roll_title: str,
    frame_number: str,
    params: DarkroomParams,
    edition: BorderMode,
    *,
    ai_caption: str | None = None,
) -> str:
    """Build deterministic managed description starting with `Film Lab ·`."""
    stock_meta = STOCK_CATALOG.get(params.stock)
    stock_name = stock_meta.display_name if stock_meta is not None else params.stock
    process_label = stock_process_label(stock_meta, params.stock)

    if params.process_mode in _PROCESS_MODE_DESC_LABELS:
        mode_part = _PROCESS_MODE_DESC_LABELS[params.process_mode]
    else:
        mode_part = _RATING_DESC_LABELS.get(params.exposure_rating, "Box")

    parts = [
        f"{MANAGED_DESCRIPTION_PREFIX} {stock_name} ({mode_part} · {process_label})",
        f"Roll: {roll_title.strip() or 'Untitled Roll'}",
        f"#{frame_number}",
    ]
    if abs(float(params.exposure_ev)) >= 0.05:
        parts.append(f"{params.exposure_ev:+.1f} EV")
    diffusion_label = _DIFFUSION_DESC_LABELS.get(params.lens_filter.diffusion)
    if diffusion_label:
        parts.append(diffusion_label)
    ct_label = _COLOR_TEMP_DESC_LABELS.get(params.lens_filter.color_temp)
    if ct_label:
        parts.append(ct_label)
    ed_label = _EDITION_DESC_LABELS.get(edition)
    if ed_label:
        parts.append(ed_label)
    base_desc = " · ".join(parts)
    clean_caption = (ai_caption or "").strip()
    if clean_caption:
        return f"{base_desc}\n{clean_caption}"
    return base_desc


def _extract_xmp_description(xmp_text: str) -> str:
    m = re.search(
        r"<dc:description\b[^>]*>.*?<rdf:li\b[^>]*>(.*?)</rdf:li>.*?</dc:description>",
        xmp_text,
        flags=re.DOTALL | re.IGNORECASE,
    )
    if not m:
        return ""
    return html.unescape(m.group(1)).strip()


def write_frame_xmp_sidecar(jpeg_path: Path, description: str) -> bool:
    """Atomically write `<filename>.jpg.xmp` sidecar without overwriting user-authored stories."""
    if not jpeg_path.exists():
        return False
    xmp_path = jpeg_path.with_name(f"{jpeg_path.name}.xmp")
    try:
        if xmp_path.exists():
            existing_text = xmp_path.read_text(encoding="utf-8", errors="replace")
            existing_desc = _extract_xmp_description(existing_text)
            if existing_desc and not existing_desc.startswith(MANAGED_DESCRIPTION_PREFIX):
                return False
            if existing_desc == description.strip():
                return True
        escaped = html.escape(description.strip(), quote=False)
        xmp_xml = (
            '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            '  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
            "   <dc:description>\n"
            "    <rdf:Alt>\n"
            f'     <rdf:li xml:lang="x-default">{escaped}</rdf:li>\n'
            "    </rdf:Alt>\n"
            "   </dc:description>\n"
            "  </rdf:Description>\n"
            " </rdf:RDF>\n"
            "</x:xmpmeta>\n"
            '<?xpacket end="w"?>\n'
        )
        tmp_path = xmp_path.with_name(f".tmp_{xmp_path.name}")
        tmp_path.write_text(xmp_xml, encoding="utf-8")
        tmp_path.replace(xmp_path)
        return True
    except Exception as exc:
        logger.debug("Failed writing XMP sidecar %s: %s", xmp_path.name, exc)
        return False


@dataclass(frozen=True)
class _FrameSyncSnapshot:
    frame_id: str
    frame_number: str
    roll_slug: str
    roll_title: str
    params: DarkroomParams
    edition_filenames: tuple[tuple[BorderMode, str], ...]
    ai_caption: str | None = None


def _parse_params(params_json: str, fallback_stock: str = "kodak_portra_400") -> DarkroomParams:
    try:
        return DarkroomParams.model_validate(json.loads(params_json)).normalized()
    except Exception:
        return DarkroomParams(stock=fallback_stock).normalized()  # type: ignore[arg-type]


def _snapshot_frame(frame: Frame, roll: Roll) -> _FrameSyncSnapshot | None:
    if not frame.print_relpath:
        return None
    editions: list[tuple[BorderMode, str]] = []
    master_name = expected_immich_filename(frame, "none")
    if master_name:
        editions.append(("none", master_name))
    if frame.immich_paper_enabled:
        paper_name = expected_immich_filename(frame, "paper")
        if paper_name:
            editions.append(("paper", paper_name))
    if frame.immich_35mm_enabled:
        film35_name = expected_immich_filename(frame, "35mm")
        if film35_name:
            editions.append(("35mm", film35_name))
    if not editions:
        return None
    return _FrameSyncSnapshot(
        frame_id=frame.id,
        frame_number=frame.frame_number,
        roll_slug=roll.slug,
        roll_title=roll.title,
        params=_parse_params(frame.params_json, roll.default_stock),
        edition_filenames=tuple(editions),
        ai_caption=frame.ai_caption,
    )


class ImmichSyncService:
    """Non-blocking Immich v3.3.6 synchronizer for external library scans, albums, stacks, and metadata."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        link_resolver: ImmichLinkResolver,
        transport: httpx.AsyncBaseTransport | None = None,
        scan_debounce_seconds: float = 1.5,
        poll_delays: tuple[float, ...] = (1.0, 2.0, 3.0, 5.0, 8.0),
    ) -> None:
        self.settings = settings
        self.session_factory = session_factory
        self.link_resolver = link_resolver
        self._transport = transport
        self._scan_debounce_seconds = max(0.0, scan_debounce_seconds)
        self._poll_delays = poll_delays
        self._loop: asyncio.AbstractEventLoop | None = None
        self._futures: set[concurrent.futures.Future[None]] = set()
        self._library_id: str | None = settings.immich_library_id.strip() or None
        self._tag_id_cache: dict[str, str] = {}
        self._tags_loaded = False
        self._tag_lock: asyncio.Lock | None = None
        self._scan_lock: asyncio.Lock | None = None
        self._scan_pending = False
        self._scan_in_flight = False
        self._last_scan_finished_at = 0.0
        self._warned_403_keys: set[str] = set()

    @property
    def is_enabled(self) -> bool:
        if not self.settings.immich_api_url.strip() or not self.settings.immich_api_key.strip():
            return False
        # Avoid unexpected network calls in unit tests unless a mock transport is supplied.
        return not (self.settings.app_env == "test" and self._transport is None)

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop
        self._tag_lock = asyncio.Lock()
        self._scan_lock = asyncio.Lock()

    def _get_tag_lock(self) -> asyncio.Lock:
        if self._tag_lock is None:
            self._tag_lock = asyncio.Lock()
        return self._tag_lock

    def _get_scan_lock(self) -> asyncio.Lock:
        if self._scan_lock is None:
            self._scan_lock = asyncio.Lock()
        return self._scan_lock

    def _track_coro(self, coro: object) -> None:
        loop = self._loop
        if loop is None:
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                logger.debug("ImmichSyncService has no running event loop; dropping task.")
                close = getattr(coro, "close", None)
                if callable(close):
                    close()
                return
            self.bind_loop(loop)
        fut = asyncio.run_coroutine_threadsafe(coro, loop)  # type: ignore[arg-type]
        self._futures.add(fut)
        fut.add_done_callback(self._futures.discard)

    async def wait_idle(self) -> None:
        while True:
            pending = [asyncio.wrap_future(f) for f in list(self._futures) if not f.done()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)

    def wait_idle_sync(self, timeout: float = 30.0) -> None:
        while True:
            pending = [f for f in list(self._futures) if not f.done()]
            if not pending:
                break
            concurrent.futures.wait(pending, timeout=timeout)

    def _headers(self) -> dict[str, str]:
        return {
            "x-api-key": self.settings.immich_api_key.strip(),
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    def _api_base(self) -> str:
        return self.settings.immich_api_url.strip().rstrip("/")

    def _original_path(self, roll_slug: str, filename: str) -> str:
        return build_external_asset_path(self.settings, roll_slug, filename)

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=httpx.Timeout(_REQUEST_TIMEOUT_SECONDS),
            transport=self._transport,
        )

    def _log_http_issue(self, action: str, resp: httpx.Response) -> None:
        if resp.status_code == 403:
            if action not in self._warned_403_keys:
                self._warned_403_keys.add(action)
                logger.warning(
                    "Missing Immich permission for %s (HTTP 403): %s",
                    action,
                    resp.text[:240],
                )
            return
        logger.debug("Immich %s returned HTTP %s: %s", action, resp.status_code, resp.text[:240])

    async def _resolve_library_id(self, client: httpx.AsyncClient) -> str | None:
        configured = self.settings.immich_library_id.strip()
        if configured:
            self._library_id = configured
            return configured
        if self._library_id:
            return self._library_id
        try:
            resp = await client.get(f"{self._api_base()}/api/libraries", headers=self._headers())
            if resp.status_code != 200:
                self._log_http_issue("libraries.list", resp)
                return None
            items = resp.json()
            if not isinstance(items, list):
                return None
            target_prefix = self.settings.immich_external_mount_prefix.strip().rstrip("/")
            for lib in items:
                if not isinstance(lib, dict):
                    continue
                import_paths = lib.get("importPaths") or []
                for raw_path in import_paths:
                    if str(raw_path).strip().rstrip("/") == target_prefix:
                        lib_id = str(lib.get("id") or "").strip()
                        if lib_id:
                            self._library_id = lib_id
                            return lib_id
        except Exception as exc:
            logger.debug("Immich library discovery failed: %s", exc)
        return None

    async def _trigger_debounced_scan(self, client: httpx.AsyncClient) -> bool:
        """Coalesce bursts of prints/deletions into 1 in-flight scan + at most 1 trailing scan."""
        lock = self._get_scan_lock()
        should_run = False
        async with lock:
            if self._scan_in_flight:
                self._scan_pending = True
                return True
            self._scan_in_flight = True
            should_run = True

        if not should_run:
            return False

        any_ok = False
        try:
            while True:
                if self._scan_debounce_seconds > 0:
                    elapsed = time.monotonic() - self._last_scan_finished_at
                    wait_s = (
                        self._scan_debounce_seconds
                        if self._last_scan_finished_at == 0.0
                        else max(0.0, self._scan_debounce_seconds - elapsed)
                    )
                    if wait_s > 0:
                        await asyncio.sleep(wait_s)

                async with lock:
                    self._scan_pending = False

                lib_id = await self._resolve_library_id(client)
                if not lib_id:
                    break
                try:
                    resp = await client.post(
                        f"{self._api_base()}/api/libraries/{lib_id}/scan",
                        headers=self._headers(),
                    )
                    if resp.status_code in (200, 201, 202, 204):
                        any_ok = True
                    else:
                        self._log_http_issue("libraries.scan", resp)
                except Exception as exc:
                    logger.debug("Immich library scan request failed: %s", exc)

                self._last_scan_finished_at = time.monotonic()

                async with lock:
                    if not self._scan_pending:
                        break
        finally:
            async with lock:
                self._scan_in_flight = False
                self._scan_pending = False
        return any_ok

    async def _search_asset_id(
        self,
        client: httpx.AsyncClient,
        roll_slug: str,
        filename: str,
        *,
        use_cache: bool = True,
    ) -> str | None:
        if use_cache:
            cached = self.link_resolver.get_cached_asset_id(roll_slug, filename)
            if cached is not None:
                return cached
        original_path = self._original_path(roll_slug, filename)
        try:
            resp = await client.post(
                f"{self._api_base()}/api/search/metadata",
                headers=self._headers(),
                json={"originalPath": original_path},
            )
            if resp.status_code != 200:
                self._log_http_issue("search.metadata", resp)
                return None
            payload = resp.json()
            items = (
                payload.get("assets", {}).get("items", [])
                if isinstance(payload, dict)
                else []
            )
            if items and isinstance(items[0], dict):
                asset_id = str(items[0].get("id") or "").strip()
                if asset_id:
                    self.link_resolver.put_cached_asset_id(roll_slug, filename, asset_id)
                    return asset_id
        except Exception as exc:
            logger.debug("Immich search metadata failed for %s: %s", original_path, exc)
        return None

    async def _wait_for_asset_id(
        self,
        client: httpx.AsyncClient,
        roll_slug: str,
        filename: str,
        *,
        poll: bool = True,
    ) -> str | None:
        asset_id = await self._search_asset_id(client, roll_slug, filename, use_cache=True)
        if asset_id or not poll:
            return asset_id
        for delay in self._poll_delays:
            if delay > 0:
                await asyncio.sleep(delay)
            asset_id = await self._search_asset_id(client, roll_slug, filename, use_cache=False)
            if asset_id:
                return asset_id
        return None

    async def _get_asset_info(
        self, client: httpx.AsyncClient, asset_id: str
    ) -> dict[str, object] | None:
        try:
            resp = await client.get(
                f"{self._api_base()}/api/assets/{asset_id}",
                headers=self._headers(),
            )
            if resp.status_code != 200:
                self._log_http_issue("assets.get", resp)
                return None
            data = resp.json()
            return data if isinstance(data, dict) else None
        except Exception as exc:
            logger.debug("Immich get asset failed id=%s: %s", asset_id, exc)
            return None

    async def _add_assets_to_album(
        self, client: httpx.AsyncClient, asset_ids: list[str]
    ) -> bool:
        album_id = self.settings.immich_album_id.strip()
        unique_ids = list(dict.fromkeys(aid for aid in asset_ids if aid))
        if not album_id or not unique_ids:
            return False
        try:
            resp = await client.put(
                f"{self._api_base()}/api/albums/{album_id}/assets",
                headers=self._headers(),
                json={"ids": unique_ids},
            )
            if resp.status_code in (200, 201, 204):
                return True
            self._log_http_issue("albums.addAssets", resp)
        except Exception as exc:
            logger.debug("Immich add assets to album failed: %s", exc)
        return False

    async def _remove_assets_from_album(
        self, client: httpx.AsyncClient, asset_ids: list[str]
    ) -> bool:
        album_id = self.settings.immich_album_id.strip()
        unique_ids = list(dict.fromkeys(aid for aid in asset_ids if aid))
        if not album_id or not unique_ids:
            return False
        try:
            resp = await client.request(
                "DELETE",
                f"{self._api_base()}/api/albums/{album_id}/assets",
                headers=self._headers(),
                json={"ids": unique_ids},
            )
            if resp.status_code in (200, 204):
                return True
            self._log_http_issue("albums.removeAssets", resp)
        except Exception as exc:
            logger.debug("Immich remove assets from album failed: %s", exc)
        return False

    async def _find_stack_by_primary(
        self, client: httpx.AsyncClient, primary_asset_id: str
    ) -> dict[str, object] | None:
        try:
            resp = await client.get(
                f"{self._api_base()}/api/stacks",
                headers=self._headers(),
                params={"primaryAssetId": primary_asset_id},
            )
            if resp.status_code != 200:
                self._log_http_issue("stacks.search", resp)
                return None
            items = resp.json()
            if isinstance(items, list) and items and isinstance(items[0], dict):
                return items[0]
        except Exception as exc:
            logger.debug("Immich search stack failed primary=%s: %s", primary_asset_id, exc)
        return None

    async def _delete_stack(self, client: httpx.AsyncClient, stack_id: str) -> bool:
        try:
            resp = await client.delete(
                f"{self._api_base()}/api/stacks/{stack_id}",
                headers=self._headers(),
            )
            if resp.status_code in (200, 204):
                return True
            self._log_http_issue("stacks.delete", resp)
        except Exception as exc:
            logger.debug("Immich delete stack failed id=%s: %s", stack_id, exc)
        return False

    async def _reconcile_stack(
        self,
        client: httpx.AsyncClient,
        master_id: str,
        edition_ids: list[str],
    ) -> bool:
        """Keep `[master_id, *edition_ids]` stacked with `master_id` as primary; dissolve if solo."""
        if not self.settings.immich_stack_editions:
            return False

        ordered_editions = list(dict.fromkeys(eid for eid in edition_ids if eid and eid != master_id))
        existing_stack = await self._find_stack_by_primary(client, master_id)
        existing_stack_id = str(existing_stack.get("id") or "").strip() if existing_stack else ""

        if not existing_stack_id:
            asset_info = await self._get_asset_info(client, master_id)
            stack_obj = asset_info.get("stack") if isinstance(asset_info, dict) else None
            if isinstance(stack_obj, dict):
                existing_stack_id = str(stack_obj.get("id") or "").strip()

        if not ordered_editions:
            if existing_stack_id:
                await self._delete_stack(client, existing_stack_id)
            return False

        desired = [master_id, *ordered_editions]
        if existing_stack:
            cur_primary = str(existing_stack.get("primaryAssetId") or "").strip()
            raw_assets = existing_stack.get("assets") or []
            cur_ids = {
                str(a.get("id") or "").strip()
                for a in raw_assets
                if isinstance(a, dict) and a.get("id")
            }
            if cur_primary == master_id and cur_ids == set(desired):
                return True
            if existing_stack_id:
                await self._delete_stack(client, existing_stack_id)
        elif existing_stack_id:
            await self._delete_stack(client, existing_stack_id)

        try:
            resp = await client.post(
                f"{self._api_base()}/api/stacks",
                headers=self._headers(),
                json={"assetIds": desired},
            )
            if resp.status_code in (200, 201):
                return True
            self._log_http_issue("stacks.create", resp)
        except Exception as exc:
            logger.debug("Immich create stack failed ids=%s: %s", desired, exc)
        return False

    async def _detach_from_stack(
        self,
        client: httpx.AsyncClient,
        removed_asset_id: str,
        remaining_ids: list[str],
    ) -> None:
        if not self.settings.immich_stack_editions:
            return
        asset_info = await self._get_asset_info(client, removed_asset_id)
        stack_obj = asset_info.get("stack") if isinstance(asset_info, dict) else None
        if not isinstance(stack_obj, dict):
            return
        stack_id = str(stack_obj.get("id") or "").strip()
        if not stack_id:
            return
        if len(remaining_ids) <= 1:
            await self._delete_stack(client, stack_id)
            return
        try:
            resp = await client.delete(
                f"{self._api_base()}/api/stacks/{stack_id}/assets/{removed_asset_id}",
                headers=self._headers(),
            )
            if resp.status_code in (200, 204):
                return
            # Fallback if the removed asset happened to be stack primary.
            if resp.status_code == 400:
                await self._delete_stack(client, stack_id)
                await client.post(
                    f"{self._api_base()}/api/stacks",
                    headers=self._headers(),
                    json={"assetIds": remaining_ids},
                )
                return
            self._log_http_issue("stacks.removeAsset", resp)
        except Exception as exc:
            logger.debug("Immich detach asset from stack failed: %s", exc)

    async def _load_tag_cache(self, client: httpx.AsyncClient) -> None:
        if self._tags_loaded:
            return
        try:
            resp = await client.get(f"{self._api_base()}/api/tags", headers=self._headers())
            if resp.status_code != 200:
                self._log_http_issue("tags.list", resp)
                return
            items = resp.json()
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("value") and item.get("id"):
                        self._tag_id_cache[str(item["value"])] = str(item["id"])
                self._tags_loaded = True
        except Exception as exc:
            logger.debug("Immich list tags failed: %s", exc)

    async def _ensure_tag_ids(
        self, client: httpx.AsyncClient, tag_values: list[str]
    ) -> list[str]:
        unique_values = list(dict.fromkeys(v for v in tag_values if v))
        if not unique_values:
            return []
        async with self._get_tag_lock():
            await self._load_tag_cache(client)
            missing = [v for v in unique_values if v not in self._tag_id_cache]
            if missing:
                try:
                    resp = await client.put(
                        f"{self._api_base()}/api/tags",
                        headers=self._headers(),
                        json={"tags": missing},
                    )
                    if resp.status_code in (200, 201):
                        items = resp.json()
                        if isinstance(items, list):
                            for item in items:
                                if isinstance(item, dict) and item.get("value") and item.get("id"):
                                    self._tag_id_cache[str(item["value"])] = str(item["id"])
                    else:
                        self._log_http_issue("tags.upsert", resp)
                except Exception as exc:
                    logger.debug("Immich upsert tags failed: %s", exc)
            return [self._tag_id_cache[v] for v in unique_values if v in self._tag_id_cache]

    async def _apply_tags(
        self, client: httpx.AsyncClient, asset_id: str, tag_values: list[str]
    ) -> bool:
        if not self.settings.immich_sync_tags:
            return False
        tag_ids = await self._ensure_tag_ids(client, tag_values)
        if not tag_ids:
            return False
        try:
            resp = await client.put(
                f"{self._api_base()}/api/tags/assets",
                headers=self._headers(),
                json={"tagIds": tag_ids, "assetIds": [asset_id]},
            )
            if resp.status_code in (200, 201, 204):
                return True
            self._log_http_issue("tags.bulkTagAssets", resp)
        except Exception as exc:
            logger.debug("Immich tag asset failed id=%s: %s", asset_id, exc)
        return False

    async def _untag_assets(
        self, client: httpx.AsyncClient, tag_value: str, asset_ids: list[str]
    ) -> None:
        if not self.settings.immich_sync_tags or not asset_ids:
            return
        async with self._get_tag_lock():
            await self._load_tag_cache(client)
            tag_id = self._tag_id_cache.get(tag_value)
        if not tag_id:
            return
        try:
            resp = await client.request(
                "DELETE",
                f"{self._api_base()}/api/tags/{tag_id}/assets",
                headers=self._headers(),
                json={"ids": asset_ids},
            )
            if resp.status_code not in (200, 204):
                self._log_http_issue("tags.untagAssets", resp)
        except Exception as exc:
            logger.debug("Immich untag assets failed tag=%s: %s", tag_value, exc)

    async def _apply_guarded_description(
        self, client: httpx.AsyncClient, asset_id: str, target_desc: str
    ) -> bool:
        """Write darkroom metadata description only if empty or already managed (`Film Lab ·`)."""
        if not self.settings.immich_sync_description:
            return False
        info = await self._get_asset_info(client, asset_id)
        if info is None:
            return False
        exif_info = info.get("exifInfo") if isinstance(info.get("exifInfo"), dict) else {}
        current = str((exif_info or {}).get("description") or "")
        stripped = current.strip()
        if stripped and not stripped.startswith(MANAGED_DESCRIPTION_PREFIX):
            # Never overwrite a user-authored story or caption.
            return False
        if stripped == target_desc:
            return True
        try:
            resp = await client.put(
                f"{self._api_base()}/api/assets/{asset_id}",
                headers=self._headers(),
                json={"description": target_desc},
            )
            if resp.status_code in (200, 204):
                return True
            self._log_http_issue("assets.update", resp)
        except Exception as exc:
            logger.debug("Immich update description failed id=%s: %s", asset_id, exc)
        return False

    async def _remove_stale_filenames(
        self,
        client: httpx.AsyncClient,
        roll_slug: str,
        removed_filenames: list[str],
        *,
        remaining_master_filename: str | None = None,
        remaining_edition_filenames: list[str] | None = None,
        trigger_scan: bool = True,
    ) -> None:
        unique_removed = list(dict.fromkeys(name for name in removed_filenames if name))
        if not unique_removed:
            return
        removed_ids: list[str] = []
        for filename in unique_removed:
            aid = await self._search_asset_id(client, roll_slug, filename, use_cache=True)
            if aid:
                removed_ids.append(aid)
            self.link_resolver.invalidate(roll_slug, filename)

        if removed_ids:
            await self._remove_assets_from_album(client, removed_ids)
            if self.settings.immich_stack_editions:
                remaining_ids: list[str] = []
                if remaining_master_filename:
                    mid = await self._search_asset_id(
                        client, roll_slug, remaining_master_filename, use_cache=True
                    )
                    if mid:
                        remaining_ids.append(mid)
                for ename in remaining_edition_filenames or ():
                    eid = await self._search_asset_id(client, roll_slug, ename, use_cache=True)
                    if eid and eid not in remaining_ids:
                        remaining_ids.append(eid)
                for rid in removed_ids:
                    await self._detach_from_stack(client, rid, remaining_ids)

        if trigger_scan:
            await self._trigger_debounced_scan(client)

    async def _sync_frame_snapshot(
        self,
        client: httpx.AsyncClient,
        snap: _FrameSyncSnapshot,
        *,
        stale_filenames: list[str] | None = None,
        stale_roll_slug: str | None = None,
        trigger_scan: bool = True,
        poll: bool = True,
    ) -> tuple[str, bool]:
        """Return `(status, stacked)` where status is `'synced' | 'unindexed' | 'error'`."""
        if stale_filenames:
            await self._remove_stale_filenames(
                client,
                stale_roll_slug or snap.roll_slug,
                stale_filenames,
                trigger_scan=False,
            )

        if trigger_scan:
            await self._trigger_debounced_scan(client)

        resolved: list[tuple[BorderMode, str]] = []
        for edition, filename in snap.edition_filenames:
            aid = await self._wait_for_asset_id(client, snap.roll_slug, filename, poll=poll)
            if aid:
                resolved.append((edition, aid))

        if not resolved:
            return ("unindexed", False)

        master_id = next((aid for ed, aid in resolved if ed == "none"), None)
        edition_ids = [aid for ed, aid in resolved if ed != "none"]

        album_targets = (
            [aid for _, aid in resolved]
            if self.settings.immich_album_include_editions
            else ([master_id] if master_id else [])
        )
        if album_targets:
            await self._add_assets_to_album(client, album_targets)

        stacked = False
        if master_id:
            stacked = await self._reconcile_stack(client, master_id, edition_ids)

        for edition, aid in resolved:
            tags = build_frame_tags(snap.roll_title, snap.params.stock, edition)
            await self._apply_tags(client, aid, tags)
            expected_process_tag = next(
                (t for t in tags if t.startswith("FilmLab/Process/")), None
            )
            if expected_process_tag:
                for stale_tag in _ALL_PROCESS_TAGS:
                    if stale_tag != expected_process_tag:
                        await self._untag_assets(client, stale_tag, [aid])
            desc = build_frame_description(
                snap.roll_title,
                snap.frame_number,
                snap.params,
                edition,
                ai_caption=snap.ai_caption,
            )
            matched_filename = next(
                (fname for ed, fname in snap.edition_filenames if ed == edition), None
            )
            if matched_filename:
                print_file = self.settings.immich_prints_dir / snap.roll_slug / matched_filename
                await asyncio.to_thread(write_frame_xmp_sidecar, print_file, desc)
            await self._apply_guarded_description(client, aid, desc)

        return ("synced", stacked)

    def _load_frame_snapshot(self, frame_id: str) -> _FrameSyncSnapshot | None:
        with self.session_factory() as db:
            frame = db.get(Frame, frame_id)
            if frame is None:
                return None
            roll = db.get(Roll, frame.roll_id)
            if roll is None:
                return None
            return _snapshot_frame(frame, roll)

    def schedule_frame_sync(
        self,
        frame_id: str,
        *,
        stale_filenames: list[str] | None = None,
        roll_slug: str | None = None,
    ) -> None:
        if not self.is_enabled:
            return

        async def _job() -> None:
            snap = await asyncio.to_thread(self._load_frame_snapshot, frame_id)
            if snap is None:
                return
            try:
                async with self._client() as client:
                    await self._sync_frame_snapshot(
                        client,
                        snap,
                        stale_filenames=stale_filenames,
                        stale_roll_slug=roll_slug,
                        trigger_scan=True,
                        poll=True,
                    )
            except Exception as exc:
                logger.warning("Immich frame sync error frame=%s: %s", frame_id, exc)

        self._track_coro(_job())

    def schedule_edition_removal(
        self,
        roll_slug: str,
        removed_filenames: list[str],
        *,
        remaining_master_filename: str | None = None,
        remaining_edition_filenames: list[str] | None = None,
    ) -> None:
        if not self.is_enabled or not removed_filenames:
            return

        async def _job() -> None:
            try:
                async with self._client() as client:
                    await self._remove_stale_filenames(
                        client,
                        roll_slug,
                        removed_filenames,
                        remaining_master_filename=remaining_master_filename,
                        remaining_edition_filenames=remaining_edition_filenames,
                        trigger_scan=True,
                    )
            except Exception as exc:
                logger.warning("Immich edition removal error roll=%s: %s", roll_slug, exc)

        self._track_coro(_job())

    def schedule_roll_removal(self, roll_slug: str, removed_filenames: list[str]) -> None:
        if not self.is_enabled:
            return

        async def _job() -> None:
            try:
                async with self._client() as client:
                    asset_ids: list[str] = []
                    for filename in dict.fromkeys(f for f in removed_filenames if f):
                        aid = await self._search_asset_id(client, roll_slug, filename, use_cache=True)
                        if aid:
                            asset_ids.append(aid)
                    if asset_ids:
                        await self._remove_assets_from_album(client, asset_ids)
                    self.link_resolver.invalidate(roll_slug)
                    await self._trigger_debounced_scan(client)
            except Exception as exc:
                logger.warning("Immich roll removal error roll=%s: %s", roll_slug, exc)

        self._track_coro(_job())

    def schedule_roll_rename(self, roll_id: str, old_title: str, new_title: str) -> None:
        if not self.is_enabled or old_title == new_title:
            return

        async def _job() -> None:
            def _load_roll_snapshots() -> list[_FrameSyncSnapshot]:
                with self.session_factory() as db:
                    roll = db.scalar(
                        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
                    )
                    if roll is None:
                        return []
                    snaps: list[_FrameSyncSnapshot] = []
                    for frame in roll.frames:
                        snap = _snapshot_frame(frame, roll)
                        if snap is not None:
                            snaps.append(snap)
                    return snaps

            snaps = await asyncio.to_thread(_load_roll_snapshots)
            if not snaps:
                return
            old_roll_tag = f"FilmLab/Roll/{sanitize_tag_segment(old_title)}"
            new_roll_tag = f"FilmLab/Roll/{sanitize_tag_segment(new_title)}"
            try:
                async with self._client() as client:
                    all_ids: list[str] = []
                    resolved_entries: list[tuple[_FrameSyncSnapshot, BorderMode, str]] = []
                    for snap in snaps:
                        for edition, filename in snap.edition_filenames:
                            aid = await self._search_asset_id(
                                client, snap.roll_slug, filename, use_cache=True
                            )
                            if aid:
                                all_ids.append(aid)
                                resolved_entries.append((snap, edition, aid))
                    if old_roll_tag != new_roll_tag and all_ids:
                        await self._untag_assets(client, old_roll_tag, all_ids)
                    for snap, edition, aid in resolved_entries:
                        await self._apply_tags(client, aid, [new_roll_tag])
                        desc = build_frame_description(
                            new_title,
                            snap.frame_number,
                            snap.params,
                            edition,
                            ai_caption=snap.ai_caption,
                        )
                        matched_filename = next(
                            (fname for ed, fname in snap.edition_filenames if ed == edition), None
                        )
                        if matched_filename:
                            print_file = (
                                self.settings.immich_prints_dir / snap.roll_slug / matched_filename
                            )
                            await asyncio.to_thread(write_frame_xmp_sidecar, print_file, desc)
                        await self._apply_guarded_description(client, aid, desc)
            except Exception as exc:
                logger.warning("Immich roll rename sync error roll=%s: %s", roll_id, exc)

        self._track_coro(_job())

    def schedule_roll_captions_sync(self, roll_id: str) -> None:
        """Silently write AI frame captions to `.jpg.xmp` sidecars and update Immich descriptions."""
        if not self.is_enabled:
            return

        async def _job() -> None:
            def _load_roll_snapshots() -> list[_FrameSyncSnapshot]:
                with self.session_factory() as db:
                    roll = db.scalar(
                        select(Roll).options(selectinload(Roll.frames)).where(Roll.id == roll_id)
                    )
                    if roll is None:
                        return []
                    snaps: list[_FrameSyncSnapshot] = []
                    for frame in roll.frames:
                        snap = _snapshot_frame(frame, roll)
                        if snap is not None:
                            snaps.append(snap)
                    return snaps

            snaps = await asyncio.to_thread(_load_roll_snapshots)
            if not snaps:
                return
            try:
                async with self._client() as client:
                    for snap in snaps:
                        for edition, filename in snap.edition_filenames:
                            desc = build_frame_description(
                                snap.roll_title,
                                snap.frame_number,
                                snap.params,
                                edition,
                                ai_caption=snap.ai_caption,
                            )
                            print_file = self.settings.immich_prints_dir / snap.roll_slug / filename
                            await asyncio.to_thread(write_frame_xmp_sidecar, print_file, desc)
                            aid = await self._search_asset_id(
                                client, snap.roll_slug, filename, use_cache=True
                            )
                            if aid:
                                await self._apply_guarded_description(client, aid, desc)
            except Exception as exc:
                logger.warning("Immich caption sync error roll=%s: %s", roll_id, exc)

        self._track_coro(_job())

    async def get_status(self) -> ImmichStatusResponse:
        configured = bool(
            self.settings.immich_api_url.strip() and self.settings.immich_api_key.strip()
        )
        album_configured = bool(self.settings.immich_album_id.strip())
        configured_lib_id = self.settings.immich_library_id.strip() or None
        if not configured:
            return ImmichStatusResponse(
                configured=False,
                reachable=False,
                library_id=configured_lib_id,
                album_configured=album_configured,
                missing_permissions=list(REQUIRED_IMMICH_SYNC_PERMISSIONS),
            )

        server_version: str | None = None
        hdr_gainmap_supported = False
        granted: list[str] = []
        error_msg: str | None = None
        reachable = False
        library_id = configured_lib_id or self._library_id

        try:
            async with self._client() as client:
                ver_resp = await client.get(
                    f"{self._api_base()}/api/server/version",
                    headers={"Accept": "application/json"},
                )
                if ver_resp.status_code == 200:
                    reachable = True
                    ver = ver_resp.json()
                    if isinstance(ver, dict):
                        major = ver.get("major", "?")
                        server_version = f"v{major}.{ver.get('minor', '?')}.{ver.get('patch', '?')}"
                        try:
                            hdr_gainmap_supported = int(major) >= 4
                        except (TypeError, ValueError):
                            hdr_gainmap_supported = False
                else:
                    error_msg = f"HTTP {ver_resp.status_code} from /api/server/version"

                if reachable:
                    me_resp = await client.get(
                        f"{self._api_base()}/api/api-keys/me",
                        headers=self._headers(),
                    )
                    if me_resp.status_code == 200:
                        me = me_resp.json()
                        raw_perms = me.get("permissions", []) if isinstance(me, dict) else []
                        if isinstance(raw_perms, list):
                            granted = [str(p) for p in raw_perms]
                    else:
                        error_msg = f"HTTP {me_resp.status_code} from /api/api-keys/me"

                    if not library_id and ("all" in granted or "library.read" in granted):
                        library_id = await self._resolve_library_id(client)
        except Exception as exc:
            error_msg = str(exc)

        if "all" in granted:
            missing: list[str] = []
        else:
            granted_set = set(granted)
            missing = [p for p in REQUIRED_IMMICH_SYNC_PERMISSIONS if p not in granted_set]

        sync_ready = reachable and not missing and album_configured and bool(library_id)
        return ImmichStatusResponse(
            configured=True,
            reachable=reachable,
            server_version=server_version,
            library_id=library_id,
            album_configured=album_configured,
            sync_ready=sync_ready,
            hdr_gainmap_supported=hdr_gainmap_supported,
            granted_permissions=granted,
            missing_permissions=missing,
            error=error_msg,
        )

    async def backfill_all_prints(self, db: Session) -> ImmichBackfillResponse:
        """Idempotently backfill album membership, stacks, tags, and descriptions for existing prints."""
        rolls = db.scalars(select(Roll).options(selectinload(Roll.frames))).all()
        snapshots: list[_FrameSyncSnapshot] = []
        for roll in rolls:
            for frame in roll.frames:
                snap = _snapshot_frame(frame, roll)
                if snap is not None:
                    snapshots.append(snap)

        if not snapshots or not self.is_enabled:
            return ImmichBackfillResponse(
                total_frames=len(snapshots),
                synced_frames=0,
                stacked_frames=0,
                skipped_unindexed=len(snapshots),
                errors=0,
            )

        sem = asyncio.Semaphore(3)
        synced = 0
        stacked = 0
        skipped = 0
        errors = 0

        async with self._client() as client:
            async def _worker(snap: _FrameSyncSnapshot) -> None:
                nonlocal synced, stacked, skipped, errors
                async with sem:
                    try:
                        status_tag, did_stack = await self._sync_frame_snapshot(
                            client,
                            snap,
                            trigger_scan=False,
                            poll=False,
                        )
                        if status_tag == "synced":
                            synced += 1
                            if did_stack:
                                stacked += 1
                        elif status_tag == "unindexed":
                            skipped += 1
                        else:
                            errors += 1
                    except Exception as exc:
                        logger.warning("Immich backfill error frame=%s: %s", snap.frame_id, exc)
                        errors += 1

            await asyncio.gather(*[_worker(s) for s in snapshots])

        return ImmichBackfillResponse(
            total_frames=len(snapshots),
            synced_frames=synced,
            stacked_frames=stacked,
            skipped_unindexed=skipped,
            errors=errors,
        )
