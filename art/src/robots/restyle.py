"""Haulbeam robots: restyle open-source meshes into the bible's look and export GLBs.

Run (headless, from anywhere):
  art/tools/blender/blender --background --factory-startup \
    --python art/src/robots/restyle.py -- [asset_name ...]

With no names it builds every asset in ROSTER. Output: art/out/robots/<name>.glb
plus art/out/robots/build_log.json (tri counts, sizes, sources) that the
manifest step reads.

Deterministic: no randomness, fixed import order, fixed parameters. Vendor files
are read as data only (glTF/OBJ). No .blend or script from vendor/ is opened.

Build space: Blender units = studs, Z up, the bot FACES -Y while it is built.
At the end every bot is turned 180 degrees about Z so it faces +Y, and the glTF
exporter's +Y-up conversion makes that -Z in the file (bible 7.3).
"""
import bpy, bmesh, json, math, os, re, sys, hashlib
import numpy as np
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
VENDOR = os.path.join(ART, "vendor")
OUT = os.path.join(ART, "out", "robots")
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))

SLOTS = ["primary", "secondary", "trim", "glow", "glass"]
SLOT_MAT = {s: PAL["slots"][s]["name"] for s in SLOTS}
SLOT_FROM_MAT = {v: k for k, v in SLOT_MAT.items()}


