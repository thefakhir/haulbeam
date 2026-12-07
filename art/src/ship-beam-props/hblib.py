# Haulbeam restyle helpers for the ship-beam-props family.
# Runs inside Blender 5.3 (headless). No randomness except seeded random.Random.
import bpy, bmesh, json, math, os, colorsys, random, re
from mathutils import Vector, Matrix, Euler

ART = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
VENDOR = ART + "/vendor"
PACKS = {
    # pack key -> (folder pattern for one model, extension)
    "ksk": VENDOR + "/kenney-space-kit/extracted/Models/{}.obj",
    "kss": VENDOR + "/kenney-space-station-kit/extracted/Models/GLB format/{}.glb",
    "kkb": VENDOR + "/kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf/{}.gltf",
    "kbc": VENDOR + "/kenney-blocky-characters/extracted/Models/GLB format/{}.glb",
}
SLOTS = ["primary", "secondary", "trim", "glow", "glass"]
SLOT_INDEX = {s: i for i, s in enumerate(SLOTS)}
NAME_TO_SLOT = {"HB_Primary": "primary", "HB_Secondary": "secondary", "HB_Trim": "trim", "HB_Glow": "glow", "HB_Glass": "glass"}


def load_palette():
    with open(ART + "/design/palette.json") as f:
        return json.load(f)


def hex_srgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h):
    return tuple(srgb_to_lin(c) for c in hex_srgb(h))


def source_path(pack, name):
    return PACKS[pack].format(name)


# ---------------------------------------------------------------- scene

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.objects):
        for x in list(coll):
            coll.remove(x)


def make_slot_materials(pal, colours):
    """Create the five HB_ materials. colours: slot -> hex (overrides palette defaults)."""
    mats = []
    for s in SLOTS:
        d = pal["slots"][s]
        m = bpy.data.materials.new(d["name"])
        hx = colours.get(s, d["hex"])
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*hex_lin(hx), 1)
        bsdf.inputs["Roughness"].default_value = colours.get(s + "_rough", d["roughness"])
        bsdf.inputs["Metallic"].default_value = colours.get(s + "_metal", d["metallic"])
        if s == "glow":
            bsdf.inputs["Emission Color"].default_value = (*hex_lin(hx), 1)
            bsdf.inputs["Emission Strength"].default_value = d["emissiveStrength"]
        if s == "glass":
            bsdf.inputs["Alpha"].default_value = d["alpha"]
        m["hb_hex"] = hx
        mats.append(m)
    return mats


# ---------------------------------------------------------------- import + classify

def _image_sampler(mat):
    """Return f(u,v)->(r,g,b) sRGB 0..1 if material base colour comes from an image, else None."""
    if not mat or not mat.node_tree:
        return None
    for n in mat.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            img = n.image
            w, h = img.size
            px = list(img.pixels[:])  # byte images: sRGB-encoded floats
            ch = img.channels

            def f(u, v, px=px, w=w, h=h, ch=ch):
                x = min(w - 1, max(0, int((u % 1.0) * w)))
                y = min(h - 1, max(0, int((v % 1.0) * h)))
                i = (y * w + x) * ch
                return (px[i], px[i + 1], px[i + 2])
            return f
    return None


def _mat_colour(mat):
    if not mat or not mat.node_tree:
        return (1, 1, 1)
    b = mat.node_tree.nodes.get("Principled BSDF")
    if not b:
        return (1, 1, 1)
    c = b.inputs["Base Color"].default_value
    return (c[0], c[1], c[2])


def import_source(pack, name):
    before = set(bpy.data.objects)
    p = source_path(pack, name)
    if p.endswith(".obj"):
        bpy.ops.wm.obj_import(filepath=p)
    else:
        bpy.ops.import_scene.gltf(filepath=p)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    # flatten hierarchy, keep world transforms
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = f"src_{pack}_{name}"
    return ob


def face_info(ob):
    """Per-face list of dicts: rgb (sRGB 0..1), mat name, area, normal, centre."""
    me = ob.data
    uv = me.uv_layers.active
    samplers = {}
    out = []
    for p in me.polygons:
        mat = ob.material_slots[p.material_index].material if ob.material_slots else None
        key = mat.name if mat else ""
        if key not in samplers:
            samplers[key] = _image_sampler(mat)
        s = samplers[key]
        if s and uv:
            us = [uv.data[li].uv for li in p.loop_indices]
            u = sum(x.x for x in us) / len(us)
            v = sum(x.y for x in us) / len(us)
            rgb = s(u, v)
        else:
            rgb = _mat_colour(mat)
        out.append({"rgb": rgb, "mat": re.sub(r"\.\d+$", "", key), "area": p.area,
                    "n": p.normal.copy(), "c": p.center.copy()})
    return out


