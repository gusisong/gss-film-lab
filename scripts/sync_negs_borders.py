#!/usr/bin/env python3
"""Sync authentic 35mm film strip borders from noahhaasis/negs (ADR-014).

Downloads `data/borders/35mm/full/<upstream_name>.png` (and `generic.png`) at pinned
commit `91bf26d8420ce77f8a6cd957af82519fdc088b91`, resizes to 760x700 (exact 38:35
ISO 1007 pitch-to-height ratio, 20 px/mm) with RGBA transparency preserved, and writes
WebP assets to `frontend/public/borders/35mm/<stock_id>.webp` + `ATTRIBUTION.txt`.
"""

from __future__ import annotations

import io
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from modal_worker import NEGS_COMMIT  # noqa: E402
from modal_worker.schema import STOCK_CATALOG  # noqa: E402

OUT_DIR = REPO_ROOT / "frontend" / "public" / "borders" / "35mm"
TARGET_SIZE = (760, 700)
RAW_BASE = (
    f"https://raw.githubusercontent.com/noahhaasis/negs/{NEGS_COMMIT}/data/borders/35mm/full"
)


def _download_bytes(url: str) -> bytes:
    proxy_candidates = [
        os.environ.get("HTTPS_PROXY", "").strip(),
        os.environ.get("https_proxy", "").strip(),
        "http://127.0.0.1:7897",
    ]
    last_exc: Exception | None = None
    # Try direct first, then local proxy fallback if needed.
    for proxy in [None, *[p for p in proxy_candidates if p]]:
        try:
            if proxy:
                handler = urllib.request.ProxyHandler({"http": proxy, "https": proxy})
                opener = urllib.request.build_opener(handler)
            else:
                opener = urllib.request.build_opener()
            req = urllib.request.Request(url, headers={"User-Agent": "gss-film-lab/1.0"})
            with opener.open(req, timeout=30) as resp:
                if resp.status == 200:
                    return resp.read()
        except Exception as exc:
            last_exc = exc
    raise RuntimeError(f"Failed to download {url}: {last_exc}")


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    targets: list[tuple[str, str]] = [
        (stock_id, meta.upstream_name) for stock_id, meta in STOCK_CATALOG.items()
    ]
    targets.append(("generic", "generic"))

    for idx, (stock_id, upstream_name) in enumerate(targets, start=1):
        url = f"{RAW_BASE}/{upstream_name}.png"
        raw_bytes = _download_bytes(url)
        with Image.open(io.BytesIO(raw_bytes)) as im:
            rgba = im.convert("RGBA")
            resized = rgba.resize(TARGET_SIZE, Image.Resampling.LANCZOS)
            out_path = OUT_DIR / f"{stock_id}.webp"
            resized.save(out_path, format="WEBP", quality=90, method=6)
        print(f"[{idx}/{len(targets)}] {stock_id}.webp <- {upstream_name}.png ({TARGET_SIZE[0]}x{TARGET_SIZE[1]})")

    attribution = f"""35mm Film Strip Border Assets — Attribution & License

Source: noahhaasis/negs (commit {NEGS_COMMIT})
Path:   data/borders/35mm/full/*.png (resized to 760x700 WebP, exact 38:35 ISO 1007 pitch)
Gate:   data/borders/35mm/frames.json window = [0.026316, 0.157143, 0.947368, 0.685714]
Base Scan Attribution:
  "135 film. Konica VX 10. DX encoding" by Dmitry Makeev, CC BY-SA 4.0
  https://commons.wikimedia.org/wiki/File:135_film._Konica_VX_10._DX_encoding.jpg
License: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)
"""
    (OUT_DIR / "ATTRIBUTION.txt").write_text(attribution, encoding="utf-8")
    print(f"Done: {len(targets)} border WebP files written to {OUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
