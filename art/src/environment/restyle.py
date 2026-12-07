"""Haulbeam environment restyle (headless Blender 5.3).

Builds the zone set pieces, asteroids, planets and station chunks from CC0 source packs,
restyles them to the five-slot material system in art/design/BIBLE.md, and exports one
.glb per asset to art/out/environment/.

Run (from anywhere, wrapped in the machine lock):
  art/tools/blender/blender --background --factory-startup \
      --python art/src/environment/restyle.py -- [--only name1,name2]

Deterministic: every random choice uses random.Random(<asset name>). No network access.
Vendor files are only read (imported as OBJ / glTF). No vendor .blend or script is opened.
"""
import bpy, bmesh, sys, os, json, math, random, hashlib
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.abspath(os.path.join(HERE, "..", ".."))
VENDOR = os.path.join(ART, "vendor")
OUT = os.path.join(ART, "out", "environment")
PALETTE = json.load(open(os.path.join(ART, "design", "palette.json")))

KEN = "kenney-space-kit/extracted/Models"
QUA = "quaternius-ultimate-space-kit/x"
KAY = "kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf"

P, S, T, G, GL = 0, 1, 2, 3, 4
SLOT_NAMES = ["HB_Primary", "HB_Secondary", "HB_Trim", "HB_Glow", "HB_Glass"]
SLOT_PREFIX = ["primary", "secondary", "trim", "glow", "glass"]
SLOT_KEYS = ["primary", "secondary", "trim", "glow", "glass"]

# ---------------------------------------------------------------- palette helpers

def pal(ref):
    """'hull.mid' -> '#5C6680'. A literal '#RRGGBB' is checked against the palette."""
    if ref.startswith("#"):
        return ref.upper()
    node = PALETTE
    for k in ref.split("."):
        node = node[k]
    return node.upper()


def lin(hexs):
    h = hexs.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


def all_palette_hexes():
    found = set()
    def walk(n):
        if isinstance(n, dict):
            for k, v in n.items():
                if not str(k).startswith("_"):
                    walk(v)
        elif isinstance(n, list):
            for v in n:
                walk(v)
        elif isinstance(n, str) and n.startswith("#") and len(n) == 7:
            found.add(n.upper())
    walk(PALETTE)
    return found

PAL_HEXES = all_palette_hexes()

# ---------------------------------------------------------------- scene helpers

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_materials(colors):
    """colors: dict slot_key -> palette ref. Returns list of 5 materials in slot order."""
    mats = []
    for i, key in enumerate(SLOT_KEYS):
        spec = PALETTE["slots"][key]
        hexs = pal(colors.get(key, spec["hex"]))
        assert hexs in PAL_HEXES, f"{hexs} not in palette.json"
        m = bpy.data.materials.new(SLOT_NAMES[i])
        m["hb_hex"] = hexs
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        c = lin(hexs) + [1.0]
        bsdf.inputs["Base Color"].default_value = c
        bsdf.inputs["Roughness"].default_value = colors.get(key + "_rough", spec["roughness"])
        bsdf.inputs["Metallic"].default_value = colors.get(key + "_metal", spec["metallic"])
        if key == "glow":
            bsdf.inputs["Emission Color"].default_value = c
            bsdf.inputs["Emission Strength"].default_value = spec["emissiveStrength"]
        if key == "glass":
            bsdf.inputs["Alpha"].default_value = spec["alpha"]
            try:
                m.surface_render_method = "BLENDED"
            except Exception:
                pass
        m.diffuse_color = c
        mats.append(m)
    return mats


def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def import_file(rel):
    path = os.path.join(VENDOR, rel)
    before = set(bpy.context.scene.objects)
    ext = os.path.splitext(path)[1].lower()
    if ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path, merge_vertices=True)
    else:
        raise ValueError(path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    # bake world transforms (glTF imports can parent under empties)
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    SOURCES.add(rel)
    return meshes


def face_source_colors(ob):
    """Per-face source colour: material base colour, or atlas texel at the face's UV centroid."""
    me = ob.data
    cache = {}
    def mat_info(mi):
        if mi in cache:
            return cache[mi]
        m = me.materials[mi] if mi < len(me.materials) else None
        info = (m.name if m else "", None, None)
        if m and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == "BSDF_PRINCIPLED":
                    inp = n.inputs["Base Color"]
                    img = None
                    if inp.links:
                        src = inp.links[0].from_node
                        if src.type == "TEX_IMAGE" and src.image:
                            im = src.image
                            w, h = im.size
                            px = [0.0] * (w * h * 4)
                            im.pixels.foreach_get(px)
                            img = (w, h, px)
                    info = (m.name, tuple(inp.default_value[:3]), img)
        cache[mi] = info
        return info
    uv = me.uv_layers.active.data if me.uv_layers.active else None
    res = []
    for poly in me.polygons:
        name, col, img = mat_info(poly.material_index)
        if img and uv:
            w, h, px = img
            u = sum(uv[li].uv[0] for li in poly.loop_indices) / poly.loop_total
            v = sum(uv[li].uv[1] for li in poly.loop_indices) / poly.loop_total
            x = int((u % 1.0) * (w - 1)); y = int((v % 1.0) * (h - 1))
            k = (y * w + x) * 4
            col = (px[k], px[k + 1], px[k + 2])  # image pixels are already linear floats for sRGB images? see note
        res.append((name, col or (0.8, 0.8, 0.8)))
    return res


def luma(c):
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def sat(c):
    mx, mn = max(c), min(c)
    return 0.0 if mx <= 1e-6 else (mx - mn) / mx


def assign_slots(ob, mats, rule):
    """rule(face_index, source_name, source_color_linear, poly) -> slot index."""
    srcs = face_source_colors(ob)
    me = ob.data
    slots = [rule(i, n, c, me.polygons[i]) for i, (n, c) in enumerate(srcs)]
    me.materials.clear()
    for m in mats:
        me.materials.append(m)
    for poly, s in zip(me.polygons, slots):
        poly.material_index = s
    return ob


def by_name(mapping, default=P):
    def rule(i, name, col, poly):
        base = name.split(".")[0]
        return mapping.get(base, default)
    return rule


def by_luma(split=None, dark_trim=0.0, glow_if=None):
    """Two-tone split of an atlas-coloured mesh by source luminance (bright -> P, dark -> S)."""
    def factory(ob):
        srcs = face_source_colors(ob)
        ls = sorted(luma(c) for _, c in srcs)
        thr = split if split is not None else ls[len(ls) // 2]
        def rule(i, name, col, poly):
            if glow_if and glow_if(col):
                return G
            l = luma(col)
            if l < dark_trim:
                return T
            return P if l >= thr else S
        return rule
    return factory


def xform(obs, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    if not isinstance(scale, (tuple, list)):
        scale = (scale, scale, scale)
    M = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4() @ Matrix.Diagonal(Vector(scale + (1,)))
    for o in obs:
        o.data.transform(M)
    return obs


def join(obs, name):
    obs = [o for o in obs if o is not None]
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    return ob


def bbox(obs):
    mn = Vector((1e9, 1e9, 1e9)); mx = Vector((-1e9, -1e9, -1e9))
    for o in obs:
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
    return mn, mx


def fit(obs, size, axis="max"):
    mn, mx = bbox(obs)
    d = mx - mn
    ref = {"max": max(d), "x": d.x, "y": d.y, "z": d.z}[axis]
    k = size / ref
    c = (mn + mx) / 2
    for o in obs:
        o.data.transform(Matrix.Diagonal(Vector((k, k, k, 1))) @ Matrix.Translation(-Vector((c.x, c.y, mn.z))))
    return obs


def merge_clean(ob, dist=1e-4):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


def bevel(ob, frac=0.035, segments=2, angle=30):
    mn, mx = bbox([ob])
    d = mx - mn
    width = max(0.02, frac * min(v for v in d if v > 1e-3))
    mod = ob.modifiers.new("bev", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = False
    mod.use_clamp_overlap = True
    mod.miter_outer = "MITER_ARC"
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def tear(ob, co, no, rng, cuts=3, jag=0.6):
    """Cut the mesh with a plane, cap the opening and make the cap a jagged Trim edge (bible 4.4).
    Only the boundary created by the cut is touched; other open edges of the source are left alone."""
    merge_clean(ob, 1e-3)
    bm = bmesh.new(); bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    pc, n = Vector(co), Vector(no).normalized()
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-4, plane_co=pc, plane_no=n, clear_outer=True)
    on_plane = lambda v: abs((v.co - pc).dot(n)) < 1e-3
    cut_edges = [e for e in bm.edges if e.is_boundary and on_plane(e.verts[0]) and on_plane(e.verts[1])]
    if cut_edges:
        bmesh.ops.subdivide_edges(bm, edges=cut_edges, cuts=cuts, use_grid_fill=False)
        boundary = [e for e in bm.edges if e.is_boundary and on_plane(e.verts[0]) and on_plane(e.verts[1])]
        filled = bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
        newf = filled["faces"]
        tri = bmesh.ops.triangulate(bm, faces=newf)
        caps = set(tri["faces"]) | set(f for f in newf if f.is_valid)
        verts = {v for f in caps for v in f.verts}
        for v in sorted(verts, key=lambda v: tuple(round(c, 4) for c in v.co)):
            v.co += n * rng.uniform(-jag, jag * 0.4) + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))) * jag * 0.25
        for f in caps:
            f.material_index = T
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


