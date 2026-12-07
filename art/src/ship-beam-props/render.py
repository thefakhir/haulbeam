# Haulbeam preview renders for ship-beam-props (Cycles CPU, headless).
# Usage: blender --background --factory-startup --python render.py -- [asset names...]
# Loads each exported .glb back (so the preview shows what was really exported),
# lights it with the Dock Ring three-light rule (bible 5.1), camera from bible 7.4,
# and writes a transparent RGBA render to art/renders/ship-beam-props/_raw/<name>.png.
# composite.py then puts it on the bible backdrop.
import sys, os, math, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector, Euler
import hblib as H

OUT = H.ART + "/out/ship-beam-props"
RAW = H.ART + "/renders/ship-beam-props/_raw"
PAL = H.load_palette()
Z = PAL["zones"]["dockRing"]
LITE = "--lite" in sys.argv


def preview_material(mat):
    """The glTF importer already multiplies COLOR_0 ('Col') into Base Color through a Mix node.
    Read the slot colour from that node; only adjust emission and glass for the preview."""
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return
    sock = bsdf.inputs["Base Color"]
    if sock.is_linked and sock.links[0].from_node.type == "MIX":
        base = tuple(sock.links[0].from_node.inputs[7].default_value)
    else:
        base = tuple(sock.default_value)
    name = mat.name.split(".")[0]
    if name == "HB_Glow":
        bsdf.inputs["Emission Strength"].default_value = 0.0 if LITE else 1.35
        bsdf.inputs["Emission Color"].default_value = base
    if name == "HB_Glass":
        bsdf.inputs["Roughness"].default_value = 0.08
        try:
            mat.surface_render_method = "BLENDED"
        except Exception:
            pass


def light(name, kind, colour_hex, energy, d_from, size=1.0):
    d = bpy.data.lights.new(name, kind)
    d.color = H.hex_lin(colour_hex)
    d.energy = energy
    if kind == "SUN":
        d.angle = math.radians(size)
    o = bpy.data.objects.new(name, d)
    bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = Vector(d_from).normalized().to_track_quat("Z", "Y").to_euler()
    return o


def render(name):
    H.reset()
    sc = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=f"{OUT}/{name}.glb")
    objs = [o for o in sc.objects if o.type == "MESH"]
    for m in bpy.data.materials:
        preview_material(m)
    mn, mx = H.bbox_world(objs)
    c = (mn + mx) / 2
    r = (mx - mn).length / 2
    # camera: bible 7.4, yaw 30 deg off forward (+Y in Blender), pitch 15 deg down, 35 deg FOV
    fov = math.radians(35)
    dist = r / math.sin(fov / 2) * 1.02
    yaw, pitch = math.radians(-30), math.radians(15)
    dirv = Vector((math.sin(yaw) * math.cos(pitch) * -1, math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.angle = fov
    cam.location = c + dirv * dist
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.clip_end = 10000
    # three-light rule (bible 5.1)
    key_e = 1.0 if LITE else 2.4
    tow = Vector((dirv.x, dirv.y, 0)).normalized()          # toward camera, horizontal
    right = tow.cross(Vector((0, 0, 1))).normalized() * -1   # camera's right
    up = Vector((0, 0, 1))
    key_d = (-right * 0.75 + tow * 0.75 + up * 1.06)         # upper front-left, about 45 deg up
    rim_d = (right * 0.85 - tow * 1.0 + up * 0.55)           # behind and to the right
    if LITE:
        light("key", "SUN", "#FFFFFF", key_e, key_d, 8)
    else:
        light("key", "SUN", Z["key"], key_e, key_d, 10)
        light("rim", "SUN", Z["rim"], key_e * 1.5, rim_d, 6)
    w = bpy.data.worlds.new("w")
    sc.world = w
    bg = w.node_tree.nodes["Background"]
    amb = H.hex_srgb("#FFFFFF" if LITE else Z["ambient"])
    bg.inputs[0].default_value = (*amb, 1)
    bg.inputs[1].default_value = 0.35 if LITE else 0.25 * key_e * 1.2
    # shadow catcher floor
    bpy.ops.mesh.primitive_plane_add(size=max(40, r * 20), location=(c.x, c.y, mn.z))
    fl = bpy.context.active_object
    fl.is_shadow_catcher = True
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = "OPENIMAGEDENOISE"
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = 512
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    os.makedirs(RAW, exist_ok=True)
    sc.render.filepath = f"{RAW}/{name}{'_lite' if LITE else ''}.png"
    bpy.ops.render.render(write_still=True)
    # emission-only pass for bloom (bible 5.2: only the Glow slot blooms): hide lights and world,
    # turn every non-glow surface to holdout-black, render small and fast.
    if not LITE:
        for o in sc.objects:
            if o.type == "LIGHT":
                o.hide_render = True
        fl.hide_render = True
        bg.inputs[1].default_value = 0.0
        for m in bpy.data.materials:
            if m.name.split(".")[0] != "HB_Glow":
                b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if b:
                    for l in list(b.inputs["Base Color"].links):
                        m.node_tree.links.remove(l)
                    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
                    b.inputs["Specular IOR Level"].default_value = 0.0
                    b.inputs["Metallic"].default_value = 0.0
                    b.inputs["Emission Strength"].default_value = 0.0
                    b.inputs["Alpha"].default_value = 1.0
        sc.cycles.samples = 8
        sc.render.resolution_x = sc.render.resolution_y = 256
        sc.render.film_transparent = False
        sc.render.filepath = f"{RAW}/{name}_emit.png"
        bpy.ops.render.render(write_still=True)
    print("RENDER", name, sc.render.filepath)


argv = [a for a in (sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []) if not a.startswith("--")]
names = argv or sorted(f[:-4] for f in os.listdir(OUT) if f.endswith(".glb"))
for n in names:
    render(n)
