# Haulbeam restyle: ship-beam-props family.
# Usage (headless, deterministic, re-runnable):
#   blender --background --factory-startup --python restyle.py -- [asset names...]
# With no names it builds every asset. Reads art/design/palette.json.
# Writes art/out/ship-beam-props/<name>.glb and art/out/ship-beam-props/_build.json (stats).
import sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
import hblib as H

OUT = H.ART + "/out/ship-beam-props"
PAL = H.load_palette()
P = PAL  # short alias for colour lookups

HULL = PAL["hull"]
C = {
    "shadow": HULL["shadow"], "dark": HULL["dark"], "mid": HULL["mid"], "light": HULL["light"],
    "bone": HULL["paint"], "hazard": HULL["hazard"], "cyan": HULL["deckGlow"],
    "beamCore": PAL["beam"]["core"], "scrap": PAL["ui"]["scrap"], "shard": PAL["ui"]["coreShard"],
    "kzMint": PAL["characters"]["kz4"]["secondary"], "kzGlow": PAL["characters"]["kz4"]["glow"],
    "kzDark": PAL["characters"]["kz4"]["primary"], "gold": PAL["rarity"]["legendary"],
    "glassTint": PAL["slots"]["glass"]["hex"],
}

# ---------------------------------------------------------------- shared rule sets
# Kenney Station Kit and KayKit atlases: greys by value, saturated swatches by hue.
GREY = {"sat": (0.0, 0.3)}
def grey(vlo, vhi, slot):
    return {"sat": (0.0, 0.3), "val": (vlo, vhi), "slot": slot}
def sat_hue(lo, hi, slot):
    return {"sat": (0.3, 1.0), "hue": (lo, hi), "slot": slot}


# ---------------------------------------------------------------- extras (procedural details added in final units)

def ex_glow_strips(asset, mats, slot="glass", n=3, colour_slot="glow", inset=0.18, gap=0.5, depth=0.03, widths=(0.85, 0.55, 0.7)):
    """Add n horizontal glow bars on the largest flat area of `slot` faces (screen content)."""
    me = asset.data
    idx = H.SLOT_INDEX[slot]
    faces = [p for p in me.polygons if p.material_index == idx]
    if not faces:
        return []
    # use the dominant normal
    best = max(faces, key=lambda p: p.area)
    nrm = best.normal.copy()
    sel = [p for p in faces if p.normal.dot(nrm) > 0.95]
    pts = [asset.matrix_world @ me.vertices[v].co for p in sel for v in p.vertices]
    cen = sum(pts, Vector()) / len(pts)
    up = Vector((0, 0, 1))
    side = up.cross(nrm)
    if side.length < 1e-3:
        side = Vector((1, 0, 0))
    side.normalize()
    upv = nrm.cross(side).normalized()
    w = max((p - cen).dot(side) for p in pts) - min((p - cen).dot(side) for p in pts)
    h = max((p - cen).dot(upv) for p in pts) - min((p - cen).dot(upv) for p in pts)
    out = []
    usable_h = h * (1 - 2 * inset)
    bar_h = usable_h / (n + (n - 1) * gap)
    for i in range(n):
        frac = widths[i % len(widths)]
        bw = w * (1 - 2 * inset) * frac
        z = usable_h / 2 - bar_h / 2 - i * bar_h * (1 + gap)
        x = -(w * (1 - 2 * inset) - bw) / 2
        c = cen + upv * z + side * x + nrm * (depth / 2 + 0.005)
        bm = H.prim_box((1, 1, 1))
        import bmesh
        from mathutils import Matrix
        M = Matrix((side.to_4d(), upv.to_4d(), nrm.to_4d(), (0, 0, 0, 1))).transposed()
        M[0][3], M[1][3], M[2][3] = c.x, c.y, c.z
        M = M @ Matrix.Diagonal((bw, bar_h, depth, 1))
        bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
        out.append(H.new_obj("strip", bm, mats, colour_slot))
    return out


def top_z(asset, frac=1.0):
    mn, mx = H.bbox_world([asset])
    return mn.z + (mx.z - mn.z) * frac, mn, mx


def ex_ring(rfrac, tube, zfrac, slot="glow", seg=48, flat=0.35, rseg=6, dz=0.0):
    """Flat ring centred on the asset, radius = rfrac x half the XY width, at zfrac of the height."""
    def f(asset, mats):
        z, mn, mx = top_z(asset, zfrac)
        R = rfrac * max(mx.x - mn.x, mx.y - mn.y) / 2
        return [H.new_obj("ring", H.prim_torus(R, tube, seg=seg, rseg=rseg, loc=(0, 0, z + dz), flat=flat), mats, slot)]
    return f


def ex_box(size, loc, slot, rot=(0, 0, 0)):
    def f(asset, mats):
        return [H.new_obj("box", H.prim_box(size, loc=loc, rot=rot), mats, slot)]
    return f


def ex_cyl(r1, r2, depth, loc, slot, rot=(0, 0, 0), seg=16):
    def f(asset, mats):
        return [H.new_obj("cyl", H.prim_cyl(r1, r2, depth, seg=seg, loc=loc, rot=rot), mats, slot)]
    return f


def ex_torus(R, r, loc, slot, rot=(0, 0, 0), seg=32, rseg=6, flat=1.0, arc=360.0):
    def f(asset, mats):
        return [H.new_obj("torus", H.prim_torus(R, r, seg=seg, rseg=rseg, loc=loc, rot=rot, flat=flat, arc=arc), mats, slot)]
    return f


def ex_keep(fn, name):
    """Wrap an extra so its objects stay separate (own object, own origin)."""
    def f(asset, mats):
        objs = fn(asset, mats)
        for o in objs:
            o.name = "keep_" + name
        return objs
    return f


# ---------------------------------------------------------------- asset-specific builders

