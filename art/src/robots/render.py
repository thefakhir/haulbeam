"""Render previews of the exported robot GLBs (bible 5.1 and 7.4).

  $L run --label haulbeam-art/robots-render -- art/tools/blender/blender --background \
     --factory-startup --python art/src/robots/render.py -- [name ...]

Reads art/out/robots/<name>.glb (what ships, not the build scene) and writes to
art/renders/robots/:
  <name>.png       512x512 hero: Dock Ring backdrop, key + rim + fill, rarity aura (render only)
  <name>_lite.png  512x512 same camera, one white key, flat ambient, no aura, emission off
  masks/<name>_sil.png  256 front view, black on white   (lint: fill, IoU)
  masks/<name>_side.png 256 side view, black on white    (lint: IoU)
  masks/<name>_eye.png  256 front view, glow red, rest black (lint: eye share)
Cycles on CPU, low samples + OpenImageDenoise. Standard view transform so the
palette hexes are kept.
"""
import bpy, json, math, os, sys
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ART, "out", "robots")
REN = os.path.join(ART, "renders", "robots")
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
# How rarity shows at runtime (art/src/robots/rarity_looks.py); only the --rarity previews read it.
RARITY_PATH = os.path.join(ART, "design", "rarity-looks.json")
RARITY = json.load(open(RARITY_PATH)) if os.path.exists(RARITY_PATH) else None
LOG = json.load(open(os.path.join(OUT, "build_log.json")))


def lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1.0]


def emission_mat(name, rgba, strength=1.0):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs[0].default_value = rgba
    e.inputs[1].default_value = strength
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(e.outputs[0], o.inputs[0])
    return m


def setup_cycles(sc, res, samples, denoise=True):
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = denoise
    if denoise:
        try:
            sc.cycles.denoiser = "OPENIMAGEDENOISE"
        except Exception:
            pass
    sc.cycles.max_bounces = 6
    sc.cycles.transparent_max_bounces = 8
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"


def load(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, name + ".glb"))
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    # COLOR_0 multiplies base colour (glTF spec). Make sure the Blender material does it.
    for o in objs:
        ca = o.data.color_attributes
        for slot in o.material_slots:
            m = slot.material
            nt = m.node_tree
            b = nt.nodes.get("Principled BSDF")
            if not b or not len(ca):
                continue
            bc = b.inputs["Base Color"]
            if bc.is_linked:
                continue
            attr = nt.nodes.new("ShaderNodeVertexColor")
            attr.layer_name = ca[0].name
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[6].default_value = bc.default_value
            nt.links.new(attr.outputs["Color"], mix.inputs[7])
            nt.links.new(mix.outputs[2], bc)
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    return objs, mn, mx


def look_at(cam, target):
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()


def add_light(name, kind, loc, target, colour, energy, size=2.0):
    L = bpy.data.lights.new(name, kind)
    L.color = colour[:3]
    L.energy = energy
    if kind == "AREA":
        L.size = size
    o = bpy.data.objects.new(name, L)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    look_at(o, target)
    return o


def hero_camera(sc, mn, mx, fov=35, yaw=30, pitch=15, pad=1.12):
    """Bot faces +Y. Camera on the face side, yawed `yaw` degrees, pitched down."""
    c = (mn + mx) / 2
    r = (mx - mn).length / 2
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.angle = math.radians(fov)
    d = r * pad / math.sin(math.radians(fov) / 2)
    y, p = math.radians(yaw), math.radians(pitch)
    cam.location = c + Vector((-math.sin(y) * math.cos(p), math.cos(y) * math.cos(p), math.sin(p))) * d
    look_at(cam, c)
    return cam, c, r, d


