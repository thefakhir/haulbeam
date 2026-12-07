"""Render the hero frame (bible section 8) in Blender from the .glb files the game ships.

  art/tools/blender/blender --background --factory-startup --python art/src/hero/hero_frame.py -- \
      [--shot base|aura|icon] [--samples N] [--percent P] [--probe] [--aura MUTATION] [--out DIR] [--hc JSON]

  --shot base   the hero frame, 1920x1080 (default)
  --shot aura   the same frame with a mutation aura on the Strider (the A/B variant)
  --shot icon   a 1024x1024 close-up of the Strider's face and visor on violet, no text
  --probe       build the scene, check where things land on screen against bible 8 and write
                the probe JSON, but do not render (fast; exits 1 if the layout is off)
  --aura KEY    the mutation for --shot aura, a key of palette.json "mutations" (default ionized)
  --samples N   Cycles samples (default 32, plus OpenImageDenoise)
  --percent P   render at P% of the full size, for quick looks (default 100)
  --out DIR     output folder (default art/renders/hero, which git ignores)

Writes <out>/hero_<shot>.png and <out>/hero_<shot>.json. The JSON holds where the subjects land
on screen (fractions of the frame, origin top-left) so thumbnail_compose.py can check that each
subject still reads at 480x270. Nothing here is uploaded to Roblox: the thumbnails are uploaded
by hand in Creator Hub.

The layout starts from the live mockup's hero scene (the HERO table below; the mockup is three.js,
Y up, units are studs) at its still frame t = 2.0. Positions are converted to Blender's Z-up frame
with (x, y, z) -> (x, -z, y). Models are placed the way the mockup's spawn() does: the files face
-Z, so each model is turned half a turn inside its group to face the camera.

Cycles on the CPU, low samples plus OpenImageDenoise, Standard view transform so the palette
hexes are kept. Cycles has no bloom; thumbnail_compose.py adds a mild bloom to the render.
Deterministic: fixed seed, no timestamps.
"""
import bpy, json, math, os, random, sys
from mathutils import Matrix, Vector
from bpy_extras.object_utils import world_to_camera_view

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
ROBOTS = {a["name"]: a for a in json.load(open(os.path.join(ART, "out", "robots", "manifest.json")))["assets"]}
PROPS = {a["name"]: a for a in json.load(open(os.path.join(ART, "out", "ship-beam-props", "manifest.json")))["assets"]}
SKY = os.path.join(ART, "out", "environment", "sky", "dockRing", "sky_dockRing_equirect.png")

FAMILY_DIR = {}
for d in ("robots", "ship-beam-props", "environment"):
    for f in os.listdir(os.path.join(ART, "out", d)):
        if f.endswith(".glb"):
            FAMILY_DIR[f[:-4]] = d

# The mockup's hero layout (three.js frame, studs). The avatar is 5 studs and the Colossal
# Strider 2.2 x 4.5 = 9.9 studs, so the frame shares of bible 8 come from depth, not scale cheats.
HERO = {
    "cam": {"fov": 40, "base": (1.2, 1.7, 23.6), "look": (1.6, 8.6, 0), "roll": 6},
    # The mockup has the avatar at (-4.7, 0, 8.6), where it fills 48% of the frame height; set back
    # here so it is about 40% (bible 8 asks for about 38%) and the beam still leaves at (26%, 64%).
    "avatar": {"p": (-6.2, 0, 5.4), "ry": 2.3, "s": 1},
    "strider": {"p": (5.0, 2.95, 5.6), "s": 2.2, "r": (0.26, -0.42, 0.05), "grip": 2.35},
    "orb": {"p": (-15.2, 15.2, -8), "s": 1.5},
    # The mockup's Driftling (15.2, 15.6, -10) sits at (80%, 32%); raised to bible 8's (84%, 22%).
    "drift": {"p": (16.5, 18.6, -10), "s": 1.5},
    "planet": {"p": (36, 13, -62), "size": 46},
}
T = 2.0  # the mockup's still frame
FOG_DENSITY = 0.0045
# Bible 8 targets (fractions, origin top-left) and how far the probe may stray from them.
TARGETS = {"emitter": (0.28, 0.62), "lock": (0.62, 0.40), "driftling": (0.84, 0.22), "orbiter": (0.14, 0.20)}
TOLERANCE = 0.08
AVATAR_SHARE = (0.38, 0.10)    # avatar height share of the frame, tolerance
STRIDER_SHARE = (0.78, 0.15)

CONV = Matrix.Rotation(math.pi / 2, 4, "X")  # three.js Y-up -> Blender Z-up
HALF_TURN = Matrix.Rotation(math.pi, 4, "Y")


def lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1.0]


def scaled(rgba, k):
    return [rgba[0] * k, rgba[1] * k, rgba[2] * k, 1.0]


def three_euler(x, y, z):
    """A three.js Euler in its default XYZ order (matrix Rx * Ry * Rz)."""
    return Matrix.Rotation(x, 4, "X") @ Matrix.Rotation(y, 4, "Y") @ Matrix.Rotation(z, 4, "Z")


def trs(p, rot=None, s=1.0):
    m = Matrix.Translation(Vector(p))
    if rot is not None:
        m = m @ rot
    return m @ Matrix.Diagonal((s, s, s, 1.0))


def look_rot(eye, target, camera):
    """three.js lookAt: a camera looks down -Z at the target, any other object points +Z at it."""
    eye, target, up = Vector(eye), Vector(target), Vector((0, 1, 0))
    z = (eye - target) if camera else (target - eye)
    z.normalize()
    x = up.cross(z)
    if x.length < 1e-6:
        x = Vector((1, 0, 0))
    x.normalize()
    y = z.cross(x)
    m = Matrix((x, y, z)).transposed().to_4x4()
    return m