def cut_below(ob, z=0.0):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-4, plane_co=Vector((0, 0, z)), plane_no=Vector((0, 0, -1)), clear_outer=True)
    bm.to_mesh(ob.data); bm.free()

# ---------------------------------------------------------------- procedural geometry

def bm_box(bm, size, loc=(0, 0, 0), rot=(0, 0, 0), slot=P):
    r = bmesh.ops.create_cube(bm, size=1.0)
    vs = r["verts"]
    M = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4() @ Matrix.Diagonal(Vector(tuple(size) + (1,)))
    bmesh.ops.transform(bm, matrix=M, verts=vs)
    faces = {f for v in vs for f in v.link_faces}
    for f in faces:
        f.material_index = slot
    return vs, faces


def box_obj(name, mats, size, loc=(0, 0, 0), rot=(0, 0, 0), slot=P, bev=0.0):
    bm = bmesh.new()
    bm_box(bm, size, loc, rot, slot)
    ob = new_obj(name, bm, mats)
    if bev:
        bevel(ob, frac=bev, segments=2)
    return ob


def ring_obj(name, mats, radius, width, height, segs, a0=0.0, a1=360.0, slots=(S, P, T, P), z=0.0, closed=None):
    """Rectangular-profile ring/arc around Z. slots = (outer, top, inner, bottom)."""
    bm = bmesh.new()
    full = abs(a1 - a0) >= 359.999
    n = segs if full else segs + 1
    prof = [(radius + width / 2, z + height / 2), (radius - width / 2, z + height / 2),
            (radius - width / 2, z - height / 2), (radius + width / 2, z - height / 2)]
    rings = []
    for i in range(n):
        a = math.radians(a0 + (a1 - a0) * i / segs)
        ca, sa = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((r * ca, r * sa, h)) for r, h in prof])
    cnt = len(rings) if full else len(rings) - 1
    # face k between profile point k and k+1: 0 top(outer->inner)... map to slots
    face_slot = [slots[1], slots[2], slots[3], slots[0]]  # top, inner, bottom, outer
    for i in range(cnt):
        A = rings[i]; B = rings[(i + 1) % len(rings)]
        for k in range(4):
            f = bm.faces.new((A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]))
            f.material_index = face_slot[k]
    if not full:
        for R, rev in ((rings[0], True), (rings[-1], False)):
            f = bm.faces.new(R[::-1] if rev else R)
            f.material_index = T
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, bm, mats)


def shard_obj(name, mats, rng, height, radius, sides=6, tip=0.15, lean=(0, 0), loc=(0, 0, 0), slot_a=P, slot_b=S, inner_slot=None, split_axis=None):
    """Faceted crystal shard: irregular prism with a tapered tip. Alternating facet slots."""
    bm = bmesh.new()
    base, mid, top = [], [], []
    hm = height * rng.uniform(0.55, 0.7)
    for i in range(sides):
        a = 2 * math.pi * i / sides + rng.uniform(-0.15, 0.15)
        r = radius * rng.uniform(0.8, 1.15)
        base.append(bm.verts.new((r * math.cos(a), r * math.sin(a), -radius * 0.3)))
        mid.append(bm.verts.new((r * 0.92 * math.cos(a), r * 0.92 * math.sin(a), hm)))
    apex = bm.verts.new((rng.uniform(-1, 1) * radius * tip, rng.uniform(-1, 1) * radius * tip, height))
    for i in range(sides):
        j = (i + 1) % sides
        f = bm.faces.new((base[i], base[j], mid[j], mid[i])); f.material_index = slot_a if i % 2 == 0 else slot_b
        f = bm.faces.new((mid[i], mid[j], apex)); f.material_index = slot_b if i % 2 == 0 else slot_a
    f = bm.faces.new(base[::-1]); f.material_index = T
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    M = Matrix.Translation(Vector(loc)) @ Euler((math.radians(lean[0]), math.radians(lean[1]), 0)).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    return new_obj(name, bm, mats)


