"""Lightweight read-only Immich asset deep-link resolver with short in-memory TTL cache."""

from __future__ import annotations

import logging
import time

import httpx

from app.config import Settings
from app.schemas import BorderMode, ImmichLinkResponse

logger = logging.getLogger(__name__)

_CACHE_TTL_SECONDS = 120.0
_REQUEST_TIMEOUT_SECONDS = 3.0


def build_external_asset_path(settings: Settings, roll_slug: str, filename: str) -> str:
    """Build the canonical Immich external-library `originalPath` for a synced file."""
    mount_prefix = settings.immich_external_mount_prefix.strip().rstrip("/")
    return f"{mount_prefix}/{roll_slug}/{filename}" if mount_prefix else f"{roll_slug}/{filename}"


class ImmichLinkResolver:
    """Resolve `immich://asset?id=...` via read-only Immich API, falling back to `immich://album?id=...`."""

    def __init__(
        self,
        *,
        ttl_seconds: float = _CACHE_TTL_SECONDS,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._ttl_seconds = max(1.0, ttl_seconds)
        self._transport = transport
        # Maps "{roll_slug}/{filename}" -> (asset_id, monotonic_expires_at)
        self._cache: dict[str, tuple[str, float]] = {}

    def invalidate(self, roll_slug: str, filename: str | None = None) -> None:
        """Drop cached asset IDs for a frame file or an entire roll."""
        if filename is not None:
            self._cache.pop(f"{roll_slug}/{filename}", None)
            return
        prefix = f"{roll_slug}/"
        stale_keys = [k for k in self._cache if k.startswith(prefix)]
        for key in stale_keys:
            self._cache.pop(key, None)

    def get_cached_asset_id(self, roll_slug: str, filename: str) -> str | None:
        """Return a fresh cached Immich asset ID, popping expired entries."""
        cache_key = f"{roll_slug}/{filename}"
        cached = self._cache.get(cache_key)
        if cached is None:
            return None
        asset_id, expires_at = cached
        if time.monotonic() < expires_at:
            return asset_id
        self._cache.pop(cache_key, None)
        return None

    def put_cached_asset_id(self, roll_slug: str, filename: str, asset_id: str) -> None:
        """Warm the shared deep-link cache immediately after background library sync."""
        clean_id = asset_id.strip()
        if not clean_id:
            return
        self._cache[f"{roll_slug}/{filename}"] = (clean_id, time.monotonic() + self._ttl_seconds)

    def album_url(self, settings: Settings) -> str | None:
        album_id = settings.immich_album_id.strip()
        if not album_id:
            return None
        return f"immich://album?id={album_id}"

    async def resolve(
        self,
        settings: Settings,
        *,
        roll_slug: str,
        filename: str | None,
        edition: BorderMode,
    ) -> ImmichLinkResponse:
        album_url = self.album_url(settings)
        api_url = settings.immich_api_url.strip().rstrip("/")
        api_key = settings.immich_api_key.strip()

        if not album_url and (not api_url or not api_key):
            return ImmichLinkResponse(
                configured=False,
                status="unconfigured",
                album_url=None,
                asset_url=None,
                edition=edition,
            )

        if not filename or not api_url or not api_key:
            return ImmichLinkResponse(
                configured=True,
                status="pending",
                album_url=album_url,
                asset_url=None,
                edition=edition,
            )

        cached_id = self.get_cached_asset_id(roll_slug, filename)
        if cached_id is not None:
            return ImmichLinkResponse(
                configured=True,
                status="indexed",
                album_url=album_url,
                asset_url=f"immich://asset?id={cached_id}",
                edition=edition,
            )

        original_path = build_external_asset_path(settings, roll_slug, filename)
        endpoint = f"{api_url}/api/search/metadata"

        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(_REQUEST_TIMEOUT_SECONDS),
                transport=self._transport,
            ) as client:
                resp = await client.post(
                    endpoint,
                    headers={"x-api-key": api_key, "Accept": "application/json"},
                    json={"originalPath": original_path},
                )
            if resp.status_code != 200:
                logger.debug(
                    "Immich metadata search returned HTTP %s for path=%s",
                    resp.status_code,
                    original_path,
                )
                return ImmichLinkResponse(
                    configured=True,
                    status="pending",
                    album_url=album_url,
                    asset_url=None,
                    edition=edition,
                )
            payload = resp.json()
            items = (
                payload.get("assets", {}).get("items", [])
                if isinstance(payload, dict)
                else []
            )
            if items and isinstance(items[0], dict):
                asset_id = str(items[0].get("id") or "").strip()
                if asset_id:
                    self.put_cached_asset_id(roll_slug, filename, asset_id)
                    return ImmichLinkResponse(
                        configured=True,
                        status="indexed",
                        album_url=album_url,
                        asset_url=f"immich://asset?id={asset_id}",
                        edition=edition,
                    )
        except Exception as exc:
            logger.debug("Immich metadata search failed for path=%s: %s", original_path, exc)

        return ImmichLinkResponse(
            configured=True,
            status="pending",
            album_url=album_url,
            asset_url=None,
            edition=edition,
        )
