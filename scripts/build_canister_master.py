"""Build 1:1 ISO 1007:2000 / GB/T 9185-2003 35mm film canister master blend & Gate 2 clay review.

Usage:
    ~/.local/bin/blender --background --python scripts/build_canister_master.py -- \
        --clay-out /path/to/clay_review.png
"""

from __future__ import annotations

import argparse
import json
import math
import pathlib
import subprocess
import sys

import bmesh
import bpy
from mathutils import Euler, Vector

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC_PATH = ROOT / "scripts" / "specs" / "iso1007_dimensions.json"
ASSETS_DIR = ROOT / "scripts" / "assets"
HDRI_PATH = ASSETS_DIR / "studio_small_08_2k.exr"
MASTER_BLEND_PATH = ASSETS_DIR / "canister_master.blend"
DEFAULT_CLAY_OUT = ROOT / "scripts" / "scratch" / "clay_review.png"

MM = 0.001  # 1 mm = 0.001 Blender meters


def load_spec() -> dict:
    return json.loads(SPEC_PATH.read_text(encoding="utf-8"))


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def configure_cycles_render(scene: bpy.types.Scene, width: int, height: int, samples: int) -> str:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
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


def setup_units(scene: bpy.types.Scene) -> None:
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.unit_settings.length_unit = "MILLIMETERS"


def build_canister_perimeter_mm(spec: dict, radial_offset_mm: float = 0.0) -> list[tuple[float, float]]:
    """Return C1-continuous closed XY cross-section (in mm) with physical CW handedness.

    Standing upright (long spool up +Z), 135 film unwinds CLOCKWISE when viewed from +Z:
      - Front outer wall: y_front = -R - off, tangent at (0, -R - off) extending along -X to x_lip.
      - Back outer wall: y_back = -R + lip_outer_thickness + off, smoothly filleting onto the
        cylinder around (-159 deg) so the shell wraps clockwise from the lip around +Y, +X to -Y.
    Ordered counter-clockwise starting at front lip tip (x_lip, y_front) -> across front tangent
    to (0, y_front) -> CCW around +X, +Y, -X -> concave C1 fillet -> back lip tip (x_lip, y_back).
    """
    shell = spec["tinplate_shell"]
    lip = spec["tangent_light_trap_lip"]

    r_base = shell["shell_outer_diameter_mm"] / 2.0
    r = r_base + radial_offset_mm
    x_lip = -(r_base + lip["lip_tangent_protrusion_mm"] + radial_offset_mm)
    y_front = -r
    y_back = -r_base + lip["lip_outer_thickness_mm"] + radial_offset_mm

    # Concave fillet tangent to cylinder (radius r) and back straight wall (y = y_back)
    r_fillet = max(1.6, 3.5 - radial_offset_mm)
    cy = y_back + r_fillet
    cx_sq = (r + r_fillet) ** 2 - cy ** 2
    cx = -math.sqrt(max(0.1, cx_sq))
    theta_tan = math.atan2(cy, cx)  # ~ -159 deg
    theta_start = -math.pi / 2.0
    theta_end = theta_tan if theta_tan > theta_start else theta_tan + 2.0 * math.pi

    pts: list[tuple[float, float]] = []

    # 1. Front straight lip: from (x_lip, y_front) to (0, y_front)
    n_front = 10
    for i in range(n_front):
        t = i / n_front
        pts.append((x_lip + (0.0 - x_lip) * t, y_front))

    # 2. Cylinder arc CCW from -pi/2 (-Y) -> 0 (+X) -> +pi/2 (+Y) -> theta_end (~+201 deg)
    n_arc = 92
    for i in range(n_arc + 1):
        t = i / n_arc
        th = theta_start + (theta_end - theta_start) * t
        pts.append((r * math.cos(th), r * math.sin(th)))

    # 3. Concave C1 fillet from theta_end down to -pi/2 (cx, y_back)
    phi_start = math.atan2(r * math.sin(theta_end) - cy, r * math.cos(theta_end) - cx)
    phi_end = -math.pi / 2.0
    if phi_start < phi_end:
        phi_start += 2.0 * math.pi
    n_fillet = 18
    for i in range(1, n_fillet + 1):
        t = i / n_fillet
        ph = phi_start + (phi_end - phi_start) * t
        pts.append((cx + r_fillet * math.cos(ph), cy + r_fillet * math.sin(ph)))

    # 4. Back straight lip from (cx, y_back) to (x_lip, y_back)
    n_back = 6
    for i in range(1, n_back + 1):
        t = i / n_back
        pts.append((cx + (x_lip - cx) * t, y_back))

    return pts