def sweep_obj(name, mats, path, w, d, slots=(P, S, T, S), twist=None):
    """Sweep a w x d rectangle along a polyline in the XZ plane (Y is depth). slots=(outer, front, inner, back)."""
    bm = bmesh.new()
    rings = []
    for i, p in enumerate(path):
        a = Vector(path[max(i - 1, 0)]); b = Vector(path[min(i + 1, len(path) - 1)])
        t = (b - a).normalized()
        nrm = Vector((-t.z, 0, t.x))  # perpendicular in XZ plane
        y = Vector((0, 1, 0))
        P0 = Vector(p)
        rings.append([bm.verts.new(P0 + nrm * sx * w / 2 + y * sy * d / 2) for sx, sy in ((1, -1), (1, 1), (-1, 1), (-1, -1))])
    face_slot = [slots[0], slots[1], slots[2], slots[3]]
    for i in range(len(rings) - 1):
        A, B = rings[i], rings[i + 1]
        for k in range(4):
            f = bm.faces.new((A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]))
            f.material_index = face_slot[k]
    for R, rev in ((rings[0], True), (rings[-1], False)):
        f = bm.faces.new(R[::-1] if rev else R); f.material_index = T
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, bm, mats)

# ---------------------------------------------------------------- finishing

def bake_vertex_shade(ob):
    """Bible 3.2: convex edges 1.00, flat 0.90, crevices and undersides 0.72 (linear, grey)."""
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    vval = {}
    for v in bm.verts:
        val = 0.90
        for e in v.link_edges:
            if len(e.link_faces) == 2:
                ang = e.calc_face_angle_signed(0.0)
                if ang > math.radians(25):
                    val = max(val, 1.0)
                elif ang < math.radians(-20):
                    val = min(val, 0.72)
        vval[v.index] = val
    vals = []
    for f in bm.faces:
        down = f.normal.z < -0.35
        for l in f.loops:
            vals.append(0.72 if down else vval[l.vert.index])
    bm.free()
    attr = me.color_attributes.get("Col") or me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    flat = []
    for x in vals:
        flat += [x, x, x, 1.0]
    attr.data.foreach_set("color", flat)
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find("Col")


def vertex_multiply(ob, fn):
    """Multiply the baked grey by fn(slot_prefix, vertex_co) -> 0.72..1.0. Used for soft planet bands:
    the value stays grey and inside the bible 3.2 range, so the slot colour can still be swapped."""
    me = ob.data
    attr = me.color_attributes["Col"]
    slot = SLOT_PREFIX[SLOT_NAMES.index(me.materials[0].name)]
    for poly in me.polygons:
        for li in poly.loop_indices:
            k = fn(slot, me.vertices[me.loops[li].vertex_index].co)
            c = attr.data[li].color
            v = max(0.72, min(1.0, c[0] * k / 0.90))
            attr.data[li].color = (v, v, v, 1.0)


def shade(ob, smooth_bevels=True):
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    if smooth_bevels:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30))
    else:
        bpy.ops.object.shade_flat()


def finish(name, obs, mats, smooth=True, decimate_to=None, vmul=None):
    """Join, clean, normalise origin (lowest Z=0, centred X/Y), split by slot, bake, export."""
    ob = join(obs, name)
    merge_clean(ob)
    # remove unused UVs: environment set pieces carry no image textures (bible 3.2)
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])
    mn, mx = bbox([ob])
    c = (mn + mx) / 2
    ob.data.transform(Matrix.Translation(-Vector((c.x, c.y, mn.z))))
    # split by material
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")
    parts = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    result = []
    for o in parts:
        if len(o.data.polygons) == 0:
            bpy.data.objects.remove(o, do_unlink=True); continue
        used = sorted({p.material_index for p in o.data.polygons})
        assert len(used) == 1
        si = used[0]
        m = o.data.materials[si]
        o.data.materials.clear(); o.data.materials.append(m)
        for p in o.data.polygons:
            p.material_index = 0
        slotname = SLOT_PREFIX[SLOT_NAMES.index(m.name)]
        o.name = f"{slotname}_{name.replace('env_', '')}"
        o.data.name = o.name + "_mesh"
        if decimate_to and len(o.data.polygons) > decimate_to:
            mod = o.modifiers.new("dec", "DECIMATE"); mod.ratio = decimate_to / len(o.data.polygons)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=mod.name)
        shade(o, smooth)
        bake_vertex_shade(o)
        if vmul:
            vertex_multiply(o, vmul)
        result.append(o)
    # drop orphan materials
    path = os.path.join(OUT, name + ".glb")
    bpy.ops.object.select_all(action="DESELECT")
    for o in result:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_yup=True,
                              export_apply=True, export_vertex_color="NAME", export_vertex_color_name="Col",
                              export_all_vertex_colors=False, export_texcoords=False, export_normals=True,
                              export_materials="EXPORT", export_image_format="NONE", export_extras=False,
                              export_cameras=False, export_lights=False, export_animations=False, export_skins=False)
    stats = {"objects": [], "tris": 0}
    for o in result:
        o.data.calc_loop_triangles()
        t = len(o.data.loop_triangles)
        stats["objects"].append({"name": o.name, "material": o.data.materials[0].name, "hex": o.data.materials[0]["hb_hex"], "tris": t})
        stats["tris"] += t
    mn, mx = bbox(result)
    stats["size_studs_xyz_blender"] = [round(v, 2) for v in (mx - mn)]
    stats["kb"] = round(os.path.getsize(path) / 1024, 1)
    return stats

# ---------------------------------------------------------------- recipes

SOURCES = set()
RECIPES = {}

def recipe(zone, kind, sources_note):
    def deco(fn):
        RECIPES[fn.__name__] = dict(fn=fn, zone=zone, kind=kind, note=sources_note)
        return fn
    return deco


def speckle(rng, frac):
    def rule(i, name, col, poly):
        return S if rng.random() < frac else P
    return rule


@recipe("dockRing", "asteroid", "Kenney meteorFull; facets split into two tones")
def env_asteroid_dock(name, rng):
    mats = make_materials({"primary": "hull.mid", "secondary": "hull.dark", "primary_metal": 0.05, "secondary_metal": 0.05,
                           "primary_rough": 0.65, "secondary_rough": 0.7})
    a = import_file(f"{KEN}/meteorFull.obj")[0]
    assign_slots(a, mats, speckle(rng, 0.3))
    fit([a], 16)
    xform([a], rot=(12, -8, 25))
    return finish(name, [a], mats, smooth=False)


