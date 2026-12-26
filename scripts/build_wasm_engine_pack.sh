#!/usr/bin/env bash
set -euo pipefail

# Build / assemble the Local-First `negs` WASM + WebGPU Engine Pack into frontend/public/engine/
# Reads pinned NEGS_COMMIT from modal_worker/__init__.py and exact profile set from SSOT catalogs.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUT_DIR="${OUT_DIR:-${REPO_ROOT}/frontend/public/engine}"
PYTHON_BIN="${PYTHON_BIN:-/home/gusisong/Code/gss-film-lab/.venv/bin/python}"
if [[ ! -x "${PYTHON_BIN}" ]]; then
  PYTHON_BIN="$(command -v python3)"
fi

NEGS_COMMIT="$("${PYTHON_BIN}" -c "
import pathlib, re
text = pathlib.Path('${REPO_ROOT}/modal_worker/__init__.py').read_text(encoding='utf-8')
m = re.search(r'^NEGS_COMMIT\s*=\s*\"([0-9a-f]{40})\"', text, re.M)
assert m, 'NEGS_COMMIT not found in modal_worker/__init__.py'
print(m.group(1))
")"

echo "[engine-pack] Pinned NEGS_COMMIT=${NEGS_COMMIT}"
echo "[engine-pack] Output dir=${OUT_DIR}"

if [[ -z "${WASM_PKG_DIR:-}" || -z "${NEGS_SOURCE_DIR:-}" ]]; then
  WORK_TMP="$(mktemp -d)"
  trap 'rm -rf "${WORK_TMP}"' EXIT
  if [[ -z "${NEGS_SOURCE_DIR:-}" ]]; then
    NEGS_SOURCE_DIR="${WORK_TMP}/negs"
    echo "[engine-pack] Cloning noahhaasis/negs@${NEGS_COMMIT}..."
    git clone --no-checkout https://github.com/noahhaasis/negs.git "${NEGS_SOURCE_DIR}"
    git -C "${NEGS_SOURCE_DIR}" checkout "${NEGS_COMMIT}"
  fi
  if [[ -z "${WASM_PKG_DIR:-}" ]]; then
    DOCKER_IMAGE="${NEGS_WASM_BUILDER_IMAGE:-negs-wasm-probe:latest}"
    WASM_PKG_DIR="${WORK_TMP}/pkg"
    mkdir -p "${WASM_PKG_DIR}"
    echo "[engine-pack] Building spektrafilm-wasm via Docker (${DOCKER_IMAGE})..."
    docker run --rm \
      -v "${NEGS_SOURCE_DIR}:/src:ro" \
      -v "${WASM_PKG_DIR}:/out" \
      "${DOCKER_IMAGE}" \
      bash -lc "cp -a /src /tmp/negs && cd /tmp/negs && cargo build --release --target wasm32-unknown-unknown -p spektrafilm-wasm && wasm-bindgen --target web --out-dir /out target/wasm32-unknown-unknown/release/spektrafilm_wasm.wasm"
  fi
fi

# Clean target generated subdirectories (keep README.md)
rm -rf "${OUT_DIR}/pkg" "${OUT_DIR}/data" "${OUT_DIR}/engine-manifest.json" "${OUT_DIR}/house_calibration.json"
mkdir -p "${OUT_DIR}/pkg" "${OUT_DIR}/data/profiles" "${OUT_DIR}/data/luts/spectral_upsampling" "${OUT_DIR}/data/filters"

# 1. Copy WASM module, JS glue, and snippets (exclude .gz duplicate from public/pkg)
cp "${WASM_PKG_DIR}/spektrafilm_wasm.js" "${OUT_DIR}/pkg/"
cp "${WASM_PKG_DIR}/spektrafilm_wasm_bg.wasm" "${OUT_DIR}/pkg/"
if [[ -d "${WASM_PKG_DIR}/snippets" ]]; then
  cp -a "${WASM_PKG_DIR}/snippets" "${OUT_DIR}/pkg/"
fi

# 2. Copy exact 39 film + 4 paper profiles, LUT, neutral filter DB, and house_calibration.json
"${PYTHON_BIN}" - <<PY
import json, pathlib, shutil, sys

repo = pathlib.Path("${REPO_ROOT}")
negs_data = pathlib.Path("${NEGS_SOURCE_DIR}") / "data"
out = pathlib.Path("${OUT_DIR}")

catalog = json.loads((repo / "shared" / "stock_catalog.json").read_text(encoding="utf-8"))
cal_path = repo / "modal_worker" / "profiles" / "house_calibration.json"
cal = json.loads(cal_path.read_text(encoding="utf-8"))

profile_names = set()
for item in catalog:
    upstream = item.get("upstream_name")
    if upstream:
        profile_names.add(upstream)

if cal.get("default_negative_paper"):
    profile_names.add(cal["default_negative_paper"])
profile_names.update(cal.get("stock_default_papers", {}).values())
profile_names.update(cal.get("brand_default_papers", {}).values())

missing = []
for name in sorted(profile_names):
    src = negs_data / "profiles" / f"{name}.json"
    if not src.is_file():
        missing.append(str(src))
        continue
    shutil.copy2(src, out / "data" / "profiles" / f"{name}.json")

if missing:
    print("[engine-pack] ERROR: missing profiles:", missing, file=sys.stderr)
    sys.exit(1)

for rel in [
    "luts/spectral_upsampling/hanatos2025_irradiance_xy_tc.npy",
    "luts/spectral_upsampling/hanatos2025_irradiance_xy_tc.toml",
    "filters/neutral_print_filters.json",
]:
    src = negs_data / rel
    if not src.is_file():
        print(f"[engine-pack] ERROR: missing data file: {src}", file=sys.stderr)
        sys.exit(1)
    dst = out / "data" / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

shutil.copy2(cal_path, out / "house_calibration.json")

files = []
total_bytes = 0
for p in sorted(out.rglob("*")):
    if not p.is_file():
        continue
    if p.name in ("README.md", "engine-manifest.json"):
        continue
    rel_url = "/engine/" + p.relative_to(out).as_posix()
    sz = p.stat().st_size
    total_bytes += sz
    files.append({"url": rel_url, "bytes": sz})

manifest = {
    "negs_commit": "${NEGS_COMMIT}",
    "calibration_version": cal.get("version", ""),
    "profile_count": len(profile_names),
    "total_bytes": total_bytes,
    "files": files,
}
(out / "engine-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(f"[engine-pack] Done: {len(profile_names)} unique profiles, {len(files)} files, {total_bytes / (1024*1024):.2f} MiB raw")
PY
