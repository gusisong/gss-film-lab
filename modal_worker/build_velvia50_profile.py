"""Deterministic builder for Fujifilm Velvia 50 (RVP 50) profile JSON.

Derives `fujifilm_velvia_50.json` from upstream `fujifilm_velvia_100.json` at
pinned commit `9dd59b0380` of `turbasvin/spektrafilm-rs` while preserving
CC BY-SA 4.0 attribution and full `spektrafilm-core` schema compatibility.
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import subprocess
import urllib.request
from pathlib import Path
from typing import Any

from modal_worker import SPEKTRAFILM_COMMIT

UPSTREAM_RAW_URL = (
    f"https://raw.githubusercontent.com/turbasvin/spektrafilm-rs/"
    f"{SPEKTRAFILM_COMMIT}/data/profiles/fujifilm_velvia_100.json"
)
DEFAULT_OUTPUT = Path(__file__).resolve().parent / "profiles" / "fujifilm_velvia_50.json"


def _fetch_upstream_velvia100() -> dict[str, Any]:
    """Fetch upstream fujifilm_velvia_100.json via gh CLI or raw GitHub HTTPS."""
    try:
        proc = subprocess.run(
            [
                "gh",
                "api",
                f"repos/turbasvin/spektrafilm-rs/contents/data/profiles/fujifilm_velvia_100.json?ref={SPEKTRAFILM_COMMIT}",
                "--jq",
                ".content",
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=20,
        )
        raw = base64.b64decode(proc.stdout.strip()).decode("utf-8")
        return json.loads(raw)
    except (OSError, subprocess.SubprocessError, ValueError):
        with urllib.request.urlopen(UPSTREAM_RAW_URL, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))


def _interp_1d(xs: list[float], ys: list[float], x_target: float) -> float:
    if x_target <= xs[0]:
        return ys[0]
    if x_target >= xs[-1]:
        return ys[-1]
    for i in range(len(xs) - 1):
        if xs[i] <= x_target <= xs[i + 1]:
            t = (x_target - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] * (1.0 - t) + ys[i + 1] * t
    return ys[-1]


def build_velvia50_profile(base_profile: dict[str, Any]) -> dict[str, Any]:
    """Apply Fujifilm Velvia 50 (RVP 50, AF3-0221E) characteristic adjustments."""
    profile = json.loads(json.dumps(base_profile))

    profile["info"]["stock"] = "fujifilm_velvia_50"
    profile["info"]["name"] = "Fujifilm Velvia 50 (RVP 50)"
    profile["info"]["type"] = "positive"
    profile["info"]["target_print"] = None

    profile["metadata"]["created"] = "2026-11-30"
    profile["metadata"]["datasource"] = (
        base_profile["metadata"].get("datasource", "")
        + "\n    Modified for GSS Personal Film Lab (fujifilm_velvia_50): "
        "Derived from fujifilm_velvia_100.json using Fujifilm Velvia 50 (RVP 50) "
        "Datasheet AF3-0221E characteristic curves (higher contrast, deeper Dmax, "
        "long-wavelength red peak near 650 nm, clean emerald green separation)."
    )

    data = profile["data"]
    wavelengths: list[float] = data["wavelengths"]
    log_sens: list[list[float]] = data["log_sensitivity"]

    # RVP 50 spectral sensitivity refinements:
    # 1) Red-sensitive layer peaks slightly longer (~+6 nm toward 650 nm vs 645 nm),
    #    giving Velvia 50 its signature warm crimson/magenta sunset & foliage separation.
    # 2) Slightly cleaner green-channel separation (+0.04 log sensitivity around 540-555 nm).
    red_col = [row[0] for row in log_sens]
    shifted_red = [_interp_1d(wavelengths, red_col, wl - 6.0) for wl in wavelengths]
    new_log_sens: list[list[float]] = []
    for i, wl in enumerate(wavelengths):
        green_boost = 0.04 * math.exp(-0.5 * ((wl - 548.0) / 22.0) ** 2)
        new_log_sens.append([shifted_red[i], log_sens[i][1] + green_boost, log_sens[i][2]])
    data["log_sensitivity"] = new_log_sens

    # RVP 50 sensitometric characteristic curve adjustments on density_curves_model:
    # - Steeper toe-to-shoulder gamma (~8% narrower CDF sigmas across layers)
    # - Deeper punchy Dmax (~3.10 R, ~3.76 G, ~3.05 B vs RVP 100's 2.73/3.57/2.86)
    model = data["density_curves_model"]
    amp_scale = [1.135, 1.053, 1.067]
    sigma_scale = [0.92, 0.92, 0.92]
    center_shift = [0.02, 0.02, 0.02]

    for ch in range(3):
        for layer in range(len(model["amplitudes"][ch])):
            model["amplitudes"][ch][layer] *= amp_scale[ch]
            model["sigmas"][ch][layer] *= sigma_scale[ch]
            model["centers"][ch][layer] += center_shift[ch]

    # Recompute density_curves_layers [256][n_layers][3] and density_curves [256][3]
    # directly from the parametric model so curves and model stay strictly consistent.
    log_exp: list[float] = data["log_exposure"]
    n_layers = len(model["amplitudes"][0])
    new_layers: list[list[list[float]]] = []
    new_curves: list[list[float]] = []

    sqrt2 = math.sqrt(2.0)
    for x in log_exp:
        layers_at_x: list[list[float]] = []
        totals = [0.0, 0.0, 0.0]
        for layer in range(n_layers):
            row = []
            for ch in range(3):
                amp = model["amplitudes"][ch][layer]
                center = model["centers"][ch][layer]
                sigma = model["sigmas"][ch][layer]
                val = amp * 0.5 * math.erfc((x - center) / (sigma * sqrt2))
                row.append(val)
                totals[ch] += val
            layers_at_x.append(row)
        new_layers.append(layers_at_x)
        new_curves.append(totals)

    data["density_curves_layers"] = new_layers
    data["density_curves"] = new_curves
    return profile


def main() -> None:
    parser = argparse.ArgumentParser(description="Build fujifilm_velvia_50.json profile.")
    parser.add_argument("--base-json", type=Path, default=None, help="Optional local fujifilm_velvia_100.json")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output JSON path")
    args = parser.parse_args()

    if args.base_json is not None:
        base_profile = json.loads(args.base_json.read_text(encoding="utf-8"))
    else:
        base_profile = _fetch_upstream_velvia100()

    velvia50 = build_velvia50_profile(base_profile)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(velvia50, indent=4) + "\n", encoding="utf-8")
    print(f"Wrote {args.output} (Dmax={[round(v, 3) for v in velvia50['data']['density_curves'][0]]})")


if __name__ == "__main__":
    main()