def to_blender(m):
    return CONV @ m


def p3(v):
    """A three.js point in Blender world space."""
    return CONV @ Vector(v)


# ---------- materials ----------

def _out(nt, shader, fog=True):
    """Ends a material: the shader, mixed toward the fog colour by view distance (FogExp2)."""
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    if not fog:
        nt.links.new(shader, o.inputs[0])
        return
    cam = nt.nodes.new("ShaderNodeCameraData")
    m1 = nt.nodes.new("ShaderNodeMath"); m1.operation = "MULTIPLY"; m1.inputs[1].default_value = FOG_DENSITY
    nt.links.new(cam.outputs["View Distance"], m1.inputs[0])
    sq = nt.nodes.new("ShaderNodeMath"); sq.operation = "POWER"; sq.inputs[1].default_value = 2.0
    nt.links.new(m1.outputs[0], sq.inputs[0])
    neg = nt.nodes.new("ShaderNodeMath"); neg.operation = "MULTIPLY"; neg.inputs[1].default_value = -1.0
    nt.links.new(sq.outputs[0], neg.inputs[0])
    ex = nt.nodes.new("ShaderNodeMath"); ex.operation = "EXPONENT"
    nt.links.new(neg.outputs[0], ex.inputs[0])
    f = nt.nodes.new("ShaderNodeMath"); f.operation = "SUBTRACT"; f.inputs[0].default_value = 1.0
    nt.links.new(ex.outputs[0], f.inputs[1])
    fogc = nt.nodes.new("ShaderNodeEmission"); fogc.inputs[0].default_value = lin(PAL["zones"]["dockRing"]["fog"])
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(f.outputs[0], mix.inputs[0])
    nt.links.new(shader, mix.inputs[1])
    nt.links.new(fogc.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], o.inputs[0])


def emission_mat(name, rgba, strength=1.0, additive=False, fog=True):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs[0].default_value = rgba
    e.inputs[1].default_value = strength
    if additive:
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        add = nt.nodes.new("ShaderNodeAddShader")
        nt.links.new(tr.outputs[0], add.inputs[0])
        nt.links.new(e.outputs[0], add.inputs[1])
        _out(nt, add.outputs[0], fog)
    else:
        _out(nt, e.outputs[0], fog)
    return m


def slot_of(mat_name):
    base = mat_name.split(".")[0]
    return {"HB_Primary": "primary", "HB_Secondary": "secondary", "HB_Trim": "trim", "HB_Glow": "glow", "HB_Glass": "glass"}.get(base)


def _principled(mat):
    return mat.node_tree.nodes.get("Principled BSDF") if mat is not None and mat.node_tree is not None else None


def src_colour(mat, socket):
    """A colour from the imported material. The glTF importer wires COLOR_0 times the base colour
    factor through a Mix node into Base Color; the factor is then the Mix node's B input."""
    b = _principled(mat)
    if b is None:
        return list(mat.diffuse_color) if mat else [0.5, 0.5, 0.5, 1]
    sock = b.inputs[socket]
    if sock.is_linked:
        n = sock.links[0].from_node
        if n.type == "MIX":
            return list(n.inputs[7].default_value)
    return list(sock.default_value)


def src_value(mat, socket, default):
    b = _principled(mat)
    return b.inputs[socket].default_value if b is not None else default


def slot_material(src, colour_attr, o):
    """Rebuilt per slot name, the way the mockup does; never trusted from the file."""
    slot = slot_of(src.name)
    if slot == "glow":
        c = lin(o["glow"]) if o.get("glow") else src_colour(src, "Emission Color")
        if sum(c[:3]) < 0.01:
            c = src_colour(src, "Base Color")
        return emission_mat("glow", c, o.get("glowGain", 1.9) * 2.0)
    m = bpy.data.materials.new(slot or "mat")
    nt = m.node_tree
    nt.nodes.clear()
    b = nt.nodes.new("ShaderNodeBsdfPrincipled")
    base = src_colour(src, "Base Color")
    if slot in o.get("paint", {}):
        base = lin(o["paint"][slot])
    if o.get("darken") and slot != "glass":
        base = scaled(base, o["darken"])
    rough = src_value(src, "Roughness", 0.6)
    metal = src_value(src, "Metallic", 0.0)
    if o.get("matte"):
        rough, metal = 1.0, 0.0
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if slot == "glass":
        b.inputs["Base Color"].default_value = base
        b.inputs["Roughness"].default_value = 0.08
        b.inputs["Alpha"].default_value = 0.55
    elif colour_attr:
        # COLOR_0 multiplies the base colour (glTF): the baked vertex shading of bible 3.2.
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = colour_attr
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs[6].default_value = base
        nt.links.new(attr.outputs["Color"], mix.inputs[7])
        nt.links.new(mix.outputs[2], b.inputs["Base Color"])
    else:
        b.inputs["Base Color"].default_value = base
    if slot == "primary" and o.get("selfGlow"):
        # The lavender key and violet fog grey the yellow in shadow; a little self-colour keeps it gold.
        b.inputs["Emission Color"].default_value = base
        b.inputs["Emission Strength"].default_value = o["selfGlow"]
    _out(nt, b.outputs[0], fog=not o.get("noFog"))
    return m


# ---------- models ----------