def hsv(rgb):
    h, s, v = colorsys.rgb_to_hsv(*rgb)
    return h * 360, s, v


def classify(info, rules, default, bbox):
    zlo, zhi = bbox[0].z, bbox[1].z
    for r in rules:
        h, s, v = hsv(info["rgb"])
        ok = True
        if "mat" in r and not re.search(r["mat"], info["mat"]):
            ok = False
        if ok and "hue" in r:
            lo, hi = r["hue"]
            ok = (lo <= h <= hi) if lo <= hi else (h >= lo or h <= hi)
        if ok and "sat" in r:
            ok = r["sat"][0] <= s <= r["sat"][1]
        if ok and "val" in r:
            ok = r["val"][0] <= v <= r["val"][1]
        if ok and "nz" in r:
            ok = r["nz"][0] <= info["n"].z <= r["nz"][1]
        if ok and "zf" in r:
            zf = (info["c"].z - zlo) / max(1e-6, zhi - zlo)
            ok = r["zf"][0] <= zf <= r["zf"][1]
        if ok and "box" in r:  # world-space axis-aligned box (min xyz, max xyz) on face centre
            a, b = r["box"]
            ok = all(a[i] <= info["c"][i] <= b[i] for i in range(3))
        if ok:
            return r["slot"]
    return default


def bbox_world(objs):
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            mn = Vector(map(min, mn, w))
            mx = Vector(map(max, mx, w))
    return mn, mx


def dump_colours(ob):
    info = face_info(ob)
    tot = sum(i["area"] for i in info) or 1
    buckets = {}
    for i in info:
        q = "#%02X%02X%02X" % tuple(int(round(c * 255)) for c in i["rgb"])
        k = (i["mat"], q)
        buckets[k] = buckets.get(k, 0) + i["area"]
    for (m, q), a in sorted(buckets.items(), key=lambda x: -x[1]):
        h, s, v = hsv(hex_srgb(q))
        print(f"  DUMP {ob.name:34s} mat={m:14s} {q} h={h:5.1f} s={s:.2f} v={v:.2f} area={100*a/tot:5.1f}%")


def apply_slots(ob, mats, rules, default):
    """Replace ob materials with the five slots, faces classified by rules."""
    info = face_info(ob)
    bb = bbox_world([ob])
    slots = [classify(i, rules, default, bb) for i in info]
    ob.data.materials.clear()
    for m in mats:
        ob.data.materials.append(m)
    for p, s in zip(ob.data.polygons, slots):
        p.material_index = SLOT_INDEX[s]
    # UVs are not needed any more (no textures): drop them to save bytes/splits
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])
    for a in [a for a in ob.data.attributes if a.name.lower().startswith(("col", "color")) and not a.name.startswith(".")]:
        ob.data.attributes.remove(a)


def set_slot(ob, mats, slot):
    ob.data.materials.clear()
    for m in mats:
        ob.data.materials.append(m)
    for p in ob.data.polygons:
        p.material_index = SLOT_INDEX[slot]
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])