def build_emitter(mats):
    """Beam emitter: short fat barrel (Station Kit pipe-ring), three prongs, glowing core, attach disc.
    Forward is +Y in Blender (= -Z in the glb). The mouth is sized for the 1.2-stud beam."""
    import bmesh
    from mathutils import Matrix
    objs = []
    barrel = H.import_source("kss", "pipe-ring")
    H.centre_source(barrel)
    H.apply_slots(barrel, mats, [grey(0.0, 0.5, "trim")], "primary")
    H.xform(barrel, rot=(90, 0, 0))
    H.fit_source(barrel, 1.3, "x")          # barrel diameter 1.3 studs: wraps the 1.2-stud beam
    H.xform(barrel, scale=(1, 0.6, 1))       # short and fat (bible 4.3)
    mn, mx = H.bbox_world([barrel])
    H.xform(barrel, loc=(-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -(mn.z + mx.z) / 2))
    mn, mx = H.bbox_world([barrel])
    R = (mx.x - mn.x) / 2
    front, back = mx.y, mn.y
    objs.append(barrel)
    # rear cap and a short grip block under the barrel (a tool handle, no trigger guard or stock)
    objs.append(H.new_obj("cap", H.prim_cyl(R * 0.95, R * 0.7, 0.3, seg=8, loc=(0, back - 0.14, 0), rot=(90, 0, 22.5)), mats, "trim"))
    objs.append(H.new_obj("grip", H.prim_box((R * 0.62, 0.62, R * 0.8), loc=(0, back + 0.42, -R * 1.15)), mats, "trim"))
    # front collar the prongs sit on
    objs.append(H.new_obj("collar", H.prim_cyl(R * 1.05, R * 1.05, 0.16, seg=8, loc=(0, front + 0.08, 0), rot=(90, 0, 22.5)), mats, "trim"))
    # three chunky prongs at 120 degrees, leaning in like a claw
    for k in range(3):
        a = math.radians(90 + 120 * k)
        bm = H.prim_box((R * 0.5, 0.72, R * 0.36))
        for v in bm.verts:
            if v.co.y > 0:
                v.co.x *= 0.6
                v.co.z *= 0.8
        M = (Matrix.Rotation(a - math.pi / 2, 4, "Y").inverted() if False else Matrix.Identity(4))
        # place: radial position on the collar, tilt inward (toward the axis) by 14 degrees
        bmesh.ops.transform(bm, matrix=Matrix.Translation((0, 0.36, 0)), verts=bm.verts)
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.radians(-14), 4, "X"), verts=bm.verts)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((0, front + 0.08, R * 0.98)), verts=bm.verts)
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(a - math.pi / 2, 4, "Y"), verts=bm.verts)
        objs.append(H.new_obj("prong", bm, mats, "trim"))
    # glowing core: a lens on the barrel face plus a ring around it (both glow)
    objs.append(H.new_obj("core_ring", H.prim_torus(R * 0.7, R * 0.09, seg=24, rseg=6, loc=(0, front + 0.17, 0), rot=(90, 0, 0)), mats, "glow"))
    objs.append(H.new_obj("core", H.prim_cyl(R * 0.48, R * 0.38, 0.12, seg=16, loc=(0, front + 0.2, 0), rot=(90, 0, 0)), mats, "glow"))
    # beam attach disc: own object; bbox centre = Roblox Beam Attachment point; faces -Z in the glb
    objs.append(H.new_obj("keep_glow_beam_attach", H.prim_cyl(0.2, 0.2, 0.04, seg=12, loc=(0, front + 0.28, 0), rot=(90, 0, 0)), mats, "glow"))
    return objs


def build_core_shard(mats):
    """Core Shard collectible: a glowing faceted crystal (Kenney meteorFullRound) in a dark two-ring cage."""
    objs = []
    gem = H.import_source("ksk", "meteorFullRound")
    H.centre_source(gem)
    H.apply_slots(gem, mats, [], "glow")
    H.fit_source(gem, 0.8, "xy")
    H.xform(gem, scale=(1, 1, 1.55), loc=(0, 0, 0.32))
    objs.append(gem)
    objs.append(H.new_obj("base", H.prim_cyl(0.5, 0.42, 0.22, seg=8, loc=(0, 0, 0.11), rot=(0, 0, 22.5)), mats, "trim"))
    objs.append(H.new_obj("ring_a", H.prim_torus(0.6, 0.06, seg=24, rseg=6, loc=(0, 0, 0.95), rot=(90, 0, 0), flat=1.0), mats, "trim"))
    objs.append(H.new_obj("ring_b", H.prim_torus(0.6, 0.06, seg=24, rseg=6, loc=(0, 0, 0.95), rot=(90, 0, 90), flat=1.0), mats, "trim"))
    objs.append(H.new_obj("cap", H.prim_cyl(0.16, 0.1, 0.12, seg=8, loc=(0, 0, 1.6)), mats, "trim"))
    return objs


def build_chip(mats):
    """Data chip collectible: framed plate (Station Kit structure-panel), glow traces, pins on two sides."""
    objs = []
    plate = H.import_source("kss", "structure-panel")
    H.centre_source(plate)
    H.apply_slots(plate, mats, [grey(0.0, 0.5, "trim"), grey(0.5, 0.75, "secondary")], "primary")
    H.fit_source(plate, 1.2, "xy")
    H.xform(plate, scale=(1, 1, 1.6), loc=(0, 0, 0.08))
    objs.append(plate)
    mn, mx = H.bbox_world([plate])
    top = mx.z
    # traces: a centre die and three bars (glow)
    objs.append(H.new_obj("die", H.prim_box((0.38, 0.38, 0.06), loc=(0, 0, top + 0.03)), mats, "glow"))
    for i, (x, w) in enumerate(((-0.3, 0.09), (0.3, 0.09))):
        objs.append(H.new_obj("trace", H.prim_box((w, 0.7, 0.03), loc=(x, 0, top + 0.015)), mats, "glow"))
    for k in range(5):
        y = -0.4 + k * 0.2
        for sx in (-1, 1):
            objs.append(H.new_obj("pin", H.prim_box((0.16, 0.08, 0.06), loc=(sx * 0.66, y, 0.12)), mats, "trim"))
    return objs


def build_capacitor(mats):
    """Capacitor Rig: Kenney portal ring frame between two tall coil canisters (Station Kit container-tall)."""
    objs = []
    ring = H.import_source("ksk", "portal")
    H.centre_source(ring)
    H.apply_slots(ring, mats, [{"mat": "^metal$", "slot": "trim"}, {"mat": "^portal$", "slot": "glass"}], "primary")
    H.fit_source(ring, 5.4, "z")
    objs.append(ring)
    for sx in (-1, 1):
        coil = H.import_source("kss", "container-tall")
        H.centre_source(coil)
        H.apply_slots(coil, mats, [
            {"sat": (0.0, 0.3), "val": (0.9, 1.0), "slot": "glow"},
            {"sat": (0.3, 1), "slot": "secondary"},
            grey(0.0, 0.62, "trim")], "primary")
        H.fit_source(coil, 6.6, "z")
        mn, mx = H.bbox_world([ring])
        H.xform(coil, loc=(sx * ((mx.x - mn.x) / 2 + 1.0), 0, 0))
        objs.append(coil)
    return objs