def build_body_shell(spec: dict, collection: bpy.types.Collection) -> bpy.types.Object:
    """Build Body_Shell with real wall thickness, rolled lip tips, and continuous UV unwrap."""
    shell = spec["tinplate_shell"]
    caps = spec["crimped_steel_end_caps"]
    h_shell = shell["shell_height_mm"]
    t_wall = shell["sheet_metal_thickness_mm"]
    rim_h = caps["cap_rim_height_mm"]
    printable_h = shell["printable_height_mm"]

    z_bot = 0.25
    z_top = h_shell - 0.25

    outer_pts = build_canister_perimeter_mm(spec, radial_offset_mm=0.0)
    inner_pts: list[tuple[float, float]] = []
    n = len(outer_pts)
    for i in range(n):
        p = Vector((outer_pts[i][0], outer_pts[i][1], 0.0))
        if i == 0:
            tangent = Vector((outer_pts[1][0] - outer_pts[0][0], outer_pts[1][1] - outer_pts[0][1], 0.0)).normalized()
        elif i == n - 1:
            tangent = Vector((outer_pts[n - 1][0] - outer_pts[n - 2][0], outer_pts[n - 1][1] - outer_pts[n - 2][1], 0.0)).normalized()
        else:
            t1 = Vector((outer_pts[i][0] - outer_pts[i - 1][0], outer_pts[i][1] - outer_pts[i - 1][1], 0.0)).normalized()
            t2 = Vector((outer_pts[i + 1][0] - outer_pts[i][0], outer_pts[i + 1][1] - outer_pts[i][1], 0.0)).normalized()
            tangent = (t1 + t2).normalized()
        # CCW outer loop -> inward normal is (-tangent.y, tangent.x)
        inward = Vector((-tangent.y, tangent.x, 0.0))
        ip = p + inward * t_wall
        inner_pts.append((ip.x, ip.y))

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    cum_s = [0.0]
    for i in range(1, n):
        dx = outer_pts[i][0] - outer_pts[i - 1][0]
        dy = outer_pts[i][1] - outer_pts[i - 1][1]
        cum_s.append(cum_s[-1] + math.hypot(dx, dy))
    total_s = max(1e-6, cum_s[-1])

    z_levels = sorted({z_bot, rim_h, h_shell * 0.5, h_shell - rim_h, z_top})

    loop_pts: list[tuple[float, float, float]] = []
    for i, (px, py) in enumerate(outer_pts):
        loop_pts.append((px, py, cum_s[i] / total_s))

    # Back rolled lip tip
    p_bo = Vector((outer_pts[-1][0], outer_pts[-1][1]))
    p_bi = Vector((inner_pts[-1][0], inner_pts[-1][1]))
    mid_b = (p_bo + p_bi) * 0.5 + Vector((-t_wall * 0.45, 0.0))
    loop_pts.append((mid_b.x, mid_b.y, 1.0))

    for i in range(n - 1, -1, -1):
        ix, iy = inner_pts[i]
        loop_pts.append((ix, iy, cum_s[i] / total_s))

    # Front rolled lip tip
    p_fo = Vector((outer_pts[0][0], outer_pts[0][1]))
    p_fi = Vector((inner_pts[0][0], inner_pts[0][1]))
    mid_f = (p_fo + p_fi) * 0.5 + Vector((-t_wall * 0.45, 0.0))
    loop_pts.append((mid_f.x, mid_f.y, 0.0))

    m = len(loop_pts)
    rings: list[list[bmesh.types.BMVert]] = []
    for z in z_levels:
        rings.append([bm.verts.new((px * MM, py * MM, z * MM)) for (px, py, _) in loop_pts])

    for rz in range(len(z_levels) - 1):
        z0 = z_levels[rz]
        z1 = z_levels[rz + 1]
        v0 = max(0.0, min(1.0, (z0 - rim_h) / printable_h))
        v1 = max(0.0, min(1.0, (z1 - rim_h) / printable_h))
        r0 = rings[rz]
        r1 = rings[rz + 1]
        for i in range(m):
            ni = (i + 1) % m
            u0 = loop_pts[i][2]
            u1 = loop_pts[ni][2]
            face = bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
            face.smooth = True
            for loop, uv in zip(face.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    for rz, flip in ((0, True), (len(z_levels) - 1, False)):
        ring = rings[rz]
        v_const = 0.0 if rz == 0 else 1.0
        in_base = n + 1
        for i in range(n - 1):
            o0 = ring[i]
            o1 = ring[i + 1]
            i0 = ring[in_base + (n - 1 - i)]
            i1 = ring[in_base + (n - 1 - (i + 1))]
            verts = (o0, i0, i1, o1) if flip else (o0, o1, i1, i0)
            face = bm.faces.new(verts)
            face.smooth = False
            for loop in face.loops:
                loop[uv_layer].uv = (0.0, v_const)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Body_Shell_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Body_Shell", mesh)
    collection.objects.link(obj)
    return obj


def build_velvet_trap(spec: dict, collection: bpy.types.Collection) -> bpy.types.Object:
    """Build Velvet_Trap strictly inside the front-tangent metal lip cavity (never external)."""
    shell = spec["tinplate_shell"]
    lip = spec["tangent_light_trap_lip"]

    r = shell["shell_outer_diameter_mm"] / 2.0
    t_wall = shell["sheet_metal_thickness_mm"]
    x_lip_edge = -(r + lip["lip_tangent_protrusion_mm"])
    x_velvet_front = x_lip_edge + lip["velvet_recess_mm"]
    x_velvet_back = -(r - 2.0)

    y_front_inner = -r + t_wall
    y_back_inner = -r + lip["lip_outer_thickness_mm"] - t_wall
    pad_thick = 0.92
    z0 = 1.4
    z1 = shell["shell_height_mm"] - 1.4

    bm = bmesh.new()
    pads = [
        (y_front_inner - 0.02, y_front_inner + pad_thick),
        (y_back_inner - pad_thick, y_back_inner + 0.02),
    ]
    for y0, y1 in pads:
        ret = bmesh.ops.create_cube(bm, size=1.0)
        for v in ret["verts"]:
            v.co.x = (x_velvet_front if v.co.x < 0 else x_velvet_back) * MM
            v.co.y = (y0 if v.co.y < 0 else y1) * MM
            v.co.z = (z0 if v.co.z < 0 else z1) * MM
    bmesh.ops.bevel(
        bm,
        geom=list(bm.edges),
        offset=0.12 * MM,
        segments=2,
        affect="EDGES",
    )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True

    mesh = bpy.data.meshes.new("Velvet_Trap_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Velvet_Trap", mesh)
    collection.objects.link(obj)
    return obj


def _build_end_cap(spec: dict, name: str, is_top: bool, collection: bpy.types.Collection) -> bpy.types.Object:
    """Build stamped steel Cap_Top or Cap_Bottom with planar 2D deck + concentric circular recess (zero pinching)."""
    shell = spec["tinplate_shell"]
    caps = spec["crimped_steel_end_caps"]
    spool = spec["asymmetric_spool_core"]

    h_shell = shell["shell_height_mm"]
    cap_rad_off = (caps["cap_outer_diameter_mm"] - shell["shell_outer_diameter_mm"]) / 2.0
    rim_h = caps["cap_rim_height_mm"]
    recess_d = caps["cap_recess_depth_mm"]

    outer_xy = build_canister_perimeter_mm(spec, radial_offset_mm=cap_rad_off)
    r_step = 10.1
    r_bore = spool["spool_top_od_mm"] / 2.0 + 0.35

    z_rim_edge = (h_shell - rim_h) if is_top else rim_h
    z_bead = (h_shell - 0.32) if is_top else 0.32
    z_top = h_shell if is_top else 0.0
    z_recess = (h_shell - recess_d) if is_top else recess_d
    z_inner_skirt = (h_shell - rim_h * 0.85) if is_top else (rim_h * 0.85)

    # 1. Compute inward inset perimeter (0.68 mm) for the top of the rounded crimp bead
    n_out = len(outer_xy)
    inset_xy: list[tuple[float, float]] = []
    for i in range(n_out):
        p = Vector((outer_xy[i][0], outer_xy[i][1], 0.0))
        p_prev = Vector((outer_xy[(i - 1) % n_out][0], outer_xy[(i - 1) % n_out][1], 0.0))
        p_next = Vector((outer_xy[(i + 1) % n_out][0], outer_xy[(i + 1) % n_out][1], 0.0))
        t1 = (p - p_prev).normalized() if (p - p_prev).length > 1e-5 else Vector((1, 0, 0))
        t2 = (p_next - p).normalized() if (p_next - p).length > 1e-5 else Vector((1, 0, 0))
        inward = Vector((-(t1 + t2).y, (t1 + t2).x, 0.0)).normalized()
        ip = p + inward * 0.68
        inset_xy.append((ip.x, ip.y))

    # 2. Build flat stamped annulus between inset_xy (outer) and circle r_step (inner) via 2D Curve fill
    curve_data = bpy.data.curves.new(f"{name}_Deck_Curve", type="CURVE")
    curve_data.dimensions = "2D"
    curve_data.fill_mode = "BOTH"

    sp_out = curve_data.splines.new("POLY")
    sp_out.points.add(len(inset_xy) - 1)
    for idx, (px, py) in enumerate(inset_xy):
        sp_out.points[idx].co = (px * MM, py * MM, 0.0, 1.0)
    sp_out.use_cyclic_u = True

    segs = 96
    sp_hole = curve_data.splines.new("POLY")
    sp_hole.points.add(segs - 1)
    for s in range(segs):
        th = (2.0 * math.pi * s) / segs
        sp_hole.points[s].co = (r_step * math.cos(th) * MM, r_step * math.sin(th) * MM, 0.0, 1.0)
    sp_hole.use_cyclic_u = True

    deck_obj = bpy.data.objects.new(f"{name}_Tmp", curve_data)
    collection.objects.link(deck_obj)
    bpy.context.view_layer.objects.active = deck_obj
    deck_obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    deck_mesh = bpy.context.active_object

    bm = bmesh.new()
    bm.from_mesh(deck_mesh.data)
    for v in bm.verts:
        v.co.z = z_top * MM
    for f in bm.faces:
        f.smooth = False

    # Remove helper mesh object cleanly
    bpy.data.objects.remove(deck_mesh, do_unlink=True)

    # 3. Add outer crimp skirt & bead around outer_xy -> inset_xy
    ring_skirt = [bm.verts.new((px * MM, py * MM, z_rim_edge * MM)) for (px, py) in outer_xy]
    ring_bead = [bm.verts.new((px * MM, py * MM, z_bead * MM)) for (px, py) in outer_xy]
    ring_inset = [bm.verts.new((px * MM, py * MM, z_top * MM)) for (px, py) in inset_xy]
    ring_skirt_in = []
    for i in range(n_out):
        p = Vector((outer_xy[i][0], outer_xy[i][1], 0.0))
        p_prev = Vector((outer_xy[(i - 1) % n_out][0], outer_xy[(i - 1) % n_out][1], 0.0))
        p_next = Vector((outer_xy[(i + 1) % n_out][0], outer_xy[(i + 1) % n_out][1], 0.0))
        t1 = (p - p_prev).normalized() if (p - p_prev).length > 1e-5 else Vector((1, 0, 0))
        t2 = (p_next - p).normalized() if (p_next - p).length > 1e-5 else Vector((1, 0, 0))
        inward = Vector((-(t1 + t2).y, (t1 + t2).x, 0.0)).normalized()
        ip = p + inward * 0.35
        ring_skirt_in.append(bm.verts.new((ip.x * MM, ip.y * MM, z_rim_edge * MM)))

    for ra, rb in ((ring_skirt_in, ring_skirt), (ring_skirt, ring_bead), (ring_bead, ring_inset)):
        for i in range(n_out):
            ni = (i + 1) % n_out
            verts = (ra[i], ra[ni], rb[ni], rb[i]) if is_top else (ra[i], rb[i], rb[ni], ra[ni])
            f = bm.faces.new(verts)
            f.smooth = True

    # 4. Add pure circular concentric stamped recess (r_step -> r_step-0.55 -> r_bore -> bore lip)
    c_step_top = []
    c_step_bot = []
    c_bore = []
    c_bore_lip = []
    for s in range(segs):
        th = (2.0 * math.pi * s) / segs
        ca, sa = math.cos(th), math.sin(th)
        c_step_top.append(bm.verts.new((r_step * ca * MM, r_step * sa * MM, z_top * MM)))
        c_step_bot.append(bm.verts.new(((r_step - 0.55) * ca * MM, (r_step - 0.55) * sa * MM, z_recess * MM)))
        c_bore.append(bm.verts.new((r_bore * ca * MM, r_bore * sa * MM, z_recess * MM)))
        c_bore_lip.append(bm.verts.new((r_bore * ca * MM, r_bore * sa * MM, z_inner_skirt * MM)))

    for ra, rb in ((c_step_top, c_step_bot), (c_step_bot, c_bore), (c_bore, c_bore_lip)):
        for s in range(segs):
            ns = (s + 1) % segs
            verts = (ra[s], ra[ns], rb[ns], rb[s]) if is_top else (ra[s], rb[s], rb[ns], ra[ns])
            f = bm.faces.new(verts)
            f.smooth = True

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.005 * MM)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def build_spool_core(spec: dict, collection: bpy.types.Collection) -> bpy.types.Object:
    """Build asymmetric hollow ABS Spool_Core with internal rewind crossbar."""
    spool = spec["asymmetric_spool_core"]
    z0 = spool["spool_bottom_flush_offset_mm"]
    z1 = spool["total_height_with_spool_mm"]
    r_out = spool["spool_top_od_mm"] / 2.0
    r_in = spool["spool_top_id_mm"] / 2.0

    bm = bmesh.new()
    segs = 64
    z_floor = z1 - 8.0
    prof = [
        (r_out, z0),
        (r_out, z1 - 0.35),
        (r_out - 0.3, z1),
        (r_in + 0.25, z1),
        (r_in, z1 - 0.3),
        (r_in, z_floor),
    ]
    rings: list[list[bmesh.types.BMVert]] = []
    center_bot = bm.verts.new((0.0, 0.0, z0 * MM))
    for rad, zz in prof:
        ring = []
        for s in range(segs):
            th = (2.0 * math.pi * s) / segs
            ring.append(bm.verts.new((rad * math.cos(th) * MM, rad * math.sin(th) * MM, zz * MM)))
        rings.append(ring)
    center_floor = bm.verts.new((0.0, 0.0, z_floor * MM))

    for s in range(segs):
        ns = (s + 1) % segs
        f = bm.faces.new((center_bot, rings[0][ns], rings[0][s]))
        f.smooth = False

    for ri in range(len(rings) - 1):
        ra, rb = rings[ri], rings[ri + 1]
        for s in range(segs):
            ns = (s + 1) % segs
            f = bm.faces.new((ra[s], ra[ns], rb[ns], rb[s]))
            f.smooth = True

    for s in range(segs):
        ns = (s + 1) % segs
        f = bm.faces.new((center_floor, rings[-1][s], rings[-1][ns]))
        f.smooth = False

    ret = bmesh.ops.create_cube(bm, size=1.0)
    for v in ret["verts"]:
        v.co.x = (-r_in - 0.1 if v.co.x < 0 else r_in + 0.1) * MM
        v.co.y = (-0.65 if v.co.y < 0 else 0.65) * MM
        v.co.z = ((z_floor + 0.5) if v.co.z < 0 else (z1 - 2.2)) * MM

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Spool_Core_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Spool_Core", mesh)
    collection.objects.link(obj)
    return obj


