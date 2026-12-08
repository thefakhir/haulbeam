# Haulbeam space suit: the helmet, life-support pack, shoulder lamps, belt, wrist unit, cuff and
# boots every player wears (setting "Wear space suit"). Procedural, no sourced meshes.
#
# Usage (headless, deterministic, re-runnable):
#   blender --background --factory-startup --python suit.py                 export suit_kit.glb
#   blender --background --factory-startup --python suit.py -- --render DIR also render previews of
#                                                                            the suit on a stand-in body
#
# The pieces are modelled in place on the reference body in art/design/suit-rig.json (a standard
# R15 body at scale 1, feet on y = 0, facing -Z). Each piece is one mesh object with one slot and
# belongs to one anchor (a body part) listed in that file. In game, src/shared/suit/fit.ts moves and
# sizes each piece from its anchor's reference box to the real body part's box, so any body shape
# and scale gets a fitted suit. So the .glb keeps the rig's origin (feet centre) instead of being
# re-centred on its own bounds like the other props; verify.py knows this from "origin": "rig".
#
# Look (bible 2.2, 3.1, 4.3): bone helmet and pack (the hero frame's salvage suit), dark-metal
# joints, dark glass visor with the face faintly behind it, cyan Glow slots on the pack, the
# shoulder lamps and the wrist unit. The suit body colour itself is hull mid (#5C6680), set on the
# body parts in game, not modelled.
import sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh
from mathutils import Vector, Matrix
import hblib as H

OUT = H.ART + "/out/ship-beam-props"
NAME = "suit_kit"
PAL = H.load_palette()
RIG = json.load(open(H.ART + "/design/suit-rig.json"))
HULL = PAL["hull"]
COLOURS = {"primary": HULL["mid"], "secondary": HULL["paint"], "trim": HULL["dark"], "glow": HULL["deckGlow"],
           "glass": PAL["slots"]["glass"]["hex"], "primary_metal": 0.05, "primary_rough": 0.6}
BUDGET = 3000

# Roblox axes (x right, y up, front -z) to Blender axes (x right, -y front... i.e. front +y, z up).
TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def box(size, centre):
    """A box in Roblox axes: size (x, y, z) and centre."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(centre)) @ Matrix.Diagonal((*size, 1)), verts=bm.verts)
    return bm


def cyl(r, depth, centre, axis="y", seg=12):
    """A cylinder in Roblox axes along x, y or z."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r, depth=depth)
    # create_cone runs along z
    rot = {"x": Matrix.Rotation(math.pi / 2, 4, "Y"), "y": Matrix.Rotation(math.pi / 2, 4, "X"), "z": Matrix.Identity(4)}[axis]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(centre)) @ rot, verts=bm.verts)
    return bm


def ring(outer, inner, y, h, cz=0.0):
    """A flat square ring (four boxes) around the y axis: outer and inner (x, z) sizes, at height y."""
    ox, oz = outer
    ix, iz = inner
    side_x = (ox - ix) / 2
    side_z = (oz - iz) / 2
    return [box((ox, h, side_z), (0, y, cz - (iz + side_z) / 2)), box((ox, h, side_z), (0, y, cz + (iz + side_z) / 2)),
            box((side_x, h, iz), (-(ix + side_x) / 2, y, cz)), box((side_x, h, iz), ((ix + side_x) / 2, y, cz))]


def frame(x0, x1, y0, y1, ix0, ix1, iy0, iy1, z, d):
    """A flat rectangular frame facing -z: outer box x0..x1, y0..y1, hole ix0..ix1, iy0..iy1."""
    return [box((x1 - x0, y1 - iy1, d), ((x0 + x1) / 2, (iy1 + y1) / 2, z)),
            box((x1 - x0, iy0 - y0, d), ((x0 + x1) / 2, (y0 + iy0) / 2, z)),
            box((ix0 - x0, iy1 - iy0, d), ((x0 + ix0) / 2, (iy0 + iy1) / 2, z)),
            box((x1 - ix1, iy1 - iy0, d), ((ix1 + x1) / 2, (iy0 + iy1) / 2, z))]