def build_stall(mats):
    """KZ-4 Exchange stall: Station Kit table-display counter, a computer-screen register on the counter,
    a back wall with a ticker strip, and a Station Kit structure-panel canopy on two posts. Mint is the one accent."""
    objs = []
    counter = H.import_source("kss", "table-display")
    H.centre_source(counter)
    H.apply_slots(counter, mats, [
        {"sat": (0.3, 1), "hue": (190, 240), "slot": "glass"},
        {"sat": (0.3, 1), "hue": (0, 70), "slot": "secondary"},
        grey(0.0, 0.5, "trim")], "primary")
    H.xform(counter, rot=(0, 0, 180))
    H.fit_source(counter, 6.0, "x")
    objs.append(counter)
    mn, mx = H.bbox_world([counter])
    top, back = mx.z, mn.y
    reg = H.import_source("kss", "computer-screen")
    H.centre_source(reg)
    H.apply_slots(reg, mats, [{"sat": (0.3, 1), "slot": "glass"}, grey(0.0, 0.62, "trim")], "primary")
    H.xform(reg, rot=(0, 0, 180 - 25))
    H.fit_source(reg, 1.5, "x")
    H.xform(reg, loc=(2.0, back + 1.0, top - 0.05))
    objs.append(reg)
    wall_y = back - 2.2
    objs.append(H.new_obj("wall", H.prim_box((6.2, 0.4, 5.2), loc=(0, wall_y, 2.6)), mats, "primary"))
    objs.append(H.new_obj("wall_base", H.prim_box((6.4, 0.6, 0.5), loc=(0, wall_y, 0.25)), mats, "trim"))
    objs.append(H.new_obj("ticker_bezel", H.prim_box((5.2, 0.16, 0.7), loc=(0, wall_y + 0.26, 4.15)), mats, "trim"))
    objs.append(H.new_obj("ticker", H.prim_box((4.8, 0.06, 0.3), loc=(0, wall_y + 0.36, 4.15)), mats, "glow"))
    for sx in (-1, 1):
        objs.append(H.new_obj("post", H.prim_box((0.42, 0.42, 5.6), loc=(sx * 2.95, wall_y + 0.45, 2.8)), mats, "trim"))
    roof = H.import_source("kss", "structure-panel")
    H.centre_source(roof)
    H.apply_slots(roof, mats, [grey(0.0, 0.75, "trim")], "secondary")
    H.fit_source(roof, 7.0, "x")
    mn2, mx2 = H.bbox_world([roof])
    H.xform(roof, scale=(1, 0.7, 1.0), rot=(-9, 0, 0), loc=(0, (wall_y + mx.y) / 2 + 0.3, 5.6))
    objs.append(roof)
    return objs