def spawn(name, g, o=None):
    """Imports art/out/<family>/<name>.glb and places it with the three.js group matrix g."""
    o = o or {}
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ART, "out", FAMILY_DIR[name], name + ".glb"))
    objs = [x for x in bpy.data.objects if x not in before]
    meshes = [x for x in objs if x.type == "MESH"]
    cache = {}
    for ob in meshes:
        ca = ob.data.color_attributes
        attr = ca[0].name if len(ca) else None
        for slot in ob.material_slots:
            if slot.material is None:
                continue
            key = (slot.material.name, attr)
            if key not in cache:
                cache[key] = slot_material(slot.material, attr, o)
            slot.material = cache[key]
    root = bpy.data.objects.new("hero_" + name, None)
    bpy.context.scene.collection.objects.link(root)
    for ob in objs:
        if ob.parent is None:
            ob.parent = root
    # Imported objects are in Blender space (glTF Y-up already turned to Z-up). Back to the file's
    # Y-up frame, half a turn to face the camera, the group transform, then to Blender space.
    root.matrix_world = CONV @ g @ HALF_TURN @ CONV.inverted()
    root["model"] = name
    root["parts"] = [m.name for m in meshes]
    return root


def glb_size(name):
    """Bounding-box size of a .glb in its own frame (x, y, z with y up), from the manifests."""
    if name in PROPS:
        x, y, z = PROPS[name]["size_studs_xyz"]
        return Vector((x, y, z))
    return None


def model_meshes(root):
    return [c for c in root.children_recursive if c.type == "MESH"]


def world_bbox(objs):
    pts = [ob.matrix_world @ Vector(c) for ob in objs for c in ob.bound_box]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    return mn, mx


def fit_scale(name, size):
    """Scale so the largest side equals size (the mockup's HB.fit), measured from the import."""
    tmp = spawn(name, Matrix.Identity(4))
    mn, mx = world_bbox(model_meshes(tmp))
    for c in list(tmp.children_recursive) + [tmp]:
        bpy.data.objects.remove(c, do_unlink=True)
    return size / max(mx - mn)


# ---------- glow cards, beam, claws ----------

def facing_card(name, pos_b, size, rgba, gain, cam, noise=False):
    """A camera-facing soft round sprite with additive light (the mockup's makeGlow)."""
    bpy.ops.mesh.primitive_plane_add(size=1)
    card = bpy.context.active_object
    card.name = name
    card.location = pos_b
    card.rotation_euler = cam.matrix_world.to_euler()
    card.scale = (size, size, 1)
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sub = nt.nodes.new("ShaderNodeVectorMath"); sub.operation = "SUBTRACT"; sub.inputs[1].default_value = (0.5, 0.5, 0)
    nt.links.new(tc.outputs["UV"], sub.inputs[0])
    ln = nt.nodes.new("ShaderNodeVectorMath"); ln.operation = "LENGTH"
    nt.links.new(sub.outputs[0], ln.inputs[0])
    dbl = nt.nodes.new("ShaderNodeMath"); dbl.operation = "MULTIPLY"; dbl.inputs[1].default_value = 2.0
    nt.links.new(ln.outputs["Value"], dbl.inputs[0])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, (1, 1, 1, 1)
    els[1].position, els[1].color = 1.0, (0, 0, 0, 1)
    for at, v in ((0.25, 0.55), (0.6, 0.12)):
        e = els.new(at)
        e.color = (v, v, v, 1)
    nt.links.new(dbl.outputs[0], ramp.inputs[0])
    fac = ramp.outputs["Color"]
    if noise:
        nz = nt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 3.0; nz.inputs["Detail"].default_value = 4.0
        nt.links.new(tc.outputs["UV"], nz.inputs["Vector"])
        mm = nt.nodes.new("ShaderNodeMix"); mm.data_type = "RGBA"; mm.blend_type = "MULTIPLY"; mm.inputs["Factor"].default_value = 1.0
        nt.links.new(fac, mm.inputs[6]); nt.links.new(nz.outputs["Fac"], mm.inputs[7])
        fac = mm.outputs[2]
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs[0].default_value = rgba
    e.inputs[1].default_value = gain
    mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1.0
    mul.inputs[6].default_value = rgba
    nt.links.new(fac, mul.inputs[7])
    nt.links.new(mul.outputs[2], e.inputs[0])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    add = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(tr.outputs[0], add.inputs[0])
    nt.links.new(e.outputs[0], add.inputs[1])
    _out(nt, add.outputs[0], fog=False)
    card.data.materials.append(m)
    no_light(card)
    return card


def no_light(ob):
    ob.visible_shadow = False
    ob.visible_diffuse = False
    ob.visible_glossy = False
    ob.visible_transmission = False
    ob.visible_volume_scatter = False


def tube(name, pts_b, radius, mat, seg=8):
    """A round tube along a polyline of Blender points."""
    import bmesh
    bm = bmesh.new()
    rings = []
    n = len(pts_b)
    for i, p in enumerate(pts_b):
        t = (pts_b[min(i + 1, n - 1)] - pts_b[max(i - 1, 0)]).normalized()
        a = t.orthogonal().normalized()
        b = t.cross(a).normalized()
        rings.append([bm.verts.new(p + (a * math.cos(k * 2 * math.pi / seg) + b * math.sin(k * 2 * math.pi / seg)) * radius) for k in range(seg)])
    for i in range(n - 1):
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    return ob


