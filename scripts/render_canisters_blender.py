"""Render photorealistic 1:1 35mm film canisters from canister_master.blend via Blender 4.2+ Cycles.

Usage (Gate 3 Lookdev A/B):
    ~/.local/bin/blender --background --python scripts/render_canisters_blender.py -- \
        --mode lookdev --samples 64 --out scratch/lookdev_review.png
"""

from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys

import bpy

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPECS_DIR = ROOT / "scripts" / "specs"
ASSETS_DIR = ROOT / "scripts" / "assets"
LABEL_SVG_DIR = ROOT / "scripts" / "canister_labels"
LABEL_PNG_DIR = ROOT / "scripts" / "scratch" / "label_textures"
SCRATCH_DIR = ROOT / "scripts" / "scratch"
PUBLIC_CANISTERS_DIR = ROOT / "frontend" / "public" / "canisters"

MASTER_BLEND = ASSETS_DIR / "canister_master.blend"
ISO_SPEC_PATH = SPECS_DIR / "iso1007_dimensions.json"
MAT_SPEC_PATH = SPECS_DIR / "canister_materials.json"
MAGICK_BIN = pathlib.Path("/usr/bin/magick")
VENV_PY = ROOT / ".venv" / "bin" / "python"

LOOKDEV_STOCKS = ("kodak_portra_400", "kodak_vision3_500t", "unexposed_black")
LOOKDEV_MODES = (
    ("AgX_Punchy", "AgX", "AgX - Punchy"),
    ("Standard", "Standard", "None"),
)