@recipe("iceBelt", "asteroid", "Kenney meteorFullRound stretched, plus procedural ice crystals")
def env_asteroid_ice(name, rng):
    mats = make_materials({"primary": "zones.iceBelt.ambient", "secondary": "zones.iceBelt.accent", "trim": "zones.iceBelt.fog",
                           "primary_metal": 0.0, "secondary_metal": 0.0, "secondary_rough": 0.45})
    a = import_file(f"{KEN}/meteorFullRound.obj")[0]
    assign_slots(a, mats, speckle(rng, 0.12))
    fit([a], 14)
    xform([a], scale=(1.0, 0.8, 0.75))
    parts = [a]
    for i in range(5):
        ang = rng.uniform(0, 360)
        h = rng.uniform(5, 11)
        sh = shard_obj(f"sh{i}", mats, rng, h, h * 0.22, sides=5, lean=(rng.uniform(-35, 35), rng.uniform(-35, 35)),
                       loc=(math.cos(math.radians(ang)) * 3.5, math.sin(math.radians(ang)) * 2.5, 6.0), slot_a=S, slot_b=S)
        parts.append(sh)
    return finish(name, parts, mats, smooth=False)


@recipe("rustMoon", "asteroid", "Quaternius Rock Large (atlas colours bucketed by luminance)")
def env_asteroid_rust(name, rng):
    mats = make_materials({"primary": "zones.rustMoon.skyHorizon", "secondary": "zones.rustMoon.accent",
                           "primary_metal": 0.05, "secondary_metal": 0.05, "primary_rough": 0.65})
    a = import_file(f"{QUA}/Rock Large.glb")[0]
    assign_slots(a, mats, speckle(rng, 0.2))
    fit([a], 15)
    xform([a], rot=(0, 0, 30))
    return finish(name, [a], mats, smooth=False)


@recipe("dockRing", "asteroid", "Kenney rocksTallOre; ore becomes Scrap-green glow crystals")
def env_asteroid_ore(name, rng):
    mats = make_materials({"primary": "hull.dark", "secondary": "hull.shadow", "glow": "ui.scrap",
                           "primary_metal": 0.1, "secondary_metal": 0.1})
    a = import_file(f"{KEN}/rocksTallOre.obj")[0]
    base = by_name({"rock": P, "_defaultMat": S, "alienPlant": G})
    def rule(i, n, c, poly):
        s = base(i, n, c, poly)
        if s == P and rng.random() < 0.25:
            return S
        return s
    assign_slots(a, mats, rule)
    fit([a], 12)
    return finish(name, [a], mats, smooth=False)


@recipe("rustMoon", "ground", "Kenney craterLarge + crater + rocksSmall kitbash")
def env_crater_rust(name, rng):
    mats = make_materials({"primary": "zones.rustMoon.skyHorizon", "secondary": "zones.rustMoon.accent",
                           "trim": "zones.rustMoon.fog", "primary_metal": 0.0, "secondary_metal": 0.0, "trim_rough": 0.7, "trim_metal": 0.0})
    a = import_file(f"{KEN}/craterLarge.obj")[0]
    assign_slots(a, mats, speckle(rng, 0.15))
    fit([a], 40)
    parts = [a]
    for i, (x, y, s) in enumerate(((22, 6, 14), (-17, -16, 10), (6, 21, 8))):
        c = import_file(f"{KEN}/crater.obj")[0]
        assign_slots(c, mats, speckle(rng, 0.15))
        fit([c], s); xform([c], loc=(x, y, 0), rot=(0, 0, rng.uniform(0, 360)))
        parts.append(c)
    for i, (x, y) in enumerate(((-21, 10), (14, -19))):
        r = import_file(f"{KEN}/rocksSmall.obj")[0]
        assign_slots(r, mats, speckle(rng, 0.4))
        fit([r], 6); xform([r], loc=(x, y, 0), rot=(0, 0, rng.uniform(0, 360)))
        parts.append(r)
    return finish(name, parts, mats, smooth=False)


def planet(name, rng, src, colors, diameter, ring=None, tilt=(0, 0, 0), soft_bands=None):
    mats = make_materials(colors)
    a = import_file(src)[0]
    if soft_bands:
        assign_slots(a, mats, lambda i, n, c, poly: P)   # one paint; the bands are baked grey, not a second colour
    else:
        assign_slots(a, mats, by_luma()(a))
    fit([a], diameter)
    xform([a], loc=(0, 0, -diameter / 2))  # centre at origin for ring placement
    parts = [a]
    if ring:
        r_in, r_out, segs = ring
        bands = [(r_in, r_in + (r_out - r_in) * 0.55), (r_in + (r_out - r_in) * 0.62, r_out)]
        for k, (ri, ro) in enumerate(bands):
            parts.append(ring_obj(f"ring{k}", mats, (ri + ro) / 2, ro - ri, diameter * 0.012, segs, slots=(T, T, T, T)))
        xform(parts[1:], rot=tilt)
    vmul = None
    if soft_bands:
        zc = diameter / 2          # finish() puts the lowest point at Z=0, so the centre is at Z=radius
        def vmul(slot, co):
            if slot != "primary":
                return 0.90
            lat = max(-1.0, min(1.0, (co.z - zc) / zc))
            k = 0.90
            for centre, width, depth in soft_bands:   # smooth cosine dips, no hard edge
                d = abs(lat - centre) / width
                if d < 1.0:
                    k -= depth * 0.5 * (1 + math.cos(math.pi * d))
            return k
    return finish(name, parts, mats, smooth=True, vmul=vmul)


@recipe("dockRing", "planet", "Quaternius Planet mesh, one paint colour with three soft baked-grey bands + procedural two-band ring")
def env_planet_ringed(name, rng):
    return planet(name, rng, f"{QUA}/Planet-IVnmauIgWX.glb",
                  {"primary": "space.planetLit", "secondary": "space.horizon", "trim": "space.planetRing",
                   "primary_metal": 0.0, "secondary_metal": 0.0, "trim_metal": 0.7, "trim_rough": 0.35},
                  200, ring=(130, 205, 128), tilt=(14, -18, 0),
                  soft_bands=((0.42, 0.26, 0.13), (-0.08, 0.2, 0.09), (-0.5, 0.3, 0.15)))


