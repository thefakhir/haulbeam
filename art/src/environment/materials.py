"""Tiling PBR sets for environment surfaces (bible 3.2: grey masters tinted by the zone palette).

  art/tools/blender/blender --background --factory-startup --python art/src/environment/materials.py

Reads ambientCG CC0 sets from art/vendor/ambientcg-*/x/ (PNG only; the .blend/.usdc/.mtlx files in
the zips are never opened). Writes to art/out/environment/materials/<set>/:
  <set>_color.png   grey master, 1024, clean (low contrast, no grime). Tint at runtime with SurfaceAppearance.Color.
                    The grating keeps its holes in the alpha channel.
  <set>_normal.png  OpenGL tangent space (ambientCG NormalGL), 1024
  <set>_rough.png   remapped into the bible's roughness band, grey
  <set>_metal.png   grey
Then renders a tinted 2x2-tile preview per set to art/renders/environment/mat_<set>.png and prints a
seam check (wrap-around column/row difference compared with the average neighbour difference).
"""
import bpy, os, json, math
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.abspath(os.path.join(HERE, "..", ".."))
VEN = os.path.join(ART, "vendor")
OUT = os.path.join(ART, "out", "environment", "materials")
REN = os.path.join(ART, "renders", "environment")
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))

# set name: (ambientCG id, roughness band, metal scale, grey mean, grey std, preview tint ref, preview zone)
SETS = {
    "hull_plating": ("MetalPlates005", (0.45, 0.65), 0.3, 0.78, 0.13, "hull.light", "dockRing"),
    "hull_hexpanel": ("MetalPlates015A", (0.45, 0.65), 0.3, 0.80, 0.09, "hull.paint", "dockRing"),
    "grating": ("MetalWalkway013", (0.30, 0.50), 1.0, 0.78, 0.08, "hull.light", "derelictHull"),
    "deck_tread": ("DiamondPlate008A", (0.35, 0.55), 1.0, 0.78, 0.12, "hull.mid", "dockRing"),
    "rock": ("Rock058", (0.70, 0.95), 0.0, 0.78, 0.10, "zones.rustMoon.key", "rustMoon"),
}


def ref(r):
    n = PAL
    for k in r.split("."):
        n = n[k]
    return n


def lin(hexs):
    h = hexs.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


def load(path, noncolor=True):
    im = bpy.data.images.load(path)
    if noncolor:
        im.colorspace_settings.name = "Non-Color"
    w, h = im.size
    a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)


def save(path, arr, noncolor=True):
    h, w = arr.shape[:2]
    if arr.ndim == 2:
        arr = np.stack([arr, arr, arr, np.ones_like(arr)], -1)
    im = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    if noncolor:
        im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(np.clip(arr, 0, 1).astype(np.float32).ravel())
    im.filepath_raw = path; im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def seam_ratio(g):
    wrap = np.abs(g[:, 0] - g[:, -1]).mean() + np.abs(g[0, :] - g[-1, :]).mean()
    inner = np.abs(np.diff(g, axis=1)).mean() + np.abs(np.diff(g, axis=0)).mean()
    return wrap / max(inner, 1e-6)


def build(name, spec):
    aid, (r0, r1), mscale, mean, std, tint, zone = spec
    src = os.path.join(VEN, "ambientcg-" + aid.lower(), "x")
    f = lambda k: os.path.join(src, f"{aid}_1K-PNG_{k}.png")
    od = os.path.join(OUT, name); os.makedirs(od, exist_ok=True)
    col = load(f("Color"), noncolor=True)       # keep stored sRGB values
    L = 0.2126 * col[..., 0] + 0.7152 * col[..., 1] + 0.0722 * col[..., 2]
    if os.path.exists(f("AmbientOcclusion")):
        L = L * (0.6 + 0.4 * load(f("AmbientOcclusion"))[..., 0])
    g = mean + (L - L.mean()) / max(L.std(), 1e-6) * std
    g = np.clip(g, mean - 3 * std, 1.0)
    alpha = load(f("Opacity"))[..., 0] if os.path.exists(f("Opacity")) else np.ones_like(g)
    save(os.path.join(od, f"{name}_color.png"), np.stack([g, g, g, alpha], -1))
    nrm = load(f("NormalGL"))
    nrm[..., 3] = 1
    save(os.path.join(od, f"{name}_normal.png"), nrm)
    rr = load(f("Roughness"))[..., 0]
    rr = r0 + (rr - rr.min()) / max(rr.max() - rr.min(), 1e-6) * (r1 - r0)
    save(os.path.join(od, f"{name}_rough.png"), rr)
    mm = load(f("Metalness"))[..., 0] * mscale if os.path.exists(f("Metalness")) else np.zeros_like(g)
    save(os.path.join(od, f"{name}_metal.png"), mm)
    print(f"MAT {name}: from {aid}, seam ratio color {seam_ratio(g):.2f} normal {seam_ratio(nrm[..., 0]):.2f} "
          f"(about 1 = seamless), rough {rr.min():.2f}-{rr.max():.2f}, metal max {mm.max():.2f}, alpha min {alpha.min():.2f}")
    preview(name, od, tint, zone)


