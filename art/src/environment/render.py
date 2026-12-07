"""Preview renders + contact sheet for the environment family (headless Blender 5.3, Cycles CPU).

  art/tools/blender/blender --background --factory-startup --python art/src/environment/render.py -- [--only a,b] [--sheet-only]

Each .glb in art/out/environment/ is re-imported (this also proves the GLB round-trips) and rendered
at 512x512 on the bible backdrop (space gradient), with the zone's key + rim lights and ambient fill.
Render-only tweaks (never exported): vertex colour 'Col' multiplied into the base colour, glow emission
lowered to 1.0 so the hue survives the Standard view transform (tools/README.md).
"""
import bpy, sys, os, json, math
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ART, "out", "environment")
REN = os.path.join(ART, "renders", "environment")
PALETTE = json.load(open(os.path.join(ART, "design", "palette.json")))


def lin(hexs):
    h = hexs.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out

# per-asset camera tweaks: pitch (deg down), yaw (deg right of forward), zoom (>1 = closer), dup = render-only repeats
CAM = {
    "env_ring_station": dict(pitch=24, yaw=10, zoom=1.7, focus=(0, 0.45, 0)),
    "env_ring_gate": dict(pitch=8, yaw=20, zoom=1.0),
    "env_ribcage_module": dict(pitch=14, yaw=38, zoom=1.15, dup=4),
    "env_hull_wreck": dict(pitch=20, yaw=55, zoom=1.1),
    "env_crater_rust": dict(pitch=40, yaw=30, zoom=1.1),
    "env_planet_ringed": dict(pitch=10, yaw=30, zoom=1.05),
}


def setup_world(zone):
    z = PALETTE["zones"][zone]
    w = bpy.data.worlds.new("bg"); bpy.context.scene.world = w
    nt = w.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    lp = nt.nodes.new("ShaderNodeLightPath")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    # bible 2.1 backdrop: zenith at the top of frame, horizon glow at the bottom
    stops = PALETTE["space"]["gradientStops"]
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0; cr.elements[0].color = lin(stops[-1]["hex"]) + [1]
    cr.elements[1].position = 1.0; cr.elements[1].color = lin(stops[0]["hex"]) + [1]
    for s in stops[1:-1]:
        e = cr.elements.new(1.0 - s["at"]); e.color = lin(s["hex"]) + [1]
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_amb = nt.nodes.new("ShaderNodeBackground"); bg_amb.name = "amb"
    bg_amb.inputs["Color"].default_value = lin(z["ambient"]) + [1]
    bg_amb.inputs["Strength"].default_value = AMB_E
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(tc.outputs["Window"], sep.inputs[0])
    nt.links.new(sep.outputs["Y"], ramp.inputs[0])
    nt.links.new(ramp.outputs["Color"], bg_cam.inputs["Color"])
    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    nt.links.new(bg_amb.outputs[0], mix.inputs[1])
    nt.links.new(bg_cam.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])


def add_sun(name, hexs, strength, elev, azim, angle=12):
    l = bpy.data.lights.new(name, "SUN")
    l.color = lin(hexs); l.energy = strength; l.angle = math.radians(angle)
    o = bpy.data.objects.new(name, l); bpy.context.scene.collection.objects.link(o)
    # direction the light travels: from (azim, elev) toward origin
    d = Vector((math.cos(math.radians(elev)) * math.sin(math.radians(azim)),
                math.cos(math.radians(elev)) * math.cos(math.radians(azim)),
                math.sin(math.radians(elev))))
    o.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    return o


def fix_materials():
    for m in bpy.data.materials:
        if not m.node_tree:
            continue
        nt = m.node_tree
        b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if b is None:
            continue
        if m.name.startswith("HB_Glow"):
            b.inputs["Emission Strength"].default_value = 1.0
        bc = b.inputs["Base Color"]
        if bc.links:
            continue
        ca = nt.nodes.new("ShaderNodeVertexColor"); ca.layer_name = "Col"
        mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        mul.inputs[6].default_value = bc.default_value[:]
        nt.links.new(ca.outputs["Color"], mul.inputs[7])
        nt.links.new(mul.outputs[2], bc)


LITE = False
KEY_E, RIM_E, AMB_E = 2.6, 3.9, 1.0