def xform(ob, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    s = scale if isinstance(scale, (tuple, list)) else (scale, scale, scale)
    m = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4() @ Matrix.Diagonal((*s, 1))
    ob.data.transform(m)
    ob.data.update()


def centre_source(ob):
    """Move a source so its bbox centre is at x=y=0 and its base at z=0."""
    mn, mx = bbox_world([ob])
    ob.data.transform(Matrix.Translation(Vector((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z))))
    ob.data.update()


def fit_source(ob, size, axis="max"):
    """Uniformly scale a centred source so a dimension equals size."""
    mn, mx = bbox_world([ob])
    d = mx - mn
    cur = {"x": d.x, "y": d.y, "z": d.z, "max": max(d), "xy": max(d.x, d.y)}[axis]
    ob.data.transform(Matrix.Diagonal((size / cur,) * 3 + (1,)))
    ob.data.update()


# ---------------------------------------------------------------- procedural add-ons (bmesh)

def new_obj(name, bm, mats, slot):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    set_slot(ob, mats, slot)
    return ob


def prim_box(size, loc=(0, 0, 0), rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4() @ Matrix.Diagonal((*size, 1))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def prim_cyl(r1, r2, depth, seg=16, loc=(0, 0, 0), rot=(0, 0, 0), cap=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=depth)
    m = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def prim_torus(R, r, seg=32, rseg=6, loc=(0, 0, 0), rot=(0, 0, 0), arc=360.0, flat=1.0):
    """Torus (or arc) in XY plane. flat scales the tube in Z (flat ring strip)."""
    bm = bmesh.new()
    full = abs(arc - 360) < 1e-6
    n = seg if full else seg + 1
    rings = []
    for i in range(n):
        a = math.radians(arc) * i / seg
        ring = []
        for j in range(rseg):
            b = 2 * math.pi * j / rseg
            rr = R + r * math.cos(b)
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), r * math.sin(b) * flat)))
        rings.append(ring)
    for i in range(seg if full else seg):
        a, b2 = rings[i], rings[(i + 1) % n]
        for j in range(rseg):
            bm.faces.new((a[j], a[(j + 1) % rseg], b2[(j + 1) % rseg], b2[j]))
    if not full:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    m = Matrix.Translation(Vector(loc)) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def prim_ico(radius, subdiv=1, loc=(0, 0, 0), scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    m = Matrix.Translation(Vector(loc)) @ Matrix.Diagonal((*scale, 1))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def join(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


# ---------------------------------------------------------------- torn edge

def torn_cut(ob, mats, p0, p1, depth_dir, teeth=7, amp=0.25, seed=1, thickness=50.0):
    """Cut away everything on the far side of a jagged line p0->p1 (in the XY plane of the cut),
    extruded along depth_dir. New cut faces become HB_Trim.
    p0, p1: points (Vector) on the cut line; the side kept is where `keep` normal points.
    """
    rng = random.Random(seed)
    p0, p1 = Vector(p0), Vector(p1)
    d = Vector(depth_dir).normalized()
    line = p1 - p0
    side = line.cross(d).normalized()  # cutter extends toward +side
    pts = []
    for i in range(teeth * 2 + 1):
        t = i / (teeth * 2)
        off = amp * (1 if i % 2 else -0.3) * (0.6 + 0.8 * rng.random())
        pts.append(p0 + line * t + side * off)
    ext = line.normalized() * 10.0
    pts = [pts[0] - ext] + pts + [pts[-1] + ext]
    far = [p + side * thickness for p in reversed(pts)]
    poly = pts + far
    bm = bmesh.new()
    lo = [bm.verts.new(p - d * thickness) for p in poly]
    hi = [bm.verts.new(p + d * thickness) for p in poly]
    n = len(poly)
    bm.faces.new(lo)
    bm.faces.new(list(reversed(hi)))
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cutter = new_obj("cutter", bm, mats, "trim")
    mod = ob.modifiers.new("torn", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = cutter
    mod.solver = "EXACT"
    mod.use_hole_tolerant = True
    mod.material_mode = "INDEX"
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


# ---------------------------------------------------------------- finishing

def clean(ob, dist=1e-4):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=dist * 0.1)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def tri_count(objs):
    n = 0
    for o in objs:
        dg = bpy.context.evaluated_depsgraph_get()
        me = o.evaluated_get(dg).to_mesh()
        me.calc_loop_triangles()
        n += len(me.loop_triangles)
        o.evaluated_get(dg).to_mesh_clear()
    return n


def bevel(ob, width, segments=2, angle=30.0):
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = True
    mod.miter_outer = "MITER_ARC"
    mod.use_clamp_overlap = True
    return mod


def apply_mods(ob):
    bpy.context.view_layer.objects.active = ob
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def shade(ob, angle=30.0):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle), keep_sharp_edges=True)


