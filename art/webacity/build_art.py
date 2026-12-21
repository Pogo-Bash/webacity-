"""webacity art: clay-toy renders for the editor UI (art/webacity/SPEC.md).

Procedural, fixed seeds, re-runnable, one script. Builds everything from an empty factory-startup
file (bpy only: primitives, modifiers, curves, procedural materials) and renders the masters:

  --shot cassette  out/cassette.png (1600x1200 RGBA, transparent): the empty-state hero, a clay
                   cassette standing up, three-quarter view from slightly above
  --shot icon      out/icon.png (1024x1024 RGBA, transparent): the brand mark, a chunky clay
                   waveform (rounded mauve/peach bars) on a rounded surface0 tile
  --shot all       both (default; also a comma list: cassette,icon)

Run (from the repo root):
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
      -P art/webacity/build_art.py -- [--preview] [--shot cassette|icon|all] [--samples N]

  --preview        50 % size, 1/8 samples, files named out/<stem>-preview.png
  --samples N      override the shot's samples (finals: cassette 256, icon 192)
  --icon-variant   tile (default) or cassette (the cassette seen front-on)
  --save-blend     also write out/<shot>.blend

Web files: node tools/convert-art.mjs. Helpers adapted from the portfolio's art/desk/build_desk.py.
"""

import bpy
import bmesh
import json
import math
import os
import random
import sys
import time
from mathutils import Vector, Matrix
from bpy_extras.object_utils import world_to_camera_view

ARGV = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def opt(name, default=None, cast=str):
    return cast(ARGV[ARGV.index(name) + 1]) if name in ARGV else default


PREVIEW = "--preview" in ARGV
RES_PCT = 50 if PREVIEW else 100
SAMPLES = opt("--samples", None, int)
SAVE_BLEND = "--save-blend" in ARGV
ICON_VARIANT = opt("--icon-variant", "tile")
ALL_SHOTS = ["cassette", "icon"]
SHOTS = opt("--shot", "all")
SHOTS = ALL_SHOTS if SHOTS == "all" else [s.strip() for s in SHOTS.split(",") if s.strip()]
for s in SHOTS:
    if s not in ALL_SHOTS:
        raise SystemExit(f"[art] unknown shot {s!r} (want {ALL_SHOTS} or all)")

try:
    HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:  # pragma: no cover
    HERE = os.path.join(os.getcwd(), "art", "webacity")
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
TIMINGS = {}

# --------------------------------------------------------------------------------------
# Palette (Catppuccin Mocha; hex = sRGB display values, sockets take linear)
# --------------------------------------------------------------------------------------
C = {
    "crust": "#11111b", "mantle": "#181825", "base": "#1e1e2e", "surface0": "#313244",
    "surface1": "#45475a", "surface2": "#585b70", "overlay0": "#6c7086", "text": "#cdd6f4",
    "mauve": "#cba6f7", "lavender": "#b4befe", "blue": "#89b4fa", "sapphire": "#74c7ec",
    "teal": "#94e2d5", "green": "#a6e3a1", "peach": "#fab387", "red": "#f38ba8",
    "flamingo": "#f2cdcd", "rosewater": "#f5e0dc",
}


def srgb(hexs):
    h = C.get(hexs, hexs).lstrip("#")
    return [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]


def _lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def H(hexs):
    return tuple(_lin(c) for c in srgb(C.get(hexs, hexs))) + (1.0,)


def mix_hex(a, b, t):
    ca, cb = srgb(C.get(a, a)), srgb(C.get(b, b))
    return "#" + "".join(f"{int(round((x + (y - x) * t) * 255)):02x}" for x, y in zip(ca, cb))


# --------------------------------------------------------------------------------------
# Scene, collections
# --------------------------------------------------------------------------------------
scene = bpy.context.scene
COLLS = {}
CUR = [None]


def coll(name):
    if name not in COLLS:
        c = bpy.data.collections.new(name)
        scene.collection.children.link(c)
        COLLS[name] = c
    CUR[0] = COLLS[name]
    return COLLS[name]


def link(ob):
    (CUR[0] or scene.collection).objects.link(ob)
    return ob


# --------------------------------------------------------------------------------------
# Materials
# --------------------------------------------------------------------------------------

def sock_in(node, name, typ=None):
    for s in node.inputs:
        if s.name == name and (typ is None or s.type == typ):
            return s
    raise KeyError(f"{node.bl_idname}: no input {name}")


def new_mat(name):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    m.node_tree.nodes.clear()
    return m