def single_material(o):
    """Keep only the one material the object uses (as restyle.py does), so the .glb has one per mesh."""
    used = sorted({p.material_index for p in o.data.polygons})
    assert len(used) == 1, (o.name, used)
    mat = o.data.materials[used[0]]
    o.data.materials.clear()
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.material_index = 0


def obj(name, bms, mats, slot, bevel=0.0, segments=1):
    """One suit piece: the bmeshes joined into one object in Blender axes, with one slot."""
    parts = []
    for i, bm in enumerate(bms):
        bmesh.ops.transform(bm, matrix=TO_BLENDER, verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(H.new_obj(f"{name}_{i}", bm, mats, slot))
    o = H.join(parts)
    o.name = name
    o.data.name = name + "_mesh"  # the node and mesh names differ (no _Node suffix on import)
    if bevel > 0:
        H.bevel(o, bevel, segments)
        H.apply_mods(o)
    H.clean(o)
    return o


def helmet_shell(mats):
    """Bone helmet: a rounded hollow box over the head, open at the visor and the neck."""
    size, centre = (1.74, 1.68, 1.76), (0, 5.36, 0.02)
    win_x, win_y = 0.5, (5.06, 5.62)
    neck_x, neck_z = 0.5, (-0.45, 0.5)
    bm = box(size, centre)
    planes = [((win_x, 0, 0), (1, 0, 0)), ((-win_x, 0, 0), (1, 0, 0)),
              ((0, win_y[0], 0), (0, 1, 0)), ((0, win_y[1], 0), (0, 1, 0)),
              ((0, 0, neck_z[0]), (0, 0, 1)), ((0, 0, neck_z[1]), (0, 0, 1))]
    for co, no in planes:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no)
    gone = []
    for f in bm.faces:
        c = f.calc_center_median()
        n = f.normal
        if n.z < -0.9 and abs(c.x) < win_x and win_y[0] < c.y < win_y[1]:
            gone.append(f)  # the visor window (front is -z)
        elif n.y < -0.9 and abs(c.x) < neck_x and neck_z[0] < c.z < neck_z[1]:
            gone.append(f)  # the neck opening
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    o = obj("secondary_helmet", [bm], mats, "secondary")
    H.bevel(o, 0.2, 2)
    sol = o.modifiers.new("solidify", "SOLIDIFY")
    sol.thickness = 0.06
    sol.offset = -1.0
    H.apply_mods(o)
    H.clean(o)
    return o


def visor(mats):
    """Dark glass visor: a plate bulging forward a little, behind the frame."""
    bm = bmesh.new()
    nx, ny = 8, 2
    x0, x1, y0, y1 = -0.5, 0.5, 5.04, 5.64
    grid = []
    for j in range(ny + 1):
        row = []
        for i in range(nx + 1):
            x = x0 + (x1 - x0) * i / nx
            y = y0 + (y1 - y0) * j / ny
            z = -0.8 - 0.08 * (1 - (x / 0.5) ** 2)
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for j in range(ny):
        for i in range(nx):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    o = obj("glass_visor", [bm], mats, "glass")
    sol = o.modifiers.new("solidify", "SOLIDIFY")
    sol.thickness = 0.04
    H.apply_mods(o)
    return o