def backdrop(sc, cam, c, d, aura_hex):
    """Camera-facing card behind the bot: Dock Ring space gradient + faint rarity halo."""
    sp = PAL["space"].get("gradientStops")
    stops = [(s["at"], s["hex"]) for s in sp] if sp else [(0, "#05030D"), (0.35, "#0E0824"), (0.7, "#1C1045"), (1, "#34186B")]
    bpy.ops.mesh.primitive_plane_add(size=1)
    card = bpy.context.active_object
    card.name = "backdrop"
    fwd = (c - cam.location).normalized()
    card.location = c + fwd * d * 1.2
    card.rotation_euler = cam.rotation_euler
    size = 2 * (d * 2.2) * math.tan(cam.data.angle / 2) * 1.1
    card.scale = (size, size, 1)
    m = bpy.data.materials.new("bg")
    nt = m.node_tree
    nt.nodes.clear()
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    # Generated Y: 0 bottom, 1 top. Zenith on top, horizon glow at the bottom.
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = lin(stops[-1][1])
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = lin(stops[0][1])
    for at, hx in stops[1:-1]:
        e = ramp.color_ramp.elements.new(1.0 - at)
        e.color = lin(hx)
    nt.links.new(sep.outputs["Y"], ramp.inputs[0])
    # radial halo in the rarity colour
    grad = nt.nodes.new("ShaderNodeTexGradient")
    grad.gradient_type = "SPHERICAL"
    mapn = nt.nodes.new("ShaderNodeMapping")
    mapn.inputs["Location"].default_value = (-0.5 * 1.0, -0.42, 0)
    mapn.inputs["Scale"].default_value = (2.6, 2.6, 1)
    nt.links.new(tc.outputs["Generated"], mapn.inputs[0])
    nt.links.new(mapn.outputs[0], grad.inputs[0])
    pw = nt.nodes.new("ShaderNodeMath")
    pw.operation = "POWER"
    pw.inputs[1].default_value = 2.2
    nt.links.new(grad.outputs["Fac"], pw.inputs[0])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = 0.30
    nt.links.new(pw.outputs[0], mul.inputs[0])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "SCREEN"
    nt.links.new(mul.outputs[0], mix.inputs["Factor"])
    nt.links.new(ramp.outputs["Color"], mix.inputs[6])
    mix.inputs[7].default_value = lin(aura_hex)
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(mix.outputs[2], em.inputs[0])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    card.data.materials.append(m)
    card.visible_shadow = False
    card.visible_diffuse = False
    card.visible_glossy = False
    return card