MATS = {}


def clay(hexs, rough=0.6, sss=0.06, metal=0.0, coat=0.0, spec=0.4, name=None):
    key = (hexs, rough, sss, metal, coat, spec, name)
    if key in MATS:
        return MATS[key]
    m = new_mat(name or f"clay_{hexs.lstrip('#')}")
    nt = m.node_tree
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    b = nt.nodes.new("ShaderNodeBsdfPrincipled")
    sock_in(b, "Base Color").default_value = H(hexs)
    sock_in(b, "Roughness").default_value = rough
    sock_in(b, "Metallic").default_value = metal
    sock_in(b, "Specular IOR Level").default_value = spec
    sock_in(b, "Coat Weight").default_value = coat
    if sss > 0:
        sock_in(b, "Subsurface Weight").default_value = sss
        sock_in(b, "Subsurface Radius").default_value = (1.0, 0.55, 0.4)
        sock_in(b, "Subsurface Scale").default_value = 0.03
    nt.links.new(b.outputs[0], out.inputs["Surface"])
    m.diffuse_color = H(hexs)
    MATS[key] = m
    return m


def emit(hexs, strength):
    key = ("emit", hexs, strength)
    if key in MATS:
        return MATS[key]
    m = new_mat(f"emit_{hexs.lstrip('#')}_{strength:g}")
    nt = m.node_tree
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    e = nt.nodes.new("ShaderNodeEmission")
    sock_in(e, "Color").default_value = H(hexs)
    sock_in(e, "Strength").default_value = strength
    nt.links.new(e.outputs[0], out.inputs["Surface"])
    MATS[key] = m
    return m


# --------------------------------------------------------------------------------------
# Geometry helpers (all meshes get a soft bevel: toy clay)
# --------------------------------------------------------------------------------------

def mesh_obj(name, bm, m, loc=(0, 0, 0), smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    if m is not None:
        me.materials.append(m)
    if smooth:
        me.shade_smooth()
    return link(ob)


def add_bevel(ob, width, segs=3, angle=30):
    if width <= 1e-4:
        return ob
    mod = ob.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segs
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = True
    ob.data.shade_smooth()
    return ob


def rbox(name, size, loc, m, bevel=0.02, segs=3, rot=(0, 0, 0)):
    dx, dy, dz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * dx, v.co.y * dy, v.co.z * dz))
    ob = mesh_obj(name, bm, m, loc)
    ob.rotation_euler = rot
    return add_bevel(ob, min(bevel, 0.45 * min(dx, dy, dz)), segs)


def cone(name, center, r1, r2, depth, m, axis="Z", bevel=0.01, segs=40, rot=None):
    bm = bmesh.new()
    mat = {"X": Matrix.Rotation(math.pi / 2, 4, "Y"), "Y": Matrix.Rotation(math.pi / 2, 4, "X"),
           "Z": Matrix.Identity(4)}[axis]
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2,
                          depth=depth, matrix=mat)
    ob = mesh_obj(name, bm, m, center)
    if rot:
        ob.rotation_euler = rot
    return add_bevel(ob, min(bevel, 0.4 * min(depth, 2 * max(r1, r2))), 3)


def cyl(name, center, r, depth, m, axis="Z", bevel=0.01, segs=40, rot=None):
    return cone(name, center, r, r, depth, m, axis, bevel, segs, rot)


def torus(name, center, R, r, m, seg_major=48, seg_minor=16):
    """Torus ring around Z."""
    verts, faces = [], []
    for i in range(seg_major):
        a = 2 * math.pi * i / seg_major
        for j in range(seg_minor):
            b = 2 * math.pi * j / seg_minor
            rr = R + r * math.cos(b)
            verts.append((rr * math.cos(a), rr * math.sin(a), r * math.sin(b)))
    for i in range(seg_major):
        i2 = (i + 1) % seg_major
        for j in range(seg_minor):
            j2 = (j + 1) % seg_minor
            faces.append((i * seg_minor + j, i2 * seg_minor + j, i2 * seg_minor + j2, i * seg_minor + j2))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    me.shade_smooth()
    me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = center
    return link(ob)