def _add_rounded_rect_spline(
    curve_data: bpy.types.Curve,
    cx: float,
    cy: float,
    w: float,
    h: float,
    r: float,
) -> None:
    hw = w * 0.5
    hh = h * 0.5
    rr = min(r, hw * 0.9, hh * 0.9)
    corners = [
        (cx + hw - rr, cy + hh - rr, 0.0, math.pi * 0.5),
        (cx - hw + rr, cy + hh - rr, math.pi * 0.5, math.pi),
        (cx - hw + rr, cy - hh + rr, math.pi, math.pi * 1.5),
        (cx + hw - rr, cy - hh + rr, math.pi * 1.5, math.pi * 2.0),
    ]
    pts: list[tuple[float, float]] = []
    for kcx, kcy, a0, a1 in corners:
        for i in range(4):
            a = a0 + (a1 - a0) * (i / 3.0)
            pts.append((kcx + rr * math.cos(a), kcy + rr * math.sin(a)))

    spline = curve_data.splines.new("POLY")
    spline.points.add(len(pts) - 1)
    for idx, (px, py) in enumerate(pts):
        spline.points[idx].co = (px, py, 0.0, 1.0)
    spline.use_cyclic_u = True


def build_film_leader(
    spec: dict,
    collection: bpy.types.Collection,
    yaw_deg: float,
) -> bpy.types.Object:
    """Build CW back-wrapped 35mm Film_Leader in local space matching the real reference photo.

    Exiting left front-tangent lip, wrapping clockwise behind the canister (+Y), and emerging
    to screen right (+X) ~14 mm past the cylinder with 3 visible top KS perforations.
    """
    shell = spec["tinplate_shell"]
    lip = spec["tangent_light_trap_lip"]
    ldr = spec["exposed_film_leader"]

    r = shell["shell_outer_diameter_mm"] / 2.0
    x_lip_tip = -(r + lip["lip_tangent_protrusion_mm"])  # -16.9 mm
    x_root = -(r - 2.0)  # -10.4 mm inside velvet trap
    y_slot = -r + lip["lip_outer_thickness_mm"] * 0.5  # -10.8 mm
    u_lip = x_root - x_lip_tip  # 6.5 mm inside slot

    w_film = ldr["film_width_mm"]  # 35.0 mm
    z_mid = shell["shell_height_mm"] * 0.5  # 20.8 mm

    # Build C1 centerline path in WORLD XY (mm), then convert into local coords by inverse yaw (-yaw_deg)
    yaw_rad = math.radians(yaw_deg)
    cy, sy = math.cos(yaw_rad), math.sin(yaw_rad)

    def to_world(lx: float, ly: float) -> tuple[float, float]:
        return (lx * cy - ly * sy, lx * sy + ly * cy)

    def to_local(wx: float, wy: float) -> tuple[float, float]:
        return (wx * cy + wy * sy, -wx * sy + wy * cy)

    p_root_w = to_world(x_root, y_slot)
    p_lip_w = to_world(x_lip_tip, y_slot)
    dir_lip_w = (-cy, -sy)  # (-1, 0) rotated by yaw

    # Smooth C1 Bezier from P_lip_w to back wrap point P3 = (0.0, +14.4) with tangent (+1, 0)
    r_wrap = 14.4
    p0 = Vector((p_lip_w[0], p_lip_w[1]))
    p1 = p0 + Vector(dir_lip_w) * 6.0
    p2 = Vector((-8.5, r_wrap))
    p3 = Vector((0.0, r_wrap))

    # Sample path densely by arc length
    path_pts: list[tuple[float, float]] = []
    # 1) Inside slot: p_root_w -> p_lip_w
    for i in range(12):
        t = i / 12.0
        path_pts.append((
            p_root_w[0] + (p_lip_w[0] - p_root_w[0]) * t,
            p_root_w[1] + (p_lip_w[1] - p_root_w[1]) * t,
        ))

    # 2) Cubic Bezier P0 -> P3
    n_bez = 40
    for i in range(n_bez):
        t = i / n_bez
        mt = 1.0 - t
        pt = (mt ** 3) * p0 + 3 * (mt ** 2) * t * p1 + 3 * mt * (t ** 2) * p2 + (t ** 3) * p3
        path_pts.append((pt.x, pt.y))

    # 3) Brief CW arc on R_wrap from 90 deg down to 78 deg
    n_arc = 10
    th_exit = math.radians(78.0)
    for i in range(n_arc + 1):
        t = i / n_arc
        th = math.pi * 0.5 + (th_exit - math.pi * 0.5) * t
        path_pts.append((r_wrap * math.cos(th), r_wrap * math.sin(th)))

    # 4) Straight tangent exit past right cylinder edge (+12.4 mm) out to +26.5 mm
    p_ex = Vector((r_wrap * math.cos(th_exit), r_wrap * math.sin(th_exit)))
    dir_ex = Vector((math.sin(th_exit), -math.cos(th_exit)))  # (+0.978, -0.208)
    exit_len = 24.5
    n_ex = 32
    for i in range(1, n_ex + 1):
        t = i / n_ex
        pt = p_ex + dir_ex * (exit_len * t)
        path_pts.append((pt.x, pt.y))

    # Compute cumulative arc length u_mm along path_pts
    cum_u = [0.0]
    for i in range(1, len(path_pts)):
        cum_u.append(cum_u[-1] + math.hypot(path_pts[i][0] - path_pts[i - 1][0], path_pts[i][1] - path_pts[i - 1][1]))
    l_total = cum_u[-1]

    # Build 2D curve with UPPER tongue matching reference photo (top edge straight, bottom edge steps up behind cylinder)
    curve_data = bpy.data.curves.new("Film_Leader_Curve", type="CURVE")
    curve_data.dimensions = "2D"
    curve_data.fill_mode = "BOTH"

    # Bottom edge steps up behind the canister around u = l_total - 21.0 .. l_total - 17.0
    # leaving upper ~20.5 mm tongue (v from -3.0 up to +17.5) protruding cleanly on the right!
    u_cut_start = l_total - 22.0
    u_cut_end = l_total - 17.5
    v_step_bot = -3.0

    outer_uv: list[tuple[float, float]] = [
        (0.0, -w_film * 0.5),
        (u_cut_start, -w_film * 0.5),
    ]
    # Smooth S-curve step up from -17.5 mm to -3.0 mm
    for i in range(1, 13):
        t = i / 12.0
        s = t * t * (3.0 - 2.0 * t)
        uu = u_cut_start + (u_cut_end - u_cut_start) * t
        vv = -w_film * 0.5 + (v_step_bot - (-w_film * 0.5)) * s
        outer_uv.append((uu, vv))

    outer_uv.append((l_total - 3.2, v_step_bot))
    # Rounded bottom-right corner of tongue
    for i in range(1, 9):
        t = i / 8.0
        a = -math.pi * 0.5 + math.pi * 0.5 * t
        outer_uv.append((l_total - 3.2 + 3.2 * math.cos(a), (v_step_bot + 3.2) + 3.2 * math.sin(a)))
    # Rounded top-right corner of tongue
    for i in range(1, 9):
        t = i / 8.0
        a = 0.0 + math.pi * 0.5 * t
        outer_uv.append((l_total - 3.2 + 3.2 * math.cos(a), (w_film * 0.5 - 3.2) + 3.2 * math.sin(a)))
    outer_uv.append((0.0, w_film * 0.5))

    spline = curve_data.splines.new("POLY")
    spline.points.add(len(outer_uv) - 1)
    for idx, (uu, vv) in enumerate(outer_uv):
        spline.points[idx].co = (uu * MM, vv * MM, 0.0, 1.0)
    spline.use_cyclic_u = True

    pw = ldr["ks_perf_width_mm"]
    ph = ldr["ks_perf_height_mm"]
    pitch = ldr["ks_perf_pitch_mm"]
    pr = ldr["ks_perf_corner_radius_mm"]

    v_perf_bot = -w_film * 0.5 + 2.0 + ph * 0.5
    v_perf_top = w_film * 0.5 - 2.0 - ph * 0.5

    u_first = u_lip + 1.0
    k = 0
    while True:
        uc = u_first + k * pitch
        if uc + pw * 0.5 >= l_total - 2.4:
            break
        _add_rounded_rect_spline(curve_data, uc * MM, v_perf_top * MM, pw * MM, ph * MM, pr * MM)
        if uc + pw * 0.5 < u_cut_start - 0.8:
            _add_rounded_rect_spline(curve_data, uc * MM, v_perf_bot * MM, pw * MM, ph * MM, pr * MM)
        k += 1

    curve_obj = bpy.data.objects.new("Film_Leader_Tmp", curve_data)
    collection.objects.link(curve_obj)
    bpy.context.view_layer.objects.active = curve_obj
    curve_obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    mesh_obj = bpy.context.active_object
    mesh_obj.name = "Film_Leader"

    # Bisect flat 2D mesh every 1.0 mm along travel u BEFORE wrapping around canister
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    n_slices = int(l_total)
    for step in range(1, n_slices):
        x_cut = step * 1.0 * MM
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(
            bm,
            geom=geom,
            plane_co=(x_cut, 0.0, 0.0),
            plane_no=(1.0, 0.0, 0.0),
        )
    bm.to_mesh(mesh_obj.data)
    bm.free()

    # Map u_mm along path_pts -> world XY -> inverse-yaw local XY
    def sample_path_world(u_val: float) -> tuple[float, float]:
        if u_val <= 0.0:
            return path_pts[0]
        if u_val >= l_total:
            return path_pts[-1]
        # Binary/linear search
        lo, hi = 0, len(cum_u) - 1
        while lo + 1 < hi:
            mid = (lo + hi) // 2
            if cum_u[mid] <= u_val:
                lo = mid
            else:
                hi = mid
        seg_len = max(1e-6, cum_u[hi] - cum_u[lo])
        alpha = (u_val - cum_u[lo]) / seg_len
        return (
            path_pts[lo][0] + (path_pts[hi][0] - path_pts[lo][0]) * alpha,
            path_pts[lo][1] + (path_pts[hi][1] - path_pts[lo][1]) * alpha,
        )

    me = mesh_obj.data
    for vert in me.vertices:
        u_mm = vert.co.x / MM
        v_mm = vert.co.y / MM
        wx, wy = sample_path_world(u_mm)
        lx, ly = to_local(wx, wy)
        vert.co = (lx * MM, ly * MM, (z_mid + v_mm) * MM)

    solid = mesh_obj.modifiers.new("FilmThickness", type="SOLIDIFY")
    solid.thickness = ldr["film_thickness_mm"] * MM
    solid.offset = 0.0
    solid.use_rim = True
    bpy.ops.object.modifier_apply(modifier=solid.name)

    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh_obj.data)
    bm.free()

    edge_split = mesh_obj.modifiers.new("EdgeSplit", type="EDGE_SPLIT")
    edge_split.split_angle = math.radians(35.0)
    bpy.ops.object.modifier_apply(modifier=edge_split.name)

    mesh_obj.data.update()
    return mesh_obj