def build(mats):
    objs = [helmet_shell(mats), visor(mats)]
    # helmet trim: visor frame, neck ring, ear pucks
    objs.append(obj("trim_helmet",
                    frame(-0.62, 0.62, 4.96, 5.72, -0.5, 0.5, 5.06, 5.62, -0.885, 0.07)
                    + ring((1.52, 1.52), (1.0, 1.0), 4.52, 0.16, cz=0.02)
                    + [cyl(0.24, 0.12, (0.93, 5.34, 0.06), "x"), cyl(0.24, 0.12, (-0.93, 5.34, 0.06), "x")],
                    mats, "trim", bevel=0.025))
    objs.append(obj("glow_helmet", [box((0.56, 0.09, 0.05), (0, 5.8, 0.92))], mats, "glow"))
    # life-support pack on the back and the chest plate
    objs.append(obj("secondary_pack", [box((1.5, 1.36, 0.56), (0, 3.92, 0.8)), box((1.24, 0.6, 0.12), (0, 4.18, -0.55))],
                    mats, "secondary", bevel=0.08))
    # pack tanks, shoulder yoke and the two shoulder lamp housings
    objs.append(obj("trim_pack",
                    [cyl(0.19, 1.2, (0.62, 3.86, 1.04)), cyl(0.19, 1.2, (-0.62, 3.86, 1.04))]
                    + ring((1.6, 1.28), (0.96, 0.84), 4.72, 0.14, cz=0.02)
                    + [box((0.36, 0.34, 0.42), (0.98, 4.86, -0.28)), box((0.36, 0.34, 0.42), (-0.98, 4.86, -0.28))],
                    mats, "trim", bevel=0.03))
    # Glow slots on the pack and the lamp lenses
    objs.append(obj("glow_pack",
                    [box((0.2, 0.5, 0.04), (0.32, 3.96, 1.1)), box((0.2, 0.5, 0.04), (-0.32, 3.96, 1.1)),
                     box((0.26, 0.2, 0.04), (0.98, 4.86, -0.5)), box((0.26, 0.2, 0.04), (-0.98, 4.86, -0.5))],
                    mats, "glow"))
    objs.append(obj("trim_belt", [box((2.1, 0.34, 1.1), (0, 2.9, 0)), box((0.44, 0.28, 0.08), (0, 2.9, -0.59))],
                    mats, "trim", bevel=0.04))
    # wrist unit on the right forearm, next to where the held emitter starts the beam
    objs.append(obj("trim_wrist", [box((1.16, 0.5, 1.16), (1.5, 2.7, 0)), box((0.54, 0.34, 0.14), (1.5, 2.74, -0.63))],
                    mats, "trim", bevel=0.04))
    objs.append(obj("glow_wrist", [box((0.38, 0.1, 0.04), (1.5, 2.79, -0.715)), box((0.38, 0.06, 0.04), (1.5, 2.66, -0.715))],
                    mats, "glow"))
    objs.append(obj("trim_cuff", [box((1.12, 0.42, 1.12), (-1.5, 2.68, 0))], mats, "trim", bevel=0.04))
    for side, x in (("r", 0.5), ("l", -0.5)):
        objs.append(obj(f"trim_boot_{side}", [box((1.16, 0.6, 1.24), (x, 0.3, -0.08)), box((1.02, 0.28, 0.18), (x, 0.14, -0.76))],
                        mats, "trim", bevel=0.05))
    names = sorted(o.name for o in objs)
    want = sorted(RIG["pieces"])
    assert names == want, (names, want)
    for o in objs:
        single_material(o)
        H.shade(o)
        H.bake_vertex_shade(o)
    return objs


def export(objs):
    tris = H.tri_count(objs)
    print("TRIS", {o.name: H.tri_count([o]) for o in objs})
    assert tris <= BUDGET, f"{tris} triangles > budget {BUDGET}"
    areas = H.slot_area(objs)
    mn, mx = H.bbox_world(objs)
    os.makedirs(OUT, exist_ok=True)
    path = f"{OUT}/{NAME}.glb"
    H.export_glb(path)
    tot = sum(areas.values()) or 1
    stat = {"name": NAME, "tris": tris, "objects": sorted(o.name for o in objs), "kb": round(os.path.getsize(path) / 1024, 1),
            "dims": [round(mx.x - mn.x, 3), round(mx.z - mn.z, 3), round(mx.y - mn.y, 3)],
            "slot_share": {k: round(v / tot, 3) for k, v in sorted(areas.items())},
            "colours": {o.name.split("_")[0]: o.data.materials[0]["hb_hex"] for o in sorted(objs, key=lambda o: o.name)},
            "bevel_segments": 1, "budget_tris": BUDGET, "attach": None, "pivots": [], "origin": "rig",
            "per_object_tris": {o.name: H.tri_count([o]) for o in sorted(objs, key=lambda o: o.name)}}
    stats_path = f"{OUT}/_build.json"
    stats = json.load(open(stats_path)) if os.path.exists(stats_path) else {}
    stats[NAME] = stat
    with open(stats_path, "w") as f:
        json.dump(stats, f, indent=1, sort_keys=True)
    print("BUILD", json.dumps(stat))


# ---------------------------------------------------------------- preview renders (not exported)