# ----------------------------------------------------------------- colour utils
def hex_rgb(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def lin_hex(h):
    return [to_lin(c) for c in hex_rgb(h)] + [1.0]


def hsl(rgb):
    r, g, b = rgb
    mx, mn = max(rgb), min(rgb)
    l = (mx + mn) / 2
    if mx == mn:
        return 0.0, 0.0, l
    d = mx - mn
    s = d / (2 - mx - mn) if l > 0.5 else d / (mx + mn)
    if mx == r:
        h = (g - b) / d + (6 if g < b else 0)
    elif mx == g:
        h = (b - r) / d + 2
    else:
        h = (r - g) / d + 4
    return h * 60, s, l


def luminance(rgb):  # rgb in sRGB 0..1 -> relative luminance
    r, g, b = (to_lin(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


# ----------------------------------------------------------------- materials
def make_slot_materials(pair, glow_hex):
    """Five HB_* materials. pair = {'primary','secondary'} hex. Returns dict slot->mat."""
    spec = PAL["slots"]
    cols = {
        "primary": pair["primary"], "secondary": pair["secondary"],
        "trim": spec["trim"]["hex"], "glow": glow_hex, "glass": spec["glass"]["hex"],
    }
    rough = {"primary": 0.55, "secondary": 0.6, "trim": 0.4, "glow": 0.5, "glass": 0.08}
    metal = {"primary": 0.15, "secondary": 0.05, "trim": 0.85, "glow": 0.0, "glass": 0.0}
    mats = {}
    for s in SLOTS:
        name = SLOT_MAT[s]
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        b = m.node_tree.nodes.get("Principled BSDF")
        b.inputs["Base Color"].default_value = lin_hex(cols[s])
        b.inputs["Roughness"].default_value = rough[s]
        b.inputs["Metallic"].default_value = metal[s]
        if s == "glow":
            b.inputs["Emission Color"].default_value = lin_hex(cols[s])
            b.inputs["Emission Strength"].default_value = 1.0
        if s == "glass":
            b.inputs["Alpha"].default_value = spec["glass"].get("alpha", 0.55)
            try:
                m.surface_render_method = "BLENDED"
            except Exception:
                pass
        m.diffuse_color = lin_hex(cols[s])
        mats[s] = m
    return mats


# ----------------------------------------------------------------- scene utils
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def select_only(objs, active=None):
    bpy.context.view_layer.update()
    for o in list(bpy.context.scene.objects):
        if o is not None:
            o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def bbox(objs):
    pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    return mn, mx


def import_meshes(path, include=None, exclude=("Icosphere",)):
    """Import a glTF/OBJ, bake rest pose + parents into plain meshes. Returns list."""
    before = set(bpy.data.objects)
    ext = path.lower().rsplit(".", 1)[1]
    if ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == "obj":
        bpy.ops.wm.obj_import(filepath=path)
    else:
        raise ValueError("unsupported source " + path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.type == "ARMATURE":
            o.data.pose_position = "REST"
            o.animation_data_clear()
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in sorted(new, key=lambda x: x.name):
        if o.type != "MESH":
            continue
        if exclude and any(re.search(e, o.name) for e in exclude):
            continue
        if include and not any(re.search(i, o.name) for i in include):
            continue
        e = o.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(e, preserve_all_data_layers=True, depsgraph=dg)
        me.transform(o.matrix_world)
        out.append(link(bpy.data.objects.new("src_" + o.name, me)))
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    return out


def join(objs, name):
    objs = [o for o in objs if o is not None]
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    select_only(objs, objs[0])
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


# ----------------------------------------------------------------- face classification
_img_cache = {}


def image_array(img_or_path):
    key = img_or_path if isinstance(img_or_path, str) else img_or_path.filepath_raw + img_or_path.name
    if key in _img_cache:
        return _img_cache[key]
    img = bpy.data.images.load(img_or_path, check_existing=True) if isinstance(img_or_path, str) else img_or_path
    w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape(h, w, 4)
    # Blender stores pixels in scene-linear for sRGB images? No: .pixels holds the
    # file's values (sRGB-encoded for colour images). Treat as sRGB.
    _img_cache[key] = arr
    return arr


def material_image(mat, socket="Base Color"):
    if not mat or not mat.node_tree:
        return None
    b = mat.node_tree.nodes.get("Principled BSDF")
    if not b or not b.inputs[socket].is_linked:
        return None
    node = b.inputs[socket].links[0].from_node
    seen = 0
    while node and not hasattr(node, "image") and seen < 6:  # walk through mix/normal nodes
        ins = [i for i in node.inputs if i.is_linked]
        node = ins[0].links[0].from_node if ins else None
        seen += 1
    return node.image if node is not None and getattr(node, "image", None) else None


def face_colours(obj, override_tex=None):
    """Per-face (srgb colour, alpha, metallic, emissive 0..1, material name)."""
    me = obj.data
    uv = me.uv_layers.active
    out = []
    mats = [s.material for s in obj.material_slots]
    texcache = {}
    for p in me.polygons:
        mat = mats[p.material_index] if mats and p.material_index < len(mats) else None
        name = mat.name if mat else ""
        b = mat.node_tree.nodes.get("Principled BSDF") if mat and mat.node_tree else None
        col = [0.8, 0.8, 0.8]
        alpha, met, emis = 1.0, 0.0, 0.0
        if b:
            col = [c for c in b.inputs["Base Color"].default_value[:3]]
            # default_value is linear -> convert to sRGB for classification
            col = [(12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055) for c in col]
            alpha = b.inputs["Alpha"].default_value
            met = b.inputs["Metallic"].default_value
            if b.inputs["Emission Strength"].default_value > 0 and max(b.inputs["Emission Color"].default_value[:3]) > 0.05 \
                    and not b.inputs["Emission Color"].is_linked:
                emis = 1.0
        tex = override_tex
        if tex is None and mat is not None:
            if mat.name not in texcache:
                texcache[mat.name] = (material_image(mat), material_image(mat, "Emission Color"))
            tex_img, em_img = texcache[mat.name]
            tex = tex_img
        else:
            em_img = None
        if tex is not None and uv is not None:
            arr = image_array(tex)
            h, w = arr.shape[:2]
            loops = list(p.loop_indices)
            cu = sum(uv.data[i].uv[0] for i in loops) / len(loops)
            cv = sum(uv.data[i].uv[1] for i in loops) / len(loops)
            samples = [(cu, cv)] + [((uv.data[i].uv[0] * 0.35 + cu * 0.65), (uv.data[i].uv[1] * 0.35 + cv * 0.65)) for i in loops[:4]]
            acc = np.zeros(4)
            for (u, v) in samples:
                x = int((u % 1.0) * (w - 1)); y = int((v % 1.0) * (h - 1))
                acc += arr[y, x]
            acc /= len(samples)
            col = list(acc[:3])
            if em_img is not None:
                ea = image_array(em_img)
                eh, ew = ea.shape[:2]
                x = int((cu % 1.0) * (ew - 1)); y = int((cv % 1.0) * (eh - 1))
                emis = float(max(ea[y, x][:3]))
        out.append((col, alpha, met, emis, name))
    return out


def auto_classify(obj, spec):
    """Bible 7.2 remap. spec keys (all optional):
       matmap: [(regex, slot)] on source material name, checked first
       trim_lum: luminance below which a low-saturation face is Trim (default 0.12)
       grey_as: slot for light greys when the primary is chromatic (default 'secondary')
       region: [(fn(centroid, normal, colour)->bool, slot)] applied last
       tex: path to a texture to sample instead of the material's own
       smooth: neighbour-majority passes (for painted textures)
       primary_hint: 'chromatic' | 'light' to choose the primary bin
    Returns list of slot names, one per face."""
    me = obj.data
    fc = face_colours(obj, spec.get("tex"))
    areas = [p.area for p in me.polygons]
    trim_lum = spec.get("trim_lum", 0.12)
    slots = [None] * len(fc)
    bins = {}
    for i, (col, alpha, met, emis, name) in enumerate(fc):
        for rx, sl in spec.get("matmap", []):
            if re.search(rx, name, re.I):
                slots[i] = sl
                break
        if slots[i]:
            continue
        lname = name.lower()
        if emis > 0.3 or re.search(r"eye|light|glow|screen|lamp|emiss", lname):
            slots[i] = "glow"; continue
        if alpha < 0.9 or re.search(r"glass|window|lens", lname):
            slots[i] = "glass"; continue
        hh, ss, ll = hsl(col)
        lum = luminance(col)
        # bible 7.2: metallic, or dark AND unsaturated. A dark but saturated colour is paint, not trim.
        if met > 0.6 or (lum < trim_lum and ss < 0.25):
            slots[i] = "trim"; continue
        key = ("c", int(hh // 30)) if ss >= 0.25 else ("g", "light" if lum >= 0.35 else "mid")
        bins.setdefault(key, []).append(i)
    if bins:
        def area_of(k):
            return sum(areas[i] for i in bins[k])
        keys = sorted(bins, key=lambda k: (-area_of(k), str(k)))
        hint = spec.get("primary_hint")
        if hint == "chromatic":
            ck = [k for k in keys if k[0] == "c"]
            pk = ck[0] if ck else keys[0]
        elif hint == "light":
            pk = ("g", "light") if ("g", "light") in bins else keys[0]
        else:
            pk = keys[0]
        for k, idx in bins.items():
            if k == pk:
                s = "primary"
            elif k[0] == "c" and pk[0] == "c":
                dh = min(abs(k[1] - pk[1]) * 30, 360 - abs(k[1] - pk[1]) * 30)
                s = "primary" if dh <= 40 else "secondary"
            elif k[0] == "g":
                s = spec.get("grey_as", "secondary") if k[1] == "light" else spec.get("midgrey_as", "trim")
            else:
                s = spec.get("chroma_as", "secondary")
            for i in idx:
                slots[i] = s
    # neighbour smoothing for painted textures
    for _ in range(spec.get("smooth", 0)):
        bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
        new = list(slots)
        for f in bm.faces:
            nb = {}
            for e in f.edges:
                for g in e.link_faces:
                    if g.index != f.index:
                        nb[slots[g.index]] = nb.get(slots[g.index], 0) + g.calc_area()
            if nb:
                best = max(sorted(nb), key=lambda k: nb[k])
                if best != slots[f.index] and nb[best] > 2 * nb.get(slots[f.index], 0) and slots[f.index] != "glow":
                    new[f.index] = best
        bm.free()
        slots = new
    for fn, sl in spec.get("region", []):
        for i, p in enumerate(me.polygons):
            if fn(p.center, p.normal, fc[i][0]):
                slots[i] = sl
    return slots


def assign_slots(obj, slots, mats):
    """Replace the object's materials with the five HB slots, set face indices."""
    me = obj.data
    me.materials.clear()
    for s in SLOTS:
        me.materials.append(mats[s])
    idx = {s: i for i, s in enumerate(SLOTS)}
    for p, s in zip(me.polygons, slots):
        p.material_index = idx[s]


def delete_faces(obj, fn):
    """Delete faces whose centroid/normal satisfy fn(center, normal)."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    kill = [f for f in bm.faces if fn(f.calc_center_median(), f.normal)]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(obj.data); bm.free()


def decimate(obj, target_tris):
    t = tri_count(obj)
    if target_tris and t > target_tris:
        d = obj.modifiers.new("dis", "DECIMATE")  # 1) planar dissolve: free tris, no shape change
        d.decimate_type = "DISSOLVE"
        d.angle_limit = math.radians(4)
        d.delimit = {"MATERIAL", "SHARP"}
        select_only([obj]); bpy.ops.object.modifier_apply(modifier=d.name)
        tm = obj.modifiers.new("tri", "TRIANGULATE")
        bpy.ops.object.modifier_apply(modifier=tm.name)
        t = tri_count(obj)
    if target_tris and t > target_tris:
        m = obj.modifiers.new("dec", "DECIMATE")
        m.decimate_type = "COLLAPSE"
        m.ratio = max(0.02, target_tris / t)
        m.use_collapse_triangulate = True
        select_only([obj]); bpy.ops.object.modifier_apply(modifier=m.name)


def shade_source(obj):
    """Flat faces, edges above 30 degrees sharp; merge doubles; clean normals."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bm.to_mesh(obj.data); bm.free()
    select_only([obj])
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30))
    except Exception:
        bpy.ops.object.shade_smooth()


def bevel_src(width, segments=2):
    """post= hook for source(): chunky bevel on a low-poly sourced part (bible 4.1)."""
    def f(obj):
        bm = bmesh.new(); bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bm.to_mesh(obj.data); bm.free()
        select_only([obj])
        m = obj.modifiers.new("bev", "BEVEL")
        m.width = width
        m.segments = segments
        m.limit_method = "ANGLE"
        m.angle_limit = math.radians(40)
        m.harden_normals = True
        bpy.ops.object.modifier_apply(modifier=m.name)
    return f


# ----------------------------------------------------------------- source component
def place(objs, rot=(0, 0, 0), height=None, width=None, depth=None, at=(0, 0, 0)):
    """Rotate (degrees XYZ), scale uniformly to one target dimension, put the
    bbox bottom-centre at `at`."""
    R = Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
    for o in objs:
        o.data.transform(R)
    mn, mx = bbox(objs)
    size = mx - mn
    s = 1.0
    if height:
        s = height / size.z
    elif width:
        s = width / size.x
    elif depth:
        s = depth / size.y
    c = Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z))
    M = Matrix.Translation(Vector(at)) @ Matrix.Scale(s, 4) @ Matrix.Translation(-c)
    for o in objs:
        o.data.transform(M)
    return s


def keep_islands(obj, fn):
    """Drop whole loose parts (linked face islands) of a source mesh, in the
    source's own coordinates, before it is placed. fn(centre, size, tris) -> keep?
    Rigid kit meshes (the Quaternius mechs) are built from separate pieces, so cutting
    by island leaves clean edges where a plane cut would leave ragged ones."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.faces.ensure_lookup_table()
    seen, kill = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, comp = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop(); comp.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index); stack.append(h)
        pts = [v.co for g in comp for v in g.verts]
        mn = Vector([min(p[i] for p in pts) for i in range(3)])
        mx = Vector([max(p[i] for p in pts) for i in range(3)])
        if not fn((mn + mx) / 2, mx - mn, sum(len(g.verts) - 2 for g in comp)):
            kill += comp
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(obj.data); bm.free()


def source(rel, mats, name, classify=None, include=None, exclude=("Icosphere",), rot=(0, 0, 0),
           height=None, width=None, depth=None, at=(0, 0, 0), tris=None, cut=None, post=None, zscale=1.0, cut_z=None,
           keep=None, cut_above=None, xyscale=1.0):
    """Import one vendor file, place it, remap to slots, decimate. Returns one object.
    keep: island filter in source coordinates, see keep_islands().
    cut_above: cut flat at this height, keep the bottom and cap the hole.
    xyscale: pull a sprawling source in toward its vertical axis."""
    path = os.path.join(VENDOR, rel)
    objs = import_meshes(path, include, exclude)
    if not objs:
        raise RuntimeError("no meshes from " + rel)
    obj = join(objs, "src_" + name)
    if keep:
        keep_islands(obj, keep)
    place([obj], rot, height, width, depth, at)
    if zscale != 1.0:  # squash about the base (keeps `at` as the bottom)
        obj.data.transform(Matrix.Translation(Vector(at)) @ Matrix.Diagonal((1, 1, zscale, 1)) @ Matrix.Translation(-Vector(at)))
    if xyscale != 1.0:  # pull a sprawling source in toward its axis
        obj.data.transform(Matrix.Translation(Vector(at)) @ Matrix.Diagonal((xyscale, xyscale, 1, 1)) @ Matrix.Translation(-Vector(at)))
    if cut_above is not None:  # clean horizontal cut, keep the BOTTOM, cap the hole (masts, antennas)
        bm = bmesh.new(); bm.from_mesh(obj.data)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        res = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=(0, 0, cut_above), plane_no=(0, 0, 1), clear_outer=True)
        cut_edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.holes_fill(bm, edges=cut_edges, sides=0)
        bm.to_mesh(obj.data); bm.free()
    if cut:
        delete_faces(obj, cut)
    caps = set()
    if cut_z is not None:  # clean horizontal cut, keep the top, cap the hole
        bm = bmesh.new(); bm.from_mesh(obj.data)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        res = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=(0, 0, cut_z), plane_no=(0, 0, 1), clear_inner=True)
        cut_edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        before = set(bm.faces)
        bmesh.ops.holes_fill(bm, edges=cut_edges, sides=0)
        new = [f for f in bm.faces if f not in before]
        bmesh.ops.triangulate(bm, faces=new)
        bm.faces.ensure_lookup_table()
        caps = {f.index for f in bm.faces if f not in before}
        bm.to_mesh(obj.data); bm.free()
    slots = auto_classify(obj, classify or {})
    for i in caps:
        slots[i] = "trim"
    assign_slots(obj, slots, mats)
    if post:
        post(obj)
    decimate(obj, tris)
    shade_source(obj)
    obj["hb_source"] = rel
    obj["hb_part"] = name
    return obj


# ----------------------------------------------------------------- procedural parts
def _finish_part(obj, slot, mats, name, bevel=True, smooth=False, segs=None):
    obj.data.materials.clear()
    obj.data.materials.append(mats[slot])
    obj.name = name
    obj["hb_part"] = name
    obj["hb_slot"] = slot
    select_only([obj])
    if bevel:
        d = sorted(obj.dimensions)
        short = max(d[0], 1e-3)
        m = obj.modifiers.new("bev", "BEVEL")
        m.width = 0.04 * short
        m.segments = segs or (2 if short >= 0.4 else 1)  # LOD: small parts get a single chamfer (segs forces it)
        m.limit_method = "ANGLE"
        m.angle_limit = math.radians(50)
        m.harden_normals = True
        bpy.ops.object.shade_smooth()
        bpy.ops.object.modifier_apply(modifier=m.name)
    elif smooth:
        bpy.ops.object.shade_smooth()
    else:
        try:
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30))
        except Exception:
            pass
    return obj


def _xf(obj, loc, rot, scale):
    obj.data.transform(Matrix.Diagonal((*scale, 1.0)))
    obj.data.transform(Euler([math.radians(a) for a in rot]).to_matrix().to_4x4())
    obj.data.transform(Matrix.Translation(Vector(loc)))
    obj.location = (0, 0, 0)


def box(mats, slot, name, size, loc, rot=(0, 0, 0), bevel=True, segs=None):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.active_object
    _xf(o, loc, rot, size)
    return _finish_part(o, slot, mats, name, bevel, segs=segs)


def cyl(mats, slot, name, r, depth, loc, rot=(0, 0, 0), verts=12, scale=(1, 1, 1), bevel=True, r2=None, segs=None):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r, radius2=r2, depth=depth)
    o = bpy.context.active_object
    _xf(o, loc, rot, scale)
    return _finish_part(o, slot, mats, name, bevel, segs=segs)


def sphere(mats, slot, name, r, loc, scale=(1, 1, 1), rot=(0, 0, 0), seg=16, rings=8, cut_below=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=r)
    o = bpy.context.active_object
    if cut_below is not None:  # hemisphere / dome: drop faces under z = cut_below * r
        delete_faces(o, lambda c, n: c.z < cut_below * r)
    _xf(o, loc, rot, scale)
    return _finish_part(o, slot, mats, name, bevel=False, smooth=True)


def torus(mats, slot, name, R, r, loc, rot=(0, 0, 0), major=28, minor=8, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=major, minor_segments=minor)
    o = bpy.context.active_object
    _xf(o, loc, rot, scale)
    return _finish_part(o, slot, mats, name, bevel=False, smooth=True)


def capsule_chain(mats, slots, name, pts, radii, seg=8):
    """A tentacle: spheres + cones along points. slots cycles per segment."""
    parts = []
    for i in range(len(pts) - 1):
        a, b = Vector(pts[i]), Vector(pts[i + 1])
        d = b - a
        L = d.length
        mid = (a + b) / 2
        bpy.ops.mesh.primitive_cone_add(vertices=seg, radius1=radii[i], radius2=radii[i + 1], depth=L)
        o = bpy.context.active_object
        q = d.normalized().to_track_quat("Z", "Y")
        o.data.transform(q.to_matrix().to_4x4())
        o.data.transform(Matrix.Translation(mid))
        parts.append(_finish_part(o, slots[i % len(slots)], mats, "%s_%d" % (name, i), bevel=False, smooth=True))
        parts.append(sphere(mats, slots[i % len(slots)], "%s_j%d" % (name, i), radii[i + 1] * 1.08, b, seg=seg, rings=4))
    return parts


# ----------------------------------------------------------------- finishing
def bake_vertex_shading(obj):
    """Grayscale COLOR_0 per bible 3.2: convex edges 1.00, flat 0.90, crevices and
    undersides 0.72 (linear values, same in R, G, B)."""
    me = obj.data
    bm = bmesh.new(); bm.from_mesh(me)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    vconv = {}
    for v in bm.verts:
        acc, n = 0.0, 0
        for e in v.link_edges:
            if len(e.link_faces) == 2:
                ang = e.calc_face_angle_signed(0.0)  # + convex, - concave
                acc += max(-1.0, min(1.0, ang / (math.pi / 2)))
                n += 1
        vconv[v.index] = acc / n if n else 0.0
    vals = []
    for f in bm.faces:
        under = max(0.0, -f.normal.z)
        for l in f.loops:
            c = vconv[l.vert.index]
            val = 0.90 + 0.10 * max(c, 0.0) * 2.0 - 0.18 * max(-c, 0.0) * 2.0
            val = val * (1 - 0.7 * under) + 0.72 * 0.7 * under
            vals.append(max(0.72, min(1.0, val)))
    bm.free()
    attr = me.color_attributes.get("Col") or me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    arr = np.repeat(np.array(vals, dtype=np.float32), 4)
    arr[3::4] = 1.0
    # loops order in mesh == bmesh face/loop order after to_mesh round-trip
    attr.data.foreach_set("color", arr)
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = me.color_attributes.active_color_index
    except Exception:
        pass


def slots_used(o):
    """Slot names actually used by the faces of o (by material name, not index)."""
    return sorted({SLOT_FROM_MAT[o.data.materials[p.material_index].name] for p in o.data.polygons})


def split_by_slot(objs, pivots):
    """Every object -> one object per slot. Objects listed in `pivots` keep their
    own identity (one object per part and slot). Then join same-slot pieces."""
    flat = []
    for o in objs:
        if len(slots_used(o)) <= 1:
            flat.append(o)
            continue
        part = o.get("hb_part")
        select_only([o])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.separate(type="MATERIAL")
        bpy.ops.object.mode_set(mode="OBJECT")
        for p in list(bpy.context.selected_objects):
            if not len(p.data.polygons):
                bpy.data.objects.remove(p, do_unlink=True)
                continue
            p["hb_part"] = part
            flat.append(p)
    groups = {}
    for o in flat:
        sl = slots_used(o)[0]
        key = (o.get("hb_part"), sl) if o.get("hb_part") in pivots else (None, sl)
        groups.setdefault(key, []).append(o)
    result = []
    for (part, sl), lst in sorted(groups.items(), key=lambda kv: (str(kv[0][0]), kv[0][1])):
        j = join(lst, "%s_%s" % (sl, part) if part else sl)
        j["hb_part"] = part if part else ""
        result.append(j)
    return result


def single_material(obj):
    """Leave exactly one material slot (the used one)."""
    used = sorted({p.material_index for p in obj.data.polygons})
    mat = obj.data.materials[used[0]] if used else obj.data.materials[0]
    for p in obj.data.polygons:
        p.material_index = 0
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return mat.name




def finish(objs, recipe):
    """Split by slot, name, normalise, bake, export."""
    pivots = recipe.get("pivots", {})
    for o in objs:  # loose verts/edges are dropped by the exporter; drop them now so bbox == export
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context="EDGES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(o.data); bm.free()
    objs = split_by_slot(objs, set(pivots))
    # name: <slot>_<part>
    names = recipe.get("names", {})
    for o in objs:
        mname = single_material(o)
        slot = SLOT_FROM_MAT[mname]
        default = {"primary": "body", "secondary": "panels", "trim": "frame", "glow": "eyes", "glass": "dome"}
        part = o.get("hb_part") if o.get("hb_part") in pivots else names.get(slot, default[slot])
        o.name = "%s_%s" % (slot, part if not str(part).startswith(slot + "_") else str(part)[len(slot) + 1:])
    # normalise: height, origin at bottom centre, then face +Y (rotate 180 about Z)
    mn, mx = bbox(objs)
    s = recipe["height"] / (mx.z - mn.z)
    c = Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z))
    M = Matrix.Rotation(math.pi, 4, "Z") @ Matrix.Scale(s, 4) @ Matrix.Translation(-c)
    for o in objs:
        o.data.transform(M)
    mn, mx = bbox(objs)  # re-centre after rotation (exact zero)
    fix = Matrix.Translation(Vector((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z)))
    for o in objs:
        o.data.transform(fix)
    # pivots: origin at the joint (given in build space -> same transform)
    for o in objs:
        part = o.get("hb_part")
        if part in pivots:
            p = fix @ M @ Vector(pivots[part])
            o.data.transform(Matrix.Translation(-p))
            o.location = p
    for o in objs:
        bake_vertex_shading(o)
        o.data.name = o.name
    return objs


def canonicalise_glb(path):
    """Rewrite every index buffer in a canonical triangle order (each triangle
    rotated so its smallest index is first, winding kept, then sorted). The
    exporter's triangle order can vary between runs; geometry does not. This
    makes the bytes repeatable. Size and geometry are unchanged."""
    import struct
    data = bytearray(open(path, "rb").read())
    jlen = struct.unpack_from("<I", data, 12)[0]
    js = json.loads(bytes(data[20:20 + jlen]))
    bin_off = 20 + jlen + 8
    fmt = {5121: ("B", 1), 5123: ("H", 2), 5125: ("I", 4)}
    for mesh in js["meshes"]:
        for prim in mesh["primitives"]:
            if "indices" not in prim:
                continue
            acc = js["accessors"][prim["indices"]]
            bv = js["bufferViews"][acc["bufferView"]]
            f, size = fmt[acc["componentType"]]
            start = bin_off + bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            n = acc["count"]
            idx = list(struct.unpack_from("<%d%s" % (n, f), data, start))
            tris = []
            for k in range(0, n, 3):
                a, b, c = idx[k:k + 3]
                m = min(a, b, c)
                tris.append((a, b, c) if a == m else (b, c, a) if b == m else (c, a, b))
            tris.sort()
            struct.pack_into("<%d%s" % (n, f), data, start, *[v for t in tris for v in t])
    open(path, "wb").write(bytes(data))


def export(objs, name):
    path = os.path.join(OUT, name + ".glb")
    select_only(objs)
    props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_yup=True,
              export_apply=True, export_texcoords=False, export_normals=True,
              export_materials="EXPORT", export_animations=False, export_skins=False,
              export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    if "export_vertex_color" in props:
        kw["export_vertex_color"] = "ACTIVE"
    if "export_active_vertex_color_when_no_material" in props:
        kw["export_active_vertex_color_when_no_material"] = True
    if "export_all_vertex_colors" in props:
        kw["export_all_vertex_colors"] = False
    if "export_colors" in props:
        kw["export_colors"] = True
    if "export_image_format" in props:
        kw["export_image_format"] = "NONE"
    kw = {k: v for k, v in kw.items() if k in props or k == "filepath"}
    bpy.ops.export_scene.gltf(**kw)
    canonicalise_glb(path)
    return path


# ================================================================= ROSTER
# Each recipe: family, model, rarity, height (studs, bible 4.1), tris budget,
# build(mats) -> list of objects in build space (faces -Y). Sources are listed
# so the manifest can be generated from the build log.

R = PAL["rarity"]
FAM = PAL["families"]
CH = PAL["characters"]
Q_SCIFI = "quaternius-scifi-essentials-kit/x/glTF/"
Q_MECH = "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/OBJ/"
Q_USK = "quaternius-ultimate-space-kit/x/"


def front_y(obj, x, z, r=0.18):
    """Front surface (min Y, the bot faces -Y while built) of `obj` near (x, z)."""
    ys = [v.co.y for v in obj.data.vertices if abs(v.co.x - x) < r and abs(v.co.z - z) < r]
    if not ys:
        ys = [v.co.y for v in obj.data.vertices]
    return min(ys)


def eye_pair(mats, x, y, z, r, back=1.35, shape="round", name="eye"):
    """Two eyes on dark backing plates. y = front surface they sit on (faces -Y)."""
    parts = []
    sy = 1.6 if shape == "oval" else 1.0
    for sx in (-1, 1):
        parts.append(cyl(mats, "trim", "%s_plate" % name, r * back, r * 0.6, (sx * x, y - r * 0.2, z), rot=(90, 0, 0), verts=12, scale=(1, sy, 1)))
        parts.append(cyl(mats, "glow", name, r, r * 0.4, (sx * x, y - r * 0.55, z), rot=(90, 0, 0), verts=12, scale=(1, sy, 1), bevel=False))
    return parts


def strut(mats, slot, name, a, b, thick, segs=None):
    """A square strut from point a to b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.active_object
    o.data.transform(Matrix.Diagonal((thick, thick, d.length + thick * 0.6, 1)))
    o.data.transform(d.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4())
    o.data.transform(Matrix.Translation((a + b) / 2))
    return _finish_part(o, slot, mats, name, segs=segs)


def leg_splay(mats, n, body_r, z_hip, foot_r, slot="primary", thick=0.28, foot_slot="secondary", start_deg=0, front_arc=None, lift=0.35, upper_slot="trim", knee_slot=None, segs=None):
    """n chunky splayed legs around the body (the Scuttler counted feature)."""
    parts = []
    for i in range(n):
        if front_arc:  # two side groups (crab)
            side = -1 if i < n // 2 else 1
            k = i if i < n // 2 else i - n // 2
            mm = n // 2
            ang = math.radians((180 if side < 0 else 0) + side * (k - (mm - 1) / 2) * front_arc)
        else:
            ang = math.radians(start_deg + i * 360 / n)
        dx, dy = math.cos(ang), math.sin(ang)
        hip = (dx * body_r * 0.75, dy * body_r * 0.75, z_hip)
        knee = Vector((dx * (body_r + 0.5), dy * (body_r + 0.5), z_hip + lift))
        foot = (dx * foot_r, dy * foot_r, 0.2)
        parts.append(strut(mats, upper_slot, "leg_upper", hip, knee, thick, segs=segs))
        parts.append(strut(mats, slot, "leg_lower", knee, foot, thick * 0.9, segs=segs))
        parts.append(sphere(mats, knee_slot or foot_slot, "knee", thick * 0.78, knee, seg=6, rings=4))
        parts.append(cyl(mats, foot_slot, "foot", thick * 0.95, 0.3, (foot[0], foot[1], 0.15), verts=6, bevel=False))
    return parts


def treads(mats, length, width, height, z=0.0, gap=0.0):
    parts = []
    for sx in (-1, 1):
        x = sx * (width / 2 + gap)
        # a low dark tread under a deep painted fender: keeps Trim inside the bible's 10-20% share
        parts.append(box(mats, "trim", "tread", (height * 0.45, length * 0.9, height * 0.28), (x, 0, z + height * 0.14)))
        parts.append(box(mats, "primary", "fender", (height * 0.95, length * 0.94, height * 0.62), (x, 0, z + height * 0.72)))
        for k in (-1, 0, 1):
            parts.append(cyl(mats, "secondary", "hub", height * 0.18, height * 0.8, (x + sx * 0.02, k * length * 0.32, z + height * 0.21), rot=(0, 90, 0), verts=8, bevel=False))
    return parts


def tentacles(m, n, top_z, length, ring_r, slots=("primary",), sway=0.3, r0=0.17, curl=0.35, seg=3, joint_slot=None, wave=1.0, twist=0.0, start=90, tip_slot="glow"):
    """Hanging tentacles (the Driftling counted feature): drift out, then curl in."""
    parts = []
    for i in range(n):
        ang = math.radians(start + i * 360 / n)  # default: first one at the back
        dx, dy = math.cos(ang), math.sin(ang)
        pts, radii = [], []
        for k in range(seg + 1):
            t = k / seg
            rr = ring_r + sway * math.sin(t * math.pi * wave) - curl * t * t
            a2 = ang + twist * t  # sideways drift so tips do not all point the same way
            pts.append((math.cos(a2) * rr, math.sin(a2) * rr, top_z - t * length))
            radii.append(r0 * (1 - 0.5 * t))
        for k in range(seg):
            a, b = Vector(pts[k]), Vector(pts[k + 1])
            d = b - a
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=radii[k], radius2=radii[k + 1], depth=d.length)
            o = bpy.context.active_object
            o.data.transform(d.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4())
            o.data.transform(Matrix.Translation((a + b) / 2))
            parts.append(_finish_part(o, slots[k % len(slots)], m, "tentacle", bevel=False, smooth=True))
            parts.append(sphere(m, joint_slot or slots[k % len(slots)], "tentacle_joint", radii[k + 1] * 1.15, b, seg=6, rings=3))
        parts.append(sphere(m, tip_slot, "tentacle_tip", radii[-1] * 1.35, pts[-1], seg=6, rings=3))
    return parts


# ---------------------------------------------------------------- Scuttlers
def build_scuttler_rustback(m):
    body = source(Q_SCIFI + "Enemy_QuadShell.gltf", m, "body", include=["QuadShell_Body"],
                  width=2.6, at=(0, 0, 0.85), tris=480,
                  classify={"trim_lum": 0.05, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary",
                            "region": [(lambda c, n, col: hsl(col)[1] > 0.35 and 20 < hsl(col)[0] < 60, "secondary")]})
    parts = [body]
    parts += leg_splay(m, 4, 1.0, 1.05, 1.95, start_deg=45, upper_slot="secondary", knee_slot="trim")
    y = min(front_y(body, 0.42, 1.5), front_y(body, -0.42, 1.5))
    parts += eye_pair(m, 0.42, y, 1.5, 0.22)
    parts.append(strut(m, "secondary", "antenna", (0.5, 0.3, 1.8), (0.75, 0.35, 2.45), 0.12))
    parts.append(sphere(m, "glow", "antenna_tip", 0.13, (0.77, 0.35, 2.5), seg=8, rings=5))
    return parts


def build_scuttler_platebug(m):
    body = source(Q_SCIFI + "Enemy_Trilobite.gltf", m, "body", include=["Trilobite_Body"],
                  width=3.0, at=(0, 0, 0.7), tris=290,
                  classify={"trim_lum": 0.004, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary",
                            "region": [(lambda c, n, col: n.z > 0.85 and c.x * c.x + c.y * c.y < 0.45, "secondary")]})
    parts = [body]
    parts += leg_splay(m, 6, 1.05, 0.85, 1.85, front_arc=42, thick=0.24, lift=0.3, slot="secondary", foot_slot="trim", upper_slot="primary")
    y = front_y(body, 0.0, 1.0, r=0.5)
    parts += eye_pair(m, 0.46, y + 0.05, 1.12, 0.25)
    parts.append(box(m, "secondary", "crest", (0.26, 1.5, 0.32), (0, 0.15, bbox([body])[1].z + 0.08)))
    return parts


# ---------------------------------------------------------------- Orbiters
def build_orbiter_lens(m):
    core = source(Q_SCIFI + "Enemy_EyeDrone.gltf", m, "core", height=1.9, at=(0, 0, 0.55), tris=800,
                  classify={"trim_lum": 0.04, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary"})
    parts = [core]
    y = front_y(core, 0, 1.5, r=0.4)
    parts.append(cyl(m, "trim", "lens_plate", 0.6, 0.24, (0, y + 0.02, 1.5), rot=(90, 0, 0), verts=16))
    parts.append(cyl(m, "glow", "lens", 0.43, 0.12, (0, y - 0.12, 1.5), rot=(90, 0, 0), verts=16, bevel=False))
    parts.append(sphere(m, "glass", "lens_cap", 0.52, (0, y - 0.1, 1.5), scale=(1, 0.42, 1), seg=12, rings=6))
    parts.append(torus(m, "secondary", "ring", 1.45, 0.14, (0, 0, 1.5), rot=(72, 18, 0), major=24, minor=6))
    parts.append(cyl(m, "secondary", "thruster", 0.34, 0.4, (0, 0, 0.32), verts=12))
    parts.append(torus(m, "glow", "thruster_glow", 0.28, 0.045, (0, 0, 0.1), major=12, minor=5))
    return parts


def build_orbiter_halo(m):
    core = source("polypizza-quaternius-robot-enemy-large/quaternius-robot-enemy-large.glb", m, "core",
                  include=["^Sphere$"], height=1.75, at=(0, 0, 0.62), tris=700,
                  classify={"matmap": [("^Eye$", "trim"), ("^Dark$", "primary"), ("^Main$", "primary"), ("^Main2$", "secondary"), ("^Edge$", "trim")]})
    parts = [core]
    y = front_y(core, 0, 1.5, r=0.35)
    parts.append(cyl(m, "trim", "lens_plate", 0.5, 0.2, (0, y + 0.02, 1.5), rot=(90, 0, 0), verts=14))
    parts.append(cyl(m, "glow", "lens", 0.36, 0.12, (0, y - 0.1, 1.5), rot=(90, 0, 0), verts=14, bevel=False))
    parts.append(torus(m, "secondary", "ring_a", 1.32, 0.1, (0, 0, 1.5), rot=(62, 0, 28), major=24, minor=6))
    parts.append(torus(m, "primary", "ring_b", 1.58, 0.12, (0, 0, 1.5), rot=(62, 0, -32), major=24, minor=6))
    parts.append(strut(m, "trim", "antenna", (-0.3, 0.1, 2.25), (-0.55, 0.1, 2.85), 0.11))
    parts.append(sphere(m, "glow", "antenna_tip", 0.12, (-0.56, 0.1, 2.9), seg=8, rings=5))
    parts.append(cyl(m, "trim", "thruster", 0.32, 0.35, (0, 0, 0.36), verts=12))
    parts.append(torus(m, "glow", "thruster_glow", 0.26, 0.05, (0, 0, 0.16), major=12, minor=5))
    return parts


# ---------------------------------------------------------------- Walkers
STRIDER_LEG_Z = 1.9   # build-space height (of 4.2) below which grey faces are leg, not body


def build_walker_strider(m):
    tex = os.path.join(VENDOR, "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/Textures/Leela_Texture.png")
    body = source(Q_MECH + "Leela.obj", m, "body", height=4.2, at=(0, 0, 0), tris=3000,
                  classify={"tex": tex, "trim_lum": 0.045, "primary_hint": "chromatic",
                            "grey_as": "primary", "midgrey_as": "primary",
                            # gold body, charcoal legs (bible 8): only greys below the hips go to Secondary
                            "region": [(lambda c, n, col: hsl(col)[1] < 0.25 and c.z < STRIDER_LEG_Z, "secondary")]})
    parts = [body]
    top = bbox([body])[1].z
    vz = top - 0.55
    y = front_y(body, 0, vz, r=0.3)
    parts.append(box(m, "trim", "visor_plate", (1.45, 0.26, 0.52), (0, y + 0.02, vz)))
    parts.append(box(m, "glow", "visor", (1.25, 0.12, 0.27), (0, y - 0.12, vz), bevel=False))
    parts.append(strut(m, "secondary", "antenna", (0.4, 0.05, top - 0.1), (0.62, 0.1, top + 0.55), 0.13))
    parts.append(sphere(m, "glow", "antenna_tip", 0.12, (0.63, 0.1, top + 0.6), seg=8, rings=5))
    return parts


def build_walker_stomper(m):
    body = source("polypizza-quaternius-robot-enemy/quaternius-robot-enemy.glb", m, "body",
                  height=3.0, at=(0, 0, 0), tris=800,
                  classify={"matmap": [("^Eye$", "glow"), ("^Dark$", "secondary"), ("^Main$", "primary"), ("^Main2$", "primary"), ("^Edge$", "primary")]},
                  cut_z=1.6)
    body.data.transform(Matrix.Translation((0, 0, -0.15)))  # sit the torso on the new hips
    parts = [body]
    bmn, bmx = bbox([body])
    hipz = bmn.z + 0.1
    for sx in (-1, 1):
        parts.append(box(m, "trim", "hip", (0.55, 0.6, 0.45), (sx * 0.62, 0.05, hipz)))
        parts.append(box(m, "primary", "leg", (0.7, 0.75, hipz - 0.35), (sx * 0.64, 0.05, (hipz + 0.35) / 2 + 0.05)))
        parts.append(box(m, "secondary", "foot", (0.9, 1.25, 0.4), (sx * 0.66, -0.15, 0.2)))
    vz = bmn.z + (bmx.z - bmn.z) * 0.62
    y = front_y(body, 0, vz, r=0.3)
    parts.append(box(m, "trim", "visor_plate", (1.45, 0.24, 0.42), (0, y + 0.02, vz)))
    parts.append(box(m, "glow", "visor", (1.25, 0.12, 0.2), (0, y - 0.11, vz), bevel=False))
    parts.append(box(m, "secondary", "pack", (1.1, 0.55, 0.85), (0, bmx.y - 0.05, vz - 0.1)))
    return parts


# ---------------------------------------------------------------- Driftlings
def build_driftling_jelly(m):
    sauc = source("polypizza-amw-drone-with-orb/amw-drone-with-orb.glb", m, "saucer",
                  width=2.4, at=(0, 0, 2.0), tris=540,
                  cut=lambda c, n: c.x * c.x + c.y * c.y < 0.75 and c.z > 2.12,  # hidden under the bell
                  classify={"matmap": [("mat25", "glass"), ("mat3$", "secondary"), ("mat12", "secondary"), ("mat22", "trim"), ("mat15", "primary")]})
    parts = [sauc]
    smn, smx = bbox([sauc])
    rim = smn.z + 0.18
    parts.append(sphere(m, "primary", "bell", 0.95, (0, 0, rim), scale=(1, 1, 0.95), seg=16, rings=8, cut_below=0.0))
    parts.append(sphere(m, "glass", "crown", 0.5, (0, 0, rim + 0.78), seg=12, rings=6, cut_below=-0.1))
    parts.append(sphere(m, "glow", "core", 0.26, (0, 0, rim + 0.86), seg=10, rings=5))
    parts += eye_pair(m, 0.33, -0.86, rim + 0.38, 0.13, shape="oval")
    parts.append(torus(m, "trim", "collar", 0.93, 0.06, (0, 0, rim + 0.02), major=12, minor=4))
    parts += tentacles(m, 5, rim, 2.0, 0.6, slots=("primary",), sway=0.3, curl=0.3, r0=0.16, joint_slot="secondary", tip_slot="trim")
    return parts


def build_driftling_wisp(m):
    sauc = source("polypizza-amw-anti-gravity-drone/amw-anti-gravity-drone.glb", m, "saucer",
                  width=2.1, at=(0, 0, 2.05), tris=700,
                  classify={"matmap": [("mat3$", "trim"), ("mat12", "secondary"), ("mat22", "trim"), ("mat15", "secondary")]})
    parts = [sauc]
    smn, smx = bbox([sauc])
    parts.append(sphere(m, "glass", "dome", 0.78, (0, 0, smx.z - 0.05), scale=(1, 1, 1.35), seg=14, rings=7, cut_below=0.0))
    parts.append(sphere(m, "primary", "heart", 0.42, (0, 0, smx.z + 0.45), scale=(1, 1, 1.2), seg=12, rings=6))
    parts += eye_pair(m, 0.2, -0.38, smx.z + 0.5, 0.14, shape="oval", back=1.35)
    parts.append(sphere(m, "primary", "cap", 0.22, (0, 0, smx.z + 1.05), seg=10, rings=5))
    parts += tentacles(m, 3, smn.z + 0.1, 1.9, 0.35, slots=("primary", "secondary", "primary", "secondary"), sway=0.38, curl=0.32, r0=0.25, seg=4, wave=1.0, twist=0.5, start=-90)
    return parts


# ---------------------------------------------------------------- Haulers
def build_hauler_dozer(m):
    body = source(Q_USK + "Rover-WRd1piJOfh.glb", m, "body", include=["Rover_2"],
                  depth=3.9, at=(0, 0.1, 0.55), tris=900,
                  classify={"trim_lum": 0.02, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "secondary",
                            # the rover's own wheels sit inside the fenders: paint them, the tread carries the Trim
                            "region": [(lambda c, n, col: c.z < 1.0 and luminance(col) < 0.2, "secondary")]})
    parts = [body]
    parts += treads(m, 4.6, 2.0, 0.85, z=0.0, gap=0.05)
    # amber on the cab roof and the blade: a work machine, not a tank (bible 1, Avoid: military)
    rmn, rmx = bbox([body])
    parts.append(box(m, "secondary", "roof", (1.3, 1.5, 0.14), (0.5, (rmn.y + rmx.y) / 2 - 0.3, rmx.z - 0.03)))
    parts.append(box(m, "secondary", "blade", (2.9, 0.35, 0.85), (0, -2.95, 0.5), rot=(-12, 0, 0)))
    for sx in (-1, 1):
        parts.append(box(m, "trim", "blade_arm", (0.22, 0.9, 0.22), (sx * 0.9, -2.5, 0.65)))
    bmx = bbox([body])[1]
    y = front_y(body, 0.55, bmx.z - 0.55, r=0.35)
    parts.append(box(m, "trim", "cab_plate", (1.1, 0.12, 0.56), (0.5, y - 0.02, bmx.z - 0.6)))
    parts.append(box(m, "glow", "cab_light", (0.95, 0.1, 0.4), (0.5, y - 0.1, bmx.z - 0.6), bevel=False))
    parts.append(box(m, "glow", "blade_strip", (2.5, 0.1, 0.14), (0, -3.14, 0.62), rot=(-12, 0, 0), bevel=False))
    return parts


def build_hauler_grabber(m):
    body = source(Q_USK + "Round Rover.glb", m, "body", include=["Rover_Round"],
                  depth=2.6, at=(0, 0.3, 0.5), tris=900, zscale=0.74,   # squat cab: 3.0 tall by 5.0 long (bible 4.1)
                  classify={"trim_lum": 0.02, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "secondary",
                            # the rover's own wheels sit inside the fenders: paint them, the tread carries the Trim
                            "region": [(lambda c, n, col: c.z < 1.0 and luminance(col) < 0.2, "secondary")]})
    parts = [body]
    parts += treads(m, 4.6, 2.0, 0.8, z=0.0, gap=0.08)
    arm = [box(m, "primary", "arm_base", (0.55, 0.55, 0.5), (-0.75, -1.3, 1.5)),
           strut(m, "secondary", "arm_up", (-0.75, -1.4, 1.65), (-0.75, -2.35, 1.95), 0.4),
           strut(m, "secondary", "arm_fore", (-0.75, -2.35, 1.95), (-0.75, -2.7, 1.0), 0.38),
           strut(m, "trim", "claw_l", (-0.75, -2.7, 1.0), (-1.0, -2.85, 0.5), 0.17),
           strut(m, "trim", "claw_r", (-0.75, -2.7, 1.0), (-0.5, -2.85, 0.5), 0.17)]
    arm.append(sphere(m, "glow", "claw_light", 0.2, (-0.75, -2.74, 1.0), seg=8, rings=5))
    for a in arm:
        a["hb_part"] = "arm"
    parts += arm
    y = front_y(body, 0.45, 1.95, r=0.35)
    parts.append(cyl(m, "trim", "cab_plate", 0.5, 0.12, (0.35, y + 0.02, 1.95), rot=(90, 0, 0), verts=12))
    parts.append(cyl(m, "glow", "cab_light", 0.42, 0.1, (0.35, y - 0.06, 1.95), rot=(90, 0, 0), verts=12, bevel=False))
    return parts


# ---------------------------------------------------------------- Sentinels
# Totem segments are Kenney Space Station Kit canisters (88-116 tris, CC0). The first pass used the
# Quaternius barrels (2,300-4,200 tris each) collapse-decimated to 360-560, which crumpled them.
K_STATION = "kenney-space-station-kit/extracted/Models/GLB format/"
# painted body and caps -> Primary, the pale bands -> Secondary; Trim comes from the plinth, collars and eye plate
SEG_CLS = {"primary_hint": "chromatic", "grey_as": "secondary", "midgrey_as": "primary", "trim_lum": 0.02}


def build_sentinel_warden(m):
    """Straight column, 3 segments, wide head with two shield plates."""
    parts = [cyl(m, "primary", "plinth", 1.0, 0.4, (0, 0, 0.2), verts=12)]
    seg1 = source(K_STATION + "container-tall.glb", m, "seg1", width=1.55, at=(0, 0, 0.4), classify=SEG_CLS, post=bevel_src(0.05, 1))
    parts.append(seg1)
    z1 = bbox([seg1])[1].z
    parts.append(cyl(m, "trim", "collar", 0.62, 0.2, (0, 0, z1 + 0.1), verts=16))
    seg2 = source(K_STATION + "container.glb", m, "seg2", width=1.35, at=(0, 0, z1 + 0.2), classify=SEG_CLS, post=bevel_src(0.05, 1))
    parts.append(seg2)
    z = bbox([seg2])[1].z
    parts.append(cyl(m, "trim", "collar2", 0.56, 0.2, (0, 0, z + 0.1), verts=16))
    hz = z + 0.2
    parts.append(cyl(m, "primary", "head", 0.7, 1.5, (0, 0, hz + 0.75), verts=8))
    for sx in (-1, 1):
        parts.append(box(m, "secondary", "shield", (0.3, 0.95, 1.5), (sx * 0.9, 0.05, hz + 0.72), rot=(0, sx * -8, 0)))
    parts.append(box(m, "trim", "eye_plate", (0.64, 0.22, 1.36), (0, -0.66, hz + 0.75)))
    parts.append(box(m, "glow", "eye", (0.42, 0.12, 1.2), (0, -0.78, hz + 0.75), bevel=False))
    parts.append(box(m, "secondary", "crest", (0.22, 0.8, 0.42), (0.22, 0.1, hz + 1.68), rot=(0, 14, 0)))
    for zc, rc in ((z1 + 0.1, 0.62), (z + 0.1, 0.56)):  # glow seams on the collars, front only
        parts.append(box(m, "glow", "seam", (0.6, 0.1, 0.09), (0, -rc - 0.02, zc), bevel=False))
    return parts


def build_sentinel_beacon(m):
    """Tapering spire, 3 squat segments over a wide finned skirt, lamp on top."""
    parts = [cyl(m, "primary", "skirt", 1.45, 0.6, (0, 0, 0.3), verts=12, r2=1.05)]
    z = 0.6
    for i, w in enumerate((2.1, 1.8, 1.5)):
        seg = source(K_STATION + "container.glb", m, "seg%d" % i, width=w, at=(0, 0, z), classify=SEG_CLS, zscale=0.42, post=bevel_src(0.05, 1))
        parts.append(seg)
        z = bbox([seg])[1].z
        if i < 2:
            parts.append(cyl(m, "trim", "collar%d" % i, w * 0.38, 0.18, (0, 0, z + 0.09), verts=10))
            parts.append(box(m, "glow", "seam", (w * 0.3, 0.1, 0.09), (0, -w * 0.38 - 0.02, z + 0.09), bevel=False))
            z += 0.18
    for k in range(3):  # three fins around the skirt
        a = math.radians(90 + k * 120)
        parts.append(box(m, "secondary", "fin", (0.24, 0.85, 1.3), (math.cos(a) * 1.3, math.sin(a) * 1.3, 0.85), rot=(0, 0, math.degrees(a) - 90)))
    parts.append(cyl(m, "primary", "head", 0.72, 1.1, (0, 0, z + 0.55), verts=10))
    parts.append(box(m, "trim", "eye_plate", (0.5, 0.22, 0.95), (0, -0.68, z + 0.55)))
    parts.append(box(m, "glow", "eye", (0.35, 0.12, 0.86), (0, -0.8, z + 0.55), bevel=False))
    parts.append(sphere(m, "glass", "lamp_cap", 0.55, (0, 0, z + 1.1), scale=(1, 1, 1.15), seg=12, rings=6, cut_below=0.0))
    parts.append(sphere(m, "glow", "lamp", 0.3, (0, 0, z + 1.26), seg=10, rings=5))
    return parts


# ---------------------------------------------------------------- characters
def build_bolt9(m):
    body = source("quaternius-animated-robot/x/Animated Robot - Oct 2018/OBJ/Robot.obj", m, "body",
                  height=4.6, at=(0, 0, 0), tris=1900,
                  classify={"matmap": [("^Main", "primary"), ("^Grey", "secondary"), ("^Black", "trim")]})
    parts = [body]
    hz = 3.35
    for sx in (-1, 1):  # half-lidded smug eyes: glow disc with a slanted lid over the top half
        y = front_y(body, sx * 0.45, hz, r=0.25)
        parts.append(cyl(m, "trim", "eye_plate", 0.46, 0.14, (sx * 0.47, y + 0.02, hz), rot=(90, 0, 0), verts=12))
        parts.append(cyl(m, "glow", "eye", 0.37, 0.1, (sx * 0.47, y - 0.08, hz), rot=(90, 0, 0), verts=12, bevel=False))
        parts.append(box(m, "primary", "lid", (0.96, 0.2, 0.36), (sx * 0.47, y - 0.15, hz + 0.24), rot=(0, -sx * 9, 0)))
    yb = front_y(body, 0.45, hz + 0.6, r=0.3)
    parts.append(box(m, "primary", "brow", (0.72, 0.18, 0.16), (0.45, yb - 0.1, hz + 0.62), rot=(0, -16, 0)))
    parts.append(strut(m, "trim", "antenna", (-0.4, 0.0, 4.4), (-0.75, 0.15, 5.2), 0.11))
    parts.append(sphere(m, "glow", "antenna_tip", 0.14, (-0.77, 0.16, 5.25), seg=8, rings=5))
    parts.append(box(m, "trim", "dent", (0.36, 0.06, 0.24), (0.95, front_y(body, 0.95, 2.65, r=0.3) + 0.02, 2.65), rot=(0, 0, 38)))
    parts.append(box(m, "trim", "dent2", (0.26, 0.06, 0.2), (-1.0, front_y(body, -1.0, 3.85, r=0.3) + 0.02, 3.85), rot=(0, 0, -40)))
    return parts


def build_kz4(m):
    parts = []
    parts.append(box(m, "primary", "kiosk", (2.4, 1.6, 2.1), (0, 0, 1.05)))
    parts.append(box(m, "secondary", "stripe", (2.46, 1.66, 0.24), (0, 0, 1.55)))
    parts.append(box(m, "trim", "counter", (2.7, 0.6, 0.16), (0, -0.8, 2.15)))
    parts.append(box(m, "trim", "till_plate", (1.75, 0.1, 0.32), (0, -0.83, 0.95)))
    parts.append(box(m, "glow", "till", (1.6, 0.08, 0.24), (0, -0.88, 0.95), bevel=False))
    parts.append(box(m, "primary", "base", (2.6, 1.8, 0.22), (0, 0, 0.11)))
    head = source("polypizza-divevr-drobo/divevr-drobo.glb", m, "head", rot=(0, 0, -90),
                  width=1.5, at=(0, 0.1, 2.25), tris=600,
                  classify={"matmap": [("mat14|mat8", "trim"), ("mat21", "primary"), ("mat15", "secondary"), ("mat22|mat23", "trim")]})
    parts.append(head)
    hmn, hmx = bbox([head])
    tz = (hmn.z + hmx.z) / 2
    parts.append(box(m, "trim", "ticker_plate", (1.45, 0.16, 0.42), (0, hmn.y - 0.02, tz)))
    parts.append(box(m, "glow", "ticker", (1.25, 0.1, 0.18), (0, hmn.y - 0.1, tz), bevel=False))
    for sx in (-1, 1):  # four small arms
        for k, z in enumerate((1.8, 1.2)):
            sh = (sx * 1.15, -0.45 - 0.12 * k, z)
            hand = (sx * 1.75, -0.7 - 0.12 * k, z + (0.18 if k == 0 else -0.12))
            parts.append(strut(m, "primary", "arm", sh, hand, 0.24))
            parts.append(sphere(m, "secondary", "hand", 0.2, hand, seg=8, rings=5))
    return parts


# ---------------------------------------------------------------- Dock Ring models added in slice 4
# Six new models, three per family. Each one is a new CC0 source, or a base mesh already
# used by a sibling with a different counted feature (bible 4.1: Scuttler legs, Walker leg style).
# COUNTED records that feature per model; manifest.py copies it into manifest-slice4.json.
K_BITS = "kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf/"
MECH_TEX = "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/Textures/"

COUNTED = {
    "scuttler_spindle": {"legs": 8, "tool": None, "base_mesh": "Enemy_QuadShell (as rustback)", "differs_by": "8 legs in a ring (rustback 4, platebug 6, pincer 4 + claws, dishback 4 + dish)"},
    "scuttler_pincer": {"legs": 4, "tool": "two front pincers", "base_mesh": "Enemy_Trilobite (as platebug)", "differs_by": "4 legs plus a pair of front pincers (platebug: 6 legs, no tool)"},
    "scuttler_dishback": {"legs": 4, "tool": "dorsal dish", "base_mesh": "KayKit lander_A (new source)", "differs_by": "new body (octagonal lander, its stub landing legs removed) on 4 splayed legs with a dish on its back"},
    "walker_hopper": {"legs": 2, "leg_style": "reverse-knee (digitigrade struts, splayed toes)", "base_mesh": "Quaternius mech Stan, shoulders + head only (new source)", "differs_by": "back-bent knees on long struts (strider: Leela's own legs; stomper: straight box legs)"},
    "walker_brawler": {"legs": 2, "leg_style": "short piston pillars on wide disc feet", "base_mesh": "Quaternius mech Mike, torso only (new source)", "differs_by": "stubby pillar legs with piston collars and round pad feet"},
    "walker_trekker": {"legs": 2, "leg_style": "angled struts ending in small tread pods", "base_mesh": "Robot Enemy torso (as stomper)", "differs_by": "tread-pod feet on angled struts instead of stomper's box legs; shoulder lamp"},
}


def leg_ring(m, n, body_r, z_hip, foot_r, thick, start_deg, lift=0.35, upper="secondary", lower="primary", knee="trim", foot="trim"):
    """n splayed legs, one cheap leg each (struts + low-poly knee and foot) so 8 legs fit 2,000 tris."""
    parts = []
    for i in range(n):
        ang = math.radians(start_deg + i * 360 / n)
        dx, dy = math.cos(ang), math.sin(ang)
        hip = (dx * body_r * 0.7, dy * body_r * 0.7, z_hip)
        kn = (dx * (body_r + 0.45), dy * (body_r + 0.45), z_hip + lift)
        ft = (dx * foot_r, dy * foot_r, 0.18)
        parts.append(strut(m, upper if isinstance(upper, str) else upper[i % len(upper)], "leg_upper", hip, kn, thick, segs=1))
        parts.append(strut(m, lower, "leg_lower", kn, ft, thick * 0.9, segs=1))
        parts.append(sphere(m, knee, "knee", thick * 0.75, kn, seg=6, rings=3))
        parts.append(cyl(m, foot, "foot", thick * 0.9, 0.26, (ft[0], ft[1], 0.13), verts=6, bevel=False))
    return parts


# ---------------------------------------------------------------- Scuttlers
def build_scuttler_spindle(m):
    """QuadShell body low and wide on a ring of 8 legs; no antenna, a glow dorsal strip instead."""
    body = source(Q_SCIFI + "Enemy_QuadShell.gltf", m, "body", include=["QuadShell_Body"],
                  width=2.4, at=(0, 0, 0.95), tris=380, zscale=0.85,
                  classify={"trim_lum": 0.05, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary",
                            "region": [(lambda c, n, col: hsl(col)[1] > 0.35 and 20 < hsl(col)[0] < 60, "secondary")]})
    parts = [body]
    # art-director pass: legs 0.25 -> 0.33 thick (they vanished at 64 px)
    parts += leg_ring(m, 8, 0.95, 1.1, 2.05, 0.33, start_deg=22.5, lift=0.42, knee="secondary", upper=("secondary", "primary"))  # every other thigh is body red: keeps Primary above 50%
    y = min(front_y(body, 0.42, 1.45), front_y(body, -0.42, 1.45))
    parts += eye_pair(m, 0.42, y - 0.12, 1.5, 0.27)  # pushed forward so the front legs and nose do not cover them
    top = bbox([body])[1].z
    parts.append(box(m, "secondary", "spine_plate", (0.34, 1.2, 0.1), (0, 0.25, top + 0.02)))
    parts.append(box(m, "glow", "spine", (0.18, 1.0, 0.08), (0, 0.25, top + 0.08), bevel=False))
    return parts


def pincer(m, sx, base, reach):
    """One front pincer: arm strut, a fat claw block and two short jaws."""
    bx, by, bz = base
    elbow = (bx + sx * 0.45, by - reach * 0.45, bz + 0.55)
    hand = (bx + sx * 0.2, by - reach, bz + 0.35)
    p = [strut(m, "secondary", "claw_arm", base, elbow, 0.3, segs=1),
         strut(m, "secondary", "claw_fore", elbow, hand, 0.36, segs=1),
         box(m, "primary", "claw_hand", (0.62, 0.62, 0.55), hand, segs=1),
         # two big jaws open in a V, outer one longer: reads as a pincer at 64 px
         strut(m, "primary", "claw_jaw", (hand[0] + sx * 0.12, hand[1] - 0.2, hand[2]), (hand[0] + sx * 0.32, hand[1] - 0.85, hand[2] + 0.1), 0.26, segs=1),
         strut(m, "trim", "claw_jaw", (hand[0] - sx * 0.12, hand[1] - 0.2, hand[2]), (hand[0] - sx * 0.22, hand[1] - 0.6, hand[2] - 0.05), 0.2, segs=1)]
    return p


def build_scuttler_pincer(m):
    """Trilobite body on 4 legs, two front pincers (the tool), no crest."""
    body = source(Q_SCIFI + "Enemy_Trilobite.gltf", m, "body", include=["Trilobite_Body"],
                  width=2.7, at=(0, 0.25, 0.75), tris=290,
                  classify={"trim_lum": 0.004, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary",
                            "region": [(lambda c, n, col: n.z > 0.85 and c.x * c.x + (c.y - 0.25) ** 2 < 0.12, "secondary")]})
    parts = [body]
    parts += leg_splay(m, 4, 1.0, 0.9, 1.85, front_arc=60, thick=0.26, lift=0.32, slot="primary",
                       foot_slot="trim", upper_slot="secondary", knee_slot="trim", segs=1)
    bmn, bmx = bbox([body])
    for sx in (-1, 1):
        parts += pincer(m, sx, (sx * 0.8, bmn.y + 0.5, 0.95), 1.25)
    y = front_y(body, 0.0, 1.05, r=0.5)
    parts += eye_pair(m, 0.44, y + 0.04, 1.12, 0.27)
    return parts


def build_scuttler_dishback(m):
    """KayKit lander body, its stub landing legs removed, carried on 4 splayed legs; dish on the back (the tool).
    Art-director pass: on its own stubs it sat on the deck like a pod and read as a Hauler, not a Scuttler
    (bible 4.1: low wedge, legs splayed). The body is now lifted and squashed, with daylight under it."""
    def no_stub_legs(c, size, tris):  # source coordinates, Z up: the corner leg pieces and the door ramp
        if c.z < 0.3 and abs(c.x) > 0.3 and abs(c.y) > 0.3:
            return False
        return not (c.z < 0.2 and abs(c.y) > 0.5)
    lift = 0.42
    body = source(K_BITS + "lander_A.gltf", m, "body", height=1.5, at=(0, 0, lift), tris=None, zscale=0.72, keep=no_stub_legs,
                  classify={"trim_lum": 0.06, "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "secondary",
                            "primary_hint": "light",
                            # the white roof cap becomes a Secondary panel (bible 3.1: Secondary 15-30%)
                            "region": [(lambda c, n, col: c.z > lift + 0.66 and n.z > 0.6 and luminance(col) > 0.45, "secondary")]})
    parts = [body]
    # short thick legs tucked close: the body, not the legs, stays the biggest mass
    parts += leg_ring(m, 4, 0.62, lift + 0.3, 1.3, 0.3, start_deg=45, lift=0.2, upper="primary", lower="primary", knee="trim", foot="secondary")
    ez = lift + 0.66
    y = min(front_y(body, 0.43, ez, r=0.15), front_y(body, -0.43, ez, r=0.15))
    parts += eye_pair(m, 0.4, y, ez, 0.2)
    return parts


# ---------------------------------------------------------------- Walkers
def visor(m, y, z, w, h=0.5):
    return [box(m, "trim", "visor_plate", (w, 0.26, h), (0, y + 0.02, z)),
            box(m, "glow", "visor", (w * 0.86, 0.12, h * 0.52), (0, y - 0.12, z), bevel=False)]


def build_walker_hopper(m):
    """Stan's shoulders and head on a hip block and two reverse-knee legs (built in Stan's own units)."""
    # keep the head, chest, shoulder plates and spine; drop arms, legs and the two small eye lenses
    body = source(Q_MECH + "Stan.obj", m, "body", height=2.7, at=(0, 0, 3.0), tris=850,
                  keep=lambda c, s, t: c.z > 4.75 and abs(c.x) < 1.25 and t != 206,
                  classify={"tex": os.path.join(VENDOR, MECH_TEX + "Stan_Texture.png"), "trim_lum": 0.045, "primary_hint": "chromatic",
                            "grey_as": "primary", "midgrey_as": "primary", "smooth": 2})
    parts = [body]
    bmn, bmx = bbox([body])
    hz = bmn.z  # bottom of the kept torso
    parts.append(box(m, "secondary", "hip", (1.8, 1.25, 0.6), (0, 0.2, hz + 0.05)))
    hipz = hz - 0.1
    for sx in (-1, 1):
        x = sx * 0.62
        hip = (x, 0.15, hipz)
        knee = (sx * 0.8, 1.25, 1.75)   # knee bends BACK (the bot faces -Y): digitigrade
        ankle = (sx * 0.76, -0.1, 0.5)
        parts.append(sphere(m, "trim", "hip_joint", 0.36, hip, seg=8, rings=4))
        parts.append(strut(m, "primary", "thigh", hip, knee, 0.58, segs=1))
        parts.append(sphere(m, "trim", "knee", 0.34, knee, seg=8, rings=4))
        parts.append(strut(m, "secondary", "shin", knee, ankle, 0.48, segs=1))
        parts.append(box(m, "secondary", "ankle", (0.52, 0.52, 0.48), ankle))
        for k, ang in enumerate((-28, 0, 28)):  # three splayed toes
            a = math.radians(ang)
            tip = (ankle[0] + math.sin(a) * 0.75, ankle[1] - math.cos(a) * 0.75, 0.12)
            parts.append(strut(m, "trim" if ang == 0 else "primary", "toe", (ankle[0], ankle[1], 0.3), tip, 0.46, segs=1))
    vz = 4.72  # on the chest plate, under the small sensor head
    y = front_y(body, 0, vz, r=0.35)
    parts += visor(m, y, vz, 1.9, 0.88)
    return parts


def build_walker_brawler(m):
    """Mike's round torso (arms and legs cut off) on two short piston pillars with disc feet."""
    # keep head, chest, shoulder pads and balls, belly disc and hip plates; drop arms, legs and eye lenses
    body = source(Q_MECH + "Mike.obj", m, "body", at=(0, 0, 2.73), tris=950,
                  keep=lambda c, s, t: c.z > 2.95 and abs(c.x) < 1.2 and not (t == 206 and c.z > 4.8),
                  classify={"tex": os.path.join(VENDOR, MECH_TEX + "Mike_Texture.png"), "trim_lum": 0.045, "primary_hint": "chromatic",
                            "grey_as": "primary", "midgrey_as": "primary", "smooth": 2,
                            "region": [(lambda c, n, col: abs(c.x) > 0.88 and c.z > 3.6, "secondary")]})
    body.data.transform(Matrix.Translation((0, 0, -0.9)))  # short legs: top-heavy
    parts = [body]
    bmn, bmx = bbox([body])
    hipz = bmn.z + 0.05
    for sx in (-1, 1):
        x = sx * 0.72
        parts.append(cyl(m, "trim", "hip_drum", 0.38, 0.6, (x, 0.0, hipz), rot=(0, 90, 0), verts=10))
        parts.append(cyl(m, "primary", "pillar", 0.42, hipz - 0.45, (x, 0.0, (hipz + 0.45) / 2), verts=10))
        parts.append(cyl(m, "secondary", "piston_collar", 0.5, 0.3, (x, 0.0, hipz * 0.55), verts=10))
        parts.append(cyl(m, "secondary", "foot", 0.72, 0.42, (x, -0.1, 0.21), verts=12))
    vz = bmx.z - 0.5
    y = front_y(body, 0, vz, r=0.35)
    parts += visor(m, y, vz, 1.75, 0.72)
    return parts


def build_walker_trekker(m):
    """Robot Enemy torso (as stomper) on angled struts that end in small tread pods; shoulder lamp."""
    body = source("polypizza-quaternius-robot-enemy/quaternius-robot-enemy.glb", m, "body",
                  height=3.0, at=(0, 0, 0), tris=800,
                  classify={"matmap": [("^Eye$", "glow"), ("^Dark$", "secondary"), ("^Main$", "primary"), ("^Main2$", "primary"), ("^Edge$", "primary")]},
                  cut_z=1.6)
    body.data.transform(Matrix.Translation((0, 0, 0.05)))
    parts = [body]
    bmn, bmx = bbox([body])
    hipz = bmn.z + 0.1
    for sx in (-1, 1):
        hip = (sx * 0.55, 0.05, hipz)
        pod = (sx * 0.85, 0.0, 0.42)
        parts.append(box(m, "secondary", "hip", (0.5, 0.55, 0.4), hip))
        parts.append(strut(m, "primary", "strut", hip, (pod[0], pod[1], pod[2] + 0.3), 0.42))
        parts.append(box(m, "trim", "tread", (0.5, 1.45, 0.3), (pod[0], pod[1], 0.15)))
        parts.append(box(m, "primary", "pod", (0.62, 1.3, 0.42), (pod[0], pod[1], 0.45)))
        for k in (-1, 1):
            parts.append(cyl(m, "secondary", "hub", 0.15, 0.66, (pod[0], pod[1] + k * 0.45, 0.2), rot=(0, 90, 0), verts=8, bevel=False))
    vz = bmn.z + (bmx.z - bmn.z) * 0.62
    y = front_y(body, 0, vz, r=0.3)
    parts += visor(m, y, vz, 1.45, 0.42)
    parts.append(box(m, "secondary", "lamp_mount", (0.3, 0.3, 0.5), (-0.95, 0.1, bmx.z - 0.25)))
    parts.append(cyl(m, "trim", "lamp", 0.24, 0.3, (-0.95, -0.05, bmx.z + 0.05), rot=(90, 0, 0), verts=10))
    parts.append(cyl(m, "glow", "lamp_lens", 0.17, 0.08, (-0.95, -0.22, bmx.z + 0.05), rot=(90, 0, 0), verts=10, bevel=False))


# ---------------------------------------------------------------- Ice Belt and Rust Moon models added in slice 5
# Nine new models, three per family. Each one is a new CC0 source or a base mesh with a different
# counted feature: Orbiter ring count, Hauler front tool, Driftling tentacle count.
KAY = "kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf/"


def drop_islands(min_diag):
    """post= hook: delete loose bits (connected pieces whose bbox diagonal is under min_diag)
    left floating after a cut or a decimate. Bible 4.1: no tiny greebles."""
    def f(obj):
        bm = bmesh.new(); bm.from_mesh(obj.data)
        seen, kill = set(), []
        for v0 in bm.verts:
            if v0.index in seen:
                continue
            comp, st = [], [v0]
            seen.add(v0.index)
            while st:
                a = st.pop(); comp.append(a)
                for e in a.link_edges:
                    b = e.other_vert(a)
                    if b.index not in seen:
                        seen.add(b.index); st.append(b)
            co = [v.co for v in comp]
            diag = (Vector([max(c[i] for c in co) for i in range(3)]) - Vector([min(c[i] for c in co) for i in range(3)])).length
            if diag < min_diag:
                kill += comp
        if kill:
            bmesh.ops.delete(bm, geom=kill, context="VERTS")
        bm.to_mesh(obj.data); bm.free()
    return f


def centre_of(obj):
    mn, mx = bbox([obj])
    return (mn + mx) / 2, mn, mx


def lens_front(m, core, z, r_plate, r_lens, verts=16, cap=True):
    """Orbiter lens: dark plate, glow disc, optional glass cap, on the -Y face at height z."""
    y = front_y(core, 0, z, r=r_plate * 0.6)
    parts = [cyl(m, "trim", "lens_plate", r_plate, 0.24, (0, y + 0.02, z), rot=(90, 0, 0), verts=verts),
             cyl(m, "glow", "lens", r_lens, 0.12, (0, y - 0.12, z), rot=(90, 0, 0), verts=verts, bevel=False)]
    if cap:
        parts.append(sphere(m, "glass", "lens_cap", r_lens * 1.2, (0, y - 0.1, z), scale=(1, 0.42, 1), seg=12, rings=6))
    return parts


# ---------------------------------------------------------------- Orbiters (counted feature: rings)
def build_orbiter_pip(m):
    """Small round core inside FOUR rings (a flat wide one, two latitude hoops, one face hoop), stubby top fin. New CC0 source."""
    core = source(Q_USK + "Pickup Sphere.glb", m, "core", height=3.0, at=(0, 0, 0.5), tris=700,
                  cut=lambda c, n: (c - Vector((0, 0, 2.0))).length > 1.25,  # keep the sphere, drop the orbiting chunks
                  classify={"trim_lum": 0.03, "smooth": 1, "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "primary"})
    c, mn, mx = centre_of(core)
    r = (mx.x - mn.x) / 2
    parts = [core]
    parts += lens_front(m, core, c.z, r * 0.6, r * 0.38)
    # FOUR rings, an atom: one wide flat ring, two latitude hoops hugging the sphere, one hoop around the face
    parts.append(torus(m, "secondary", "ring", r * 1.65, r * 0.125, (0, 0, c.z), rot=(10, 0, 0), major=28, minor=6, scale=(1, 1, 0.7)))
    parts.append(torus(m, "primary", "ring_top", r * 0.84, r * 0.13, (0, 0, c.z + r * 0.66), rot=(0, 0, 0), major=18, minor=5))
    parts.append(torus(m, "primary", "ring_low", r * 0.84, r * 0.13, (0, 0, c.z - r * 0.66), rot=(0, 0, 0), major=18, minor=5))
    parts.append(torus(m, "secondary", "ring_face", r * 1.22, r * 0.125, (0, 0, c.z), rot=(90, 0, 0), major=24, minor=5))
    parts.append(box(m, "trim", "fin", (r * 0.3, r * 0.9, r * 0.55), (0, r * 0.25, mx.z + r * 0.12), rot=(-20, 0, 0)))
    parts.append(cyl(m, "trim", "thruster", r * 0.32, r * 0.35, (0, 0, mn.z - r * 0.1), verts=10))
    parts.append(torus(m, "glow", "thruster_glow", r * 0.26, r * 0.05, (0, 0, mn.z - r * 0.28), major=12, minor=5))
    return parts


def build_orbiter_gyro(m):
    """EyeDrone core (base mesh of orbiter_lens) inside THREE gimbal rings."""
    core = source(Q_SCIFI + "Enemy_EyeDrone.gltf", m, "core", height=1.7, at=(0, 0, 0.65), tris=600,
                  classify={"trim_lum": 0.04, "smooth": 2, "grey_as": "primary", "midgrey_as": "primary"})
    parts = [core]
    zc = 1.5
    parts += lens_front(m, core, zc, 0.58, 0.42)
    parts.append(torus(m, "secondary", "ring_a", 1.3, 0.11, (0, 0, zc), rot=(14, 0, 0), major=24, minor=6))
    parts.append(torus(m, "primary", "ring_b", 1.5, 0.11, (0, 0, zc), rot=(90, 0, 42), major=24, minor=6))
    parts.append(torus(m, "secondary", "ring_c", 1.4, 0.11, (0, 0, zc), rot=(90, 0, -42), major=24, minor=6))
    parts.append(cyl(m, "trim", "thruster", 0.3, 0.35, (0, 0, 0.55), verts=12))
    parts.append(torus(m, "glow", "thruster_glow", 0.24, 0.05, (0, 0, 0.36), major=12, minor=5))
    return parts


def build_orbiter_shard(m):
    """Pickup Sphere core inside ONE SHATTERED ring: six chunky shards on a tilted circle (zero solid rings).
    Art-director pass: the source's own chunks sat at the corners of a cube and read as a caged drone, not as
    an Orbiter (bible 4.1: sphere inside tilted rings). They are dropped; the shards now trace a broken ring."""
    cls = {"trim_lum": 0.03, "smooth": 1, "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "primary"}
    core = source(Q_USK + "Pickup Sphere.glb", m, "core", height=3.0, at=(0, 0, 0.5), tris=700,
                  cut=lambda c, n: (c - Vector((0, 0, 2.0))).length > 1.25, classify=cls)
    c, mn, mx = centre_of(core)
    r = (mx.x - mn.x) / 2
    parts = [core]
    parts += lens_front(m, core, c.z, r * 0.64, r * 0.45)
    R = (mx.x - mn.x) / 2 * 1.75
    # rolled like a planet's ring, so the hoop shows from the front
    tilt = Matrix.Translation(c) @ Euler((math.radians(18), math.radians(-28), 0)).to_matrix().to_4x4()
    # one faceted hoop cut into six arcs: three long ones and three short ones set a little
    # inside and lower, as if knocked loose (all Secondary: in Primary they merged with the core). Gaps sit dead ahead and astern so the lens stays clear.
    for slot, keep_even, span, scale, drop in (("secondary", True, 26, 1.0, 0.0), ("secondary", False, 19, 0.9, -0.1)):
        bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=R * 0.17, major_segments=36, minor_segments=4)
        o = bpy.context.active_object

        def gone(cc, n, keep_even=keep_even, span=span):
            deg = math.degrees(math.atan2(cc.y, cc.x)) % 360
            k = int(deg // 60)
            return (k % 2 == 0) != keep_even or abs(deg - (k * 60 + 30)) > span
        delete_faces(o, gone)
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data); bm.free()
        inner = [p.index for p in o.data.polygons if p.normal.x * p.center.x + p.normal.y * p.center.y < -1e-4]
        o.data.transform(tilt @ Matrix.Translation((0, 0, drop * R)) @ Matrix.Diagonal((scale, scale, 1.25, 1)))
        _finish_part(o, slot, m, "shards", bevel=False, smooth=False)
        o.data.materials.append(m["primary"])  # two-tone shards: faces turned toward the core are body blue
        for i in inner:
            o.data.polygons[i].material_index = 1
        parts.append(o)
    parts.append(cyl(m, "trim", "crown", r * 0.35, r * 0.3, (0, 0, mx.z + r * 0.05), verts=8))
    parts.append(cyl(m, "trim", "thruster", r * 0.34, r * 0.35, (0, 0, mn.z - r * 0.1), verts=10))
    parts.append(torus(m, "glow", "thruster_glow", r * 0.27, r * 0.05, (0, 0, mn.z - r * 0.28), major=12, minor=5))
    parts.append(sphere(m, "glow", "crown_tip", r * 0.15, (0, 0, mx.z + r * 0.3), seg=8, rings=5))
    return parts


# ---------------------------------------------------------------- Haulers (counted feature: front tool)
def build_hauler_scooper(m):
    """KayKit spacetruck cab on treads with a front SCOOP bucket. New CC0 source."""
    body = source(KAY + "spacetruck.gltf", m, "body", include=["^spacetruck$"], depth=3.0, at=(0, 0.3, 0.8), tris=700,
                  classify={"trim_lum": 0.03, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "primary",
                            # one paint for the whole cab; amber lives on the scoop, roof and hubs
                            "region": [(lambda c, n, col: luminance(col) >= 0.03, "primary")]})
    parts = [body]
    parts += treads(m, 3.2, 1.9, 0.8, z=0.0, gap=0.05)
    bmn, bmx = bbox([body])
    yf = bmn.y
    # scoop: floor, back, two cheeks, lip strip
    parts.append(box(m, "secondary", "scoop_floor", (2.5, 0.8, 0.18), (0, yf - 0.6, 0.25), rot=(8, 0, 0)))
    parts.append(box(m, "secondary", "scoop_back", (2.5, 0.2, 1.05), (0, yf - 0.15, 0.72), rot=(-14, 0, 0)))
    for sx in (-1, 1):
        parts.append(box(m, "secondary", "scoop_cheek", (0.2, 0.8, 0.8), (sx * 1.2, yf - 0.5, 0.55)))
        parts.append(box(m, "trim", "scoop_arm", (0.24, 0.9, 0.24), (sx * 0.75, yf + 0.2, 0.95), rot=(-25, 0, 0)))
    parts.append(box(m, "glow", "scoop_lip", (2.3, 0.12, 0.16), (0, yf - 1.02, 0.32), bevel=False))
    parts.append(box(m, "secondary", "roof", (1.1, 1.0, 0.12), (0, (bmn.y + bmx.y) / 2 - 0.35, bmx.z - 0.02)))
    y = front_y(body, -0.45, bmx.z - 0.45, r=0.35)
    parts.append(box(m, "trim", "cab_plate", (0.95, 0.12, 0.5), (-0.45, y - 0.02, bmx.z - 0.5)))
    parts.append(box(m, "glow", "cab_light", (0.8, 0.1, 0.34), (-0.45, y - 0.1, bmx.z - 0.5), bevel=False))
    return parts


def build_hauler_lifter(m):
    """KayKit spacetruck_large on treads with a front FORK mast (two tines)."""
    body = source(KAY + "spacetruck_large.gltf", m, "body", include=["^spacetruck_large$"], depth=3.1, at=(0, 0.4, 0.6), tris=800,
                  classify={"trim_lum": 0.03, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "primary",
                            "region": [(lambda c, n, col: luminance(col) >= 0.03, "primary")]})
    parts = [body]
    parts += treads(m, 3.5, 1.9, 0.8, z=0.0, gap=0.05)
    bmn, bmx = bbox([body])
    yf = bmn.y - 0.25
    mast = []
    for sx in (-1, 1):
        mast.append(box(m, "trim", "mast_rail", (0.24, 0.24, 2.3), (sx * 0.75, yf, 1.3)))
        mast.append(box(m, "secondary", "tine", (0.32, 1.0, 0.22), (sx * 0.55, yf - 0.5, 0.35)))
    mast.append(box(m, "secondary", "carriage", (1.8, 0.22, 0.9), (0, yf - 0.12, 0.75)))
    mast.append(box(m, "trim", "mast_top", (1.74, 0.26, 0.3), (0, yf, 2.4)))
    mast.append(box(m, "glow", "mast_lamp", (1.3, 0.1, 0.2), (0, yf - 0.16, 2.4), bevel=False))
    mast.append(box(m, "secondary", "roof_stripe", (1.3, 0.5, 0.12), (0, bmx.y - 0.6, bmx.z - 0.02)))
    parts += mast
    y = front_y(body, 0.5, bmx.z - 0.5, r=0.35)
    parts.append(box(m, "trim", "cab_plate", (0.85, 0.12, 0.5), (0.5, y - 0.02, bmx.z - 0.55)))
    parts.append(box(m, "glow", "cab_light", (0.8, 0.1, 0.4), (0.5, y - 0.1, bmx.z - 0.55), bevel=False))
    return parts


def build_hauler_driller(m):
    """Quaternius rover body (the third rover in the kit) on treads with a front core DRILL."""
    body = source(Q_USK + "Rover.glb", m, "body", include=["^Rover_1$"], depth=2.7, at=(0, 0.3, 0.8), tris=1000,
                  cut_above=2.3, post=drop_islands(0.3),  # drop the mast and dish on the roof, and the bits they leave
                  classify={"trim_lum": 0.02, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "secondary",
                            "region": [(lambda c, n, col: c.z < 1.0 and luminance(col) < 0.2, "secondary")]})
    parts = [body]
    parts += treads(m, 3.0, 2.0, 0.8, z=0.0, gap=0.05)
    bmn, bmx = bbox([body])
    yf = bmn.y + 0.3  # the drill housing sits in the nose
    zc = 1.05
    parts.append(box(m, "primary", "drill_housing", (1.3, 0.5, 1.1), (0, yf - 0.15, zc)))
    parts.append(cyl(m, "trim", "drill_collar", 0.62, 0.3, (0, yf - 0.52, zc), rot=(90, 0, 0), verts=12))
    parts.append(cyl(m, "secondary", "drill_bit", 0.56, 0.8, (0, yf - 1.05, zc), rot=(90, 0, 0), verts=8, r2=0.12))
    parts.append(torus(m, "glow", "drill_glow", 0.6, 0.07, (0, yf - 0.7, zc), rot=(90, 0, 0), major=16, minor=4))
    y = front_y(body, 0.55, bmx.z - 0.45, r=0.3)
    parts.append(box(m, "trim", "cab_plate", (0.85, 0.12, 0.42), (0.55, y + 0.02, bmx.z - 0.45)))
    parts.append(box(m, "glow", "cab_light", (0.7, 0.1, 0.28), (0.55, y - 0.06, bmx.z - 0.45), bevel=False))
    return parts


# ---------------------------------------------------------------- Driftlings (counted feature: tentacles)
def build_driftling_lantern(m):
    """KayKit lander_B dome (legs cut off) with FOUR thick tentacles. New CC0 source."""
    body = source(KAY + "lander_B.gltf", m, "body", width=2.3, at=(0, 0, 1.4), tris=800, cut_z=1.85,
                  classify={"trim_lum": 0.03, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "secondary"})
    parts = [body]
    bmn, bmx = bbox([body])
    ez = bmn.z + (bmx.z - bmn.z) * 0.33
    parts += eye_pair(m, 0.36, front_y(body, 0, ez, r=0.5), ez, 0.16, shape="oval")
    parts.append(cyl(m, "trim", "belly", 0.75, 0.25, (0, 0, bmn.z - 0.05), verts=12))
    parts += tentacles(m, 4, bmn.z, 1.75, 0.5, slots=("primary", "secondary"), sway=0.35, curl=0.25, r0=0.24, seg=3, start=45, tip_slot="glow")
    return parts


def build_driftling_bell(m):
    """Quaternius geodesic dome as a faceted bell with SEVEN tentacles. New CC0 source."""
    bell = source(Q_USK + "Geodesic Dome.glb", m, "bell", width=2.5, at=(0, 0, 1.85), tris=560,
                  classify={"trim_lum": 0.03, "primary_hint": "light", "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "secondary"})
    parts = [bell]
    bmn, bmx = bbox([bell])
    parts.append(sphere(m, "secondary", "belly", 0.95, (0, 0, bmn.z + 0.05), scale=(1, 1, 0.45), seg=14, rings=6))
    ez = bmn.z + 0.42
    parts += eye_pair(m, 0.37, front_y(bell, 0, ez, r=0.4), ez, 0.17, shape="oval")
    parts.append(sphere(m, "glass", "crown", 0.36, (0, 0, bmx.z - 0.08), seg=10, rings=5, cut_below=-0.1))
    parts.append(sphere(m, "glow", "crown_core", 0.18, (0, 0, bmx.z + 0.02), seg=8, rings=4))
    parts += tentacles(m, 7, bmn.z - 0.1, 1.8, 0.75, slots=("primary",), sway=0.25, curl=0.32, r0=0.16, seg=2, joint_slot="secondary", tip_slot="trim", twist=0.3)
    return parts


def build_driftling_bloom(m):
    """Quaternius Tree Blob under a bell dome: FOUR long tendrils plus four short inner tentacles (eight in
    all) and a bud of six petals on the crown. New CC0 source.
    Art-director pass: without a dome it read as a little figure with arms and a flower hat. It now has the
    family's bell (bible 4.1: dome with hanging tentacles), wide enough that the tendrils hang from under it,
    and the eyes sit on the bell's front as on driftling_jelly."""
    # the tendrils' planted feet are cut off (capped) and the tendrils pulled in, so they hang instead of stand
    body = source(Q_USK + "Tree Blob.glb", m, "body", height=3.0, at=(0, 0, 0), tris=600, post=drop_islands(0.15),
                  xyscale=0.72, cut_z=1.05,
                  classify={"trim_lum": 0.02, "grey_as": "primary", "midgrey_as": "primary", "chroma_as": "primary",
                            "region": [(lambda c, n, col: True, "primary"), (lambda c, n, col: c.z < 0.9, "secondary")]})
    parts = [body]
    bmn, bmx = bbox([body])
    top = bmx.z
    rim, br, bz = top - 1.2, 1.0, 1.15  # a tall bell that swallows the blob's shoulders: only the tendrils hang out
    parts.append(sphere(m, "primary", "bell", br, (0, 0, rim), scale=(1, 1, bz), seg=14, rings=8, cut_below=0.0))
    parts.append(torus(m, "trim", "collar", br - 0.02, 0.07, (0, 0, rim + 0.02), major=14, minor=4))
    ctop = rim + br * bz
    for k in range(6):
        a = math.radians(90 + k * 60)
        parts.append(sphere(m, "secondary", "petal", 0.34, (math.cos(a) * 0.4, math.sin(a) * 0.4, ctop + 0.02),
                            scale=(0.5, 0.9, 1.2), rot=(0, 20, math.degrees(a)), seg=8, rings=4))
    parts.append(sphere(m, "glass", "crown", 0.34, (0, 0, ctop - 0.08), seg=12, rings=6, cut_below=-0.2))
    parts.append(sphere(m, "glow", "core", 0.18, (0, 0, ctop), seg=8, rings=4))
    ez = rim + 0.42
    ey = -br * math.sqrt(max(0.0, 1 - (0.42 / (br * bz)) ** 2 - (0.3 / br) ** 2))
    parts += eye_pair(m, 0.3, ey - 0.02, ez, 0.16, shape="oval")
    parts += tentacles(m, 4, bmn.z + 0.6, 1.3, 0.22, slots=("primary", "secondary"), sway=0.12, curl=0.1, r0=0.15, seg=2, start=45, tip_slot="trim", twist=0.5)
    return parts


ROSTER = {
    # name: (family, model, rarity, height, tri budget, builder, pivots)
    "scuttler_rustback": ("scuttlers", "rustback", "common", 2.5, 2000, build_scuttler_rustback, {}),
    "scuttler_platebug": ("scuttlers", "platebug", "uncommon", 2.5, 2000, build_scuttler_platebug, {}),
    "scuttler_spindle": ("scuttlers", "spindle", "rare", 2.5, 2000, build_scuttler_spindle, {}),
    "scuttler_pincer": ("scuttlers", "pincer", "epic", 2.5, 2000, build_scuttler_pincer, {}),
    "scuttler_dishback": ("scuttlers", "dishback", "legendary", 2.5, 2000, build_scuttler_dishback, {}),
    "orbiter_lens": ("orbiters", "lens", "uncommon", 3.0, 2000, build_orbiter_lens, {"ring": (0, 0, 1.5)}),
    "orbiter_halo": ("orbiters", "halo", "rare", 3.0, 2000, build_orbiter_halo, {"ring_a": (0, 0, 1.5), "ring_b": (0, 0, 1.5)}),
    "walker_strider": ("walkers", "strider", "legendary", 4.5, 4000, build_walker_strider, {}),
    "walker_stomper": ("walkers", "stomper", "common", 4.5, 2000, build_walker_stomper, {}),
    "walker_hopper": ("walkers", "hopper", "uncommon", 4.5, 2000, build_walker_hopper, {}),
    "walker_brawler": ("walkers", "brawler", "rare", 4.5, 2000, build_walker_brawler, {}),
    "walker_trekker": ("walkers", "trekker", "epic", 4.5, 2000, build_walker_trekker, {}),
    "driftling_jelly": ("driftlings", "jelly", "rare", 3.5, 2000, build_driftling_jelly, {}),
    "driftling_wisp": ("driftlings", "wisp", "epic", 3.5, 2000, build_driftling_wisp, {}),
    "hauler_dozer": ("haulers", "dozer", "uncommon", 3.0, 2000, build_hauler_dozer, {}),
    "hauler_grabber": ("haulers", "grabber", "rare", 3.0, 2000, build_hauler_grabber, {"arm": (-0.75, -1.3, 1.5)}),
    "sentinel_warden": ("sentinels", "warden", "epic", 5.0, 2000, build_sentinel_warden, {}),
    "sentinel_beacon": ("sentinels", "beacon", "rare", 5.0, 2000, build_sentinel_beacon, {}),
    "bolt9": ("characters", "bolt9", None, 5.0, 3000, build_bolt9, {}),
    "kz4": ("characters", "kz4", None, 4.0, 3000, build_kz4, {}),
        "orbiter_pip": ("orbiters", "pip", "common", 3.0, 2000, build_orbiter_pip, {"ring": (0, 0, 2.0), "ring_top": (0, 0, 2.0), "ring_low": (0, 0, 2.0), "ring_face": (0, 0, 2.0)}),
    "orbiter_gyro": ("orbiters", "gyro", "epic", 3.0, 2000, build_orbiter_gyro, {"ring_a": (0, 0, 1.5), "ring_b": (0, 0, 1.5), "ring_c": (0, 0, 1.5)}),
    "orbiter_shard": ("orbiters", "shard", "legendary", 3.0, 2000, build_orbiter_shard, {"shards": (0, 0, 2.0)}),
    "hauler_scooper": ("haulers", "scooper", "common", 3.0, 2000, build_hauler_scooper, {}),
    "hauler_lifter": ("haulers", "lifter", "epic", 3.0, 2000, build_hauler_lifter, {}),
    "hauler_driller": ("haulers", "driller", "legendary", 3.0, 2000, build_hauler_driller, {}),
    "driftling_lantern": ("driftlings", "lantern", "common", 3.5, 2000, build_driftling_lantern, {}),
    "driftling_bell": ("driftlings", "bell", "uncommon", 3.5, 2000, build_driftling_bell, {}),
    "driftling_bloom": ("driftlings", "bloom", "legendary", 3.5, 2000, build_driftling_bloom, {}),
}


def build(name):
    fam, model, rarity, height, budget, fn, pivots = ROSTER[name]
    reset()
    if fam == "characters":
        pair, glow = CH[model], CH[model]["glow"]
    else:
        pair, glow = FAM[fam]["models"][model], R[rarity]
    mats = make_slot_materials(pair, glow)
    parts = fn(mats)
    sources = sorted({p.get("hb_source") for p in parts if p.get("hb_source")})
    objs = finish(parts, {"height": height, "pivots": pivots})
    tris = sum(tri_count(o) for o in objs)
    path = export(objs, name)
    kb = os.path.getsize(path) / 1024
    info = {"name": name, "file": os.path.relpath(path, ART), "family": fam, "model": model,
            "rarity": rarity, "height": height, "tris": tris, "tri_budget": budget,
            "kb": round(kb, 1), "objects": sorted(o.name for o in objs), "sources": sources,
            "primary": pair["primary"], "secondary": pair["secondary"], "glow": glow}
    print("BUILT", json.dumps(info))
    if tris > budget:
        print("WARN over budget", name, tris, budget)
    return info


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    names = argv or list(ROSTER)
    os.makedirs(OUT, exist_ok=True)
    logp = os.path.join(OUT, "build_log.json")
    log = json.load(open(logp)) if os.path.exists(logp) else {}
    for n in names:
        log[n] = build(n)
    log = {k: log[k] for k in ROSTER if k in log}
    with open(logp, "w") as f:
        json.dump(log, f, indent=2)


if __name__ == "__main__":
    main()
