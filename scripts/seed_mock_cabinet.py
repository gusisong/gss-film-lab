#!/usr/bin/env python3
"""Reversible mock canister + virtual frame seeder for dry-cabinet 3D & lighting inspection.

Safety & Reversibility:
- Every seeded roll uses deterministic id ``mockcabinet0001``..``mockcabinet0024`` and
  slug prefix ``mock-cabinet-``.
- Assets are stored strictly inside ``<data_root>/rolls/mock-cabinet-*``.
- ``--cleanup`` removes ONLY ``WHERE slug LIKE 'mock-cabinet-%'`` (cascade-deleting
  their frames) and matching ``mock-cabinet-*`` asset directories, leaving all real
  rolls, frames, and ledger records untouched.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import shutil
import sqlite3
from pathlib import Path

from PIL import Image, ImageDraw

MOCK_SLUG_PREFIX = "mock-cabinet-"

# 24 diverse rolls spanning 2026-11, 2026-10, 2026-09, 2026-08 (6 rolls/month),
# exclusively using the 14 newly normalized retro stocks plus 1 undeveloped matte-black roll.
MOCK_ROLL_SPECS: list[dict[str, object]] = [
    # 2026-11 (6 rolls)
    {
        "title": "Kyoto Maple · Provia 100F",
        "stock": "fuji_provia_100f",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-11-24 16:15:00",
        "frames": 12,
        "palette": ((46, 72, 108), (218, 128, 72)),
    },
    {
        "title": "Kamogawa Dusk · Portra 400",
        "stock": "kodak_portra_400",
        "locked": True,
        "rating": "over_2_3",
        "process": "normal",
        "date": "2026-11-20 17:32:00",
        "frames": 8,
        "palette": ((74, 88, 102), (228, 174, 118)),
    },
    {
        "title": "Shinjuku Neon · CineStill 800T",
        "stock": "cinestill_800t",
        "locked": True,
        "rating": "box",
        "process": "push_1",
        "date": "2026-11-16 21:08:00",
        "frames": 10,
        "palette": ((18, 36, 68), (224, 96, 84)),
    },
    {
        "title": "Ginza Rain · HP5 Plus",
        "stock": "ilford_hp5_plus",
        "locked": True,
        "rating": "box",
        "process": "push_1",
        "date": "2026-11-12 19:20:00",
        "frames": 6,
        "palette": ((32, 32, 32), (206, 204, 198)),
        "bw": True,
    },
    {
        "title": "Hakone Fog · Velvia 50",
        "stock": "fuji_velvia_50",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-11-08 07:45:00",
        "frames": 9,
        "palette": ((28, 66, 62), (214, 102, 114)),
    },
    {
        "title": "Uji Morning · Latent",
        "stock": "kodak_portra_160",
        "locked": False,
        "rating": "box",
        "process": "normal",
        "date": "2026-11-03 09:10:00",
        "frames": 6,
        "palette": ((64, 52, 42), (186, 146, 98)),
    },
    # 2026-10 (6 rolls)
    {
        "title": "Enoshima Noon · Ektar 100",
        "stock": "kodak_ektar_100",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-10-27 13:40:00",
        "frames": 10,
        "palette": ((28, 76, 128), (232, 134, 74)),
    },
    {
        "title": "Nara Shrine · E100",
        "stock": "kodak_ektachrome_e100",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-10-22 10:15:00",
        "frames": 8,
        "palette": ((38, 68, 104), (196, 168, 124)),
    },
    {
        "title": "Setouchi Ferry · Gold 200",
        "stock": "kodak_gold_200",
        "locked": True,
        "rating": "over_2_3",
        "process": "normal",
        "date": "2026-10-18 16:50:00",
        "frames": 7,
        "palette": ((86, 98, 108), (236, 186, 102)),
    },
    {
        "title": "Shimokitazawa · Portra 160",
        "stock": "kodak_portra_160",
        "locked": True,
        "rating": "over_2_3",
        "process": "normal",
        "date": "2026-10-12 20:42:00",
        "frames": 11,
        "palette": ((62, 74, 88), (222, 178, 128)),
    },
    {
        "title": "Aoyama Alley · Tri-X 400",
        "stock": "kodak_trix_400",
        "locked": True,
        "rating": "box",
        "process": "push_2",
        "date": "2026-10-07 15:25:00",
        "frames": 6,
        "palette": ((24, 24, 24), (214, 210, 202)),
        "bw": True,
    },
    {
        "title": "Kobe Harbor · Pro 400H",
        "stock": "fuji_pro_400h",
        "locked": True,
        "rating": "over_1",
        "process": "normal",
        "date": "2026-10-02 17:18:00",
        "frames": 8,
        "palette": ((58, 76, 98), (232, 162, 110)),
    },
    # 2026-09 (6 rolls)
    {
        "title": "Biei Hills · Pro 400H",
        "stock": "fuji_pro_400h",
        "locked": True,
        "rating": "over_2_3",
        "process": "normal",
        "date": "2026-09-25 11:20:00",
        "frames": 9,
        "palette": ((68, 108, 112), (218, 206, 178)),
    },
    {
        "title": "Otaru Canal · UltraMax 400",
        "stock": "kodak_ultramax_400",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-09-19 18:10:00",
        "frames": 8,
        "palette": ((44, 58, 84), (226, 156, 96)),
    },
    {
        "title": "Sapporo Tram · Superia 400",
        "stock": "fuji_superia_xtra_400",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-09-15 14:05:00",
        "frames": 6,
        "palette": ((48, 86, 78), (212, 168, 134)),
    },
    {
        "title": "Kanazawa Castle · HP5 Plus",
        "stock": "ilford_hp5_plus",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-09-10 09:50:00",
        "frames": 8,
        "palette": ((38, 38, 38), (196, 194, 188)),
        "bw": True,
    },
    {
        "title": "Takayama Dawn · Gold 200",
        "stock": "kodak_gold_200",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-09-05 06:40:00",
        "frames": 7,
        "palette": ((62, 74, 88), (222, 178, 128)),
    },
    {
        "title": "Nagasaki Slope · Phoenix 200",
        "stock": "harman_phoenix_200",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-09-01 16:30:00",
        "frames": 6,
        "palette": ((62, 34, 48), (236, 132, 68)),
    },
    # 2026-08 (6 rolls)
    {
        "title": "Atami Pier · Portra 160",
        "stock": "kodak_portra_160",
        "locked": True,
        "rating": "over_2_3",
        "process": "normal",
        "date": "2026-08-26 15:10:00",
        "frames": 10,
        "palette": ((84, 114, 132), (232, 198, 162)),
    },
    {
        "title": "Yokohama Midnight · Tri-X 400",
        "stock": "kodak_trix_400",
        "locked": True,
        "rating": "box",
        "process": "push_1",
        "date": "2026-08-21 22:15:00",
        "frames": 6,
        "palette": ((20, 20, 22), (188, 186, 180)),
        "bw": True,
    },
    {
        "title": "Izu Coast · UltraMax 400",
        "stock": "kodak_ultramax_400",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-08-16 14:40:00",
        "frames": 8,
        "palette": ((36, 88, 136), (234, 174, 92)),
    },
    {
        "title": "Karuizawa Woods · Superia 400",
        "stock": "fuji_superia_xtra_400",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-08-11 10:25:00",
        "frames": 7,
        "palette": ((44, 82, 60), (206, 186, 136)),
    },
    {
        "title": "Matsumoto Noon · Ektar 100",
        "stock": "kodak_ektar_100",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-08-06 12:15:00",
        "frames": 8,
        "palette": ((56, 86, 116), (228, 194, 146)),
    },
    {
        "title": "Odaiba Dusk · CineStill 800T",
        "stock": "cinestill_800t",
        "locked": True,
        "rating": "box",
        "process": "normal",
        "date": "2026-08-02 19:05:00",
        "frames": 6,
        "palette": ((26, 48, 76), (218, 142, 92)),
    },
]


def _slugify(idx: int, title: str) -> str:
    cleaned = "".join(ch.lower() if ch.isalnum() else "-" for ch in title)
    parts = [p for p in cleaned.split("-") if p]
    return f"{MOCK_SLUG_PREFIX}{idx:02d}-{'-'.join(parts)[:36]}"


def _render_jpeg_bytes(
    size: tuple[int, int],
    c_top: tuple[int, int, int],
    c_bottom: tuple[int, int, int],
    seed: int,
    *,
    is_latent: bool,
    is_bw: bool,
) -> bytes:
    w, h = size
    img = Image.new("RGB", (w, h))
    draw = ImageDraw.Draw(img)

    if is_latent:
        top = (28, 18, 10)
        bot = (132, 78, 30)
    else:
        top, bot = c_top, c_bottom

    # Vertical atmospheric sky-to-horizon gradient
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top[0] + (bot[0] - top[0]) * t)
        g = int(top[1] + (bot[1] - top[1]) * t)
        b = int(top[2] + (bot[2] - top[2]) * t)
        if is_bw and not is_latent:
            lum = int(0.299 * r + 0.587 * g + 0.114 * b)
            r = g = b = lum
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Minimal architectural / horizon silhouette varying with frame seed
    horizon_y = int(h * (0.56 + ((seed % 5) - 2) * 0.03))
    sil_color = (26, 17, 10) if is_latent else ((18, 18, 18) if is_bw else (20, 18, 16))
    draw.rectangle([(0, horizon_y), (w, h)], fill=sil_color)

    # Sun/lantern highlight circle + foreground pillar
    cx = int(w * (0.28 + ((seed * 17) % 45) / 100.0))
    cy = int(horizon_y - h * 0.16)
    rad = max(10, int(min(w, h) * 0.09))
    glow = (196, 128, 56) if is_latent else ((218, 214, 206) if is_bw else (244, 212, 164))
    draw.ellipse([(cx - rad, cy - rad), (cx + rad, cy + rad)], fill=glow)

    pillar_x = int(w * (0.68 - ((seed * 11) % 35) / 100.0))
    pillar_w = max(8, int(w * 0.06))
    draw.rectangle([(pillar_x, int(h * 0.28)), (pillar_x + pillar_w, horizon_y)], fill=sil_color)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=82, optimize=True)
    return buf.getvalue()


def cleanup_mock_data(db_path: Path, data_root: Path) -> tuple[int, int]:
    """Delete only mock-cabinet-* rolls/frames and their asset directories."""
    removed_dirs = 0
    rolls_dir = data_root / "rolls"
    if rolls_dir.exists():
        for entry in rolls_dir.iterdir():
            if entry.is_dir() and entry.name.startswith(MOCK_SLUG_PREFIX):
                shutil.rmtree(entry, ignore_errors=True)
                removed_dirs += 1

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        cur = conn.execute(
            "DELETE FROM rolls WHERE slug LIKE ?",
            (f"{MOCK_SLUG_PREFIX}%",),
        )
        removed_rows = cur.rowcount or 0
        conn.commit()
    finally:
        conn.close()

    return removed_rows, removed_dirs


def purge_old_non_mock_rolls(db_path: Path, data_root: Path) -> tuple[int, int]:
    """Delete pre-existing non-mock test rolls and their roll asset dirs, keeping ledger & backups."""
    removed_dirs = 0
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        slugs = [
            row[0]
            for row in conn.execute(
                "SELECT slug FROM rolls WHERE slug NOT LIKE ?",
                (f"{MOCK_SLUG_PREFIX}%",),
            ).fetchall()
        ]
        rolls_dir = data_root / "rolls"
        for slug in slugs:
            target = rolls_dir / slug
            if target.exists() and target.is_dir():
                shutil.rmtree(target, ignore_errors=True)
                removed_dirs += 1
        cur = conn.execute(
            "DELETE FROM rolls WHERE slug NOT LIKE ?",
            (f"{MOCK_SLUG_PREFIX}%",),
        )
        removed_rows = cur.rowcount or 0
        conn.commit()
    finally:
        conn.close()

    return removed_rows, removed_dirs


def seed_mock_data(db_path: Path, data_root: Path) -> tuple[int, int]:
    """Idempotently seed 24 diverse mock rolls with pre-loaded virtual frames."""
    cleanup_mock_data(db_path, data_root)

    conn = sqlite3.connect(str(db_path))
    conn.execute("PRAGMA foreign_keys = ON;")

    rolls_inserted = 0
    frames_inserted = 0

    try:
        for idx, spec in enumerate(MOCK_ROLL_SPECS, start=1):
            roll_id = f"mockcabinet{idx:04d}"
            title = str(spec["title"])
            slug = _slugify(idx, title)
            stock = str(spec["stock"])
            locked = bool(spec["locked"])
            rating = str(spec["rating"])
            process_mode = str(spec["process"])
            base_dt = str(spec["date"])
            frame_count = int(spec["frames"])  # type: ignore[arg-type]
            c_top, c_bot = spec["palette"]  # type: ignore[misc]
            is_bw = bool(spec.get("bw", False))

            roll_dir = data_root / "rolls" / slug
            latent_dir = roll_dir / "latent"
            contact_dir = roll_dir / "contact"
            latent_dir.mkdir(parents=True, exist_ok=True)
            contact_dir.mkdir(parents=True, exist_ok=True)

            created_ts = f"{base_dt}.000000"
            conn.execute(
                """
                INSERT INTO rolls (
                    id, slug, title, default_stock, stock_locked,
                    exposure_rating, process_mode, auto_created, raw_purged,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
                """,
                (
                    roll_id,
                    slug,
                    title,
                    stock,
                    1 if locked else 0,
                    rating,
                    process_mode,
                    created_ts,
                    created_ts,
                ),
            )
            rolls_inserted += 1

            # Cache rendered JPEGs per orientation (landscape / portrait) within this roll
            # to keep disk footprint tiny and seeding fast.
            asset_cache: dict[tuple[bool, bool, bool], bytes] = {}

            def get_bytes(portrait: bool, thumb: bool, latent: bool, seed_val: int) -> bytes:
                key = (portrait, thumb, latent)
                if key not in asset_cache:
                    if thumb:
                        sz = (214, 320) if portrait else (320, 214)
                    else:
                        sz = (400, 600) if portrait else (600, 400)
                    asset_cache[key] = _render_jpeg_bytes(
                        sz,
                        c_top,
                        c_bot,
                        seed_val,
                        is_latent=latent,
                        is_bw=is_bw,
                    )
                return asset_cache[key]

            date_prefix = base_dt[:14]  # YYYY-MM-DD HH:
            for f_idx in range(1, frame_count + 1):
                frame_id = f"mockframe{idx:02d}{f_idx:02d}"
                portrait = (f_idx % 4 == 0)
                w, h = (3992, 5976) if portrait else (5976, 3992)
                stem = f"L100{idx:02d}{f_idx:02d}"
                filename = f"{stem}.DNG"
                sha256 = hashlib.sha256(f"{roll_id}:{f_idx}".encode("utf-8")).hexdigest()
                captured_at = f"{date_prefix}{10 + f_idx:02d}:{(f_idx * 7) % 60:02d}"

                latent_rel = f"rolls/{slug}/latent/{stem}.jpg"
                latent_thumb_rel = f"rolls/{slug}/latent/{stem}_thumb.jpg"
                (data_root / latent_rel).write_bytes(get_bytes(portrait, False, True, idx + f_idx))
                (data_root / latent_thumb_rel).write_bytes(
                    get_bytes(portrait, True, True, idx + f_idx)
                )

                if locked:
                    status = "print_ready" if f_idx <= 2 else "contact_ready"
                    contact_rel = f"rolls/{slug}/contact/{stem}.jpg"
                    contact_thumb_rel = f"rolls/{slug}/contact/{stem}_thumb.jpg"
                    contact_bytes = get_bytes(portrait, False, False, idx + f_idx)
                    (data_root / contact_rel).write_bytes(contact_bytes)
                    (data_root / contact_thumb_rel).write_bytes(
                        get_bytes(portrait, True, False, idx + f_idx)
                    )
                    print_rel = contact_rel if status == "print_ready" else None
                    border_status = "ready" if status == "print_ready" else "none"
                    compute_sec = 3.2
                else:
                    status = "latent_ready"
                    contact_rel = None
                    contact_thumb_rel = None
                    print_rel = None
                    border_status = "none"
                    compute_sec = None

                params_json = json.dumps(
                    {
                        "stock": stock,
                        "exposure_rating": rating,
                        "process_mode": process_mode,
                        "lens_filter": {"diffusion": "none", "color_temp": "none"},
                        "exposure_ev": 0.0,
                    },
                    separators=(",", ":"),
                )

                conn.execute(
                    """
                    INSERT INTO frames (
                        id, roll_id, frame_index, frame_number, original_filename,
                        sha256, file_size_bytes, camera_model, lens_model, lens_code_6bit,
                        shutter_speed, aperture, iso, captured_at, width, height,
                        selected_for_print, params_json, status, print_dirty, render_generation,
                        raw_relpath, latent_relpath, latent_thumb_relpath,
                        contact_relpath, contact_thumb_relpath, print_relpath,
                        print_35mm_relpath, border_35mm_status, recipe_relpath,
                        last_compute_seconds, last_error, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, ?, ?,
                        ?, ?, 'Leica M10', 'Summicron-M 35mm f/2 ASPH.', '11879',
                        ?, ?, 200, ?, ?, ?,
                        ?, ?, ?, 0, 1,
                        NULL, ?, ?,
                        ?, ?, ?,
                        NULL, ?, NULL,
                        ?, NULL, ?, ?
                    )
                    """,
                    (
                        frame_id,
                        roll_id,
                        f_idx,
                        f"{f_idx:02d}A",
                        filename,
                        sha256,
                        28_400_000,
                        "1/250s" if f_idx % 2 == 0 else "1/60s",
                        "f/2.8" if f_idx % 2 == 0 else "f/2",
                        captured_at,
                        w,
                        h,
                        1 if f_idx != 5 else 0,
                        params_json,
                        status,
                        latent_rel,
                        latent_thumb_rel,
                        contact_rel,
                        contact_thumb_rel,
                        print_rel,
                        border_status,
                        compute_sec,
                        created_ts,
                        created_ts,
                    ),
                )
                frames_inserted += 1

        conn.commit()
    finally:
        conn.close()

    return rolls_inserted, frames_inserted


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed or clean up reversible mock dry-cabinet rolls.")
    parser.add_argument("--db", type=Path, default=Path("/data/db/lab.sqlite"), help="SQLite DB path")
    parser.add_argument("--data-root", type=Path, default=Path("/data"), help="Data root directory")
    parser.add_argument(
        "--purge-old-rolls",
        action="store_true",
        help="Also remove pre-existing non-mock rolls (preserves modal_usage_ledger & backups)",
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--seed", action="store_true", help="Idempotently seed 24 mock rolls")
    group.add_argument("--cleanup", action="store_true", help="Remove only mock-cabinet-* rolls & files")
    args = parser.parse_args()

    if args.purge_old_rolls:
        old_rows, old_dirs = purge_old_non_mock_rolls(args.db, args.data_root)
        print(f"Purged {old_rows} old non-mock roll(s) and {old_dirs} asset dir(s).")

    if args.cleanup:
        rows, dirs = cleanup_mock_data(args.db, args.data_root)
        print(f"Cleaned up {rows} mock roll(s) and {dirs} asset dir(s).")
    elif args.seed:
        rolls_n, frames_n = seed_mock_data(args.db, args.data_root)
        print(f"Seeded {rolls_n} mock roll(s) and {frames_n} virtual frame(s).")


if __name__ == "__main__":
    main()