def make_clay_material(name: str, rgba: tuple[float, float, float, float], roughness: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def setup_world_and_lights(scene: bpy.types.Scene) -> None:
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    n_out = nt.nodes.new("ShaderNodeOutputWorld")
    n_bg = nt.nodes.new("ShaderNodeBackground")
    n_bg.inputs["Strength"].default_value = 0.95

    n_env = nt.nodes.new("ShaderNodeTexEnvironment")
    n_env.image = bpy.data.images.load(str(HDRI_PATH))

    n_map = nt.nodes.new("ShaderNodeMapping")
    n_map.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(-38.0))
    n_coord = nt.nodes.new("ShaderNodeTexCoord")

    nt.links.new(n_coord.outputs["Generated"], n_map.inputs["Vector"])
    nt.links.new(n_map.outputs["Vector"], n_env.inputs["Vector"])
    nt.links.new(n_env.outputs["Color"], n_bg.inputs["Color"])
    nt.links.new(n_bg.outputs["Background"], n_out.inputs["Surface"])

    bpy.ops.mesh.primitive_plane_add(size=0.4, location=(0.0, 0.0, -0.00002))
    ground = bpy.context.active_object
    ground.name = "Darkroom_Ground_Bounce"
    ground.visible_camera = False
    ground.visible_shadow = False
    ground_mat = make_clay_material("Darkroom_Bounce_Mat", (0.004, 0.004, 0.005, 1.0), 0.92)
    ground.data.materials.append(ground_mat)

    light_data = bpy.data.lights.new("Rim_Area_Light", type="AREA")
    light_data.energy = 1.6
    light_data.shape = "RECTANGLE"
    light_data.size = 0.018
    light_data.size_y = 0.090
    light_obj = bpy.data.objects.new("Rim_Area_Light", light_data)
    light_obj.location = (0.075, 0.065, 0.042)
    direction = Vector((0.0, 0.0, 0.022)) - light_obj.location
    light_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(light_obj)