def build_avatar(mats):
    """Player stand-in for the hero frame and thumbnail (bible 8). In Roblox the player's own avatar is
    used, so this file is never uploaded. Base: Kenney Blocky Characters 'character-a' (six boxes: head,
    torso, two arms, two legs). Arms and legs are split at the elbow and knee, the figure is posed (braced,
    leaning back, right arm raised) and dressed as a salvage suit: mid-metal suit, bone panels, dark joints,
    dark glass visor, cyan pack light. Built facing -Y in source units (2.7 tall), then turned to +Y and
    scaled to 5 studs. The grip disc in the right hand is its own object: its centre is where the beam
    emitter is held."""
    from mathutils import Matrix
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=H.source_path("kbc", "character-a"))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        o.animation_data_clear()
    # rest pose from the file's node table (the importer may leave the first animation applied)
    REST = {"leg-left": (0.2, 0.0, 1.0), "leg-right": (-0.2, 0.0, 1.0), "torso": (0.0, 0.0, 0.7),
            "arm-left": (0.4, 0.1, 1.8), "arm-right": (-0.4, 0.1, 1.8), "head": (0.0, 0.0, 1.9)}
    src = {}
    for o in new:
        if o.type != "MESH":
            continue
        key = o.name.split(".")[0]
        me = o.data.copy()
        # mesh data is Y-up in the file; the importer converts vertices to Z-up, so only the node offset is applied here
        if key == "head":
            me.transform(Matrix.Scale(0.1, 4))
        me.transform(Matrix.Translation(Vector(REST[key])))
        ob = bpy.data.objects.new("src_" + key, me)
        bpy.context.scene.collection.objects.link(ob)
        src[key] = ob
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    assert sorted(src) == sorted(REST), sorted(src)
    mn, mx = H.bbox_world(list(src.values()))
    assert abs(mn.z) < 0.02 and abs(mx.z - 2.7) < 0.02 and abs(mx.x - 0.8) < 0.02, (tuple(mn), tuple(mx))

    def paint(ob, slot):
        H.set_slot(ob, mats, slot)
        return ob

    def half(ob, top, name, slot):
        """The top or bottom half of a limb box (the Kenney box scaled about one end)."""
        mn, mx = H.bbox_world([ob])
        zc = mx.z if top else mn.z
        c = ob.copy(); c.data = ob.data.copy(); c.name = name
        bpy.context.scene.collection.objects.link(c)
        c.data.transform(Matrix.Translation((0, 0, zc)) @ Matrix.Diagonal((1, 1, 0.5, 1)) @ Matrix.Translation((0, 0, -zc)))
        return paint(c, slot)

    def bx(size, loc, slot, rot=(0, 0, 0)):
        return H.new_obj("b", H.prim_box(size, loc=loc, rot=rot), mats, slot)

    def turn(objs, pivot, axis, deg):
        M = Matrix.Translation(Vector(pivot)) @ Matrix.Rotation(math.radians(deg), 4, axis) @ Matrix.Translation(-Vector(pivot))
        for o in objs:
            o.data.transform(M)

    everything = []
    # ---- torso, pack, belt, collar
    torso = [paint(src["torso"], "primary"),
             bx((0.6, 0.08, 0.42), (0, -0.32, 1.52), "secondary"),            # chest plate
             bx((0.86, 0.66, 0.14), (0, 0, 1.07), "trim"),                    # belt
             bx((0.52, 0.5, 0.1), (0, 0, 1.92), "trim"),                      # collar
             bx((0.62, 0.3, 0.66), (0, 0.44, 1.5), "secondary"),              # backpack
             bx((0.16, 0.22, 0.5), (0.36, 0.42, 1.46), "trim"), bx((0.16, 0.22, 0.5), (-0.36, 0.42, 1.46), "trim"),   # pack tanks
             bx((0.38, 0.04, 0.09), (0, 0.6, 1.66), "glow"),                  # pack light
             bx((0.38, 0.04, 0.05), (0, 0.6, 1.5), "glow")]
    everything += torso
    # ---- head: bone helmet, dark glass visor in a dark frame, ear pucks, a light on the back
    head = [paint(src["head"], "secondary"),
            bx((0.7, 0.06, 0.44), (0, -0.41, 2.32), "trim"),
            bx((0.6, 0.08, 0.34), (0, -0.44, 2.32), "glass"),
            H.new_obj("ear", H.prim_cyl(0.17, 0.17, 0.1, seg=10, loc=(0.43, 0.02, 2.3), rot=(0, 90, 0)), mats, "trim"),
            H.new_obj("ear", H.prim_cyl(0.17, 0.17, 0.1, seg=10, loc=(-0.43, 0.02, 2.3), rot=(0, 90, 0)), mats, "trim"),
            bx((0.84, 0.84, 0.1), (0, 0, 2.02), "trim"),                      # neck ring
            bx((0.3, 0.04, 0.08), (0, 0.41, 2.46), "glow")]
    turn(head, (0, 0, 1.95), "X", -7)
    turn(head, (0, 0, 1.95), "Z", -10)
    everything += head
    # ---- arms: upper + lower, shoulder pad, cuff, glove
    grip = None
    for side, key in ((1, "arm-left"), (-1, "arm-right")):
        a = src[key]
        x = side * 0.6
        upper = [half(a, True, "arm_upper", "primary"), bx((0.48, 0.48, 0.24), (x, 0.1, 1.82), "secondary")]
        lower = [half(a, False, "arm_lower", "primary"), bx((0.47, 0.47, 0.2), (x, 0.1, 0.98), "secondary"),
                 bx((0.36, 0.36, 0.2), (x, 0.1, 0.72), "trim")]
        elbow = [bx((0.44, 0.44, 0.16), (x, 0.1, 1.35), "trim")]
        bpy.data.objects.remove(a, do_unlink=True)
        if side < 0:      # right arm: raised forward, a little above level, holding the emitter
            g = H.new_obj("keep_trim_grip", H.prim_cyl(0.1, 0.1, 0.1, seg=8, loc=(x, 0.1, 0.66)), mats, "trim")
            lower.append(g); grip = g
            turn(lower, (x, 0.1, 1.35), "X", -12)
            turn(upper + lower + elbow, (x, 0.1, 1.8), "X", -100)
            turn(upper + lower + elbow, (x, 0.1, 1.8), "Z", -8)
        else:             # left arm: back and out for balance, elbow bent
            turn(lower, (x, 0.1, 1.35), "X", -40)
            turn(upper + lower + elbow, (x, 0.1, 1.8), "X", 28)
            turn(upper + lower + elbow, (x, 0.1, 1.8), "Y", -14)
        everything += upper + lower + elbow
    # ---- legs: thigh + boot, knee pad, sole
    for side, key in ((1, "leg-left"), (-1, "leg-right")):
        l = src[key]
        x = side * 0.2
        upper = [half(l, True, "leg_upper", "primary")]
        lower = [half(l, False, "leg_lower", "secondary"), bx((0.46, 0.52, 0.12), (x, -0.04, 0.06), "trim")]
        knee = [bx((0.44, 0.46, 0.18), (x, -0.02, 0.5), "trim")]
        bpy.data.objects.remove(l, do_unlink=True)
        if side > 0:      # front leg: forward, knee bent
            turn(lower, (x, 0, 0.5), "X", 34)
            turn(upper + lower + knee, (x, 0, 1.0), "X", -30)
            turn(upper + lower + knee, (x, 0, 1.0), "Y", -5)
        else:             # back leg: braced behind
            turn(lower, (x, 0, 0.5), "X", 10)
            turn(upper + lower + knee, (x, 0, 1.0), "X", 22)
            turn(upper + lower + knee, (x, 0, 1.0), "Y", 6)
        everything += upper + lower + knee
    # ---- lean back against the pull, face +Y, scale to 5 studs
    turn(everything, (0, 0, 0), "X", 8)
    M = Matrix.Scale(5.0 / 2.7, 4) @ Matrix.Rotation(math.pi, 4, "Z")
    for o in everything:
        o.data.transform(M)
    return everything


def build_beacon(mats):
    """Salvage Drive beacon mast (slice 12): a Kenney Space Kit barrelLarge drum as the foot, two
    metalStructure lattice blocks stacked into a chunky tower, a barrel lamp housing on top, a dark
    name plate on the front face and a cyan lamp as its own object (the client turns it storm
    green and throws sparks from it). Not env_sign_tower: that is Neon Nebula's landmark."""
    objs = []
    foot = H.import_source("ksk", "barrelLarge")
    H.centre_source(foot)
    H.apply_slots(foot, mats, [{"mat": "^metal$", "slot": "secondary"}], "trim")
    H.fit_source(foot, 4.2, "xy")
    H.xform(foot, scale=(1, 1, 0.45))
    objs.append(foot)
    z = H.bbox_world([foot])[1].z
    front = 0.0
    for _ in range(2):
        seg = H.import_source("ksk", "metalStructure")
        H.centre_source(seg)
        H.apply_slots(seg, mats, [{"mat": "^metal$", "slot": "primary"}, {"mat": "^pipe$", "slot": "secondary"}], "primary")
        H.fit_source(seg, 4.6, "z")
        H.xform(seg, scale=(0.85, 0.85, 1.0), loc=(0, 0, z))
        objs.append(seg)
        smn, smx = H.bbox_world([seg])
        front = smx.y
        z = smx.z
    housing = H.import_source("ksk", "barrel")
    H.centre_source(housing)
    H.apply_slots(housing, mats, [{"mat": "^metal$", "slot": "secondary"}], "trim")
    H.fit_source(housing, 1.4, "z")
    H.xform(housing, loc=(0, 0, z))
    objs.append(housing)
    top = H.bbox_world([housing])[1].z
    panel_z = z - 2.3
    # The name panel is a dark plate (the names themselves are a client sign above the lamp); no
    # glass slot, so the prop stays at four objects.
    objs.append(H.new_obj("panel", H.prim_box((3.0, 0.24, 2.0), loc=(0, front + 0.1, panel_z)), mats, "trim"))
    objs.append(H.new_obj("keep_glow_lamp", H.prim_ico(0.8, subdiv=2, loc=(0, 0, top + 0.7)), mats, "glow"))
    return objs


# ---------------------------------------------------------------- the asset table