def load_json(path: pathlib.Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def configure_cycles(scene: bpy.types.Scene, width: int, height: int, samples: int) -> str:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.012
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.cycles.transparent_max_bounces = 8

    prefs = bpy.context.preferences.addons["cycles"].preferences
    chosen_backend = "CPU"
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            gpu_devices = [d for d in prefs.devices if d.type == backend]
            if gpu_devices:
                for d in prefs.devices:
                    d.use = d.type == backend
                scene.cycles.device = "GPU"
                chosen_backend = backend
                break
        except Exception:
            continue
    if chosen_backend == "CPU":
        scene.cycles.device = "CPU"

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.film_transparent = True
    return chosen_backend


def rasterize_label_texture(stock_id: str) -> pathlib.Path:
    """Rasterize high-resolution 2000x1120 PNG from pure-vector label SVG via ImageMagick."""
    svg_path = LABEL_SVG_DIR / f"{stock_id}.svg"
    if not svg_path.exists():
        raise FileNotFoundError(f"Missing label SVG: {svg_path}")
    LABEL_PNG_DIR.mkdir(parents=True, exist_ok=True)
    png_path = LABEL_PNG_DIR / f"{stock_id}.png"
    subprocess.run(
        [
            str(MAGICK_BIN),
            "-background",
            "none",
            "-density",
            "300",
            str(svg_path),
            "-resize",
            "2000x1120!",
            str(png_path),
        ],
        check=True,
    )
    return png_path


def _clear_node_tree(mat: bpy.types.Material) -> tuple[bpy.types.NodeTree, bpy.types.Node, bpy.types.Node]:
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return nt, bsdf, out


def _add_noise_bump(
    nt: bpy.types.NodeTree,
    coord_socket: bpy.types.NodeSocket,
    scale: float,
    strength: float,
    distance: float = 0.00015,
) -> bpy.types.Node:
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.65
    nt.links.new(coord_socket, noise.inputs["Vector"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = distance
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    return bump


def build_hardware_materials(mat_spec: dict) -> dict[str, bpy.types.Material]:
    """Create shared PBR materials for End Caps, Spool Core, Velvet Trap, and Film Leader."""
    hw = mat_spec["hardware"]
    mats: dict[str, bpy.types.Material] = {}

    # 1. Satin-black painted steel end caps
    ec = hw["end_caps"]
    m_cap = bpy.data.materials.new("PBR_EndCaps_BlackSteel")
    _, bsdf, _ = _clear_node_tree(m_cap)
    bsdf.inputs["Base Color"].default_value = tuple(ec["base_color"])
    bsdf.inputs["Metallic"].default_value = ec["metallic"]
    bsdf.inputs["Roughness"].default_value = ec["roughness"]
    bsdf.inputs["Specular IOR Level"].default_value = ec["specular_ior_level"]
    bsdf.inputs["Coat Weight"].default_value = ec["coat_weight"]
    bsdf.inputs["Coat Roughness"].default_value = ec["coat_roughness"]
    mats["end_caps"] = m_cap

    # 2. Micro-matte ABS spool core
    sp = hw["spool_core"]
    m_spool = bpy.data.materials.new("PBR_SpoolCore_ABS")
    _, bsdf, _ = _clear_node_tree(m_spool)
    bsdf.inputs["Base Color"].default_value = tuple(sp["base_color"])
    bsdf.inputs["Metallic"].default_value = sp["metallic"]
    bsdf.inputs["Roughness"].default_value = sp["roughness"]
    bsdf.inputs["Specular IOR Level"].default_value = sp["specular_ior_level"]
    mats["spool_core"] = m_spool

    # 3. Ultra-dark velvet light trap
    vt = hw["velvet_trap"]
    m_vel = bpy.data.materials.new("PBR_Velvet_Trap")
    nt, bsdf, _ = _clear_node_tree(m_vel)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    bump = _add_noise_bump(nt, tex_coord.outputs["Object"], vt["bump_scale"], vt["bump_strength"], 0.0001)
    bsdf.inputs["Base Color"].default_value = tuple(vt["base_color"])
    bsdf.inputs["Metallic"].default_value = vt["metallic"]
    bsdf.inputs["Roughness"].default_value = vt["roughness"]
    bsdf.inputs["Sheen Weight"].default_value = vt["sheen_weight"]
    bsdf.inputs["Sheen Roughness"].default_value = vt["sheen_roughness"]
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["velvet_trap"] = m_vel

    # 4. Dark-amber translucent 35mm triacetate film leader
    fl = hw["film_leader"]
    m_ldr = bpy.data.materials.new("PBR_FilmLeader_Amber")
    _, bsdf, _ = _clear_node_tree(m_ldr)
    bsdf.inputs["Base Color"].default_value = tuple(fl["base_color"])
    bsdf.inputs["Metallic"].default_value = fl["metallic"]
    bsdf.inputs["Roughness"].default_value = fl["roughness"]
    bsdf.inputs["Transmission Weight"].default_value = fl["transmission_weight"]
    bsdf.inputs["IOR"].default_value = fl["ior"]
    bsdf.inputs["Coat Weight"].default_value = fl["coat_weight"]
    bsdf.inputs["Coat Roughness"].default_value = fl["coat_roughness"]
    mats["film_leader"] = m_ldr

    return mats


def _resolve_stock_group(stock_id: str, mat_spec: dict) -> tuple[str, dict]:
    for group_name, cfg in mat_spec["shell_groups"].items():
        if stock_id in cfg["stocks"]:
            return group_name, cfg
    raise KeyError(f"Stock ID not assigned to any shell_group in canister_materials.json: {stock_id}")


def _map_range_band(
    nt: bpy.types.NodeTree,
    val_socket: bpy.types.NodeSocket,
    lo: float,
    hi: float,
    feather: float = 0.001,
) -> bpy.types.NodeSocket:
    """Return smooth 0..1 band mask inside [lo, hi] with narrow edge slope for physical step bump."""
    mr_lo = nt.nodes.new("ShaderNodeMapRange")
    mr_lo.clamp = True
    mr_lo.inputs[1].default_value = lo - feather * 0.5
    mr_lo.inputs[2].default_value = lo + feather * 0.5
    mr_lo.inputs[3].default_value = 0.0
    mr_lo.inputs[4].default_value = 1.0
    nt.links.new(val_socket, mr_lo.inputs[0])

    mr_hi = nt.nodes.new("ShaderNodeMapRange")
    mr_hi.clamp = True
    mr_hi.inputs[1].default_value = hi - feather * 0.5
    mr_hi.inputs[2].default_value = hi + feather * 0.5
    mr_hi.inputs[3].default_value = 1.0
    mr_hi.inputs[4].default_value = 0.0
    nt.links.new(val_socket, mr_hi.inputs[0])

    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(mr_lo.outputs[0], mul.inputs[0])
    nt.links.new(mr_hi.outputs[0], mul.inputs[1])
    return mul.outputs[0]


def build_shell_material(stock_id: str, mat_spec: dict) -> bpy.types.Material:
    """Build stock-specific Body_Shell PBR material honoring Plan A UV mapping & Vision3 paper masks."""
    group_name, cfg = _resolve_stock_group(stock_id, mat_spec)
    uv_cfg = mat_spec["uv_mapping"]

    mat = bpy.data.materials.new(f"PBR_Shell_{stock_id}")
    nt, bsdf, _ = _clear_node_tree(mat)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    if group_name == "unexposed_matte_black_steel":
        bump = _add_noise_bump(nt, tex_coord.outputs["Object"], cfg["bump_scale"], cfg["bump_strength"], 0.00012)
        bsdf.inputs["Base Color"].default_value = tuple(cfg["base_color"])
        bsdf.inputs["Metallic"].default_value = cfg["metallic"]
        bsdf.inputs["Roughness"].default_value = cfg["roughness"]
        bsdf.inputs["Specular IOR Level"].default_value = cfg["specular_ior_level"]
        bsdf.inputs["Coat Weight"].default_value = cfg["coat_weight"]
        bsdf.inputs["Coat Roughness"].default_value = cfg["coat_roughness"]
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    # Mapped UV coordinates for front-centered Plan A placement
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.vector_type = "POINT"
    mapping.inputs["Location"].default_value = (uv_cfg["offset_u"], 0.0, 0.0)
    mapping.inputs["Scale"].default_value = (uv_cfg["scale_u"], 1.0, 1.0)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    png_path = rasterize_label_texture(stock_id)
    img_node = nt.nodes.new("ShaderNodeTexImage")
    img_node.image = bpy.data.images.load(str(png_path), check_existing=True)
    img_node.extension = "EXTEND"
    nt.links.new(mapping.outputs["Vector"], img_node.inputs["Vector"])

    if group_name in ("litho_satin_metal", "litho_silk_matte"):
        nt.links.new(img_node.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Metallic"].default_value = cfg["metallic"]
        bsdf.inputs["Roughness"].default_value = cfg["roughness"]
        bsdf.inputs["Specular IOR Level"].default_value = cfg["specular_ior_level"]
        bsdf.inputs["Coat Weight"].default_value = cfg["coat_weight"]
        bsdf.inputs["Coat Roughness"].default_value = cfg["coat_roughness"]
        return mat

    # Vision3: Bulk matte archival paper sticker wrapped over bare matte-black steel tinplate
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(mapping.outputs["Vector"], sep.inputs["Vector"])

    u_band = _map_range_band(nt, sep.outputs["X"], 0.076, 0.796, feather=0.0012)
    v_band = _map_range_band(nt, sep.outputs["Y"], cfg["label_v_min"], cfg["label_v_max"], feather=0.0012)
    paper_mask_mul = nt.nodes.new("ShaderNodeMath")
    paper_mask_mul.operation = "MULTIPLY"
    nt.links.new(u_band, paper_mask_mul.inputs[0])
    nt.links.new(v_band, paper_mask_mul.inputs[1])
    paper_mask = paper_mask_mul.outputs[0]

    steel = cfg["steel"]
    paper = cfg["paper"]

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    nt.links.new(paper_mask, mix_col.inputs[0])
    mix_col.inputs[6].default_value = tuple(steel["base_color"])
    nt.links.new(img_node.outputs["Color"], mix_col.inputs[7])
    nt.links.new(mix_col.outputs[2], bsdf.inputs["Base Color"])

    for prop_idx, key in ((2, "metallic"), (3, "roughness"), (4, "specular_ior_level")):
        # Helper loop for scalar mixes across steel (A) and paper (B)
        mix_val = nt.nodes.new("ShaderNodeMix")
        mix_val.data_type = "FLOAT"
        nt.links.new(paper_mask, mix_val.inputs[0])
        mix_val.inputs[2].default_value = steel[key]
        mix_val.inputs[3].default_value = paper[key]
        target_name = {"metallic": "Metallic", "roughness": "Roughness", "specular_ior_level": "Specular IOR Level"}[key]
        nt.links.new(mix_val.outputs[0], bsdf.inputs[target_name])
        _ = prop_idx

    bsdf.inputs["Coat Weight"].default_value = paper["coat_weight"]

    # Paper thickness step + micro-fiber grain bump (zero bump on exposed steel)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = paper["fiber_bump_scale"]
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.70
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    noise_center = nt.nodes.new("ShaderNodeMath")
    noise_center.operation = "SUBTRACT"
    nt.links.new(noise.outputs["Fac"], noise_center.inputs[0])
    noise_center.inputs[1].default_value = 0.5

    noise_amp = nt.nodes.new("ShaderNodeMath")
    noise_amp.operation = "MULTIPLY"
    nt.links.new(noise_center.outputs[0], noise_amp.inputs[0])
    noise_amp.inputs[1].default_value = paper["fiber_bump_strength"]

    noise_masked = nt.nodes.new("ShaderNodeMath")
    noise_masked.operation = "MULTIPLY"
    nt.links.new(noise_amp.outputs[0], noise_masked.inputs[0])
    nt.links.new(paper_mask, noise_masked.inputs[1])

    step_amp = nt.nodes.new("ShaderNodeMath")
    step_amp.operation = "MULTIPLY"
    nt.links.new(paper_mask, step_amp.inputs[0])
    step_amp.inputs[1].default_value = paper["edge_step_strength"]

    height_sum = nt.nodes.new("ShaderNodeMath")
    height_sum.operation = "ADD"
    nt.links.new(step_amp.outputs[0], height_sum.inputs[0])
    nt.links.new(noise_masked.outputs[0], height_sum.inputs[1])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 1.0
    bump.inputs["Distance"].default_value = 0.00022
    nt.links.new(height_sum.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _set_single_material(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def render_single_stock(
    stock_id: str,
    hw_mats: dict[str, bpy.types.Material],
    mat_spec: dict,
    iso_spec: dict,
    view_transform: str,
    look: str,
    out_png: pathlib.Path,
) -> None:
    scene = bpy.context.scene
    scene.view_settings.view_transform = view_transform
    scene.view_settings.look = look
    scene.view_settings.exposure = 0.0

    _set_single_material(bpy.data.objects["Cap_Top"], hw_mats["end_caps"])
    _set_single_material(bpy.data.objects["Cap_Bottom"], hw_mats["end_caps"])
    _set_single_material(bpy.data.objects["Spool_Core"], hw_mats["spool_core"])
    _set_single_material(bpy.data.objects["Velvet_Trap"], hw_mats["velvet_trap"])

    leader = bpy.data.objects["Film_Leader"]
    _set_single_material(leader, hw_mats["film_leader"])
    leader_stocks = set(iso_spec["exposed_film_leader"]["enabled_for_stocks"])
    leader.hide_render = stock_id not in leader_stocks

    shell_mat = build_shell_material(stock_id, mat_spec)
    _set_single_material(bpy.data.objects["Body_Shell"], shell_mat)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


def stitch_lookdev_collage(items: list[tuple[str, str]], out_path: pathlib.Path) -> None:
    """Composite transparent 660x840 renders onto a #0D0D0F darkroom shelf backdrop for A/B review."""
    stitch_py = """
import json, sys
from PIL import Image, ImageDraw, ImageFont

items = json.loads(sys.argv[1])
out_path = sys.argv[2]
cw, ch, pad, header_h = 660, 840, 24, 42
cols, rows = 3, 2
canvas = Image.new("RGBA", (cw * cols + pad * (cols + 1), (ch + header_h) * rows + pad * (rows + 1)), (13, 13, 15, 255))
draw = ImageDraw.Draw(canvas)
font = ImageFont.load_default()

for idx, (label, png_path) in enumerate(items):
    col = idx % cols
    row = idx // cols
    ox = pad + col * (cw + pad)
    oy = pad + row * (ch + header_h + pad)
    tile_top = oy + header_h
    draw.text((ox, oy + 14), label, fill=(217, 138, 43, 255), font=font)
    # Darkroom background #0D0D0F + subtle dark shelf ledge near Z=0 line
    draw.rectangle([ox, tile_top, ox + cw - 1, tile_top + ch - 1], fill=(13, 13, 15, 255), outline=(38, 38, 44, 255))
    shelf_y = tile_top + int(ch * 0.785)
    draw.rectangle([ox + 1, shelf_y, ox + cw - 2, shelf_y + 12], fill=(22, 22, 26, 255))
    draw.line([(ox + 1, shelf_y), (ox + cw - 2, shelf_y)], fill=(48, 48, 56, 255), width=1)
    fg = Image.open(png_path).convert("RGBA")
    if fg.size != (cw, ch):
        fg = fg.resize((cw, ch), Image.Resampling.LANCZOS)
    canvas.alpha_composite(fg, (ox, tile_top))

canvas.convert("RGB").save(out_path, format="PNG")
"""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([str(VENV_PY), "-c", stitch_py, json.dumps(items), str(out_path)], check=True)


def run_lookdev(samples: int, out_path: pathlib.Path) -> None:
    mat_spec = load_json(MAT_SPEC_PATH)
    iso_spec = load_json(ISO_SPEC_PATH)
    hw_mats = build_hardware_materials(mat_spec)

    scene = bpy.context.scene
    backend = configure_cycles(scene, 660, 840, samples)
    print(f"[render_canisters_blender] mode=lookdev backend={backend} samples={samples}")

    tmp_dir = SCRATCH_DIR / "_lookdev_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    items: list[tuple[str, str]] = []
    for mode_label, vt, lk in LOOKDEV_MODES:
        for stock_id in LOOKDEV_STOCKS:
            out_file = tmp_dir / f"{stock_id}__{mode_label}.png"
            render_single_stock(stock_id, hw_mats, mat_spec, iso_spec, vt, lk, out_file)
            items.append((f"{stock_id} | {vt} ({lk})", str(out_file)))

    stitch_lookdev_collage(items, out_path)
    print(f"[render_canisters_blender] Saved lookdev review: {out_path}")


def main() -> None:
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=("lookdev", "batch"), required=True)
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--out", type=pathlib.Path, default=SCRATCH_DIR / "lookdev_review.png")
    parser.add_argument("--view-transform", default="AgX")
    parser.add_argument("--look", default="AgX - Punchy")
    parser.add_argument("--apply-public", action="store_true")
    args = parser.parse_args(extra)

    if not MASTER_BLEND.exists():
        raise FileNotFoundError(f"Master blend missing: {MASTER_BLEND}")

    bpy.ops.wm.open_mainfile(filepath=str(MASTER_BLEND))

    if args.mode == "lookdev":
        if args.apply_public:
            raise RuntimeError("--apply-public is forbidden during Gate 3 lookdev")
        run_lookdev(args.samples, args.out)
        return

    raise RuntimeError("Batch mode (Gate 4) is locked until Gate 3 Lookdev A/B sign-off.")


if __name__ == "__main__":
    main()