def stand_in_body(mats):
    """A plain R15-shaped body from the rig boxes (plus the parts the suit does not anchor to), in
    the suit body colour, with a skin-tone head and two dark eyes so the visor shows a face."""
    body = bpy.data.materials.new("body")
    body.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*H.hex_lin(HULL["mid"]), 1)
    body.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6
    skin = bpy.data.materials.new("skin")
    skin.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*H.hex_lin("#C8956E"), 1)
    eye = bpy.data.materials.new("eye")
    eye.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*H.hex_lin("#1B1E2B"), 1)
    boxes = {k: (a["size"], a["centre"]) for k, a in RIG["anchors"].items()}
    for side, x in (("r", 0.5), ("l", -0.5)):
        boxes["lowerLeg_" + side] = ((1, 1.2, 1), (x, 0.9, 0))
        boxes["upperLeg_" + side] = ((1, 1.2, 1), (x, 2.1, 0))
        boxes["upperArm_" + side] = ((1, 1.2, 1), (3 * x, 4.1, 0))
        boxes["hand_" + side] = ((1, 0.3, 1), (3 * x, 2.25, 0))
    out = []
    for k, (size, centre) in boxes.items():
        bm = box(size, centre)
        bmesh.ops.transform(bm, matrix=TO_BLENDER, verts=bm.verts)
        me = bpy.data.meshes.new("stand_" + k)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("stand_" + k, me)
        bpy.context.scene.collection.objects.link(ob)
        ob.data.materials.append(skin if k == "head" else body)
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width, m.segments = (0.25, 4) if k == "head" else (0.08, 2)
        out.append(ob)
    for x in (0.22, -0.22):
        bm = box((0.14, 0.2, 0.04), (x, 5.38, -0.6))
        bmesh.ops.transform(bm, matrix=TO_BLENDER, verts=bm.verts)
        me = bpy.data.meshes.new("eye")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("eye", me)
        bpy.context.scene.collection.objects.link(ob)
        ob.data.materials.append(eye)
    return out


def render(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.render.resolution_x = 900
    sc.render.resolution_y = 1100
    try:
        sc.view_settings.view_transform = "AgX"
    except Exception:
        pass
    for m in bpy.data.materials:
        if m.name.startswith("HB_Glass"):
            m.surface_render_method = "BLENDED"
        if m.name.startswith("HB_Glow"):
            m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 2.0
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (*H.hex_lin(PAL["zones"]["dockRing"]["ambient"]), 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    Z = PAL["zones"]["dockRing"]

    def light(name, colour, energy, rot):
        ld = bpy.data.lights.new(name, "SUN")
        ld.color = H.hex_lin(colour)
        ld.energy = energy
        ld.angle = math.radians(8)
        ob = bpy.data.objects.new(name, ld)
        ob.rotation_euler = [math.radians(a) for a in rot]
        sc.collection.objects.link(ob)

    light("key", Z["key"], 3.2, (50, 0, -35))
    light("rim", Z["rim"], 4.0, (60, 0, 160))
    light("fill", "#FFFFFF", 0.6, (70, 0, 40))
    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens_unit = "FOV"
    cam_data.angle = math.radians(35)
    cam = bpy.data.objects.new("cam", cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    target = Vector((0, 0, 3.1))
    views = {"front": (30, 12, 13.5), "back": (180 + 35, 15, 13.5), "close": (20, 6, 5.5)}
    for view, (yaw, pitch, dist) in views.items():
        t = target if view != "close" else Vector((0, 0, 5.2))
        # yaw 0 = straight in front (+Y in Blender is the front)
        a, p = math.radians(yaw), math.radians(pitch)
        pos = t + Vector((math.sin(a) * math.cos(p), math.cos(a) * math.cos(p), math.sin(p))) * dist
        cam.location = pos
        cam.rotation_euler = (t - pos).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = os.path.join(out_dir, f"suit_{view}.png")
        bpy.ops.render.render(write_still=True)
        print("RENDER", sc.render.filepath)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    H.reset()
    mats = H.make_slot_materials(PAL, COLOURS)
    objs = build(mats)
    if "--render" in argv:
        out_dir = argv[argv.index("--render") + 1]
        stand_in_body(mats)
        render(out_dir)
    else:
        export(objs)


main()