# --- the player's home dock (hangar gate): one mesh per plot, around the code-built deck and pads.
# Blender frame: X = plot width (28 studs, world Z), Y = plot depth (36 studs, world X), +Y = the
# front edge, which faces the deck centre line and the plot's dock bay. The deck top is at Z = 0.4.
# Every piece stays inside the rim's outer bounds (X +-15.2, Y +-19.2), so the bounding box is
# centred on the deck and the .glb origin is the plot centre at the world deck top.
HOME_W, HOME_D, HOME_DECK = 28.0, 36.0, 0.4
HOME_RIM = 1.2          # rim width outside the deck edge
HOME_ARCH_Y = -18.6     # the gate stands on the back rim
HOME_ARCH_R = 12.4      # centre-line radius of the arch
HOME_ARCH_BASE = 7.5    # pier height; the arch springs from here


def home_rim(mats):
    """Sloped bone rim round the deck with rounded outer corners; the front straight is hazard stripes."""
    import bmesh
    hw, hd, out = HOME_W / 2, HOME_D / 2, HOME_RIM
    z_in, z_out = HOME_DECK + 0.02, 0.12
    corners = [(hw, hd, 0), (-hw, hd, 90), (-hw, -hd, 180), (hw, -hd, 270)]
    pairs = []  # (inner xy, outer xy, is the start of the front straight)
    n = 6
    for k, (cx, cy, a0) in enumerate(corners):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pairs.append(((cx, cy), (cx + out * math.cos(a), cy + out * math.sin(a)), False))
    bm = bmesh.new()
    vin = [bm.verts.new((p[0][0], p[0][1], z_in)) for p in pairs]
    vout = [bm.verts.new((p[1][0], p[1][1], z_out)) for p in pairs]
    vbot = [bm.verts.new((p[1][0], p[1][1], 0.0)) for p in pairs]
    m = len(pairs)
    front = []
    for i in range(m):
        j = (i + 1) % m
        a, b = pairs[i], pairs[j]
        # outer wall, always
        bm.faces.new((vout[i], vbot[i], vbot[j], vout[j]))
        # the straight from the front-right corner's last point (y = hd + out, x = hw) to the
        # front-left corner's first point is the front edge: stripes go there instead
        if abs(a[1][1] - (hd + out)) < 1e-6 and abs(b[1][1] - (hd + out)) < 1e-6 and a[1][0] > b[1][0]:
            continue
        if a[0] == b[0]:
            bm.faces.new((vin[i], vout[j], vout[i]))
        else:
            bm.faces.new((vin[i], vin[j], vout[j], vout[i]))
    rim = H.new_obj("rim", bm, mats, "primary")
    # hazard stripes on the front slope: parallelograms leaning 35 degrees, alternating amber and bone
    bm = bmesh.new()
    bm2 = bmesh.new()
    lean = out * math.tan(math.radians(35))
    step = 1.0
    xs = [hw - k * step for k in range(int(HOME_W / step) + 1)]
    for k in range(len(xs) - 1):
        x0, x1 = xs[k], xs[k + 1]
        o0, o1 = max(min(x0 - lean, hw), -hw), max(min(x1 - lean, hw), -hw)
        if k == 0:
            o0 = hw
        if k == len(xs) - 2:
            o1 = -hw
        tgt = bm if k % 2 == 0 else bm2
        q = [tgt.verts.new((x0, hd, z_in)), tgt.verts.new((x1, hd, z_in)),
             tgt.verts.new((o1, hd + out, z_out)), tgt.verts.new((o0, hd + out, z_out))]
        tgt.faces.new(q)
    amber = H.new_obj("stripes", bm, mats, "secondary")
    bone = H.new_obj("stripes_b", bm2, mats, "primary")
    for o in (rim, amber, bone):
        b = bmesh.new()
        b.from_mesh(o.data)
        bmesh.ops.recalc_face_normals(b, faces=b.faces)
        b.to_mesh(o.data)
        b.free()
    return [rim, amber, bone]


def build_home(mats):
    """Hangar gate home dock: bone rim with hazard stripes on the bay side, a chunky bone arch with a
    dark keystone over the back edge (the owner's name sign hangs in it, built in code), cyan deck
    lines between the pad rows, and four Kenney barrels as bollards on the rim."""
    objs = home_rim(mats)
    hw, hd = HOME_W / 2, HOME_D / 2
    y, R, zb = HOME_ARCH_Y, HOME_ARCH_R, HOME_ARCH_BASE
    for sx in (-1, 1):
        x = sx * R
        objs.append(H.new_obj("pier", H.prim_box((2.6, 1.2, zb), loc=(x, y, zb / 2)), mats, "primary"))
        objs.append(H.new_obj("pier_foot", H.prim_box((3.2, 1.2, 0.7), loc=(x, y, 0.35)), mats, "trim"))
        objs.append(H.new_obj("pier_band", H.prim_box((2.8, 1.2, 0.5), loc=(x, y, 2.2)), mats, "trim"))
        objs.append(H.new_obj("pier_cap", H.prim_box((3.0, 1.2, 0.45), loc=(x, y, zb - 0.1)), mats, "trim"))
    objs.append(H.new_obj("arch", H.prim_torus(R, 1.3, seg=24, rseg=8, loc=(0, y, zb), rot=(90, 0, 0), arc=180, flat=0.46), mats, "primary"))
    objs.append(H.new_obj("arch_inner", H.prim_torus(R - 1.32, 0.28, seg=24, rseg=4, loc=(0, y, zb), rot=(90, 0, 0), arc=180, flat=1.0), mats, "trim"))
    top = zb + R + 1.3
    objs.append(H.new_obj("keystone", H.prim_box((2.4, 1.2, 2.0), loc=(0, y, top - 0.8)), mats, "trim"))
    objs.append(H.new_obj("beacon", H.prim_cyl(0.55, 0.55, 0.5, seg=10, loc=(0, y, top + 0.45)), mats, "secondary"))
    # two short brackets the sign panel hangs from (the panel itself is a Part with a SurfaceGui)
    inner = R - 1.3
    for sx in (-1, 1):
        x = sx * 3.5
        z_top = zb + math.sqrt(inner * inner - x * x) + 0.3
        objs.append(H.new_obj("bracket", H.prim_box((0.6, 0.6, z_top - 14.8), loc=(x, y, (z_top + 14.8) / 2)), mats, "trim"))
    # cyan deck lines between the pad rows and a threshold line along the bay edge
    for x in (-4.0, 4.0):
        objs.append(H.new_obj("line", H.prim_box((0.25, HOME_D - 1.0, 0.04), loc=(x, 0, HOME_DECK + 0.02)), mats, "glow"))
    objs.append(H.new_obj("threshold", H.prim_box((HOME_W - 1.0, 0.25, 0.04), loc=(0, hd - 0.6, HOME_DECK + 0.02)), mats, "glow"))
    # bollards: Kenney barrels on the two front corners and the two side midpoints, amber caps
    for bx, by in ((hw + 0.55, hd + 0.55), (-hw - 0.55, hd + 0.55), (hw + 0.6, 0.0), (-hw - 0.6, 0.0)):
        b = H.import_source("ksk", "barrel")
        H.centre_source(b)
        H.apply_slots(b, mats, [{"mat": "^metal$", "slot": "trim"}], "trim")
        H.fit_source(b, 1.15, "xy")
        mn, mx = H.bbox_world([b])
        H.xform(b, loc=(bx, by, 0))
        objs.append(b)
        objs.append(H.new_obj("bollard_cap", H.prim_cyl(0.42, 0.42, 0.12, seg=10, loc=(bx, by, (mx.z - mn.z) + 0.06)), mats, "secondary"))
    return objs


