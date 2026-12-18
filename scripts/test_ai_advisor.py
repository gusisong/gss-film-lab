#!/usr/bin/env python3
"""Standalone CLI to inspect available Gemini models and test Stage 2E vision recommendations.

Usage examples:
  # 1. List available generateContent models in your Google AI Studio account
  .venv/bin/python scripts/test_ai_advisor.py --list-models

  # 2. Test vision recommendation on a directory of real M10 DNGs (up to 36 frames -> 1-4 sheets)
  .venv/bin/python scripts/test_ai_advisor.py --dng-dir /path/to/dngs --model gemini-3-flash-preview --thinking-level low

  # 3. Smoke test with synthetic colorful test frames (no real DNG folder needed)
  .venv/bin/python scripts/test_ai_advisor.py --synthetic 18 --model gemini-2.5-flash --save-sheets scratch/ai_sheets
"""

from __future__ import annotations

import argparse
import asyncio
import io
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _load_dotenv(env_path: Path) -> None:
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if (val.startswith("'") and val.endswith("'")) or (val.startswith('"') and val.endswith('"')):
            val = val[1:-1]
        if key and key not in os.environ:
            os.environ[key] = val


def _build_synthetic_frames(tmp_dir: Path, count: int) -> list[SimpleNamespace]:
    palettes = [
        ((232, 168, 92), "2026:12:12 16:45:00", "f/2", "1/500s", 100),
        ((64, 118, 176), "2026:12:12 13:15:00", "f/5.6", "1/1000s", 100),
        ((38, 42, 68), "2026:12:12 20:30:00", "f/2", "1/60s", 1600),
        ((205, 112, 96), "2026:12:12 17:20:00", "f/2.8", "1/250s", 200),
    ]
    frames: list[SimpleNamespace] = []
    for idx in range(1, count + 1):
        bg, dt, ap, sh, iso = palettes[(idx - 1) % len(palettes)]
        is_portrait = idx % 4 == 0
        size = (600, 900) if is_portrait else (900, 600)
        img = Image.new("RGB", size, bg)
        draw = ImageDraw.Draw(img)
        draw.ellipse(
            [size[0] // 4, size[1] // 4, size[0] * 3 // 4, size[1] * 3 // 4],
            fill=(245, 224, 185),
        )
        draw.rectangle([24, 24, size[0] - 24, size[1] - 24], outline=(255, 255, 255), width=4)
        rel = f"frame_{idx:02d}.jpg"
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        (tmp_dir / rel).write_bytes(buf.getvalue())
        frames.append(
            SimpleNamespace(
                frame_index=idx,
                frame_number=f"{idx:02d}A",
                raw_relpath=None,
                latent_relpath=rel,
                camera_model="Leica M10",
                lens_model="SUMMICRON-M 1:2/35 ASPH.",
                lens_code_6bit="11879",
                captured_at=dt,
                aperture=ap,
                shutter_speed=sh,
                iso=iso,
            )
        )
    return frames


def _build_real_dng_frames(dng_dir: Path) -> list[SimpleNamespace]:
    from app.services.dng_validator import validate_and_inspect_dng

    files = sorted(
        p for p in dng_dir.iterdir() if p.is_file() and p.suffix.lower() == ".dng"
    )[:36]
    if not files:
        raise SystemExit(f"No .DNG files found in {dng_dir}")

    frames: list[SimpleNamespace] = []
    for idx, p in enumerate(files, start=1):
        meta = validate_and_inspect_dng(p)
        frames.append(
            SimpleNamespace(
                frame_index=idx,
                frame_number=f"{idx:02d}A",
                raw_relpath=p.name,
                latent_relpath=None,
                camera_model=meta.camera_model,
                lens_model=meta.lens_model,
                lens_code_6bit=meta.lens_code_6bit,
                captured_at=meta.captured_at,
                aperture=meta.aperture,
                shutter_speed=meta.shutter_speed,
                iso=meta.iso,
            )
        )
    return frames


async def _run_list_models(settings) -> None:
    from app.services.ai_advisor import list_gemini_models

    models = await list_gemini_models(settings)
    print(f"\nFound {len(models)} generateContent models in your Gemini AI Studio account:\n")
    print(f"{'MODEL ID':<38} {'IN_TOK':>9} {'OUT_TOK':>9}  DISPLAY NAME")
    print("-" * 88)
    for m in models:
        mid = m["id"]
        in_tok = str(m.get("input_token_limit") or "-")
        out_tok = str(m.get("output_token_limit") or "-")
        tag = " *" if ("flash" in mid or "pro" in mid) and "gemini" in mid else ""
        print(f"{mid:<38} {in_tok:>9} {out_tok:>9}  {m['display_name']}{tag}")
    print("\n(* = common multimodal vision candidates)\n")


async def _run_vision_test(args: argparse.Namespace, settings) -> None:
    from app.services.ai_advisor import (
        build_roll_color_contact_sheets,
        build_roll_exif_summary,
        collect_roll_scene_telemetry,
        recommend_roll_stocks,
    )

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        if args.dng_dir:
            data_root = Path(args.dng_dir).resolve()
            frames = _build_real_dng_frames(data_root)
            roll_title = data_root.name
        else:
            data_root = tmp_path
            frames = _build_synthetic_frames(data_root, max(1, min(36, args.synthetic)))
            roll_title = f"Synthetic Roll ({len(frames)}f)"

        sheets = build_roll_color_contact_sheets(frames, data_root)
        scene_telemetry = collect_roll_scene_telemetry(frames, data_root)
        total_kb = sum(len(s) for s in sheets) / 1024.0
        print(f"Prepared {len(sheets)} color contact sheet(s) for {len(frames)} frames ({total_kb:.1f} KiB total)")

        if args.save_sheets:
            out_dir = Path(args.save_sheets)
            out_dir.mkdir(parents=True, exist_ok=True)
            for idx, sheet in enumerate(sheets, start=1):
                out_file = out_dir / f"sheet_{idx}.jpg"
                out_file.write_bytes(sheet)
                print(f"Saved {out_file}")

        print("\n=== EXIF SUMMARY ===")
        print(build_roll_exif_summary(roll_title, frames, scene_telemetry=scene_telemetry))

        rec, meta = await recommend_roll_stocks(
            settings,
            roll_title,
            frames,
            sheets,
            provider_override=args.provider,
            model_override=args.model,
            thinking_level_override=args.thinking_level,
            scene_telemetry=scene_telemetry,
        )
        print("\n=== AI RESPONSE METADATA ===")
        print(f"Provider / Model : {rec.provider_used} / {rec.model_used} (fallback={rec.fallback_used})")
        print(f"Elapsed          : {meta.get('elapsed_seconds')}s")
        print(f"Token Usage      : {meta.get('usage_metadata')}")
        print(f"Attempts         : {meta.get('attempts')}")

        if args.dump_raw:
            print("\n=== SYSTEM PROMPT ===")
            print(meta.get("system_prompt") or "")
            print("\n=== USER PROMPT ===")
            print(meta.get("user_prompt") or "")
            print("\n=== RAW API RESPONSE ===")
            print(meta.get("raw_response_text") or "")

        print("\n=== 3 RECOMMENDATIONS ===")
        for item in rec.recommendations:
            print(
                f"\n[{item.tier.upper()}] {item.stock_id} | EI={item.exposure_rating} | PUSH={item.process_mode}"
            )
            print(f"  EN: {item.note_en}")
            print(f"  ZH: {item.note_zh}")


def main() -> None:
    _load_dotenv(ROOT / ".env")
    from app.config import Settings

    parser = argparse.ArgumentParser(description="Stage 2E AI Darkroom Advisor CLI verifier")
    parser.add_argument("--list-models", action="store_true", help="List available Gemini models")
    parser.add_argument("--dng-dir", type=str, help="Folder of real M10 DNG files (up to 36)")
    parser.add_argument("--synthetic", type=int, default=12, help="Generate N synthetic frames (1-36)")
    parser.add_argument(
        "--provider",
        type=str,
        default=None,
        choices=["gemini", "deepseek", "mock"],
        help="Force a single provider route",
    )
    parser.add_argument("--model", type=str, default=None, help="Override model ID")
    parser.add_argument(
        "--thinking-level",
        type=str,
        default=None,
        choices=["minimal", "low", "medium", "high", "off"],
        help="Override Gemini thinking level",
    )
    parser.add_argument("--save-sheets", type=str, default=None, help="Directory to save JPEG contact sheets")
    parser.add_argument("--dump-raw", action="store_true", help="Print full prompts and raw API JSON text")
    args = parser.parse_args()

    settings = Settings.from_env()
    if args.list_models:
        asyncio.run(_run_list_models(settings))
        return
    asyncio.run(_run_vision_test(args, settings))


if __name__ == "__main__":
    main()