def render_one(name, zone, outpath, size=512, samples=32):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, name + ".glb"))
    obs = [o for o in sc.objects if o.type == "MESH"]
    cam_cfg = CAM.get(name, {})
    dup = cam_cfg.get("dup", 1)
    if dup > 1:
        for k in range(1, dup):
            for o in list(obs):
                c = o.copy(); c.location.y -= 16 * k; sc.collection.objects.link(c)
        obs = [o for o in sc.objects if o.type == "MESH"]
    fix_materials()
    mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3)
    for o in obs:
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
    c = (mn + mx) / 2
    r = (mx - mn).length / 2
    f = cam_cfg.get("focus")
    if f:
        c = c + Vector((f[0] * (mx.x - mn.x) / 2, f[1] * (mx.y - mn.y) / 2, f[2] * (mx.z - mn.z) / 2))
    setup_world(zone)
    z = PALETTE["zones"][zone]
    if LITE:   # bible 7.4 lite: one white key, flat neutral ambient, no glow boost
        nt = bpy.context.scene.world.node_tree
        for n in nt.nodes:
            if n.name == "amb":
                n.inputs["Color"].default_value = (1, 1, 1, 1); n.inputs["Strength"].default_value = 0.25
        add_sun("key", "#FFFFFF", 2.2, 45, -40)
    else:
        add_sun("key", z["key"], KEY_E, 45, -40)        # upper front-left
        add_sun("rim", z["rim"], RIM_E, 25, 150)        # behind, right; 1.5x key
    fov = math.radians(35)
    pitch = math.radians(cam_cfg.get("pitch", 15)); yaw = math.radians(cam_cfg.get("yaw", 30))
    dist = r / math.sin(fov / 2) / cam_cfg.get("zoom", 1.0) * 1.02
    camd = bpy.data.cameras.new("cam"); camd.angle = fov; camd.clip_start = max(0.05, dist / 1000); camd.clip_end = dist * 10
    cam = bpy.data.objects.new("cam", camd); sc.collection.objects.link(cam)
    cam.location = c + dist * Vector((math.sin(yaw) * math.cos(pitch), math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = samples
    sc.cycles.use_denoising = True; sc.cycles.denoiser = "OPENIMAGEDENOISE"
    sc.cycles.max_bounces = 4
    sc.view_settings.view_transform = "Standard"; sc.view_settings.look = "None"
    sc.render.resolution_x = size; sc.render.resolution_y = size; sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = outpath
    bpy.ops.render.render(write_still=True)

# ---------------------------------------------------------------- contact sheet

FONT = {
    'A': "01110100011000111111100011000110001", 'B': "11110100011111010001100011000111110", 'C': "01110100011000010000100001000101110",
    'D': "11110100011000110001100011000111110", 'E': "11111100001111010000100001000011111", 'F': "11111100001111010000100001000010000",
    'G': "01110100011000010111100011000101111", 'H': "10001100011111110001100011000110001", 'I': "01110001000010000100001000010001110",
    'J': "00111000100001000010000101001001100", 'K': "10001100101010011000101001001010001", 'L': "10000100001000010000100001000011111",
    'M': "10001110111010110101100011000110001", 'N': "10001110011010110011100011000110001", 'O': "01110100011000110001100011000101110",
    'P': "11110100011000111110100001000010000", 'Q': "01110100011000110001101011001001101", 'R': "11110100011000111110101001001010001",
    'S': "01111100001000001110000010000111110", 'T': "11111001000010000100001000010000100", 'U': "10001100011000110001100011000101110",
    'V': "10001100011000110001100010101000100", 'W': "10001100011000110101101011010101010", 'X': "10001100010101000100010101000110001",
    'Y': "10001100010101000100001000010000100", 'Z': "11111000010001000100010001000011111", '0': "01110100011001110101110011000101110",
    '1': "00100011000010000100001000010001110", '2': "01110100010000100010001000100011111", '3': "11111000100010000010000011000101110",
    '4': "00010001100101010010111110001000010", '5': "11111100001111000001000011000101110", '6': "00110010001000011110100011000101110",
    '7': "11111000010001000100010000100001000", '8': "01110100011000101110100011000101110", '9': "01110100011000101111000010001001100",
    '_': "00000000000000000000000000000011111", '-': "00000000000000011111000000000000000", '.': "00000000000000000000000000110001100",
    ' ': "0" * 35,
}


def draw_text(img, text, x, y, scale, color):
    for ch in text.upper():
        g = FONT.get(ch, FONT[' '])
        for i, bit in enumerate(g):
            if bit == '1':
                r, c = divmod(i, 5)
                img[y + r * scale:y + (r + 1) * scale, x + c * scale:x + (c + 1) * scale, :3] = color
        x += 6 * scale


def load_png(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32); im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[::-1]  # top row first


def resize(a, W, H):
    h, w = a.shape[:2]
    ys = (np.arange(H) * h / H).astype(int); xs = (np.arange(W) * w / W).astype(int)
    return a[ys][:, xs]


def contact_sheet(tile=384, cols=6, label_h=26):
    files = sorted(f for f in os.listdir(REN) if f.endswith(".png") and not f.startswith("_") and os.path.isfile(os.path.join(REN, f)))
    rows = math.ceil(len(files) / cols)
    W, H = cols * tile, rows * (tile + label_h)
    bg = np.array([v for v in bytes.fromhex(PALETTE["ui"]["bg"][1:])], dtype=np.float32) / 255
    sheet = np.ones((H, W, 4), dtype=np.float32); sheet[..., :3] = bg
    txt = np.array([v for v in bytes.fromhex(PALETTE["ui"]["textPrimary"][1:])], dtype=np.float32) / 255
    for i, f in enumerate(files):
        a = load_png(os.path.join(REN, f))
        h, w = a.shape[:2]
        if w != h:  # wide (sky equirect) -> letterbox
            th = int(tile * h / w)
            t = resize(a, tile, th); y0 = (tile - th) // 2
        else:
            t = resize(a, tile, tile); y0 = 0; th = tile
        r, c = divmod(i, cols)
        X = c * tile; Y = r * (tile + label_h)
        sheet[Y + y0:Y + y0 + th, X:X + tile] = t
        draw_text(sheet, f[:-4].replace("env_", "")[:30], X + 6, Y + tile + 6, 2, txt)
    out = bpy.data.images.new("sheet", W, H, alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw = os.path.join(REN, "_sheet.png"); out.file_format = "PNG"
    out.save()
    print("SHEET", W, H, len(files))


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    os.makedirs(REN, exist_ok=True)
    stats = json.load(open(os.path.join(OUT, "_build_stats.json")))
    only = set(argv[argv.index("--only") + 1].split(",")) if "--only" in argv else None
    global LITE
    if "--lite" in argv:
        LITE = True
        for name, st in sorted(stats.items()):
            if only and name not in only:
                continue
            render_one(name, st["zone"], os.path.join(REN, "lite", name + "_lite.png"), size=256, samples=16)
        return
    if "--sheet-only" not in argv:
        for name, st in sorted(stats.items()):
            if only and name not in only:
                continue
            render_one(name, st["zone"], os.path.join(REN, name + ".png"))
            print("RENDERED", name)
    contact_sheet()


if __name__ == "__main__":
    main()