def beam_material(length, t, tension, gain):
    """The mockup's beam shader in Cycles nodes: core, body, chevrons and a soft halo, additive."""
    b = PAL["beam"]
    m = bpy.data.materials.new("beam")
    nt = m.node_tree
    nt.nodes.clear()
    L = nt.links

    def math_node(op, a=None, bval=None):
        n = nt.nodes.new("ShaderNodeMath"); n.operation = op
        for i, v in enumerate((a, bval)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        return n.outputs[0]

    def smooth(x, lo, hi):
        n = nt.nodes.new("ShaderNodeMapRange"); n.interpolation_type = "SMOOTHSTEP"
        n.inputs["From Min"].default_value = lo; n.inputs["From Max"].default_value = hi
        L.new(x, n.inputs["Value"])
        return n.outputs["Result"]

    def mixc(fac, c1, c2):
        n = nt.nodes.new("ShaderNodeMix"); n.data_type = "RGBA"
        for sock, v in ((0, fac), (6, c1), (7, c2)):
            if isinstance(v, (int, float)):
                n.inputs[sock].default_value = v
            elif isinstance(v, list):
                n.inputs[sock].default_value = v
            else:
                L.new(v, n.inputs[sock])
        return n.outputs[2]

    def scale_c(c, k):
        n = nt.nodes.new("ShaderNodeVectorMath"); n.operation = "SCALE"
        L.new(c, n.inputs[0])
        if isinstance(k, (int, float)):
            n.inputs["Scale"].default_value = k
        else:
            L.new(k, n.inputs["Scale"])
        return n.outputs[0]

    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["UV"], sep.inputs[0])
    u, v = sep.outputs["X"], sep.outputs["Y"]
    a = math_node("ABSOLUTE", math_node("SUBTRACT", math_node("MULTIPLY", v, 2.0), 1.0))
    w = math_node("MULTIPLY", a, 3.0)
    main = lin(b["main"]) if tension <= 0.7 else lin(b["strain"])
    body = math_node("SUBTRACT", 1.0, smooth(w, 0.78, 1.0))
    core = math_node("SUBTRACT", 1.0, smooth(w, 0.05, 0.36))
    ch = math_node("FRACT", math_node("ADD", math_node("SUBTRACT", math_node("MULTIPLY", u, length / 1.8), math_node("MULTIPLY", a, 1.4)), t * 2.0))
    chev = math_node("MULTIPLY", smooth(ch, 0.0, 0.12), math_node("SUBTRACT", 1.0, smooth(ch, 0.42, 0.6)))
    ends = math_node("MULTIPLY", smooth(u, 0.0, 0.02), smooth(math_node("SUBTRACT", 1.0, u), 0.0, 0.04))
    c = mixc(core, main, lin(b["core"]))
    k = math_node("MULTIPLY", math_node("MULTIPLY", math_node("ADD", 0.72, math_node("MULTIPLY", chev, 1.5)), body), gain)
    c = scale_c(c, k)
    halo = math_node("MULTIPLY", math_node("POWER", math_node("SUBTRACT", 1.0, a), 2.6), 0.42)
    hc = nt.nodes.new("ShaderNodeVectorMath"); hc.operation = "SCALE"; hc.inputs[0].default_value = lin(b["glow"])[:3]
    L.new(halo, hc.inputs["Scale"])
    tot = nt.nodes.new("ShaderNodeVectorMath"); tot.operation = "ADD"
    L.new(c, tot.inputs[0]); L.new(hc.outputs[0], tot.inputs[1])
    fin = scale_c(tot.outputs[0], ends)
    e = nt.nodes.new("ShaderNodeEmission"); e.inputs[1].default_value = 1.0
    L.new(fin, e.inputs[0])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    add = nt.nodes.new("ShaderNodeAddShader")
    L.new(tr.outputs[0], add.inputs[0]); L.new(e.outputs[0], add.inputs[1])
    _out(nt, add.outputs[0], fog=False)
    return m