def S(pack, name, rules, default, rot=(0, 0, 0), loc=(0, 0, 0), fit=None, scale=1.0):
    return {"src": (pack, name), "rules": rules, "default": default, "rot": rot, "loc": loc, "fit": fit, "scale": scale}


ASSETS = {}

def asset(name, **kw):
    ASSETS[name] = kw


# --- ship and beam
asset("ship_salvage_tug",
      parts=[S("kkb", "lander_A", [
          sat_hue(330, 15, "trim"),           # red pods -> dark metal
          sat_hue(15, 60, "secondary"),       # small orange marks -> hazard amber (< 5%)
          grey(0.0, 0.2, "glass"),            # near-black window panels -> dark glass
          grey(0.2, 0.45, "trim"),
          grey(0.45, 1.0, "primary")], "primary", rot=(0, 0, 180))],
      extras=[lambda a, m: ex_glow_strips(a, m, n=1, widths=(0.7,), inset=0.25)],
      colours={"primary": C["bone"], "secondary": C["hazard"], "trim": C["dark"], "glow": C["cyan"]},
      size=("xy", 8.0), bevel=0.0, budget=3000,
      names={"primary": "hull", "secondary": "stripe", "trim": "frame", "glow": "lights", "glass": "canopy"},
      sources_note="KayKit lander_A, used whole")

