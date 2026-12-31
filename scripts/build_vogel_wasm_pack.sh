#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${REPO_ROOT}/frontend/public/engine"
VOGEL_OUT="${OUT_DIR}/vogel"
DEFAULTS_SRC="${REPO_ROOT}/modal_worker/profiles/vogel_defaults.json"
DEFAULT_PROBE_DIST="${REPO_ROOT}/scratch/m0_poc/m0_3_probe/dist"

VOGEL_DIST_DIR="${VOGEL_DIST_DIR:-}"
if [[ -z "${VOGEL_DIST_DIR}" ]]; then
  if [[ -f "${DEFAULT_PROBE_DIST}/vogel/vogel.wasm" ]]; then
    VOGEL_DIST_DIR="${DEFAULT_PROBE_DIST}"
  else
    echo "No prebuilt Vogel WASM dist found at ${DEFAULT_PROBE_DIST}; running Docker build..."
    bash "${REPO_ROOT}/scratch/m0_poc/m0_3_probe/build_vogel_wasm.sh"
    VOGEL_DIST_DIR="${DEFAULT_PROBE_DIST}"
  fi
fi

SRC_VOGEL="${VOGEL_DIST_DIR}/vogel"
SRC_PRESENTER="${VOGEL_DIST_DIR}/vogel-webgpu-presenter.js"
for req in \
  "${SRC_VOGEL}/vogel.wasm" \
  "${SRC_VOGEL}/vogel.mjs" \
  "${SRC_VOGEL}/full_catalog.ffpack" \
  "${SRC_VOGEL}/rec2020-reflectance-prior.coeff" \
  "${SRC_VOGEL}/shaders/wgsl-bundle.json" \
  "${SRC_PRESENTER}" \
  "${DEFAULTS_SRC}"; do
  if [[ ! -f "${req}" ]]; then
    echo "ERROR: Missing required Vogel artifact: ${req}" >&2
    exit 1
  fi
done

rm -rf "${VOGEL_OUT}"
mkdir -p "${VOGEL_OUT}"

cp "${SRC_VOGEL}/vogel.wasm" "${VOGEL_OUT}/vogel.wasm"
cp "${SRC_VOGEL}/vogel.mjs" "${VOGEL_OUT}/vogel.mjs"
cp "${SRC_VOGEL}/full_catalog.ffpack" "${VOGEL_OUT}/full_catalog.ffpack"
cp "${SRC_VOGEL}/rec2020-reflectance-prior.coeff" "${VOGEL_OUT}/rec2020-reflectance-prior.coeff"
cp "${SRC_VOGEL}/shaders/wgsl-bundle.json" "${VOGEL_OUT}/wgsl-bundle.json"
cp "${SRC_PRESENTER}" "${VOGEL_OUT}/vogel-webgpu-presenter.js"
cp "${DEFAULTS_SRC}" "${OUT_DIR}/vogel_defaults.json"

python3 - "${OUT_DIR}" "${REPO_ROOT}" <<'PY'
import json
import sys
from pathlib import Path

out_dir = Path(sys.argv[1])
repo_root = Path(sys.argv[2])
vogel_dir = out_dir / "vogel"

files_meta = []
total_bytes = 0
for name in [
    "vogel.wasm",
    "vogel.mjs",
    "full_catalog.ffpack",
    "rec2020-reflectance-prior.coeff",
    "wgsl-bundle.json",
    "vogel-webgpu-presenter.js",
]:
    p = vogel_dir / name
    sz = p.stat().st_size
    total_bytes += sz
    files_meta.append({"url": f"/engine/vogel/{name}", "bytes": sz})

bundle = json.loads((vogel_dir / "wgsl-bundle.json").read_text(encoding="utf-8"))
wgsl_count = sum(1 for v in bundle.values() if isinstance(v, str))

init_py = (repo_root / "modal_worker" / "__init__.py").read_text(encoding="utf-8")
commit = "ad0eec952cb995f9a84bb9b6d573a41b2294b322"
worker_ver = "1.0.0"
for line in init_py.splitlines():
    if line.startswith("FOTUFILM_COMMIT"):
        commit = line.split("=", 1)[1].strip().strip('"').strip("'")
    elif line.startswith("WORKER_VERSION"):
        worker_ver = line.split("=", 1)[1].strip().strip('"').strip("'")

defaults = json.loads((out_dir / "vogel_defaults.json").read_text(encoding="utf-8"))
expand_tag = str(defaults.get("hdr_specular_expand", 0.8)).replace(".", "p")
cal_ver = f"vogel-{worker_ver}-hdr{expand_tag}"

manifest = {
    "engine": "vogel-webgpu",
    "engine_version": worker_ver,
    "fotufilm_commit": commit,
    "negs_commit": commit,
    "calibration_version": cal_ver,
    "profile_count": 29,
    "wgsl_count": wgsl_count,
    "total_bytes": total_bytes,
    "files": files_meta,
}
(out_dir / "engine-manifest.json").write_text(
    json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
)
print(
    f"[ OK ] Packed Vogel WebGPU engine -> {vogel_dir} "
    f"({wgsl_count} WGSL, {total_bytes / (1024 * 1024):.2f} MiB raw, cal={cal_ver})"
)
PY