def setup_canonical_camera(scene: bpy.types.Scene) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new("Canonical_Camera")
    cam_data.lens = 110.0
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.001
    cam_data.clip_end = 10.0

    cam_obj = bpy.data.objects.new("Canonical_Camera", cam_data)
    scene.collection.objects.link(cam_obj)

    target = Vector((4.2 * MM, 0.0, 22.8 * MM))
    pitch_deg = 10.0
    dist = 232.0 * MM
    cam_pos = target + Vector((
        0.0,
        -dist * math.cos(math.radians(pitch_deg)),
        dist * math.sin(math.radians(pitch_deg)),
    ))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj
    return cam_obj


def add_view_camera(
    scene: bpy.types.Scene,
    name: str,
    location_mm: tuple[float, float, float],
    target_mm: tuple[float, float, float],
    lens_mm: float = 110.0,
) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new(name)
    cam_data.lens = lens_mm
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.001
    cam_data.clip_end = 10.0
    cam_obj = bpy.data.objects.new(name, cam_data)
    scene.collection.objects.link(cam_obj)
    loc = Vector(location_mm) * MM
    tgt = Vector(target_mm) * MM
    cam_obj.location = loc
    cam_obj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    return cam_obj


def render_clay_collage(scene: bpy.types.Scene, leader: bpy.types.Object, clay_out: pathlib.Path) -> None:
    tmp_dir = clay_out.parent / "_clay_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    can_cam = bpy.data.objects["Canonical_Camera"]
    # View 3: Close-up looking at the left tangent lip mouth & recessed velvet (rotated -60 deg)
    lip_cam = add_view_camera(
        scene,
        "Cam_Closeup_Lip",
        location_mm=(-48.0, +46.0, 28.0),
        target_mm=(-17.2, +9.2, 22.0),
        lens_mm=105.0,
    )
    # View 4: Close-up of top crimped cap + asymmetric spool core
    top_cam = add_view_camera(
        scene,
        "Cam_Closeup_Top",
        location_mm=(-20.0, -56.0, 68.0),
        target_mm=(-1.5, 0.0, 41.5),
        lens_mm=105.0,
    )

    views = [
        ("1. CANONICAL FRONT (NO LEADER)", can_cam, False, (660, 840), tmp_dir / "v1.png"),
        ("2. CANONICAL FRONT (UNEXPOSED LEADER)", can_cam, True, (660, 840), tmp_dir / "v2.png"),
        ("3. CLOSEUP: TANGENT LIP & RECESSED VELVET", lip_cam, False, (660, 840), tmp_dir / "v3.png"),
        ("4. CLOSEUP: CRIMPED CAP & SPOOL CORE", top_cam, False, (660, 840), tmp_dir / "v4.png"),
    ]

    for _, cam, show_leader, (rw, rh), out_file in views:
        leader.hide_render = not show_leader
        scene.camera = cam
        scene.render.resolution_x = rw
        scene.render.resolution_y = rh
        scene.render.filepath = str(out_file)
        bpy.ops.render.render(write_still=True)

    leader.hide_render = True
    scene.camera = can_cam
    scene.render.resolution_x = 1320
    scene.render.resolution_y = 1680

    clay_out.parent.mkdir(parents=True, exist_ok=True)
    spec_list = [(lbl, str(p)) for (lbl, _, _, _, p) in views]
    stitch_py = """
import json, sys
from PIL import Image, ImageDraw, ImageFont
views = json.loads(sys.argv[1])
out_path = sys.argv[2]
cw, ch, pad, header_h = 660, 840, 24, 40
canvas = Image.new("RGBA", (cw * 2 + pad * 3, (ch + header_h) * 2 + pad * 3), (13, 13, 15, 255))
draw = ImageDraw.Draw(canvas)
font = ImageFont.load_default()
for idx, (label, img_path) in enumerate(views):
    col = idx % 2
    row = idx // 2
    ox = pad + col * (cw + pad)
    oy = pad + row * (ch + header_h + pad)
    draw.text((ox, oy + 12), label, fill=(217, 138, 43, 255), font=font)
    draw.rectangle([ox - 1, oy + header_h - 1, ox + cw, oy + header_h + ch], outline=(42, 42, 48, 255))
    tile = Image.open(img_path).convert("RGBA")
    canvas.alpha_composite(tile, (ox, oy + header_h))
canvas.convert("RGB").save(out_path, format="PNG")
"""
    venv_py = ROOT / ".venv" / "bin" / "python"
    subprocess.run([str(venv_py), "-c", stitch_py, json.dumps(spec_list), str(clay_out)], check=True)