@recipe("rustMoon", "planet", "Quaternius Planet (cratered), rust palette")
def env_planet_rustmoon(name, rng):
    return planet(name, rng, f"{QUA}/Planet-pHZz4EMvVM.glb",
                  {"primary": "zones.rustMoon.key", "secondary": "zones.rustMoon.accent",
                   "primary_metal": 0.0, "secondary_metal": 0.0}, 260)


@recipe("iceBelt", "planet", "Quaternius Planet, ice palette, thin ring")
def env_planet_ice(name, rng):
    return planet(name, rng, f"{QUA}/Planet-5zzi8WUMXj.glb",
                  {"primary": "zones.iceBelt.key", "secondary": "zones.iceBelt.skyHorizon", "trim": "zones.iceBelt.accent",
                   "primary_metal": 0.0, "secondary_metal": 0.0, "trim_metal": 0.7, "trim_rough": 0.3},
                  140, ring=(95, 125, 96), tilt=(-8, 22, 0))


def kenney_station_rule(glow_windows=False):
    """Bible 7.2 on Kenney's named colours: largest paint bucket -> Primary, orange 'metal' -> Secondary
    (bone paint), the remaining grey bucket -> Trim if it is 'pipe', else Secondary."""
    def factory(ob):
        me = ob.data
        area = {}
        for poly in me.polygons:
            n = me.materials[poly.material_index].name.split(".")[0]
            area[n] = area.get(n, 0) + poly.area
        paints = sorted((k for k in area if k in ("_defaultMat", "metal", "pipe")), key=lambda k: -area[k])
        mapping = {"glass": G if glow_windows else GL, "light": G, "portal": G, "rock": S}
        for i, k in enumerate(paints):
            mapping[k] = P if i == 0 else (S if k in ("metal", "_defaultMat") else T)
        return by_name(mapping)
    return factory


@recipe("dockRing", "landmark", "Procedural ring hull + Kenney stationLarge habitat pods and pipe struts")
def env_ring_station(name, rng):
    mats = make_materials({"primary": "hull.light", "secondary": "hull.paint", "trim": "hull.dark", "glow": "hull.deckGlow"})
    R = 150.0
    W, H = 26.0, 14.0
    parts = [ring_obj("hull", mats, R, W, H, 96, slots=(S, P, T, T))]
    # inner deck-glow lines (thin, per bible 2.3)
    for dz in (-3.5, 3.5):
        parts.append(ring_obj(f"glowline{dz}", mats, R - W / 2 - 0.15, 0.3, 0.8, 96, z=dz, slots=(G, G, G, G)))
    # top and bottom bone-paint fins
    for dz in (-H / 2 - 1.0, H / 2 + 1.0):
        parts.append(ring_obj(f"fin{dz}", mats, R + 4, 12, 2.0, 96, z=dz, slots=(S, S, T, S)))
    # outer spine with trim ribs every 11.25 deg
    parts.append(ring_obj("spine", mats, R + W / 2 + 2.0, 4, 6, 96, slots=(P, P, T, T)))
    for i in range(32):
        a = 360 * i / 32
        ca, sa = math.cos(math.radians(a)), math.sin(math.radians(a))
        parts.append(box_obj(f"rib{i}", mats, (W + 3, 2.2, H + 5), loc=(ca * R, sa * R, 0), rot=(0, 0, a), slot=T))
    # habitat pods
    for i in range(8):
        a = 360 * i / 8 + 11
        pod = import_file(f"{KEN}/stationLarge.obj")[0]
        assign_slots(pod, mats, kenney_station_rule()(pod))
        fit([pod], 30)
        xform([pod], loc=(0, 0, 0), rot=(0, 90, 0))
        xform([pod], loc=(R + W / 2 + 4 + 15, 0, 0))
        xform([pod], rot=(0, 0, a))
        parts.append(pod)
    return finish(name, parts, mats, smooth=True)


@recipe("iceBelt", "landmark", "Procedural split ice shard + Kenney spaceCraft3 frozen inside a dark see-through ice block: the wreck hull is Trim (#343A4E) with its cockpit ports as hazard-amber Glow, the block is the Glass slot (#0E0824)")
def env_ice_shard(name, rng):
    mats = make_materials({"primary": "zones.iceBelt.rim", "secondary": "zones.iceBelt.accent", "trim": "hull.dark",
                           "glow": "hull.hazard", "glass": "slots.glass.hex",
                           "primary_metal": 0.0, "secondary_metal": 0.0, "primary_rough": 0.35, "secondary_rough": 0.3})
    parts = []
    parts.append(shard_obj("left", mats, rng, 62, 9, sides=6, lean=(0, -9), loc=(-12, 0, 0)))
    parts.append(shard_obj("right", mats, rng, 50, 8, sides=6, lean=(4, 11), loc=(12, 1, 0)))
    for i in range(7):
        ang = rng.uniform(0, 2 * math.pi); d = rng.uniform(16, 24); h = rng.uniform(10, 24)
        parts.append(shard_obj(f"s{i}", mats, rng, h, h * 0.2, sides=5,
                               lean=(rng.uniform(-25, 25), rng.uniform(-25, 25)), loc=(math.cos(ang) * d, math.sin(ang) * d * 0.7, 0)))
    # the bible's "frozen wreck inside". The wreck is bigger, dark Trim metal with its cockpit as a
    # hazard-amber Glow port so it reads through the ice, half inside a dark see-through block (Glass slot, bible 3.3).
    wreck = import_file(f"{KEN}/spaceCraft3.obj")[0]
    assign_slots(wreck, mats, by_name({"_defaultMat": T, "metal": T, "pipe": T, "glass": G}, T))
    fit([wreck], 30)
    # nose stuck out of the ice towards the viewer, tail buried in the block
    # art-director pass: rolled 40 degrees. Level, its two lit cockpit ports read as a pair of eyes (a face).
    xform([wreck], rot=(-38, 40, 150), loc=(0, 7, 14))
    parts.append(wreck)
    parts.append(shard_obj("block", mats, rng, 28, 8, sides=6, tip=0.1, lean=(0, 3), loc=(0, -1, 0), slot_a=GL, slot_b=GL))
    return finish(name, parts, mats, smooth=False)