def pad_floor(sc, mn, mx, aura_hex, floating):
    """Dark dock pad under the bot with an aura ring in the rarity colour (render only)."""
    r = max(mx.x - mn.x, mx.y - mn.y) * 0.62 + 0.3
    z = mn.z - (0.45 if floating else 0.0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=0.12, location=((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, z - 0.06))
    pad = bpy.context.active_object
    pm = bpy.data.materials.new("pad")
    b = pm.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = lin(PAL["hull"]["shadow"] if "shadow" in PAL["hull"] else "#1B1E2B")
    b.inputs["Roughness"].default_value = 0.45
    b.inputs["Metallic"].default_value = 0.6
    pad.data.materials.append(pm)
    bpy.ops.object.shade_smooth()
    bpy.ops.mesh.primitive_torus_add(major_radius=r * 0.98, minor_radius=0.045, major_segments=64, minor_segments=8,
                                     location=((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, z + 0.005))
    ring = bpy.context.active_object
    ring.data.materials.append(emission_mat("aura", lin(aura_hex), 2.5))
    return pad, ring


def render_to(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def hero(name, info):
    objs, mn, mx = load(name)
    sc = bpy.context.scene
    setup_cycles(sc, 512, 32)
    floating = info["family"] in ("orbiters", "driftlings")
    aura = info["glow"]
    lit = PAL["zones"]["dockRing"] if "dockRing" in PAL["zones"] else list(PAL["zones"].values())[0]
    pad_floor(sc, mn, mx, aura, floating)
    cam, c, r, d = hero_camera(sc, mn, mx)
    backdrop(sc, cam, c, d, aura)
    key_e = 320 * r * r
    add_light("key", "AREA", c + Vector((-1.0, 1.0, 1.4)).normalized() * r * 3.2, c, lin(lit["key"]), key_e, size=r * 1.6)
    add_light("rim", "AREA", c + Vector((1.1, -1.0, 0.8)).normalized() * r * 3.0, c, lin(lit["rim"]), key_e * 1.5, size=r * 1.0)
    add_light("rim2", "AREA", c + Vector((-1.2, -0.9, 0.5)).normalized() * r * 3.0, c, lin(lit["key"]), key_e * 0.45, size=r * 1.0)
    w = bpy.data.worlds.new("w")
    sc.world = w
    bg = w.node_tree.nodes["Background"]
    bg.inputs[0].default_value = lin(lit["ambient"])
    bg.inputs[1].default_value = 2.2
    # glow slots: emission 1.0 keeps the hue under Standard; add a soft light so the
    # eye tints its surroundings like the in-game PointLight would.
    render_to(os.path.join(REN, name + ".png"))


def lite(name, info):
    objs, mn, mx = load(name)
    sc = bpy.context.scene
    setup_cycles(sc, 512, 24)
    for o in objs:
        for s in o.material_slots:
            b = s.material.node_tree.nodes.get("Principled BSDF")
            if b:
                b.inputs["Emission Strength"].default_value = 0.0
    cam, c, r, d = hero_camera(sc, mn, mx)
    add_light("key", "SUN", c + Vector((-1.0, 1.0, 1.4)), c, (1, 1, 1, 1), 3.0)
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.42, 0.42, 0.45, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    render_to(os.path.join(REN, name + "_lite.png"))


def masks(name):
    objs, mn, mx = load(name)
    sc = bpy.context.scene
    setup_cycles(sc, 256, 1, denoise=False)
    sc.render.filter_size = 0.01
    black = emission_mat("black", (0, 0, 0, 1))
    red = emission_mat("red", (1, 0, 0, 1))
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    c = (mn + mx) / 2
    size = max(mx - mn) * 1.08
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = size
    glow_name = PAL["slots"]["glow"]["name"]
    orig = {o.name: [s.material for s in o.material_slots] for o in objs}

    def set_mats(eye):
        for o in objs:
            for i, s in enumerate(o.material_slots):
                s.material = red if (eye and orig[o.name][i].name.startswith(glow_name)) else black

    glass_name = PAL["slots"]["glass"]["name"]
    glass = [o for o in objs if any(m.name.startswith(glass_name) for m in orig[o.name])]
    for view, eye, loc in (("sil", False, (0, 1, 0)), ("eye", True, (0, 1, 0)), ("side", False, (1, 0, 0))):
        set_mats(eye)
        for o in glass:  # glass is see-through: it must not hide the eye behind it
            o.hide_render = eye
        cam.location = c + Vector(loc) * size * 3
        look_at(cam, c)
        render_to(os.path.join(REN, "masks", "%s_%s.png" % (name, view)))


def _mix_white(hexc, t):
    """lerp toward white in sRGB (what Color3:Lerp does on a MeshPart), then to linear."""
    h = hexc.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x * (1 - t) + t for x in c]
    return lin("#%02X%02X%02X" % tuple(round(x * 255) for x in c))


def rarity(name, info, tier):
    """Preview of the runtime rarity look from design/rarity-looks.json on the shipped mesh:
    eye glow in the tier colour, Epic = one see-through shell (clones of the primary object,
    25% opacity, x1.06 about each clone's centre), Legendary = pulse peak + PointLight.
    Render only: nothing here is exported."""
    spec = RARITY["tiers"][tier]
    objs, mn, mx = load(name)
    glow_name = PAL["slots"]["glow"]["name"]
    prim_name = PAL["slots"]["primary"]["name"]
    lerp = spec.get("pulse", {}).get("glowLerpToWhite", [0, spec["glowLerpToWhite"]])[1] if "pulse" in spec else spec["glowLerpToWhite"]
    gcol = _mix_white(spec["glow"], lerp)
    for o in objs:
        for sl in o.material_slots:
            if sl.material.name.startswith(glow_name):
                b = sl.material.node_tree.nodes.get("Principled BSDF")
                b.inputs["Emission Color"].default_value = gcol
                # art-director pass: the GLB carries emission strength 4, which clips every tier colour to white under
                # the Standard view transform. hero() already lowers it to 1.0; the rarity preview must do the same.
                b.inputs["Emission Strength"].default_value = 1.0
    if "shell" in spec:
        sh = spec["shell"]
        m = bpy.data.materials.new("shell")
        b = m.node_tree.nodes.get("Principled BSDF")
        b.inputs["Base Color"].default_value = lin(sh["color"])
        b.inputs["Emission Color"].default_value = lin(sh["color"])
        b.inputs["Emission Strength"].default_value = 0.08  # a faint sheen, like ForceField; the paint shows through
        b.inputs["Alpha"].default_value = 1 - sh["transparency"]
        b.inputs["Roughness"].default_value = 0.3
        # Roblox meshes are single-sided: hide the shell's back faces so it is ONE 25% layer, not two
        nt = m.node_tree
        out = nt.nodes.get("Material Output")
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        mixs = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(geo.outputs["Backfacing"], mixs.inputs[0])
        nt.links.new(b.outputs[0], mixs.inputs[1])
        nt.links.new(tr.outputs[0], mixs.inputs[2])
        nt.links.new(mixs.outputs[0], out.inputs[0])
        for o in [o for o in objs if any(s.material.name.startswith(prim_name) for s in o.material_slots)]:
            c = o.copy(); c.data = o.data.copy()
            bpy.context.scene.collection.objects.link(c)
            pts = [c.matrix_world @ Vector(v) for v in c.bound_box]
            ctr = sum(pts, Vector()) / 8
            c.data.materials.clear(); c.data.materials.append(m)
            c.data.transform(Matrix.Translation(-(c.matrix_world.inverted() @ ctr)))
            c.data.transform(Matrix.Scale(sh["scale"], 4))
            c.data.transform(Matrix.Translation(c.matrix_world.inverted() @ ctr))
            c.visible_shadow = False
    sc = bpy.context.scene
    setup_cycles(sc, 512, 32)
    floating = info["family"] in ("orbiters", "driftlings")
    lit = PAL["zones"]["dockRing"] if "dockRing" in PAL["zones"] else list(PAL["zones"].values())[0]
    pad_floor(sc, mn, mx, spec["glow"], floating)
    cam, c, r, d = hero_camera(sc, mn, mx)
    backdrop(sc, cam, c, d, spec["glow"])
    key_e = 320 * r * r
    add_light("key", "AREA", c + Vector((-1.0, 1.0, 1.4)).normalized() * r * 3.2, c, lin(lit["key"]), key_e, size=r * 1.6)
    add_light("rim", "AREA", c + Vector((1.1, -1.0, 0.8)).normalized() * r * 3.0, c, lin(lit["rim"]), key_e * 1.5, size=r * 1.0)
    if "pointLight" in spec:
        gl = [o for o in objs if any(s.material.name.startswith(glow_name) for s in o.material_slots)]
        pts = [o.matrix_world @ Vector(v) for o in gl for v in o.bound_box]
        gc = sum(pts, Vector()) / len(pts)
        L = bpy.data.lights.new("pl", "POINT")
        L.color = lin(spec["pointLight"]["color"])[:3]
        L.energy = 8 * r * r  # low enough that the eyes keep the tier gold (bible 2.7: rarity lives in the eye colour)
        L.shadow_soft_size = 0.2
        lo = bpy.data.objects.new("pl", L)
        sc.collection.objects.link(lo)
        lo.location = gc + Vector((0, 0.6, 0))  # just in front of the eyes (bot faces +Y in Blender)
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = lin(lit["ambient"])
    w.node_tree.nodes["Background"].inputs[1].default_value = 2.2
    render_to(os.path.join(REN, "%s_%s.png" % (name, tier)))


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    which = [a for a in argv if not a.startswith("--")]
    only = [a[2:] for a in argv if a.startswith("--")]  # --hero --lite --masks --rarity (opt-in)
    names = which or list(LOG)
    for n in names:
        info = LOG[n]
        if not only or "hero" in only:
            hero(n, info)
        if not only or "lite" in only:
            lite(n, info)
        if not only or "masks" in only:
            masks(n)
        if "rarity" in only and RARITY and info["family"] != "characters":
            for tier in ("epic", "legendary"):
                rarity(n, info, tier)
        print("RENDERED", n)


if __name__ == "__main__":
    main()