asset("ship_beam_emitter",
      build=build_emitter,
      colours={"primary": C["bone"], "secondary": C["mid"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.025, budget=1500,
      names={"primary": "barrel", "secondary": "bands", "trim": "prongs", "glow": "core"},
      attach={"object": "glow_beam_attach", "name": "BeamAttachment", "facing": "-Z"})

# --- the player stand-in: mockup and thumbnail only (Roblox uses the player's own avatar)
asset("avatar_hauler",
      build=build_avatar,
      colours={"primary": C["mid"], "secondary": C["bone"], "trim": C["dark"], "glow": C["cyan"], "glass": C["shadow"],
               "primary_metal": 0.05, "primary_rough": 0.6},
      size=None, bevel=0.07, budget=4000,
      names={"primary": "suit", "secondary": "panels", "trim": "joints", "glow": "lights", "glass": "visor"},
      attach={"object": "trim_grip", "name": "GripAttachment", "facing": "-Z"})

# --- dock, pads, consoles
asset("dock_platform",
      parts=[S("kss", "floor-panel", [grey(0.0, 0.5, "trim")], "secondary", fit=("xy", 12.0), scale=(1, 1, 1 / 3))],
      extras=[ex_box((12.8, 0.8, 0.45), (0, 6.0, 1.3), "primary"), ex_box((12.8, 0.8, 0.45), (0, -6.0, 1.3), "primary"),
              ex_box((0.8, 11.2, 0.45), (6.0, 0, 1.3), "primary"), ex_box((0.8, 11.2, 0.45), (-6.0, 0, 1.3), "primary"),
              ex_box((10.4, 0.2, 0.06), (0, 4.4, 1.22), "glow"), ex_box((10.4, 0.2, 0.06), (0, -4.4, 1.22), "glow"),
              ex_box((0.2, 7.6, 0.06), (0, 0, 1.22), "glow")],
      colours={"primary": C["bone"], "secondary": C["dark"], "trim": C["shadow"], "glow": C["cyan"]},
      size=None, bevel=0.06, budget=1500,
      names={"primary": "rim", "secondary": "deck", "trim": "under", "glow": "deck_lines"})

asset("pad_dock",
      parts=[S("kkb", "landingpad_small", [sat_hue(0, 60, "primary"), grey(0.0, 0.3, "trim")], "secondary", fit=("xy", 6.0))],
      extras=[ex_ring(0.72, 0.09, 1.0, dz=0.0)],
      colours={"primary": C["bone"], "secondary": C["dark"], "trim": C["shadow"], "glow": C["cyan"]},
      size=None, bevel=0.0, budget=1500,
      names={"primary": "bumpers", "secondary": "deck", "trim": "under", "glow": "ring"})

asset("dock_home",
      build=build_home,
      colours={"primary": C["bone"], "secondary": C["hazard"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.05, budget=4000,
      names={"primary": "frame", "secondary": "hazard", "trim": "struts", "glow": "deck_lines"})

asset("pad_relay",
      parts=[S("kkb", "landingpad_large", [sat_hue(0, 60, "secondary"), grey(0.0, 0.3, "trim")], "primary", fit=("xy", 8.0)),
             S("kss", "container-tall", [{"sat": (0.0, 0.3), "val": (0.9, 1.0), "slot": "glow"}, {"sat": (0.3, 1), "slot": "secondary"}], "trim", fit=("z", 2.6), loc=(3.1, 3.1, 0.3)),
             S("kss", "container-tall", [{"sat": (0.0, 0.3), "val": (0.9, 1.0), "slot": "glow"}, {"sat": (0.3, 1), "slot": "secondary"}], "trim", fit=("z", 2.6), loc=(-3.1, 3.1, 0.3)),
             S("kss", "container-tall", [{"sat": (0.0, 0.3), "val": (0.9, 1.0), "slot": "glow"}, {"sat": (0.3, 1), "slot": "secondary"}], "trim", fit=("z", 2.6), loc=(0, -3.6, 0.3))],
      extras=[ex_ring(0.62, 0.11, 0.0, dz=0.52), ex_ring(0.4, 0.07, 0.0, dz=0.52)],
      colours={"primary": C["mid"], "secondary": C["bone"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.0, budget=3000,
      names={"primary": "deck", "secondary": "bumpers", "trim": "pylons", "glow": "rings"})

asset("dock_registry_console",
      parts=[S("kss", "computer-system", [
          sat_hue(0, 70, "glass"),            # screens -> dark glass; content is added as glow strips
          grey(0.0, 0.55, "trim")], "primary", rot=(0, 0, 180))],
      extras=[lambda a, m: ex_glow_strips(a, m, n=3)],
      colours={"primary": C["bone"], "secondary": C["mid"], "trim": C["dark"], "glow": C["cyan"]},
      size=("z", 5.0), bevel=0.05, budget=1500,
      names={"primary": "body", "secondary": "panels", "trim": "frame", "glow": "screen", "glass": "screen_glass"})

asset("kz4_exchange_stall",
      build=build_stall,
      extras=[lambda a, m: ex_glow_strips(a, m, n=2, widths=(0.8, 0.5))],
      colours={"primary": C["bone"], "secondary": C["kzMint"], "trim": C["dark"], "glow": C["kzGlow"]},
      size=None, bevel=0.04, budget=2500,
      names={"primary": "counter", "secondary": "canopy", "trim": "frame", "glow": "ticker", "glass": "screens"})

asset("capacitor_rig",
      build=build_capacitor,
      extras=[ex_keep(lambda a, m: [H.new_obj("r", H.prim_torus(2.0, 0.12, seg=40, rseg=6, loc=(0, 0, 3.05), rot=(90, 0, 0)), m, "glow")], "glow_charge_ring")],
      colours={"primary": C["bone"], "secondary": C["mid"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.03, budget=3000,
      names={"primary": "frame", "secondary": "coils", "trim": "base", "glow": "coil_glow", "glass": "field"},
      pivots=["glow_charge_ring"])

# --- daily towables
asset("crate_tow",
      parts=[S("kkb", "cargo_A_packed", [sat_hue(330, 15, "primary"), sat_hue(15, 60, "primary"), grey(0.0, 1.0, "trim")], "primary", fit=("max", 3.6))],
      extras=[lambda a, m: [H.new_obj("band", H.prim_cyl(3.52 / 2 * 1.4142, 3.52 / 2 * 1.4142, 0.18, seg=4, loc=(0, 0, 2.5), rot=(0, 0, 45), cap=False), m, "secondary")],
              lambda a, m: [H.new_obj("lid", H.prim_box((0.3, 2.6, 0.05), loc=(0, 0, H.bbox_world([a])[1].z + 0.02)), m, "secondary")]],
      colours={"primary": C["bone"], "secondary": C["hazard"], "trim": C["dark"]},
      size=None, bevel=0.05, budget=1000,
      names={"primary": "body", "secondary": "stripe", "trim": "guards"})

asset("battery_tow",
      parts=[S("kss", "container", [{"sat": (0.0, 0.3), "val": (0.9, 1.0), "slot": "glow"}, sat_hue(0, 60, "primary"), grey(0.0, 0.9, "trim")], "primary", fit=("z", 3.0))],
      extras=[lambda a, m: [H.new_obj("cap_glow", H.prim_torus(0.62, 0.09, seg=24, rseg=6, loc=(0, 0, H.bbox_world([a])[1].z + 0.01), flat=0.4), m, "glow")]],
      colours={"primary": C["mid"], "trim": C["dark"], "glow": C["scrap"]},
      size=None, bevel=0.04, budget=1000,
      names={"primary": "shell", "trim": "caps", "glow": "charge_band"})

# --- debris and hull fragments (one torn edge each, Trim colour)
asset("debris_tank_cracked",
      parts=[S("kss", "container-tall", [sat_hue(0, 60, "primary"), grey(0.0, 0.5, "trim")], "secondary", fit=("z", 4.2))],
      torn=[{"co": (0, 0, 3.1), "no": (0.35, 0.1, 1), "teeth": 6, "amp": 0.45, "seed": 4}],
      colours={"primary": C["light"], "secondary": C["bone"], "trim": C["dark"]},
      size=None, bevel=0.04, budget=800,
      names={"primary": "shell", "secondary": "bands", "trim": "torn"})

asset("debris_pipe_elbow",
      parts=[S("kss", "pipe-bend", [grey(0.0, 0.5, "trim"), grey(0.5, 0.75, "secondary")], "primary", fit=("max", 3.0))],
      torn=[{"co": (0.9, 0, 0), "no": (1, 0.25, 0.1), "teeth": 5, "amp": 0.25, "seed": 7}],
      colours={"primary": C["light"], "secondary": C["dark"], "trim": C["dark"]},
      size=None, bevel=0.04, budget=900,
      names={"primary": "pipe", "secondary": "flange", "trim": "torn"})

asset("debris_dish_broken",
      parts=[S("ksk", "satelliteDish", [{"mat": "^metal$", "slot": "trim"}], "primary", fit=("max", 4.0), rot=(0, 28, 200))],
      torn=[{"co": (0.9, 0, 0), "no": (1, -0.3, 0.2), "teeth": 5, "amp": 0.22, "seed": 11, "fill": False}],
      colours={"primary": C["bone"], "trim": C["dark"]},
      size=None, bevel=0.04, budget=1000,
      names={"primary": "dish", "trim": "mount"})

asset("hull_fragment_window",
      parts=[S("kss", "wall-window", [sat_hue(0, 70, "glass"), grey(0.0, 0.45, "trim"), grey(0.45, 0.8, "primary")], "secondary", fit=("z", 7.0))],
      torn=[{"co": (0, 0, 5.6), "no": (0.3, 0, 1), "teeth": 8, "amp": 0.6, "seed": 3}],
      colours={"primary": C["light"], "secondary": C["bone"], "trim": C["dark"], "glass": C["glassTint"]},
      size=None, bevel=0.06, budget=1200,
      names={"primary": "plate", "secondary": "frame_light", "trim": "torn", "glass": "porthole"})

asset("hull_fragment_rib",
      parts=[S("ksk", "metalStructureCross", [{"mat": "^metal$", "slot": "primary"}, {"mat": "^pipe$", "slot": "secondary"}], "primary", fit=("max", 6.0))],
      torn=[{"co": (1.2, 1.2, 3.6), "no": (0.5, 0.5, 1), "teeth": 7, "amp": 0.5, "seed": 5}],
      colours={"primary": C["light"], "secondary": C["mid"], "trim": C["dark"]},
      size=None, bevel=0.04, budget=1500,
      names={"primary": "beams", "secondary": "braces", "trim": "torn"})

# --- collectibles and pickups
asset("pickup_power_cell",
      parts=[S("ksk", "barrel", [{"mat": "^metal$", "slot": "primary"}], "trim", fit=("z", 1.5))],
      extras=[lambda a, m: [H.new_obj("band", H.prim_cyl(0.66, 0.66, 0.2, seg=8, loc=(0, 0, 0.75), rot=(0, 0, 22.5), cap=False), m, "glow")]],
      colours={"primary": C["bone"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.03, budget=600,
      names={"primary": "shell", "trim": "caps", "glow": "charge"})

asset("collectible_core_shard",
      build=build_core_shard,
      colours={"trim": C["dark"], "glow": C["shard"]},
      size=None, bevel=0.02, budget=900,
      names={"trim": "cage", "glow": "crystal"},
      pivots=["glow_crystal"])

asset("collectible_data_chip",
      build=build_chip,
      colours={"primary": C["dark"], "secondary": C["mid"], "trim": C["shadow"], "glow": C["gold"]},
      size=None, bevel=0.015, budget=900,
      names={"primary": "board", "secondary": "frame", "trim": "pins", "glow": "traces"})

asset("pickup_scrap_cluster",
      parts=[S("ksk", "rocksSmallOre", [{"mat": "alienPlant", "slot": "glow"}, {"mat": "^rock$", "nz": (-1, 0.35), "slot": "secondary"}], "primary", fit=("xy", 1.8))],
      colours={"primary": C["light"], "secondary": C["mid"], "glow": C["scrap"]},
      size=None, bevel=0.0, budget=900,
      names={"primary": "chunks", "secondary": "chunk_sides", "glow": "glints"})


# --- Salvage Drive (slice 12)
asset("beacon_mast",
      build=build_beacon,
      colours={"primary": C["light"], "secondary": C["bone"], "trim": C["dark"], "glow": C["cyan"]},
      size=None, bevel=0.03, budget=3000,
      names={"primary": "mast", "secondary": "braces", "trim": "foot", "glow": "lamp_glow"},
      pivots=["glow_lamp"])

# ---------------------------------------------------------------- build

def single_material(o):
    """Reduce an object to its one used material (as separate_by_slot does)."""
    used = sorted({p.material_index for p in o.data.polygons})
    mat = o.data.materials[used[0]]
    o.data.materials.clear()
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.material_index = 0


def build(name, cfg):
    H.reset()
    mats = H.make_slot_materials(PAL, cfg.get("colours", {}))
    objs = []
    if "build" in cfg:
        objs = cfg["build"](mats)
    for part in cfg.get("parts", []):
        ob = H.import_source(*part["src"])
        H.centre_source(ob)
        H.apply_slots(ob, mats, part["rules"], part["default"])
        if part["fit"]:
            H.fit_source(ob, part["fit"][1], part["fit"][0])
        H.xform(ob, loc=part["loc"], rot=part["rot"], scale=part["scale"])
        objs.append(ob)
    keep = [o for o in objs if o.name.startswith("keep_")]
    objs = [o for o in objs if not o.name.startswith("keep_")]
    for o in keep:
        o.name = o.name[len("keep_"):]
        o.data.name = o.name + "_mesh"
    a = H.join(objs)
    a.name = "asset"
    H.clean(a)
    if cfg.get("size"):
        H.normalise([a] + keep, cfg["size"][1], cfg["size"][0])
    for ex in cfg.get("extras", []):
        new = ex(a, mats) or []
        for o in [o for o in new if o.name.startswith("keep_")]:
            o.name = o.name[len("keep_"):]
            o.data.name = o.name + "_mesh"
            keep.append(o)
        new = [o for o in new if o not in keep]
        if new:
            a = H.join([a] + new)
            a.name = "asset"
    for t in cfg.get("torn", []):
        H.torn_bisect(a, mats, t["co"], t["no"], teeth=t.get("teeth", 7), amp=t.get("amp", 0.3), seed=t.get("seed", 1), fill=t.get("fill", True))
    H.clean(a)
    budget = cfg.get("budget", 1500)
    bw = cfg.get("bevel", 0.0)
    bevel_used = 0
    if bw > 0:
        for seg in (2, 1):
            m = H.bevel(a, bw, seg)
            if H.tri_count([a]) <= budget:
                H.apply_mods(a)
                bevel_used = seg
                break
            a.modifiers.remove(m)
    for o in keep:
        single_material(o)
    objs = H.separate_by_slot(a, cfg.get("names", {})) + keep
    # final re-centre (no scaling): base centre at origin
    mn, mx = H.bbox_world(objs)
    from mathutils import Matrix
    T = Matrix.Translation(Vector((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z)))
    for o in objs:
        o.data.transform(T)
        o.data.update()
    for o in objs:
        H.shade(o)
        H.bake_vertex_shade(o)
    for pv in cfg.get("pivots", []):
        for o in objs:
            if o.name == pv:
                H.set_origin_bbox_centre(o)
    att = cfg.get("attach")
    if att:
        for o in objs:
            if o.name == att["object"]:
                amn, amx = H.bbox_world([o])
                c = (amn + amx) / 2
                o["roblox_attachment"] = att["name"]
                o["roblox_attachment_facing"] = att["facing"]
                att = dict(att, point_glb=[round(c.x, 4), round(c.z, 4), round(-c.y, 4)])
    tris = H.tri_count(objs)
    areas = H.slot_area(objs)
    mn, mx = H.bbox_world(objs)
    os.makedirs(OUT, exist_ok=True)
    path = f"{OUT}/{name}.glb"
    H.export_glb(path)
    tot = sum(areas.values()) or 1
    stat = {"name": name, "tris": tris, "objects": [o.name for o in objs], "kb": round(os.path.getsize(path) / 1024, 1),
            "dims": [round(mx.x - mn.x, 3), round(mx.z - mn.z, 3), round(mx.y - mn.y, 3)],
            "slot_share": {k: round(v / tot, 3) for k, v in areas.items()},
            "colours": {o.name.split("_")[0]: o.data.materials[0]["hb_hex"] for o in objs},
            "bevel_segments": bevel_used,
            "budget_tris": budget,
            "attach": att if isinstance(att, dict) and "point_glb" in att else None,
            "pivots": cfg.get("pivots", [])}
    print("BUILD", json.dumps(stat))
    return stat


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    names = argv or list(ASSETS)
    stats_path = f"{OUT}/_build.json"
    stats = {}
    if os.path.exists(stats_path):
        with open(stats_path) as f:
            stats = json.load(f)
    for n in names:
        stats[n] = build(n, ASSETS[n])
    with open(stats_path, "w") as f:
        json.dump(stats, f, indent=1, sort_keys=True)


main()