@recipe("rustMoon", "landmark", "KayKit spacetruck_large + drill_structure, half-buried, with Kenney rocks rubble")
def env_rust_crawler(name, rng):
    mats = make_materials({"primary": "hull.mid", "secondary": "zones.rustMoon.accent", "trim": "hull.dark",
                           "glow": "zones.rustMoon.rim", "glass": "slots.glass.hex",
                           "secondary_metal": 0.0, "secondary_rough": 0.7})
    def truck_rule(i, n, c, poly):
        l = luma(c); s = sat(c)
        if s > 0.35 and c[2] > c[0]:
            return GL                    # KayKit blues: windows and panels
        if s > 0.35:
            return S                     # oranges, reds, yellows -> rusted paint
        if l > 0.35:
            return P
        return T
    truck = join(import_file(f"{KAY}/spacetruck_large.gltf"), "truck")
    assign_slots(truck, mats, truck_rule)
    fit([truck], 46)
    # readable crawler parts (art-director round 1): two chunky treads with hubs along the long axis
    # and a raised cab with one glow window. Built in the truck's own frame, then tilted with it.
    mn, mx = bbox([truck])
    along_y = (mx.y - mn.y) >= (mx.x - mn.x)
    ln = (mx.y - mn.y) if along_y else (mx.x - mn.x)
    wd = (mx.x - mn.x) if along_y else (mx.y - mn.y)
    ht = mx.z - mn.z
    cx, cy = (mn.x + mx.x) / 2, (mn.y + mx.y) / 2
    def at(u, v, z):          # u across, v along
        return (cx + u, cy + v, z) if along_y else (cx + v, cy + u, z)
    def dims(u, v, z):
        return (u, v, z) if along_y else (v, u, z)
    extra = []
    th = ht * 0.34
    for sx in (-1, 1):
        extra.append(box_obj(f"tread{sx}", mats, dims(wd * 0.26, ln * 1.02, th), loc=at(sx * wd * 0.5, 0, mn.z + th * 0.35), slot=T, bev=0.12))
        extra.append(box_obj(f"skirt{sx}", mats, dims(wd * 0.3, ln * 0.9, th * 0.3), loc=at(sx * wd * 0.5, 0, mn.z + th * 0.95), slot=S, bev=0.1))
        for k in (-1.5, -0.5, 0.5, 1.5):
            extra.append(box_obj(f"hub{sx}{k}", mats, dims(wd * 0.06, th * 0.5, th * 0.5), loc=at(sx * wd * 0.64, k * ln * 0.24, mn.z + th * 0.35), slot=P, bev=0.2))
    extra.append(box_obj("cab", mats, dims(wd * 0.8, ln * 0.26, ht * 0.3), loc=at(0, -ln * 0.3, mx.z + ht * 0.02), slot=P, bev=0.12))
    extra.append(box_obj("cab_window", mats, dims(wd * 0.62, ln * 0.03, ht * 0.12), loc=at(0, -ln * 0.435, mx.z + ht * 0.06), slot=G))
    extra.append(box_obj("cab_stripe", mats, dims(wd * 0.84, ln * 0.28, ht * 0.05), loc=at(0, -ln * 0.3, mx.z - ht * 0.08), slot=S))
    truck = join([truck] + extra, "truck")
    xform([truck], rot=(-7, 0, 28), loc=(0, 0, -1.5))
    drill = join(import_file(f"{KAY}/drill_structure.gltf"), "drill")
    assign_slots(drill, mats, truck_rule)
    fit([drill], 26)
    xform([drill], rot=(0, 18, 0), loc=(20, 14, -6))
    for o in (truck, drill):
        cut_below(o, 0.0)
    parts = [truck, drill]
    for k in range(7):
        a = 2 * math.pi * k / 7 + rng.uniform(-0.3, 0.3)
        r = import_file(f"{KEN}/rocks.obj")[0]
        assign_slots(r, mats, by_name({"rock": S}, S))
        fit([r], rng.uniform(7, 12))
        xform([r], rot=(0, 0, rng.uniform(0, 360)), loc=(math.cos(a) * 20, math.sin(a) * 16, -0.6))
        cut_below(r, 0.0)
        parts.append(r)
    for x, y, z in ((-6, -8, 7), (4, -12, 5)):
        parts.append(box_obj(f"lamp{x}", mats, (1.4, 1.4, 1.4), loc=(x, y, z), slot=G, bev=0.15))
    return finish(name, parts, mats, smooth=True)


@recipe("neonNebula", "landmark", "Kenney metalStructure stack + procedural glow sign bars")
def env_sign_tower(name, rng):
    # hull metals only; the pink is kept to two glow strips (art-director round 1)
    mats = make_materials({"primary": "hull.mid", "secondary": "hull.light", "trim": "hull.dark",
                           "glow": "zones.neonNebula.rim", "glass": "slots.glass.hex"})
    parts = []
    for i in range(4):
        s = import_file(f"{KEN}/metalStructure.obj")[0]
        assign_slots(s, mats, by_name({"metal": P, "pipe": T, "_defaultMat": P}))
        fit([s], 10)
        xform([s], loc=(0, 0, i * 10), rot=(0, 0, 90 * (i % 2)))
        parts.append(s)
    # floating base disc and top cap
    parts.append(ring_obj("base", mats, 6, 12, 2.4, 24, z=-1.2, slots=(S, P, T, T)))
    parts.append(ring_obj("cap", mats, 4.5, 9, 1.6, 24, z=41.0, slots=(S, P, T, T)))
    # three tall sign bars of different heights on the front (-Y faces camera in renders; forward is +Y in Blender)
    for k, (x, h, z0) in enumerate(((-3.2, 26, 8), (0.0, 34, 4), (3.2, 20, 14))):
        parts.append(box_obj(f"frame{k}", mats, (2.8, 1.6, h + 1.2), loc=(x, 5.6, z0 + h / 2), slot=(S if k == 2 else T), bev=0.08))
        if k < 2:   # two glow strips only; the third board is a blank hull panel
            parts.append(box_obj(f"bar{k}", mats, (1.1, 0.5, h - 2), loc=(x, 6.4, z0 + h / 2), slot=G))
    # solid core so the stack reads as a mass, not a cage of thin bars
    parts.append(box_obj("core", mats, (6.4, 6.4, 40), loc=(0, 0, 20), slot=P, bev=0.05))
    for i in range(1, 4):
        parts.append(ring_obj(f"band{i}", mats, 4.6, 1.6, 1.4, 16, z=i * 10 - 0.7, slots=(S, S, T, T)))
    parts.append(ring_obj("halo", mats, 7.2, 0.5, 0.5, 32, z=39.5, slots=(T, T, T, T)))
    return finish(name, parts, mats, smooth=True)