def preview(name, od, tint, zone, outname=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    bpy.ops.mesh.primitive_plane_add(size=2)
    pl = bpy.context.active_object
    m = bpy.data.materials.new("prev"); pl.data.materials.append(m)
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord"); mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (2, 2, 2)  # 2x2 tiles shows the seams
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
    def tex(fn, noncolor=True):
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(os.path.join(od, fn))
        if noncolor:
            t.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], t.inputs["Vector"]); return t
    c = tex(f"{name}_color.png", noncolor=False)
    mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    nt.links.new(c.outputs["Color"], mul.inputs[6]); mul.inputs[7].default_value = lin(ref(tint)) + [1]
    nt.links.new(mul.outputs[2], b.inputs["Base Color"])
    nt.links.new(c.outputs["Alpha"], b.inputs["Alpha"])
    nt.links.new(tex(f"{name}_rough.png").outputs["Color"], b.inputs["Roughness"])
    nt.links.new(tex(f"{name}_metal.png").outputs["Color"], b.inputs["Metallic"])
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tex(f"{name}_normal.png").outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs[0], b.inputs["Normal"])
    # dark backing plate under the grating
    bpy.ops.mesh.primitive_plane_add(size=2.2, location=(0, 0, -0.08))
    bk = bpy.context.active_object; bm = bpy.data.materials.new("back"); bk.data.materials.append(bm)
    bm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = lin(PAL["hull"]["shadow"]) + [1]
    z = PAL["zones"][zone]
    w = bpy.data.worlds.new("w"); sc.world = w
    w.node_tree.nodes["Background"].inputs["Color"].default_value = lin(z["ambient"]) + [1]
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.2
    for nm_, hexs, en, rot in (("key", z["key"], 4.0, (math.radians(50), 0, math.radians(-40))),
                               ("rim", z["rim"], 3.0, (math.radians(70), 0, math.radians(150)))):
        l = bpy.data.lights.new(nm_, "SUN"); l.color = lin(hexs); l.energy = en; l.angle = math.radians(5)
        o = bpy.data.objects.new(nm_, l); sc.collection.objects.link(o); o.rotation_euler = rot
    cd = bpy.data.cameras.new("c"); cd.type = "ORTHO"; cd.ortho_scale = 2.0
    cam = bpy.data.objects.new("c", cd); sc.collection.objects.link(cam); cam.location = (0, 0, 5); sc.camera = cam
    sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = 24
    sc.cycles.use_denoising = True; sc.view_settings.view_transform = "Standard"
    sc.render.resolution_x = sc.render.resolution_y = 512
    sc.render.filepath = os.path.join(REN, outname or f"mat_{name}.png")
    bpy.ops.render.render(write_still=True)


# The Ice Belt and Rust Moon use the grating and rock sets. The maps stay grey (one upload serves
# every zone); the game tints them per zone (src/shared/look/zoneLook.ts). Previews per zone tint:
ZONE_SETS = ("grating", "rock")
ZONE_TINTS = {
    "iceBelt": {"grating": "zones.iceBelt.rim", "rock": "zones.iceBelt.key"},
    "rustMoon": {"grating": "zones.rustMoon.key", "rock": "zones.rustMoon.accent"},
}


if __name__ == "__main__":
    os.makedirs(REN, exist_ok=True)
    for k, v in SETS.items():
        build(k, v)
    for k in ZONE_SETS:
        for zone, tints in ZONE_TINTS.items():
            preview(k, os.path.join(OUT, k), tints[k], zone, outname=f"mat_{k}_{zone}.png")
            print("PREVIEW", k, zone, ref(tints[k]))