def bake_vertex_shade(ob):
    """Grayscale linear vertex colour 'Col': convex 1.00, flat 0.90, crevice/underside 0.72 (bible 3.2)."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    # convexity per vertex using position-merged neighbourhood (flat-shaded meshes have split verts? no: bmesh shares verts)
    conv = {}
    for v in bm.verts:
        if not v.link_edges:
            conv[v.index] = 0.0
            continue
        n = v.normal
        acc = 0.0
        for e in v.link_edges:
            o = e.other_vert(v)
            dv = v.co - o.co
            L = dv.length
            if L > 1e-9:
                acc += n.dot(dv / L)
        conv[v.index] = acc / len(v.link_edges)
    vals = []
    for f in bm.faces:
        under = max(0.0, min(1.0, (-f.normal.z - 0.3) / 0.5))
        for l in f.loops:
            c = conv[l.vert.index]
            if c > 0.06:
                val = 0.90 + 0.10 * min(1.0, (c - 0.06) / 0.25)
            elif c < -0.06:
                val = 0.90 - 0.18 * min(1.0, (-c - 0.06) / 0.25)
            else:
                val = 0.90
            val = val * (1 - under) + 0.72 * under
            vals.append((l.index, val))
    bm.free()
    if "Col" in me.attributes:
        me.attributes.remove(me.attributes["Col"])
    attr = me.attributes.new("Col", "FLOAT_COLOR", "CORNER")
    for li, val in vals:
        attr.data[li].color = (val, val, val, 1.0)
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find("Col")


def separate_by_slot(ob, names):
    """Split into one object per slot; names: slot -> part name. Returns list of objects."""
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")
    parts = [o for o in bpy.context.scene.objects if o.type == "MESH" and (o == ob or o.name.startswith(ob.name))]
    result = []
    for o in parts:
        used = sorted({p.material_index for p in o.data.polygons})
        if not used:
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        mat = o.data.materials[used[0]]
        slot = NAME_TO_SLOT[re.sub(r"\.\d+$", "", mat.name)]
        o.data.materials.clear()
        o.data.materials.append(mat)
        for p in o.data.polygons:
            p.material_index = 0
        o.name = f"{slot}_{names.get(slot, 'body')}"
        o.data.name = o.name + "_mesh"  # node name differs from mesh name (constraints: avoid _Node)
        result.append(o)
    return result


def normalise(objs, target, axis):
    """Uniform scale so the asset's `axis` extent equals target; base centre to the origin."""
    mn, mx = bbox_world(objs)
    d = mx - mn
    cur = {"x": d.x, "y": d.y, "z": d.z, "max": max(d), "xy": max(d.x, d.y)}[axis]
    s = target / cur
    c = Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z))
    m = Matrix.Diagonal((s, s, s, 1)) @ Matrix.Translation(-c)
    for o in objs:
        o.data.transform(m)
        o.data.update()


def set_origin_bbox_centre(ob):
    mn, mx = bbox_world([ob])
    c = (mn + mx) / 2
    ob.data.transform(Matrix.Translation(-c))
    ob.location = c


def slot_area(objs):
    out = {}
    for o in objs:
        s = o.name.split("_")[0]
        out[s] = out.get(s, 0) + sum(p.area for p in o.data.polygons)
    return out


def export_glb(path):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=False, export_yup=True,
        export_apply=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_materials="EXPORT", export_vertex_color="NAME", export_vertex_color_name="Col",
        export_all_vertex_colors=False, export_extras=True, export_cameras=False, export_lights=False,
        export_animations=False, export_image_format="NONE")


def torn_bisect(ob, mats, plane_co, plane_no, teeth=7, amp=0.3, seed=1, subdiv=3, fill=True):
    """Torn edge (bible 4.4): cut the mesh with a plane (plane_no points at the removed side),
    then push the new boundary back into the kept part in a jagged saw pattern, fill the hole,
    and paint the torn band HB_Trim. Robust on open / overlapping low-poly shells (no boolean)."""
    rng = random.Random(seed)
    co, no = Vector(plane_co), Vector(plane_no).normalized()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=no, clear_outer=True, clear_inner=False)
    cut_edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    # second, non-clearing cut just inside: it bounds the torn band so only a thin strip turns Trim
    band = amp * 1.35
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5,
                           plane_co=co - no * band, plane_no=no, clear_outer=False, clear_inner=False)
    if subdiv and cut_edges:
        bmesh.ops.subdivide_edges(bm, edges=cut_edges, cuts=subdiv, use_grid_fill=False)
    # boundary verts on the plane
    on = [v for v in bm.verts if abs((v.co - co).dot(no)) < 1e-4]
    # a direction along the cut to drive the saw pattern
    t_axis = no.orthogonal().normalized()
    if on:
        ts = [(v.co - co).dot(t_axis) for v in on]
        tmin, tmax = min(ts), max(ts)
        span = max(1e-6, tmax - tmin)
    trim_i = SLOT_INDEX["trim"]
    if fill:
        bnd = [e for e in bm.edges if e.is_boundary and all(abs((v.co - co).dot(no)) < 1e-4 for v in e.verts)]
        if bnd:
            r = bmesh.ops.holes_fill(bm, edges=bnd, sides=0)
            for f in r["faces"]:
                f.material_index = trim_i
    for v in on:
        t = ((v.co - co).dot(t_axis) - tmin) / span
        saw = abs(((t * teeth) % 1.0) - 0.5) * 2.0          # 0..1 triangle wave
        d = amp * (0.25 + 0.75 * saw) * (0.7 + 0.6 * rng.random())
        v.co -= no * d
    # paint the torn band: faces lying between the two cut planes, plus the fill faces
    for f in bm.faces:
        if (f.calc_center_median() - co).dot(no) > -band:
            f.material_index = trim_i
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