@recipe("derelictFleet", "landmark", "Kenney spaceCraft6 scaled up, stretched 2x nose-to-tail and broken in half (torn Trim edges)")
def env_hull_wreck(name, rng):
    # mid and light hull metal only: no bone-white against near-black stripes (art-director round 1)
    mats = make_materials({"primary": "hull.mid", "secondary": "hull.light", "trim": "hull.dark",
                           "glow": "zones.derelictFleet.accent", "glass": "slots.glass.hex"})
    front = import_file(f"{KEN}/spaceCraft6.obj")[0]
    rule = by_name({"_defaultMat": P, "metal": S, "pipe": P, "glass": T})
    assign_slots(front, mats, rule)
    fit([front], 110)
    rear = import_file(f"{KEN}/spaceCraft6.obj")[0]
    assign_slots(rear, mats, rule)
    fit([rear], 110)
    xform([front, rear], scale=(0.8, 2.0, 1.0))   # stretch into a long dead hull (bible 4.5: repeating long hulls)
    mn, mx = bbox([front])
    # Kenney spaceCraft6 is 23.35 wide (wingspan, X) by 18.5 long (nose-to-tail, Y after OBJ import);
    # break it nose-from-tail across Y, checked with a top-down render.
    ax = Vector((0, 1, 0))
    cut = (mn + mx) / 2
    tear(front, cut + ax * 3, -ax, rng, cuts=4, jag=2.2)
    tear(rear, cut - ax * 3, ax, rng, cuts=4, jag=2.2)
    xform([front], loc=tuple(ax * 22 + Vector((0, 0, 8))))
    xform([front], rot=(0, 0, 9))
    xform([rear], rot=(7, 0, -5))
    beacon = box_obj("beacon", mats, (1.2, 1.2, 1.2), loc=tuple(cut - ax * 30 + Vector((0, 0, 14))), slot=G, bev=0.15)
    return finish(name, [front, rear, beacon], mats, smooth=True)


@recipe("voidEdge", "landmark", "Procedural cracked ring gate: 18 chunky segments, two missing, two adrift")
def env_ring_gate(name, rng):
    mats = make_materials({"primary": "hull.dark", "secondary": "hull.light", "trim": "hull.shadow",
                           "glow": "zones.voidEdge.key"})
    parts = []
    R, N = 40.0, 18
    missing = {3, 4}
    drift = {2: (8, 4, 18), 5: (11, -5, -24)}
    for i in range(N):
        if i in missing:
            continue
        a0 = 360 * i / N + 1.2; a1 = 360 * (i + 1) / N - 1.2
        seg = ring_obj(f"seg{i}", mats, R, 9, 7, 6, a0=a0, a1=a1, slots=(P, S, T, S))
        glow = ring_obj(f"g{i}", mats, R - 4.65, 0.5, 2.0, 6, a0=a0 + 1, a1=a1 - 1, slots=(G, G, G, G))
        cap = ring_obj(f"c{i}", mats, R + 5.0, 1.2, 8.0, 2, a0=a0 - 0.2, a1=a0 + 2.5, slots=(T, T, T, T))
        grp = [seg, glow, cap]
        if i in drift:
            dx, dz, rz = drift[i]
            mid = math.radians((a0 + a1) / 2)
            out = Vector((math.cos(mid), math.sin(mid), 0))
            cen = out * R
            axis = Vector((-math.sin(mid), math.cos(mid), 0))
            M = Matrix.Translation(cen + out * dx + Vector((0, 0, dz))) @ Matrix.Rotation(math.radians(rz), 4, axis) @ Matrix.Translation(-cen)
            for o in grp:
                o.data.transform(M)
            if i == 5:
                # the far piece lost its light
                glow.data.materials.clear()
                bpy.data.objects.remove(glow, do_unlink=True)
                grp = [seg, cap]
        parts += grp
    # stand the ring up: ring_obj builds around Z; rotate so the opening faces +Y (forward)
    xform(parts, rot=(90, 0, 0))
    # pylon feet
    for x in (-14, 14):
        parts.append(box_obj(f"foot{x}", mats, (6, 10, 8), loc=(x, 0, -R - 2), slot=P, bev=0.06))
        parts.append(box_obj(f"footcap{x}", mats, (7, 11, 1.2), loc=(x, 0, -R - 6.4), slot=T))
    return finish(name, parts, mats, smooth=True)


@recipe("derelictHull", "landmark", "Procedural Colossus ribcage module (rib arch + spine), repeatable every 16 studs")
def env_ribcage_module(name, rng):
    mats = make_materials({"primary": "hull.paint", "secondary": "hull.mid", "trim": "hull.dark",
                           "glow": "zones.derelictHull.rim", "primary_metal": 0.1})
    parts = []
    span, height, n = 36.0, 30.0, 18
    path = []
    for i in range(n + 1):
        t = -1 + 2 * i / n
        x = t * span / 2
        z = height * (1 - t * t) ** 0.8 if abs(t) < 1 else 0.0
        path.append((x, 0, z))
    rib = sweep_obj("rib", mats, path, 3.4, 4.2, slots=(P, S, T, S))
    parts.append(rib)
    # joint collars every few segments
    for i in (3, 6, 9, 12, 15):
        x, _, z = path[i]
        a = Vector(path[i + 1]) - Vector(path[i - 1])
        ang = math.degrees(math.atan2(a.z, a.x))
        parts.append(box_obj(f"col{i}", mats, (1.6, 5.2, 4.6), loc=(x, 0, z), rot=(0, -ang, 0), slot=T, bev=0.1))
        if i in (6, 12):
            parts.append(box_obj(f"ember{i}", mats, (0.8, 5.5, 0.8), loc=(x, 0, z - 2.0), rot=(0, -ang, 0), slot=G))
    # spine segment (walkway) along Y, 16 long
    parts.append(box_obj("spine", mats, (8, 16, 2.0), loc=(0, 0, -1.0), slot=S, bev=0.06))
    parts.append(box_obj("spinecore", mats, (3, 16, 1.4), loc=(0, 0, 0.6), slot=T))
    for x in (-span / 2, span / 2):
        parts.append(box_obj(f"foot{x}", mats, (5.5, 6, 3), loc=(x, 0, 0.5), slot=T, bev=0.08))
    return finish(name, parts, mats, smooth=True)


@recipe("dockRing", "station_chunk", "Kenney stationLarge, torn open (Trim jagged edge)")
def env_station_chunk_a(name, rng):
    mats = make_materials({"primary": "hull.light", "secondary": "hull.paint", "trim": "hull.dark",
                           "glow": "hull.hazard", "glass": "slots.glass.hex"})
    a = import_file(f"{KEN}/stationLarge.obj")[0]
    assign_slots(a, mats, kenney_station_rule()(a))
    fit([a], 26)
    tear(a, (0, 0, 9), (0.35, 0.2, 1), rng, cuts=4, jag=1.2)
    xform([a], rot=(16, -10, 30))
    return finish(name, [a], mats, smooth=True)