def main() -> None:
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--clay-out", type=pathlib.Path, default=DEFAULT_CLAY_OUT)
    parser.add_argument("--samples", type=int, default=48)
    args = parser.parse_args(extra)

    spec = load_spec()
    clear_scene()
    scene = bpy.context.scene
    setup_units(scene)
    backend = configure_cycles_render(scene, 1320, 1680, args.samples)
    print(f"[build_canister_master] Cycles backend: {backend}, samples={args.samples}")

    col = bpy.data.collections.new("Canister_Master")
    scene.collection.children.link(col)

    # Rotate -60 deg CW around Z to match user's real Kodak 400TX reference photo:
    # flat tangent wing on front-left, broad round cylinder front, and CW back-wrapped leader emerging on right.
    yaw_deg = -60.0
    root_empty = bpy.data.objects.new("Canister_Root", None)
    root_empty.rotation_euler = Euler((0.0, 0.0, math.radians(yaw_deg)), "XYZ")
    col.objects.link(root_empty)

    body = build_body_shell(spec, col)
    velvet = build_velvet_trap(spec, col)
    cap_top = _build_end_cap(spec, "Cap_Top", True, col)
    cap_bot = _build_end_cap(spec, "Cap_Bottom", False, col)
    spool = build_spool_core(spec, col)
    leader = build_film_leader(spec, col, yaw_deg=yaw_deg)

    for obj in (body, velvet, cap_top, cap_bot, spool, leader):
        obj.parent = root_empty

    body.data.materials.append(make_clay_material("Clay_Body", (0.58, 0.58, 0.60, 1.0), 0.42))
    cap_mat = make_clay_material("Clay_Caps", (0.28, 0.28, 0.30, 1.0), 0.32)
    cap_top.data.materials.append(cap_mat)
    cap_bot.data.materials.append(cap_mat)
    spool.data.materials.append(make_clay_material("Clay_Spool", (0.20, 0.20, 0.22, 1.0), 0.50))
    velvet.data.materials.append(make_clay_material("Clay_Velvet", (0.04, 0.04, 0.045, 1.0), 0.95))
    leader.data.materials.append(make_clay_material("Clay_Leader", (0.36, 0.24, 0.16, 1.0), 0.35))

    setup_world_and_lights(scene)
    setup_canonical_camera(scene)

    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(MASTER_BLEND_PATH))
    print(f"[build_canister_master] Saved master blend: {MASTER_BLEND_PATH}")

    render_clay_collage(scene, leader, args.clay_out)
    print(f"[build_canister_master] Saved clay review collage: {args.clay_out}")


if __name__ == "__main__":
    main()
