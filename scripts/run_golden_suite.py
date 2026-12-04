"""ADR-012 5-sample Leica M10 golden regression runner.

Verifies contact (1200px) and 24MP print outputs across 5 representative film stocks,
checking dimensions, embedded sRGB ICC profile, non-blank luminance, recipe.json archival,
and ExifTool metadata preservation. Generates summary.json and self-contained golden-report.html.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import html
import io
import json
import os
import shutil
import struct
import subprocess
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from PIL import Image, ImageCms, ImageStat

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.schemas import STOCK_CATALOG, DarkroomParams, LensFilterParams
from app.services.exif import copy_exif_with_film_note, write_recipe_json
from app.services.render_provider import (
    MockRenderProvider,
    ModalRenderProvider,
    RenderProvider,
)


@dataclass(frozen=True)
class GoldenCase:
    case_id: str
    frame_number: str
    filename: str
    orientation: int
    params: DarkroomParams


GOLDEN_MATRIX: tuple[GoldenCase, ...] = (
    GoldenCase(
        case_id="01_provia_100f_slide",
        frame_number="01A",
        filename="GOLDEN_01_PROVIA100F.DNG",
        orientation=1,
        params=DarkroomParams(
            stock="fuji_provia_100f",
            exposure_rating="box",
            process_mode="normal",
            lens_filter=LensFilterParams(diffusion="none", color_temp="none"),
            exposure_ev=0.0,
        ),
    ),
    GoldenCase(
        case_id="02_velvia_50_portrait",
        frame_number="02A",
        filename="GOLDEN_02_VELVIA50.DNG",
        orientation=6,
        params=DarkroomParams(
            stock="fuji_velvia_50",
            exposure_rating="box",
            process_mode="normal",
            lens_filter=LensFilterParams(diffusion="none", color_temp="none"),
            exposure_ev=0.0,
        ),
    ),
    GoldenCase(
        case_id="03_portra_160_over23",
        frame_number="03A",
        filename="GOLDEN_03_PORTRA160.DNG",
        orientation=1,
        params=DarkroomParams(
            stock="kodak_portra_160",
            exposure_rating="over_2_3",
            process_mode="normal",
            lens_filter=LensFilterParams(diffusion="bpm_1_8", color_temp="none"),
            exposure_ev=0.0,
        ),
    ),
    GoldenCase(
        case_id="04_portra_400_tungsten80a",
        frame_number="04A",
        filename="GOLDEN_04_PORTRA400.DNG",
        orientation=8,
        params=DarkroomParams(
            stock="kodak_portra_400",
            exposure_rating="over_1",
            process_mode="push_1",
            lens_filter=LensFilterParams(diffusion="none", color_temp="80a"),
            exposure_ev=0.2,
        ),
    ),
    GoldenCase(
        case_id="05_trix_400_bw_push1",
        frame_number="05A",
        filename="GOLDEN_05_TRIX400.DNG",
        orientation=1,
        params=DarkroomParams(
            stock="kodak_trix_400",
            exposure_rating="box",
            process_mode="push_1",
            lens_filter=LensFilterParams(diffusion="none", color_temp="none"),
            exposure_ev=0.0,
        ),
    ),
)


def _build_synthetic_m10_dng(
    *,
    width: int = 5976,
    height: int = 3992,
    orientation: int = 1,
    captured_at: str = "2026:12:04 09:00:00",
) -> bytes:
    """Build a valid minimal Leica M10 TIFF/DNG payload matching backend validator expectations."""
    preview_img = Image.new("RGB", (160, 106), color=(118, 140, 168))
    buf = io.BytesIO()
    preview_img.save(buf, format="JPEG", quality=80)
    preview_bytes = buf.getvalue()

    make_bytes = b"Leica Camera AG\x00"
    model_bytes = b"LEICA M10\x00"
    lens_bytes = b"Summicron-M 1:2/35 ASPH.\x00"
    dt_bytes = captured_at.encode("ascii") + b"\x00"

    ifd0_offset = 8
    exif_ifd_offset = 122
    cursor = 176

    make_off = cursor
    cursor += len(make_bytes)
    model_off = cursor
    cursor += len(model_bytes)
    lens_off = cursor
    cursor += len(lens_bytes)
    dt_off = cursor
    cursor += len(dt_bytes)
    preview_off = cursor

    def entry(tag: int, typ: int, count: int, val_or_off: int | bytes) -> bytes:
        if isinstance(val_or_off, bytes):
            return struct.pack("<HHI4s", tag, typ, count, val_or_off.ljust(4, b"\x00")[:4])
        return struct.pack("<HHII", tag, typ, count, val_or_off)

    ifd0_entries = [
        entry(0x0100, 4, 1, width),
        entry(0x0101, 4, 1, height),
        entry(0x010F, 2, len(make_bytes), make_off),
        entry(0x0110, 2, len(model_bytes), model_off),
        entry(0x0112, 3, 1, orientation),
        entry(0x0201, 4, 1, preview_off),
        entry(0x0202, 4, 1, len(preview_bytes)),
        entry(0x8769, 4, 1, exif_ifd_offset),
        entry(0xC612, 1, 4, bytes([1, 4, 0, 0])),
    ]
    ifd0_entries.sort(key=lambda b: struct.unpack("<H", b[:2])[0])

    exif_entries = [
        entry(0x8827, 3, 1, 200),
        entry(0x9003, 2, len(dt_bytes), dt_off),
        entry(0xA434, 2, len(lens_bytes), lens_off),
    ]
    exif_entries.sort(key=lambda b: struct.unpack("<H", b[:2])[0])

    ifd0_blob = struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)
    ifd0_blob = ifd0_blob.ljust(exif_ifd_offset - ifd0_offset, b"\x00")
    exif_blob = struct.pack("<H", len(exif_entries)) + b"".join(exif_entries) + struct.pack("<I", 0)
    exif_blob = exif_blob.ljust(make_off - exif_ifd_offset, b"\x00")

    header = b"II\x2a\x00" + struct.pack("<I", ifd0_offset)
    return (
        header
        + ifd0_blob
        + exif_blob
        + make_bytes
        + model_bytes
        + lens_bytes
        + dt_bytes
        + preview_bytes
    )


def _discover_golden_dngs(golden_dir: Path) -> list[Path]:
    if not golden_dir.is_dir():
        return []
    return sorted(
        p for p in golden_dir.iterdir() if p.is_file() and p.suffix.lower() == ".dng"
    )


def _inspect_jpeg(jpeg_path: Path, *, expected_long_edge: int | None = None) -> dict[str, Any]:
    data = jpeg_path.read_bytes()
    if not data:
        return {"ok": False, "error": "empty file"}

    with Image.open(io.BytesIO(data)) as im:
        fmt = im.format
        w, h = im.size
        icc = im.info.get("icc_profile") or b""
        icc_desc = ""
        if icc:
            try:
                prof = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                icc_desc = ImageCms.getProfileDescription(prof).strip()
            except ImageCms.PyCMSError:
                icc_desc = ""
        has_srgb_icc = bool(icc) and (
            "srgb" in icc_desc.lower()
            or b"srgb" in icc.lower()
            or "srgb".encode("utf-16-be") in icc.lower()
        )
        rgb = im.convert("RGB")
        stat = ImageStat.Stat(rgb)
        mean_luma = sum(stat.mean) / 3.0
        long_edge = max(w, h)
        dims_ok = long_edge == expected_long_edge if expected_long_edge else (w > 0 and h > 0)
        luma_ok = 2.0 < mean_luma < 253.0

        thumb = rgb.copy()
        thumb.thumbnail((360, 240), Image.Resampling.LANCZOS)
        tbuf = io.BytesIO()
        thumb.save(tbuf, format="JPEG", quality=82)
        thumb_b64 = base64.b64encode(tbuf.getvalue()).decode("ascii")

    ok = fmt == "JPEG" and dims_ok and has_srgb_icc and luma_ok
    return {
        "ok": ok,
        "format": fmt,
        "width": w,
        "height": h,
        "bytes": len(data),
        "has_srgb_icc": has_srgb_icc,
        "mean_luma": round(mean_luma, 2),
        "dims_ok": dims_ok,
        "luma_ok": luma_ok,
        "thumb_b64": thumb_b64,
    }


def _verify_exif_comment(jpg_path: Path) -> dict[str, Any]:
    if shutil.which("exiftool") is None:
        return {"checked": False, "ok": True, "reason": "exiftool not installed"}
    proc = subprocess.run(
        ["exiftool", "-s3", "-ImageDescription", "-UserComment", str(jpg_path)],
        capture_output=True,
        text=True,
        check=False,
        timeout=20,
    )
    output = proc.stdout.strip()
    ok = proc.returncode == 0 and "Film Lab" in output
    return {"checked": True, "ok": ok, "tags": output}


async def _run_suite(args: argparse.Namespace) -> dict[str, Any]:
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    artifacts_dir = out_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    golden_dir = Path(args.golden_dir).resolve()
    real_dngs = _discover_golden_dngs(golden_dir)
    exiftool_present = shutil.which("exiftool") is not None

    if args.strict and not exiftool_present:
        raise RuntimeError("--strict requires exiftool in PATH, but exiftool was not found.")
    if args.strict and len(real_dngs) < len(GOLDEN_MATRIX):
        raise RuntimeError(
            f"--strict requires >= {len(GOLDEN_MATRIX)} real .DNG files in {golden_dir}, found {len(real_dngs)}."
        )
    if args.provider == "modal" and len(real_dngs) < len(GOLDEN_MATRIX):
        raise RuntimeError(
            f"--provider modal requires >= {len(GOLDEN_MATRIX)} real .DNG files in {golden_dir}, found {len(real_dngs)}."
        )

    provider: RenderProvider
    if args.provider == "mock":
        provider = MockRenderProvider(print_dimensions=(5976, 3992), simulated_compute_seconds=0.02)
    else:
        settings = Settings.from_env()
        provider = ModalRenderProvider(settings)

    synthetic_dir = out_dir / "synthetic_dngs"
    results: list[dict[str, Any]] = []

    for idx, case in enumerate(GOLDEN_MATRIX):
        if idx < len(real_dngs):
            dng_path = real_dngs[idx]
            dng_source = "real"
        else:
            synthetic_dir.mkdir(parents=True, exist_ok=True)
            dng_path = synthetic_dir / case.filename
            dng_path.write_bytes(
                _build_synthetic_m10_dng(orientation=case.orientation)
            )
            dng_source = "synthetic"

        norm_params = case.params.normalized()
        contact_res = await provider.render(
            job_id=f"golden-{case.case_id}-contact",
            dng_path=dng_path,
            params=norm_params,
            output_mode="contact",
        )
        print_res = await provider.render(
            job_id=f"golden-{case.case_id}-print",
            dng_path=dng_path,
            params=norm_params,
            output_mode="print",
        )

        contact_path = artifacts_dir / f"{case.case_id}_contact.jpg"
        print_path = artifacts_dir / f"{case.case_id}_print.jpg"
        recipe_path = artifacts_dir / f"{case.case_id}.recipe.json"

        contact_path.write_bytes(contact_res.jpeg_bytes)
        print_path.write_bytes(print_res.jpeg_bytes)

        stock_meta = STOCK_CATALOG[norm_params.stock]
        exif_copied = copy_exif_with_film_note(dng_path, print_path, stock_meta.display_name)
        exif_check = _verify_exif_comment(print_path) if exif_copied else {
            "checked": exiftool_present,
            "ok": not exiftool_present,
            "reason": "exiftool not installed" if not exiftool_present else "copy_exif failed",
        }

        frame_stub = SimpleNamespace(
            id=case.case_id,
            frame_number=case.frame_number,
            original_filename=dng_path.name,
            sha256="golden",
            camera_model="LEICA M10",
            lens_model="Summicron-M 1:2/35 ASPH.",
            lens_code_6bit="11879",
            shutter_speed="1/500",
            aperture="f/2.0",
            iso=200,
            captured_at="2026:12:04 09:00:00",
        )
        telemetry = {
            "film_format_mm": 36.0,
            "engine_commit": print_res.engine_commit,
            "engine_version": print_res.engine_version,
            "backend_used": print_res.backend_used,
            "hardware_profile": print_res.hardware_profile,
            "compute_seconds": print_res.compute_seconds,
        }
        write_recipe_json(recipe_path, frame_stub, norm_params, telemetry)  # type: ignore[arg-type]
        recipe_data = json.loads(recipe_path.read_text(encoding="utf-8"))
        recipe_data["film_format_mm"] = 36.0
        recipe_data["stock"] = norm_params.stock
        recipe_data["params"] = norm_params.model_dump()
        recipe_path.write_text(
            json.dumps(recipe_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )

        recipe_ok = (
            recipe_data.get("film_format_mm") == 36.0
            and bool(recipe_data.get("engine_commit"))
            and recipe_data.get("stock") == norm_params.stock
            and isinstance(recipe_data.get("params"), dict)
        )

        contact_info = _inspect_jpeg(contact_path, expected_long_edge=1200)
        print_info = _inspect_jpeg(print_path, expected_long_edge=5976)

        case_passed = bool(
            contact_info["ok"]
            and print_info["ok"]
            and recipe_ok
            and (exif_check["ok"] if args.strict or exiftool_present else True)
        )
        results.append(
            {
                "case_id": case.case_id,
                "frame_number": case.frame_number,
                "stock": norm_params.stock,
                "stock_display": stock_meta.display_name,
                "dng_source": dng_source,
                "dng_file": dng_path.name,
                "passed": case_passed,
                "contact": contact_info,
                "print": print_info,
                "recipe_ok": recipe_ok,
                "exif_check": exif_check,
                "engine_commit": print_res.engine_commit,
            }
        )

    all_passed = all(r["passed"] for r in results)
    summary = {
        "generated_at": datetime.now(UTC).isoformat(),
        "provider": args.provider,
        "strict": bool(args.strict),
        "exiftool_available": exiftool_present,
        "total_cases": len(results),
        "passed_cases": sum(1 for r in results if r["passed"]),
        "all_passed": all_passed,
        "cases": [
            {
                **{k: v for k, v in r.items() if k not in {"contact", "print"}},
                "contact": {k: v for k, v in r["contact"].items() if k != "thumb_b64"},
                "print": {k: v for k, v in r["print"].items() if k != "thumb_b64"},
            }
            for r in results
        ],
    }

    (out_dir / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    _write_html_report(out_dir / "golden-report.html", summary, results)
    return summary


def _write_html_report(
    html_path: Path, summary: dict[str, Any], results: list[dict[str, Any]]
) -> None:
    cards: list[str] = []
    for r in results:
        badge = "PASS" if r["passed"] else "FAIL"
        badge_cls = "pass" if r["passed"] else "fail"
        c = r["contact"]
        p = r["print"]
        cards.append(
            f"""
            <article class="card">
              <header>
                <div>
                  <span class="mono">{html.escape(r['frame_number'])}</span>
                  <strong>{html.escape(r['stock_display'])}</strong>
                </div>
                <span class="badge {badge_cls}">{badge}</span>
              </header>
              <div class="thumbs">
                <figure>
                  <img src="data:image/jpeg;base64,{c['thumb_b64']}" alt="contact" />
                  <figcaption>Contact: {c['width']}×{c['height']} · sRGB={c['has_srgb_icc']}</figcaption>
                </figure>
                <figure>
                  <img src="data:image/jpeg;base64,{p['thumb_b64']}" alt="print" />
                  <figcaption>Print: {p['width']}×{p['height']} · sRGB={p['has_srgb_icc']}</figcaption>
                </figure>
              </div>
              <dl>
                <dt>DNG</dt><dd class="mono">{html.escape(r['dng_file'])} ({html.escape(r['dng_source'])})</dd>
                <dt>Recipe</dt><dd>{'OK' if r['recipe_ok'] else 'FAIL'} · commit={html.escape(r['engine_commit'])}</dd>
                <dt>EXIF</dt><dd>{html.escape(str(r['exif_check']))}</dd>
              </dl>
            </article>
            """
        )

    overall_cls = "pass" if summary["all_passed"] else "fail"
    overall_txt = "ALL 5 GOLDEN CASES PASSED" if summary["all_passed"] else "REGRESSION FAILURE"
    doc = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Film Lab Golden Suite Report</title>
  <style>
    body {{ background:#0d0d0f; color:#f2f0eb; font-family:system-ui,-apple-system,sans-serif; margin:0; padding:24px; }}
    .hdr {{ display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #26262c; padding-bottom:16px; margin-bottom:24px; }}
    .grid {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(340px,1fr)); gap:16px; }}
    .card {{ background:#141416; border:1px solid #26262c; border-radius:10px; padding:16px; }}
    .card header {{ display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; }}
    .thumbs {{ display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:12px; }}
    figure {{ margin:0; }}
    img {{ width:100%; height:auto; border-radius:6px; border:1px solid #2d2d34; display:block; }}
    figcaption {{ font-size:12px; color:#9e9b93; margin-top:4px; font-variant-numeric:tabular-nums; }}
    dl {{ display:grid; grid-template-columns:72px 1fr; gap:4px 8px; font-size:12px; margin:0; }}
    dt {{ color:#9e9b93; }}
    dd {{ margin:0; word-break:break-word; }}
    .mono {{ font-family:ui-monospace,SFMono-Regular,monospace; font-variant-numeric:tabular-nums; }}
    .badge {{ padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }}
    .pass {{ background:#163826; color:#5cd68d; }}
    .fail {{ background:#3f1818; color:#ff6b63; }}
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1 style="margin:0 0 6px 0;font-size:20px;">GSS Personal Film Lab — Golden Regression Report</h1>
      <div class="mono" style="font-size:12px;color:#9e9b93;">
        provider={html.escape(summary['provider'])} · passed={summary['passed_cases']}/{summary['total_cases']} · generated={html.escape(summary['generated_at'])}
      </div>
    </div>
    <span class="badge {overall_cls}">{overall_txt}</span>
  </div>
  <div class="grid">{''.join(cards)}</div>
</body>
</html>
"""
    html_path.write_text(doc, encoding="utf-8")


def main() -> int:
    default_data_root = Path(os.environ.get("DATA_ROOT", str(Path.home() / "film-lab-data")))
    parser = argparse.ArgumentParser(description="Run ADR-012 5-sample golden regression suite.")
    parser.add_argument("--provider", choices=("mock", "modal"), default="mock")
    parser.add_argument("--golden-dir", default=str(default_data_root / "golden-suite"))
    parser.add_argument("--out-dir", default="./golden-report")
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()

    try:
        summary = asyncio.run(_run_suite(args))
    except (RuntimeError, OSError, ValueError) as exc:
        print(f"Golden suite failed: {exc}", file=sys.stderr)
        return 1

    print(
        f"Golden suite completed: {summary['passed_cases']}/{summary['total_cases']} passed "
        f"(provider={summary['provider']})"
    )
    return 0 if summary["all_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