@recipe("dockRing", "station_chunk", "Kenney buildingCorridor + pipeStraight + satelliteDishLarge kitbash, torn")
def env_station_chunk_b(name, rng):
    mats = make_materials({"primary": "hull.mid", "secondary": "hull.paint", "trim": "hull.dark",
                           "glow": "hull.hazard", "glass": "slots.glass.hex"})
    c = import_file(f"{KEN}/buildingCorridor.obj")[0]
    assign_slots(c, mats, kenney_station_rule()(c))
    fit([c], 20)
    tear(c, (6, 0, 6), (1, 0.2, 0.25), rng, cuts=3, jag=0.5)
    p = import_file(f"{KEN}/pipeStraight.obj")[0]
    assign_slots(p, mats, kenney_station_rule()(p))
    fit([p], 20); xform([p], rot=(0, 90, 0), loc=(0, 0, 0)); xform([p], loc=(-6, -9, 14))
    d = import_file(f"{KEN}/satelliteDishLarge.obj")[0]
    assign_slots(d, mats, kenney_station_rule()(d))
    fit([d], 12); xform([d], loc=(4, 2, 19), rot=(0, 0, 40))
    obs = [c, p, d]
    lamp = box_obj("lamp", mats, (0.7, 3.5, 0.7), loc=(-9.9, 0, 10), slot=G)
    xform(obs + [lamp], rot=(-8, 6, -20))
    return finish(name, obs + [lamp], mats, smooth=True)

# ---------------------------------------------------------------- Ice Belt and Rust Moon set pieces added in slice 5

@recipe("iceBelt", "ground", "Kenney meteorHalf flattened into a walkable ice floe, plus procedural crystal clusters")
def env_ice_floe(name, rng):
    mats = make_materials({"primary": "zones.iceBelt.key", "secondary": "zones.iceBelt.accent", "trim": "zones.iceBelt.ambient",
                           "primary_metal": 0.0, "secondary_metal": 0.0, "primary_rough": 0.4, "secondary_rough": 0.3, "trim_metal": 0.0})
    a = import_file(f"{KEN}/meteorHalf.obj")[0]
    def top_light(i, n, c, poly):
        return P if poly.normal.z > 0.6 else T     # flat top is snow-ice, the sides are the dark ice body
    assign_slots(a, mats, top_light)
    fit([a], 34)
    xform([a], scale=(1.0, 0.75, 0.35))
    parts = [a]
    for i in range(4):
        ang = 2 * math.pi * i / 4 + rng.uniform(-0.4, 0.4)
        x, y = math.cos(ang) * 11, math.sin(ang) * 7
        for k in range(3):
            h = rng.uniform(3, 8)
            parts.append(shard_obj(f"c{i}{k}", mats, rng, h, h * 0.24, sides=5, lean=(rng.uniform(-25, 25), rng.uniform(-25, 25)),
                                   loc=(x + rng.uniform(-1.5, 1.5), y + rng.uniform(-1.5, 1.5), 3.5), slot_a=S, slot_b=P))
    return finish(name, parts, mats, smooth=False)


@recipe("rustMoon", "ground", "Quaternius Rock Large x2 stacked into a flat-topped mesa, KayKit structure_low ruin on top")
def env_rust_mesa(name, rng):
    mats = make_materials({"primary": "zones.rustMoon.skyHorizon", "secondary": "zones.rustMoon.accent", "trim": "hull.dark",
                           "glow": "zones.rustMoon.rim", "primary_metal": 0.05, "secondary_metal": 0.05, "primary_rough": 0.7})
    a = import_file(f"{QUA}/Rock Large.glb")[0]
    assign_slots(a, mats, speckle(rng, 0.18))
    fit([a], 36)
    xform([a], scale=(1.0, 0.8, 0.55), rot=(0, 0, 15))
    b = import_file(f"{QUA}/Rock Large-d2VWOdthtR.glb")[0]
    assign_slots(b, mats, speckle(rng, 0.3))
    fit([b], 20)
    xform([b], rot=(0, 0, 70), loc=(14, -6, -2))
    cut_below(b, 0.0)
    amn, amx = bbox([a])
    ruin = join(import_file(f"{KAY}/structure_low.gltf"), "ruin")
    def ruin_rule(i, n, c, poly):
        return S if sat(c) > 0.35 else (P if luma(c) > 0.35 else T)
    assign_slots(ruin, mats, ruin_rule)
    fit([ruin], 10)
    xform([ruin], rot=(4, -6, 25), loc=(-4, 2, amx.z - 1.2))
    lamp = box_obj("lamp", mats, (1.2, 1.2, 1.2), loc=(-4, 2, amx.z + 4.5), slot=G, bev=0.15)
    return finish(name, [a, b, ruin, lamp], mats, smooth=False)

# ---------------------------------------------------------------- manifest

PACKS = {
    "kenney-space-kit": dict(author="Kenney (www.kenney.nl)", source_url="https://kenney.nl/assets/space-kit",
                             licence="CC0-1.0", licence_url="https://creativecommons.org/publicdomain/zero/1.0/",
                             licence_file="vendor/kenney-space-kit/extracted/License.txt"),
    "quaternius-ultimate-space-kit": dict(author="Quaternius (quaternius.com)", source_url="https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX",
                                          licence="CC0-1.0", licence_url="https://quaternius.com/packs/ultimatespacekit.html",
                                          licence_file=None),
    "kaykit-space-base-bits": dict(author="Kay Lousberg (www.kaylousberg.com)", source_url="https://poly.pizza/bundle/Space-Bits-k0H16lrI3q",
                                   licence="CC0-1.0", licence_url="https://creativecommons.org/publicdomain/zero/1.0/",
                                   licence_file="vendor/kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/License.txt"),
}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    only = None
    if "--only" in argv:
        only = set(argv[argv.index("--only") + 1].split(","))
    os.makedirs(OUT, exist_ok=True)
    stats_path = os.path.join(OUT, "_build_stats.json")
    allstats = json.load(open(stats_path)) if os.path.exists(stats_path) else {}
    for name, r in RECIPES.items():
        if only and name not in only:
            continue
        reset()
        SOURCES.clear()
        rng = random.Random(name)
        st = r["fn"](name, rng)
        st.update(zone=r["zone"], kind=r["kind"], note=r["note"], sources=sorted(SOURCES))
        allstats[name] = st
        print(f"BUILT {name}: {st['tris']} tris, {st['kb']} KB, objects={[o['name'] for o in st['objects']]}")
    json.dump(allstats, open(stats_path, "w"), indent=1, sort_keys=True)


if __name__ == "__main__":
    main()