def beam_ribbon(a3, b3, cam_b, tension, sag, wA=0.62, wB=0.5, gain=0.85):
    """The mockup's makeBeam: a camera-facing ribbon from a (emitter) to b (wreck), three.js points."""
    import bmesh
    N = 28
    a3, b3 = Vector(a3), Vector(b3)
    camp = CONV.inverted() @ cam_b
    hA, hB = wA * 1.5, wB * 1.5
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new()
    pairs = []
    for i in range(N + 1):
        k = i / N
        p = a3.lerp(b3, k)
        p.y -= sag * 4 * k * (1 - k)
        tan = b3 - a3
        tan.y -= sag * 4 * (1 - 2 * k)
        side = tan.cross(camp - p).normalized()
        w = hA + (hB - hA) * k
        pairs.append((bm.verts.new(CONV @ (p + side * w)), bm.verts.new(CONV @ (p - side * w)), k))
    for i in range(N):
        a0, a1, k0 = pairs[i]
        b0, b1, k1 = pairs[i + 1]
        f = bm.faces.new((a0, b0, b1, a1))
        for loop, uv in zip(f.loops, ((k0, 0), (k1, 0), (k1, 1), (k0, 1))):
            loop[uv_layer].uv = uv
    me = bpy.data.meshes.new("beam")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("beam", me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(beam_material((b3 - a3).length, T, tension, gain))
    no_light(ob)
    return ob


def claws(b3, a3, r=0.8):
    """Three fingers of light that start at the beam tip and curl around the wreck (makeClaws)."""
    hexc = scaled(lin(PAL["beam"]["main"]), 2.2)
    mat = emission_mat("claws", hexc, 1.0, fog=False)
    g = Matrix.Translation(Vector(b3)) @ look_rot(b3, a3, camera=False) @ Matrix.Rotation(T * 0.6, 4, "Z")
    out = []
    for i in range(3):
        h = Matrix.Rotation(i * math.pi * 2 / 3 + 0.5, 4, "Z")
        arc = Matrix.Translation((0, 0, -r * 0.85)) @ Matrix.Rotation(-math.pi / 2, 4, "Y")
        pts = []
        for s in range(19):
            ang = math.pi * 0.62 * s / 18
            pts.append(CONV @ (g @ h @ arc @ Vector((r * math.cos(ang), r * math.sin(ang), 0))))
        o = tube("claw%d" % i, pts, r * 0.06, mat, seg=6)
        no_light(o)
        out.append(o)
    return out


def point_light(name, pos_b, hexc, watts, radius=0.3):
    L = bpy.data.lights.new(name, "POINT")
    L.color = lin(hexc)[:3]
    L.energy = watts
    L.shadow_soft_size = radius
    o = bpy.data.objects.new(name, L)
    bpy.context.scene.collection.objects.link(o)
    o.location = pos_b
    return o


def sun(name, from3, hexc, strength, angle=0.2):
    L = bpy.data.lights.new(name, "SUN")
    L.color = lin(hexc)[:3]
    L.energy = strength
    L.angle = angle
    o = bpy.data.objects.new(name, L)
    bpy.context.scene.collection.objects.link(o)
    d = (CONV @ Vector(from3)).normalized()
    o.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    return o


def world(sky_gain, ambient_hex, ambient_strength, flat_hex=None):
    """Camera rays see the Dock Ring sky (or a flat colour); everything else gets the ambient."""
    w = bpy.data.worlds.new("w")
    bpy.context.scene.world = w
    nt = w.node_tree
    nt.nodes.clear()
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    if flat_hex:
        bg_cam.inputs[0].default_value = lin(flat_hex)
        bg_cam.inputs[1].default_value = 1.0
    else:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        rot = nt.nodes.new("ShaderNodeVectorRotate"); rot.rotation_type = "Z_AXIS"; rot.inputs["Angle"].default_value = 0.6
        nt.links.new(tc.outputs["Generated"], rot.inputs["Vector"])
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(SKY)
        nt.links.new(rot.outputs[0], env.inputs["Vector"])
        nt.links.new(env.outputs["Color"], bg_cam.inputs[0])
        bg_cam.inputs[1].default_value = sky_gain
    amb = nt.nodes.new("ShaderNodeBackground")
    amb.inputs[0].default_value = lin(ambient_hex)
    amb.inputs[1].default_value = ambient_strength
    lp = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    nt.links.new(amb.outputs[0], mix.inputs[1])
    nt.links.new(bg_cam.outputs[0], mix.inputs[2])
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(mix.outputs[0], out.inputs[0])


def planet_material(lit_hex, shadow_hex, light3, band=1.0, rim=0.9, soft=0.22):
    """The mockup's mattePlanet: a lit side and a night side with a soft terminator, a Fresnel
    rim on the lit limb only, no fog."""
    m = bpy.data.materials.new("planet")
    nt = m.node_tree
    nt.nodes.clear()
    L = nt.links
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    d = nt.nodes.new("ShaderNodeVectorMath"); d.operation = "DOT_PRODUCT"
    L.new(geo.outputs["Normal"], d.inputs[0]); d.inputs[1].default_value = tuple((CONV @ Vector(light3)).normalized())
    k = nt.nodes.new("ShaderNodeMapRange"); k.interpolation_type = "SMOOTHSTEP"
    k.inputs["From Min"].default_value = -soft; k.inputs["From Max"].default_value = soft
    L.new(d.outputs["Value"], k.inputs["Value"])
    mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"
    L.new(k.outputs["Result"], mix.inputs[0])
    mix.inputs[6].default_value = lin(shadow_hex)
    mix.inputs[7].default_value = scaled(lin(lit_hex), band)
    lw = nt.nodes.new("ShaderNodeLayerWeight"); lw.inputs["Blend"].default_value = 0.5
    fp = nt.nodes.new("ShaderNodeMath"); fp.operation = "POWER"; fp.inputs[1].default_value = 2.6
    L.new(lw.outputs["Facing"], fp.inputs[0])
    lk = nt.nodes.new("ShaderNodeMapRange"); lk.interpolation_type = "SMOOTHSTEP"
    lk.inputs["From Min"].default_value = -0.35; lk.inputs["From Max"].default_value = 0.25
    L.new(d.outputs["Value"], lk.inputs["Value"])
    rf = nt.nodes.new("ShaderNodeMath"); rf.operation = "MULTIPLY"
    L.new(fp.outputs[0], rf.inputs[0]); L.new(lk.outputs["Result"], rf.inputs[1])
    rf2 = nt.nodes.new("ShaderNodeMath"); rf2.operation = "MULTIPLY"; rf2.inputs[1].default_value = rim
    L.new(rf.outputs[0], rf2.inputs[0])
    rc = nt.nodes.new("ShaderNodeVectorMath"); rc.operation = "SCALE"; rc.inputs[0].default_value = lin(lit_hex)[:3]
    L.new(rf2.outputs[0], rc.inputs["Scale"])
    add = nt.nodes.new("ShaderNodeVectorMath"); add.operation = "ADD"
    L.new(mix.outputs[2], add.inputs[0]); L.new(rc.outputs[0], add.inputs[1])
    e = nt.nodes.new("ShaderNodeEmission")
    L.new(add.outputs[0], e.inputs[0])
    _out(nt, e.outputs[0], fog=False)
    return m


# ---------- the scene ----------

def camera_matrix():
    c = HERO["cam"]
    base = Vector(c["base"])
    eye = (base.x + math.sin(T * 0.17) * 0.9, base.y + math.sin(T * 0.23) * 0.25, base.z)
    m = Matrix.Translation(eye) @ look_rot(eye, c["look"], camera=True) @ Matrix.Rotation(math.radians(c["roll"]), 4, "Z")
    return m


def build(shot, aura_key):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    rnd = random.Random(11)
    groups = {}
    P = PAL

    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle_y = math.radians(HERO["cam"]["fov"])
    cam.data.clip_start, cam.data.clip_end = 0.5, 600
    cam.matrix_world = CONV @ camera_matrix()
    cam_b = cam.matrix_world.translation.copy()

    zone = P["zones"]["dockRing"]
    world(1.0, zone["ambient"], 0.9)
    key_k = 1.25
    sun("key", (-6, 9, 8), zone["key"], 2.2 * key_k)
    sun("rim", (7, 4, -9), zone["rim"], 2.2 * key_k * 1.5)

    # deck strip: 9 x 2 dock platforms, matte
    dsz = glb_size("dock_platform")
    deck = []
    for i in range(-4, 5):
        for j in range(2):
            g = trs((i * dsz.x * 0.995, -dsz.y, 15.5 - j * dsz.z * 0.995))
            deck.append(spawn("dock_platform", g, {"matte": True}))
    groups["deck"] = deck

    # the player, three-quarter back, holding the emitter
    av = HERO["avatar"]
    g_av = trs(av["p"], three_euler(0, av["ry"], 0), av["s"])
    avatar = spawn("avatar_hauler", g_av, {"glowGain": 1.5})
    grip = PROPS["avatar_hauler"]["beam_attachment"]["point_glb"]
    EP = g_av @ Vector((-grip[0], grip[1], -grip[2]))
    avatar_top = PROPS["avatar_hauler"]["size_studs_xyz"][1]
    point_light("rimA", p3((EP.x + 1.6, EP.y + 0.6, EP.z + 0.4)), P["beam"]["main"], 60, 0.2)

    # the Colossal golden Strider at the still frame
    st = HERO["strider"]
    sx, sy, sz = st["p"]
    rx, ry, rz = st["r"]
    spos = (sx + math.sin(T * 0.6) * 0.35, sy + math.sin(T * 0.9) * 0.45, sz)
    srot = (rx + math.sin(T * 0.5 + 1) * 0.04, ry, rz + math.sin(T * 0.7) * 0.06)
    g_st = trs(spos, three_euler(*srot), st["s"])
    strider = spawn("walker_strider", g_st, {"glow": P["rarity"]["legendary"], "glowGain": 1.05, "selfGlow": 0.3})
    point_light("gold", p3((sx, 1.6, sz + 2.5)), P["rarity"]["legendary"], 260, 0.5)
    b3 = g_st @ Vector((0, st["grip"], 0.7))

    # the emitter in the hand, aimed at the grip point on the Strider's chest
    g_em = Matrix.Translation(EP) @ look_rot(EP, b3, camera=False) @ Matrix.Diagonal((0.66, 0.66, 0.66, 1))
    emitter = spawn("ship_beam_emitter", g_em)
    a3 = g_em @ Vector((0, 1.0075, 0.6665))
    cyan_at = a3.lerp(b3, 0.22) + Vector((0, 1.2, 0))
    point_light("cyan", p3(cyan_at), P["beam"]["main"], 220, 0.5)

    # the beam, claws and glows
    tension = 0.35 + 0.1 * math.sin(T * 1.3)
    sag = 0.35 + math.sin(T * 0.8) * 0.1
    beam = beam_ribbon(a3, b3, cam_b, tension, sag)
    beam_path = []
    for i in range(1, 10):
        k = i / 10
        q = a3.lerp(b3, k)
        q.y -= sag * 4 * k * (1 - k)
        beam_path.append(q)
    cl = claws(b3, a3)
    flare = facing_card("flare", p3(a3), 3.0 + math.sin(T * 7) * 0.3, lin(P["beam"]["main"]), 0.9 * 2.0, cam)
    lockg = facing_card("lockGlow", p3(b3), 3.5, lin(P["beam"]["main"]), 0.35 * 2.0, cam)
    groups["beam"] = [beam, flare, lockg] + cl

    # mutation aura on the Strider (bible 5.4): soft glow, a ring at the feet, 12 sparks
    aura_objs = []
    if shot == "aura":
        # its own generator, so the variant differs from the base frame by the aura alone
        arnd = random.Random(23)
        hexa = P["mutations"][aura_key]["aura"]
        # Cycles has no tone mapping to soften a 33-stud sprite, so the glow is smaller and dimmer
        # than the mockup's (15 x scale at gain 0.5), or it washes the frame out of its three value groups.
        aura_objs.append(facing_card("auraGlow", CONV @ (g_st @ Vector((0, 2.4, 0))), 7 * st["s"], lin(hexa), 0.35, cam))
        ring = [CONV @ (g_st @ Vector((math.cos(k * 2 * math.pi / 48) * 1.7, 0.25, math.sin(k * 2 * math.pi / 48) * 1.7))) for k in range(49)]
        ro = tube("auraRing", ring, 0.06 * st["s"], emission_mat("auraRing", scaled(lin(hexa), 1.8), 1.2, fog=False))
        no_light(ro)
        aura_objs.append(ro)
        for i in range(12):
            a, r, y, vv = arnd.random() * 6.283, 1.2 + arnd.random() * 1.1, arnd.random() * 4.6, 0.25 + arnd.random() * 0.4
            size = 0.34 + arnd.random() * 0.3
            yy = (y + T * vv) % 4.6
            pos = g_st @ Vector((math.cos(a + T * 0.4) * r, yy, math.sin(a + T * 0.4) * r))
            aura_objs.append(facing_card("spark%d" % i, CONV @ pos, size * st["s"], lin(hexa), 1.5 * 2.0 * math.sin(yy / 4.6 * math.pi), cam))
        point_light("heat", CONV @ (g_st @ Vector((0, 2.4, 1.2))), hexa, 300, 0.5)
    groups["aura"] = aura_objs

    # background bots: a cyan Orbiter upper left, a magenta Driftling upper right
    ob_ = HERO["orb"]
    orb_p = (ob_["p"][0], ob_["p"][1] + math.sin(T * 0.8) * 0.5, ob_["p"][2])
    orb = spawn("orbiter_lens", trs(orb_p, three_euler(0, 0.5 + math.sin(T * 0.3) * 0.2, 0), ob_["s"]), {"glow": ROBOTS["orbiter_lens"]["colours"]["glow"]})
    dr = HERO["drift"]
    drift_p = (dr["p"][0], dr["p"][1] + math.sin(T * 0.7 + 2) * 0.6, dr["p"][2])
    drift = spawn("driftling_jelly", trs(drift_p, three_euler(0, -0.5, math.sin(T * 0.5) * 0.08), dr["s"]), {"glow": ROBOTS["driftling_jelly"]["colours"]["glow"]})

    # nebula wisps behind the Orbiter and the Driftling, and one low behind the planet
    neb = []
    for i, (x, y, z, w, h, op) in enumerate(((orb_p[0] * 2.2 - 3, orb_p[1] * 2 + 2, -70, 84, 40, 0.24), (drift_p[0] * 2.1 + 3, drift_p[1] * 2 + 4, -80, 96, 44, 0.2), (8, 8, -110, 150, 50, 0.14))):
        c = facing_card("nebula%d" % i, p3((x, y, z)), w, lin(P["space"]["nebula"]), op * 1.6, cam, noise=True)
        c.scale = (w, h, 1)
        neb.append(c)

    # docked bots on pads, far left
    docked = []
    for n, x, z, r in (("scuttler_rustback", -19.5, 13.2, 0.7), ("walker_stomper", -25.5, 9.5, 0.5)):
        docked.append(spawn("pad_dock", trs((x, 0, z), None, 0.9), {"matte": True}))
        docked.append(spawn(n, trs((x, 1.4, z), three_euler(0, r, 0)), {"glow": ROBOTS[n]["colours"]["glow"]}))
    groups["docked"] = docked

    # ringed planet low right, lit from the upper left so its lit limb rims the Strider
    pl = HERO["planet"]
    ps = fit_scale("env_planet_ringed", pl["size"])
    planet = spawn("env_planet_ringed", trs(pl["p"], three_euler(0.5, 0.0, -0.32), ps), {"noFog": True})
    pmat = planet_material(P["space"]["planetLit"], P["space"]["planetShadow"], (-0.8, 0.52, 0.12))
    ring_mat = None
    for m in model_meshes(planet):
        for s in m.material_slots:
            if s.material and s.material.name.startswith("trim"):
                if ring_mat is None:
                    ring_mat = emission_mat("ring", scaled(lin(P["space"]["planetRing"]), 0.35), 1.0, fog=False)
                s.material = ring_mat
            else:
                s.material = pmat
    halo_p = (pl["p"][0] - pl["size"] * 0.1, pl["p"][1] + pl["size"] * 0.06, pl["p"][2] - 6)
    facing_card("planetHalo", p3(halo_p), pl["size"] * 1.15, lin(P["space"]["planetLit"]), 0.2 * 2.0, cam)
    station = spawn("env_ring_station", trs((-30, 12, -150), three_euler(1.18, 0, 0.16), fit_scale("env_ring_station", 210)), {"darken": 0.3, "glowGain": 0.6})

    # three small dark pieces of debris, kept out of the beam corridor
    for kind, x, y, z, size in (("env_asteroid_dock", -24, 19, -30, 2.6), ("debris_tank_cracked", 30, 20, -34, 2.2), ("hull_fragment_window", -30, 8, -22, 2.4)):
        rot = three_euler(rnd.random() * 6, rnd.random() * 6, rnd.random() * 6)
        spawn(kind, trs((x, y, z), rot, fit_scale(kind, size)), {"paint": {"primary": P["hull"]["dark"], "secondary": P["hull"]["shadow"]}})

    probe_pts = {
        "emitter": a3, "lock": b3,
        "striderTop": g_st @ Vector((0, 4.5, 0)), "striderFeet": g_st @ Vector((0, 0, 0)),
        "avatarHead": g_av @ Vector((0, avatar_top, 0)), "avatarFeet": g_av @ Vector((0, 0, 0)),
        "hand": EP, "planet": Vector(pl["p"]),
        "orbiter": Vector((orb_p[0], orb_p[1] + 2.2, orb_p[2])), "driftling": Vector((drift_p[0], drift_p[1] + 2.5, drift_p[2])),
    }
    subjects = {"avatar": avatar, "strider": strider, "emitter": emitter, "orbiter": orb, "driftling": drift}
    return {"cam": cam, "groups": groups, "probe_pts": probe_pts, "beam_path": beam_path, "subjects": subjects, "strider": strider, "g_st": g_st}


def frac(sc, cam, p_b):
    v = world_to_camera_view(sc, cam, p_b)
    return [round(v.x, 3), round(1 - v.y, 3)]


def probe(sc, built):
    cam = built["cam"]
    pts = {k: frac(sc, cam, CONV @ v) for k, v in built["probe_pts"].items()}
    boxes = {}
    for name, root in built["subjects"].items():
        # every vertex, not the bound-box corners: a leaning figure's box stays tight
        fr = [world_to_camera_view(sc, cam, m.matrix_world @ v.co) for m in model_meshes(root) for v in m.data.vertices]
        xs = [max(0.0, min(1.0, f.x)) for f in fr]
        ys = [max(0.0, min(1.0, 1 - f.y)) for f in fr]
        boxes[name] = [round(min(xs), 3), round(min(ys), 3), round(max(xs), 3), round(max(ys), 3)]
    # the beam's centre line on screen, for the compose checks
    beam_path = [frac(sc, cam, CONV @ v) for v in built["beam_path"]]
    boxes["beam"] = [min(pts["emitter"][0], pts["lock"][0]), min(pts["emitter"][1], pts["lock"][1]), max(pts["emitter"][0], pts["lock"][0]), max(pts["emitter"][1], pts["lock"][1])]
    share = {
        "avatar": round(pts["avatarFeet"][1] - pts["avatarHead"][1], 3),
        "strider": round(pts["striderFeet"][1] - pts["striderTop"][1], 3),
    }
    problems = []
    for k, (tx, ty) in TARGETS.items():
        x, y = pts[k]
        if abs(x - tx) > TOLERANCE or abs(y - ty) > TOLERANCE:
            problems.append("%s at (%.2f, %.2f), bible 8 wants about (%.2f, %.2f)" % (k, x, y, tx, ty))
    for k, (want, tol) in (("avatar", AVATAR_SHARE), ("strider", STRIDER_SHARE)):
        if abs(share[k] - want) > tol:
            problems.append("%s is %.0f%% of the frame height, bible 8 wants about %.0f%%" % (k, share[k] * 100, want * 100))
    return {"points": pts, "beamPath": beam_path, "boxes": boxes, "heightShare": share, "problems": problems}


def icon_camera(sc, built):
    """A square close-up of the Strider's face, the glowing visor a little above the middle."""
    strider = built["strider"]
    eyes = [m for m in model_meshes(strider) if m.name.startswith("glow")] or model_meshes(strider)
    # the Strider faces +Z in its group frame (after the half turn)
    fwd = (CONV @ built["g_st"]).to_3x3() @ Vector((0, 0, 1))
    fwd.normalize()
    # The visor: the area-weighted centre of the glow faces that look forward (the antenna tip is
    # glow too, but small).
    total, acc = 0.0, Vector((0, 0, 0))
    for m in eyes:
        nm = m.matrix_world.to_3x3().inverted().transposed()
        for poly in m.data.polygons:
            if (nm @ poly.normal).normalized().dot(fwd) < 0.5:
                continue
            area = poly.area
            acc += (m.matrix_world @ poly.center) * area
            total += area
    if total == 0:
        mn, mx = world_bbox(eyes)
        centre = (mn + mx) / 2
    else:
        centre = acc / total
    hmn, hmx = world_bbox(model_meshes(strider))
    tall = hmx.z - hmn.z
    fwd.z = 0
    fwd.normalize()
    up = Vector((0, 0, 1))
    cam = built["cam"]
    cam.data.sensor_fit = "AUTO"
    cam.data.angle = math.radians(30)
    dist = 0.5 * tall / (2 * math.tan(math.radians(15)))
    loc = centre + fwd * dist + up * tall * 0.05 + fwd.cross(up).normalized() * dist * 0.15
    cam.location = loc
    cam.rotation_euler = (centre - up * tall * 0.06 - loc).to_track_quat("-Z", "Y").to_euler()
    return centre


def rendered_size(w, h, percent):
    """The pixel size Blender writes for a w x h frame at resolution_percentage `percent`."""
    return [int(w * percent / 100), int(h * percent / 100)]


def set_render(sc, w, h, samples, percent):
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.seed = 11
    sc.cycles.use_denoising = True
    try:
        sc.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    sc.cycles.max_bounces = 4
    sc.cycles.transparent_max_bounces = 24
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = percent
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.use_stamp = False


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(prog="hero_frame.py")
    ap.add_argument("--shot", choices=("base", "aura", "icon"), default="base")
    ap.add_argument("--aura", default="ionized")
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--percent", type=int, default=100)
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--out", default=os.path.join(ART, "renders", "hero"))
    ap.add_argument("--hc", default=None, help='layout overrides as JSON, e.g. {"drift": {"p": [15, 18, -10]}} (like the mockup\'s ?hc=)')
    a = ap.parse_args(argv)
    if a.hc:
        for k, v in json.loads(a.hc).items():
            HERO[k].update(v)
    if a.aura not in PAL["mutations"]:
        sys.exit("unknown mutation %r; pick one of %s" % (a.aura, ", ".join(PAL["mutations"])))
    os.makedirs(a.out, exist_ok=True)
    built = build(a.shot, a.aura)
    sc = bpy.context.scene
    set_render(sc, 1920, 1080, a.samples, a.percent)
    info = probe(sc, built)
    # The real pixel size, so a --percent quick look is never taken for a full render.
    info.update({"shot": a.shot, "aura": a.aura if a.shot == "aura" else None, "size": rendered_size(1920, 1080, a.percent),
                 "percent": a.percent, "samples": a.samples})
    if a.shot == "icon":
        set_render(sc, 1024, 1024, a.samples, a.percent)
        # Only the Strider is rendered: every other mesh and card is hidden.
        keep = set(built["strider"].children_recursive) | {built["strider"]}
        for ob in bpy.data.objects:
            if ob.type in ("MESH", "EMPTY") and ob not in keep:
                ob.hide_render = True
        world(1.0, PAL["zones"]["dockRing"]["ambient"], 0.9, flat_hex=PAL["space"]["horizon"])
        centre = icon_camera(sc, built)
        back = built["cam"].matrix_world.to_3x3() @ Vector((0, 0, -1))
        facing_card("iconHalo", centre + back * 12, 26, lin(PAL["space"]["planetLit"]), 0.9, built["cam"])
        info = {"shot": "icon", "size": rendered_size(1024, 1024, a.percent), "percent": a.percent, "samples": a.samples,
                "visor": frac(sc, built["cam"], centre)}
    path = os.path.join(a.out, "hero_%s.png" % a.shot)
    with open(os.path.join(a.out, "hero_%s.json" % a.shot), "w") as f:
        json.dump(info, f, indent=2, sort_keys=True)
        f.write("\n")
    for p in info.get("problems", []):
        print("hero_frame: layout: " + p)
    if a.probe:
        print(json.dumps(info, indent=2, sort_keys=True))
        sys.exit(1 if info.get("problems") else 0)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("hero_frame: wrote " + os.path.relpath(path, os.path.dirname(ART)))


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