def tube_curve(name, pts, radius, m, resolution=12, smooth=True):
    """A bevelled curve through pts (a squiggle)."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = radius
    cu.bevel_resolution = 4
    cu.use_fill_caps = True
    cu.resolution_u = resolution
    if smooth:
        sp = cu.splines.new("BEZIER")
        sp.bezier_points.add(len(pts) - 1)
        for bp, p in zip(sp.bezier_points, pts):
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = "AUTO"
    else:
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for pp, p in zip(sp.points, pts):
            pp.co = (*p, 1.0)
    cu.materials.append(m)
    return link(bpy.data.objects.new(name, cu))


def poly_prism(name, pts2d, z0, z1, loc, m, bevel=0.01, segs=3, rot=(0, 0, 0)):
    """Extruded polygon (x, y) from z0 to z1."""
    n = len(pts2d)
    verts = [(x, y, z0) for x, y in pts2d] + [(x, y, z1) for x, y in pts2d]
    faces = [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    for i in range(n):
        i2 = (i + 1) % n
        faces.append((i, i2, n + i2, n + i))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    me.materials.append(m)
    ob = link(bpy.data.objects.new(name, me))
    ob.location = loc
    ob.rotation_euler = rot
    return add_bevel(ob, bevel, segs)


def rrect_pts(w, h, r, n=10):
    """Rounded-rectangle outline (counter-clockwise), corner radius r (r = w/2 gives a pill)."""
    r = min(r, w / 2, h / 2)
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0.0), (-w / 2 + r, h / 2 - r, 0.5 * math.pi),
                       (-w / 2 + r, -h / 2 + r, math.pi), (w / 2 - r, -h / 2 + r, 1.5 * math.pi)):
        for k in range(n + 1):
            a = a0 + 0.5 * math.pi * k / n
            p = (cx + r * math.cos(a), cy + r * math.sin(a))
            if not pts or (abs(p[0] - pts[-1][0]) > 1e-6 or abs(p[1] - pts[-1][1]) > 1e-6):
                pts.append(p)
    if abs(pts[0][0] - pts[-1][0]) < 1e-6 and abs(pts[0][1] - pts[-1][1]) < 1e-6:
        pts.pop()
    return pts


def rplate(name, w, h, z0, z1, loc, m, r, bevel=0.004, segs=3):
    """A flat plate with rounded corners (label, window, tile), bevelled faces."""
    return poly_prism(name, rrect_pts(w, h, r), z0, z1, loc, m, bevel=bevel, segs=segs)


# --------------------------------------------------------------------------------------
# Groups: build in local coordinates, then parent under one transformed empty
# --------------------------------------------------------------------------------------

class Group:
    def __init__(self, gid, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
        self.gid, self.loc, self.rot, self.scale = gid, loc, rot, scale

    def __enter__(self):
        coll(self.gid)
        self.before = set(bpy.data.objects.keys())
        return self

    def __exit__(self, *exc):
        new = [o for o in bpy.data.objects if o.name not in self.before]
        self.root = link(bpy.data.objects.new(f"{self.gid}_root", None))
        for o in new:
            if o.parent is None:
                o.parent = self.root
        self.root.location = self.loc
        self.root.rotation_euler = self.rot
        self.root.scale = (self.scale,) * 3
        self.objs = [o for o in new if o.type in ("MESH", "CURVE", "FONT")]
        bpy.context.view_layer.update()
        return False


# --------------------------------------------------------------------------------------
# The cassette (from the portfolio's build_cassette, detailed up for a close-up)
# Built lying flat, label on +Z, squiggle towards +Y; the shots stand it up.
# --------------------------------------------------------------------------------------
CAS_W, CAS_D, CAS_T = 0.5, 0.32, 0.055


def build_cassette():
    W, D, T = CAS_W, CAS_D, CAS_T
    shellm = clay(mix_hex("surface0", "surface1", 0.25), rough=0.55, name="cas_shell")
    edge = clay("surface1", rough=0.6)
    label = clay("peach", rough=0.65, sss=0.06)
    band = clay("mauve", rough=0.6, sss=0.05)
    win = clay("crust", rough=0.18, spec=0.6, coat=0.7, name="cas_window")
    hub = clay("text", rough=0.5)
    tape = clay(mix_hex("peach", "crust", 0.72), rough=0.45, name="cas_tape")
    squig = clay("base", rough=0.5)
    screw = clay("overlay0", rough=0.4, spec=0.6)

    # shell: a rounded slab, plus a slightly smaller back half (the two moulded halves)
    rplate("cas_shell", W, D, 0.0, T * 0.62, (0, 0, 0), shellm, r=0.03, bevel=0.012, segs=4)
    rplate("cas_shell_top", W - 0.006, D - 0.006, T * 0.62 - 0.004, T, (0, 0, 0), shellm, r=0.028,
           bevel=0.01, segs=4)
    # label (peach, rounded corners) with a mauve band along its lower edge
    LW, LD, LY = W * 0.86, D * 0.66, 0.026
    rplate("cas_label", LW, LD, T - 0.002, T + 0.006, (0, LY, 0), label, r=0.018, bevel=0.003)
    rplate("cas_band", LW - 0.03, 0.022, T + 0.004, T + 0.009, (0, LY - LD / 2 + 0.03, 0), band, r=0.011,
           bevel=0.002)
    # window with the tape packs and reels
    WW, WD, WY = W * 0.46, D * 0.24, -0.002
    rplate("cas_window", WW, WD, T + 0.002, T + 0.010, (0, WY, 0), win, r=WD / 2, bevel=0.0035)
    for s in (-1, 1):
        cx = s * W * 0.15
        # the tape pack shows as a dark disc just proud of the window
        cyl(f"cas_tape{s}", (cx, WY, T + 0.0105), 0.034 if s < 0 else 0.026, 0.002, tape, bevel=0.0008, segs=48)
        torus(f"cas_hub{s}", (cx, WY, T + 0.013), 0.0165, 0.0055, hub, seg_minor=12)
        for k in range(6):
            a = k * math.pi / 3
            rbox(f"cas_tooth{s}_{k}", (0.008, 0.0045, 0.006),
                 (cx + 0.011 * math.cos(a), WY + 0.011 * math.sin(a), T + 0.013), hub, bevel=0.0015, rot=(0, 0, a))
    # waveform: a raised squiggle across the label above the window (fixed shape, no randomness)
    pts = []
    for i in range(49):
        t = i / 48
        x = -W * 0.36 + t * W * 0.72
        env = 0.35 + 0.65 * abs(math.sin(t * math.pi * 2.3 + 0.4))
        amp = 0.024 * env * math.sin(t * math.pi * 11)
        pts.append((x, 0.1 + amp, T + 0.0125))
    tube_curve("cas_wave", pts, 0.0058, squig, smooth=True)
    # bottom trapezoid (head opening) with the capstan holes
    poly_prism("cas_trap", [(-0.135, -0.158), (0.135, -0.158), (0.105, -0.105), (-0.105, -0.105)],
               T - 0.004, T + 0.005, (0, 0, 0), edge, bevel=0.0035)
    for s in (-1, 1):
        cyl(f"cas_hole{s}", (s * 0.062, -0.133, T + 0.0055), 0.011, 0.003, win, bevel=0.001)
    cyl("cas_hole_mid", (0, -0.14, T + 0.0055), 0.007, 0.003, win, bevel=0.001)
    # corner screws
    for sx in (-1, 1):
        for sy in (-1, 1):
            if sy < 0:
                p = (sx * (W / 2 - 0.022), -D / 2 + 0.022)
            else:
                p = (sx * (W / 2 - 0.022), D / 2 - 0.022)
            cyl(f"cas_screw{sx}{sy}", (p[0], p[1], T + 0.0005), 0.0075, 0.003, screw, bevel=0.0012, segs=24)
            rbox(f"cas_slot{sx}{sy}", (0.009, 0.0018, 0.002), (p[0], p[1], T + 0.0022), win, bevel=0.0006,
                 rot=(0, 0, math.radians(35 * sx * sy)))


# --------------------------------------------------------------------------------------
# The icon: a chunky clay waveform on a rounded tile
# --------------------------------------------------------------------------------------
TILE = 1.0


def build_icon_tile():
    tilem = clay(mix_hex("surface0", "surface1", 0.15), rough=0.55, name="tile")
    # tile lying flat, face on +Z
    rplate("tile", TILE, TILE, 0.0, 0.16, (0, 0, 0), tilem, r=0.2, bevel=0.05, segs=5)
    # bars: pills, symmetric-ish heights, mauve on the outside going to peach in the middle
    heights = [0.26, 0.48, 0.70, 0.56, 0.36, 0.20]
    n = len(heights)
    bw, gap = 0.1, 0.036
    x0 = -(n * bw + (n - 1) * gap) / 2 + bw / 2
    cols = ["mauve", mix_hex("mauve", "peach", 0.35), "peach", "peach", mix_hex("mauve", "peach", 0.35), "mauve"]
    for i, (h, col) in enumerate(zip(heights, cols)):
        m = clay(col, rough=0.6, sss=0.06, name=f"bar_{i}")
        poly_prism(f"bar{i}", rrect_pts(bw, h, bw / 2, n=12), 0.14, 0.24, (x0 + i * (bw + gap), 0.0, 0.0), m,
                   bevel=0.03, segs=5)


# --------------------------------------------------------------------------------------
# Lights, world, camera, render settings
# --------------------------------------------------------------------------------------
CAM = None


def area(name, loc, target, size, power, hexs, size_y=None, glossy=True):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "RECTANGLE" if size_y else "DISK"
    ld.size = size
    if size_y:
        ld.size_y = size_y
    ld.energy, ld.color = power, H(hexs)[:3]
    ob = link(bpy.data.objects.new(name, ld))
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
    if glossy is False:
        ob.visible_glossy = False
    return ob


def build_world(strength=0.35):
    w = bpy.data.worlds.new("Night")
    scene.world = w
    if w.node_tree is None:
        w.use_nodes = True
    bg = w.node_tree.nodes.get("Background") or w.node_tree.nodes.new("ShaderNodeBackground")
    sock_in(bg, "Color").default_value = H("mantle")
    sock_in(bg, "Strength").default_value = strength


def build_camera():
    global CAM
    coll("RIG")
    cd = bpy.data.cameras.new("Cam")
    CAM = link(bpy.data.objects.new("Cam", cd))
    scene.camera = CAM


def aim_camera(target, az_deg, el_deg, dist, lens, shift=(0.0, 0.0)):
    az, el = math.radians(az_deg), math.radians(el_deg)
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    CAM.location = Vector(target) + d * dist
    CAM.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    cd = CAM.data
    cd.lens, cd.sensor_fit, cd.sensor_width = lens, "AUTO", 36.0
    cd.shift_x, cd.shift_y = shift
    cd.clip_start, cd.clip_end = 0.01, 100.0
    bpy.context.view_layer.update()


def setup_render():
    scene.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == "METAL"
        scene.cycles.device = "GPU"
        print("[art] devices:", [(d.name, d.type, d.use) for d in prefs.devices])
    except Exception as e:  # pragma: no cover
        print("[art] GPU setup failed, using CPU:", e)
    cy = scene.cycles
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.01
    cy.adaptive_min_samples = 16
    cy.seed = 0
    cy.use_denoising = True
    try:
        cy.denoiser = "OPENIMAGEDENOISE"
        cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
        cy.denoising_prefilter = "ACCURATE"
        cy.denoising_use_gpu = True
    except Exception as e:
        print("[art] denoise option:", e)
    cy.max_bounces = 8
    cy.diffuse_bounces = 4
    cy.glossy_bounces = 4
    cy.transmission_bounces = 8
    cy.transparent_max_bounces = 8
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.sample_clamp_indirect = 6.0
    cy.filter_width = 1.5
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_depth = "16"
    scene.render.image_settings.compression = 15
    try:
        scene.display_settings.display_device = "sRGB"
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"


def out_path(stem):
    return os.path.join(OUT, f"{stem}{'-preview' if PREVIEW else ''}.png")


def render(path, w, h, samples, label):
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = RES_PCT
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    scene.cycles.samples = SAMPLES or (max(16, samples // 8) if PREVIEW else samples)
    scene.render.filepath = path
    t = time.time()
    bpy.ops.render.render(write_still=True)
    dt = time.time() - t
    TIMINGS[label] = round(dt, 1)
    print(f"[art] {os.path.basename(path)}: {w * RES_PCT // 100}x{h * RES_PCT // 100}, "
          f"{scene.cycles.samples} samples, {dt:.1f} s", flush=True)


def proj_verts(objs):
    """Normalised image coords (fx, fy), y down, of the objects' evaluated vertices."""
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in objs:
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        mw = oe.matrix_world
        n = len(me.vertices)
        step = max(1, n // 3000)
        for i in range(0, n, step):
            v = world_to_camera_view(scene, CAM, mw @ me.vertices[i].co)
            pts.append((v.x, 1 - v.y))
        oe.to_mesh_clear()
    return pts


def frame(objs, target, az, el, lens, w, h, fill):
    """Aim the camera at target from (az, el) and solve distance + lens shift so the objects'
    projected extent is centred and its larger side (relative to the frame) equals fill."""
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    dist, sx, sy = 6.0, 0.0, 0.0
    aspect = w / h
    for _ in range(8):
        aim_camera(target, az, el, dist, lens, (sx, sy))
        fp = proj_verts(objs)
        fx0, fx1 = min(p[0] for p in fp), max(p[0] for p in fp)
        fy0, fy1 = min(p[1] for p in fp), max(p[1] for p in fp)
        s = max(fx1 - fx0, fy1 - fy0)
        dist *= s / fill
        # shift is in units of the larger frame side
        if aspect >= 1:
            sx += ((fx0 + fx1) / 2 - 0.5)
            sy -= ((fy0 + fy1) / 2 - 0.5) / aspect
        else:
            sx += ((fx0 + fx1) / 2 - 0.5) * aspect
            sy -= ((fy0 + fy1) / 2 - 0.5)
    aim_camera(target, az, el, dist, lens, (sx, sy))
    fp = proj_verts(objs)
    box = (min(p[0] for p in fp), min(p[1] for p in fp), max(p[0] for p in fp), max(p[1] for p in fp))
    print(f"[art] framed: dist {dist:.2f}, shift ({sx:.3f}, {sy:.3f}), box "
          + ", ".join(f"{v:.3f}" for v in box), flush=True)
    return box


# --------------------------------------------------------------------------------------
# Shots
# --------------------------------------------------------------------------------------
SCALE = 4.0  # the cassette is 2 m wide in the scene: light powers stay in a familiar range


def shot_cassette():
    # stood up on its long edge, leaning back a little, label facing -Y (the camera side)
    with Group("cassette", loc=(0, 0, 0), rot=(math.radians(78), 0, math.radians(-4)), scale=SCALE) as g:
        build_cassette()
    ctr = Vector((0, 0, 0)) + g.root.matrix_world.to_3x3() @ Vector((0, 0, CAS_T / 2))
    build_world(0.3)
    build_camera()
    coll("RIG")
    # warm peach key front-right above, mauve rim from behind-left, soft lavender fill camera-left
    area("key_peach", (3.6, -4.2, 3.6), ctr, 2.6, 900.0, "peach")
    area("rim_mauve", (-3.2, 3.8, 2.8), ctr, 2.4, 1400.0, "mauve")
    area("rim_mauve2", (3.4, 3.4, 1.2), ctr, 2.0, 500.0, "mauve", glossy=True)
    area("fill_lav", (-4.6, -3.8, 1.2), ctr, 4.0, 380.0, "lavender", glossy=False)
    area("top_soft", (0.0, -0.8, 5.0), ctr, 3.0, 120.0, "rosewater", glossy=False)
    W, Hh = 1600, 1200
    frame(g.objs, ctr, 28.0, 18.0, 70.0, W, Hh, 0.8)
    render(out_path("cassette"), W, Hh, 256, "cassette")


def shot_icon():
    W = 1024
    if ICON_VARIANT == "cassette":
        with Group("icon", rot=(math.radians(90), 0, 0), scale=SCALE) as g:
            build_cassette()
        ctr = g.root.matrix_world.to_3x3() @ Vector((0, 0, CAS_T / 2))
        az, el = 6.0, 6.0
    else:
        # tile stood up facing -Y
        with Group("icon", rot=(math.radians(90), 0, 0), scale=2.0) as g:
            build_icon_tile()
        ctr = Vector((0, 0, 0))
        az, el = 8.0, 9.0
    build_world(0.3)
    build_camera()
    coll("RIG")
    area("key_peach", (2.8, -4.6, 3.4), ctr, 3.0, 620.0, "peach")
    area("key_white", (-1.5, -5.0, 2.5), ctr, 3.5, 480.0, "lavender", glossy=False)
    area("rim_mauve", (-3.4, 3.2, 3.0), ctr, 2.4, 1200.0, "mauve")
    area("rim_mauve2", (3.4, 3.0, -1.6), ctr, 2.4, 600.0, "mauve")
    area("fill_lav", (-4.6, -3.0, -0.6), ctr, 4.0, 220.0, "lavender", glossy=False)
    frame(g.objs, ctr, az, el, 85.0, W, W, 0.8)
    render(out_path("icon"), W, W, 192, "icon")


# --------------------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------------------

def reset():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    for blocks in (bpy.data.meshes, bpy.data.curves, bpy.data.lights, bpy.data.cameras, bpy.data.materials,
                   bpy.data.worlds):
        for b in list(blocks):
            blocks.remove(b)
    COLLS.clear()
    MATS.clear()
    random.seed(7)


setup_render()
T0 = time.time()
for shot in SHOTS:
    reset()
    {"cassette": shot_cassette, "icon": shot_icon}[shot]()
    if SAVE_BLEND:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, f"{shot}.blend"), compress=True)
print("[art] timings:", json.dumps(TIMINGS))
print(f"[art] done in {time.time() - T0:.1f} s")
