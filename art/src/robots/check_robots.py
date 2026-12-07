"""Lint the robot GLBs against the bible (section 9) and roblox-constraints.md.

  python3 -I art/src/robots/check_robots.py [name ...]

Pure Python + Pillow (system python3). Reads art/out/robots/*.glb, the build log
and the masks from render.py. Prints one line per check, exits 1 on any FAIL.
WARN lines are rules that are guidance (slot shares) or ASSUMED budgets.
"""
import json, math, os, struct, sys, itertools

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ART, "out", "robots")
MASKS = os.path.join(ART, "renders", "robots", "masks")
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
LOG = json.load(open(os.path.join(OUT, "build_log.json")))
SLOT_NAMES = {PAL["slots"][s]["name"]: s for s in ("primary", "secondary", "trim", "glow", "glass")}

SHARES = {"primary": (0.50, 0.65), "secondary": (0.15, 0.30), "trim": (0.10, 0.20), "glow": (0.02, 0.06), "glass": (0.0, 0.10)}
SHARES_GLASSY = dict(SHARES, glass=(0.0, 0.35), primary=(0.30, 0.65))

results = []


def rec(level, name, msg):
    results.append((level, name, msg))
    print("%-4s %-18s %s" % (level, name, msg))


def read_glb(path):
    data = open(path, "rb").read()
    magic, ver, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and ver == 2
    off, js, binc = 12, None, b""
    while off < length:
        clen, ctype = struct.unpack_from("<I4s", data, off)
        chunk = data[off + 8: off + 8 + clen]
        if ctype == b"JSON":
            js = json.loads(chunk)
        elif ctype == b"BIN\x00":
            binc = chunk
        off += 8 + clen
    return js, binc


COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def accessor(js, binc, i):
    a = js["accessors"][i]
    bv = js["bufferViews"][a["bufferView"]]
    fmt, size = COMP[a["componentType"]]
    n = NCOMP[a["type"]]
    stride = bv.get("byteStride", size * n)
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    out = []
    for k in range(a["count"]):
        out.append(struct.unpack_from("<" + fmt * n, binc, base + k * stride))
    return out


def qrot(q, v):
    x, y, z, w = q
    vx, vy, vz = v
    # v' = v + 2w(q x v) + 2 q x (q x v)
    cx, cy, cz = y * vz - z * vy, z * vx - x * vz, x * vy - y * vx
    cx2, cy2, cz2 = y * cz - z * cy, z * cx - x * cz, x * cy - y * cx
    return (vx + 2 * (w * cx + cx2), vy + 2 * (w * cy + cy2), vz + 2 * (w * cz + cz2))


def mesh_world(js, binc):
    """Yield (node name, material name, triangles in world coords)."""
    for ni in js["scenes"][js.get("scene", 0)]["nodes"]:
        node = js["nodes"][ni]
        if "mesh" not in node:
            continue
        t = node.get("translation", [0, 0, 0])
        r = node.get("rotation", [0, 0, 0, 1])
        s = node.get("scale", [1, 1, 1])
        for prim in js["meshes"][node["mesh"]]["primitives"]:
            pos = accessor(js, binc, prim["attributes"]["POSITION"])
            pos = [tuple(a + b for a, b in zip(qrot(r, (p[0] * s[0], p[1] * s[1], p[2] * s[2])), t)) for p in pos]
            idx = [i[0] for i in accessor(js, binc, prim["indices"])] if "indices" in prim else list(range(len(pos)))
            tris = [(pos[idx[k]], pos[idx[k + 1]], pos[idx[k + 2]]) for k in range(0, len(idx), 3)]
            mat = js["materials"][prim["material"]]["name"] if "material" in prim else None
            yield node.get("name", "?"), mat, tris, prim


def area(t):
    a, b, c = t
    u = [b[i] - a[i] for i in range(3)]
    v = [c[i] - a[i] for i in range(3)]
    cr = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return 0.5 * math.sqrt(sum(x * x for x in cr))


def check_glb(name, info):
    path = os.path.join(OUT, name + ".glb")
    js, binc = read_glb(path)
    kb = os.path.getsize(path) / 1024
    rec("OK" if kb < 300 else "FAIL", name, "size %.0f KB (target < 300)" % kb)
    rec("OK" if not js.get("images") and not js.get("textures") else "FAIL", name, "images in file: %d" % len(js.get("images", [])))
    rec("OK" if not js.get("skins") and not js.get("animations") else "FAIL", name, "no skins/animations")
    nodes = js["nodes"]
    parented = any("children" in n for n in nodes)
    rec("FAIL" if parented else "OK", name, "no root node / parenting")
    mats = [m["name"] for m in js.get("materials", [])]
    bad = [m for m in mats if m not in SLOT_NAMES]
    rec("FAIL" if bad else "OK", name, "materials only HB_* slots%s" % ((" bad: %s" % bad) if bad else ""))
    meshes = list(mesh_world(js, binc))
    per_node = {}
    for nn, mat, tris, prim in meshes:
        per_node.setdefault(nn, set()).add(mat)
    multi = [n for n, m in per_node.items() if len(m) > 1]
    rec("FAIL" if multi else "OK", name, "one material per object%s" % ((" bad: %s" % multi) if multi else ""))
    nobj = len(per_node)
    rec("OK" if nobj <= 12 else "FAIL", name, "objects %d (max 12)" % nobj)
    has_col = all("COLOR_0" in prim["attributes"] for _, _, _, prim in meshes)
    rec("OK" if has_col else "FAIL", name, "COLOR_0 vertex shading on every primitive")
    lo, hi, grey = 9, -9, True
    for _, _, _, prim in meshes:
        for c4 in accessor(js, binc, prim["attributes"]["COLOR_0"]):
            c3 = c4[:3]
            if js["accessors"][prim["attributes"]["COLOR_0"]]["componentType"] != 5126:
                c3 = [x / 65535.0 for x in c3] if js["accessors"][prim["attributes"]["COLOR_0"]]["componentType"] == 5123 else [x / 255.0 for x in c3]
            lo, hi = min(lo, min(c3)), max(hi, max(c3))
            grey = grey and max(c3) - min(c3) < 1e-3
    rec("OK" if lo >= 0.72 - 1e-3 and hi <= 1.0 + 1e-3 and grey else "FAIL", name,
        "COLOR_0 range %.3f..%.3f, grey=%s (want 0.72..1.00, R=G=B)" % (lo, hi, grey))
    ntris = sum(len(t) for _, _, t, _ in meshes)
    budget = info["tri_budget"]
    rec("OK" if ntris <= budget else "FAIL", name, "tris %d (budget %d)" % (ntris, budget))
    # geometry
    pts = [p for _, _, tris, _ in meshes for t in tris for p in t]
    mn = [min(p[i] for p in pts) for i in range(3)]
    mx = [max(p[i] for p in pts) for i in range(3)]
    h = mx[1] - mn[1]
    rec("OK" if abs(h - info["height"]) <= 0.02 * info["height"] else "FAIL", name, "height %.2f (want %.2f +-2%%)" % (h, info["height"]))
    rec("OK" if abs(mn[1]) <= 0.01 else "FAIL", name, "lowest Y %.3f" % mn[1])
    if info["family"] == "haulers":  # bible 4.1: 3.0 tall, 5.0 long
        L = mx[2] - mn[2]
        rec("OK" if abs(L - 5.0) <= 0.25 else "WARN", name, "length %.2f (bible 5.0)" % L)
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2
    rec("OK" if abs(cx) <= 0.01 and abs(cz) <= 0.01 else "FAIL", name, "bbox centre X %.3f Z %.3f" % (cx, cz))
    # glow centroid must be on the -Z (front) side
    gt = [t for nn, mat, tris, _ in meshes if SLOT_NAMES.get(mat) == "glow" for t in tris]
    gw = sum(area(t) for t in gt)
    gz = sum(area(t) * (t[0][2] + t[1][2] + t[2][2]) / 3 for t in gt) / gw if gw else 0
    gp = gt  # area-weighted centroid of all glow surface
    rec("OK" if gp and gz < 0 else "FAIL", name, "glow centroid Z %.2f (must be < 0, faces -Z)" % gz)
    # slot shares by area
    sa = {}
    for nn, mat, tris, _ in meshes:
        sa[SLOT_NAMES.get(mat, "?")] = sa.get(SLOT_NAMES.get(mat, "?"), 0) + sum(area(t) for t in tris)
    tot = sum(sa.values())
    glassy = info["family"] in ("orbiters", "driftlings")
    lim = SHARES_GLASSY if glassy else SHARES
    parts = []
    off = []
    for s in ("primary", "secondary", "trim", "glow", "glass"):
        f = sa.get(s, 0) / tot
        parts.append("%s %.0f%%" % (s[:4], f * 100))
        lo, hi = lim[s]
        if not (lo - 1e-9 <= f <= hi + 1e-9):
            off.append(s)
    rec("RULE" if off else "OK", name, "slot shares " + ", ".join(parts) + ((" (outside bible range: %s)" % ",".join(off)) if off else ""))
    # thinnest non-glow object, measured as the smallest bbox side
    thin = []
    for nn, mat, tris, _ in meshes:
        if SLOT_NAMES.get(mat) == "glow":
            continue
        p = [q for t in tris for q in t]
        dims = [max(x[i] for x in p) - min(x[i] for x in p) for i in range(3)]
        thin.append((min(dims), nn))
    t0 = min(thin)
    rec("OK" if t0[0] >= 0.08 * h else "WARN", name, "thinnest object bbox side %.2f (%s); 8%% of height = %.2f" % (t0[0], t0[1], 0.08 * h))
    return {"tris": ntris, "kb": kb, "objects": nobj, "shares": {k: round(v / tot, 3) for k, v in sa.items()}}


def load_mask(path, red=False):
    from PIL import Image
    im = Image.open(path).convert("RGB")
    w, h = im.size
    px = im.load()
    if red:
        return [[1 if (px[x, y][0] > 128 and px[x, y][1] < 100) else 0 for x in range(w)] for y in range(h)]
    return [[1 if sum(px[x, y]) < 384 else 0 for x in range(w)] for y in range(h)]


def bbox_crop(m):
    ys = [y for y, row in enumerate(m) if any(row)]
    xs = [x for x in range(len(m[0])) if any(row[x] for row in m)]
    return min(xs), min(ys), max(xs), max(ys)


def to64(path):
    from PIL import Image
    im = Image.open(path).convert("L")
    m = load_mask(path)
    x0, y0, x1, y1 = bbox_crop(m)
    side = max(x1 - x0, y1 - y0) + 1
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    box = (int(cx - side / 2), int(cy - side / 2), int(cx - side / 2) + side, int(cy - side / 2) + side)
    sm = im.crop(box).resize((64, 64), Image.BILINEAR)
    return [1 if v < 128 else 0 for v in sm.getdata()]


def check_masks(name):
    sil = os.path.join(MASKS, name + "_sil.png")
    if not os.path.exists(sil):
        rec("WARN", name, "no masks yet (run render.py)")
        return
    m = load_mask(sil)
    x0, y0, x1, y1 = bbox_crop(m)
    filled = sum(sum(r[x0:x1 + 1]) for r in m[y0:y1 + 1])
    rect = (x1 - x0 + 1) * (y1 - y0 + 1)
    rec("OK" if filled / rect >= 0.35 else "FAIL", name, "silhouette fill %.0f%% of bbox (min 35%%)" % (100 * filled / rect))
    eye = load_mask(os.path.join(MASKS, name + "_eye.png"), red=True)
    e = sum(map(sum, eye))
    rec("OK" if e / filled >= 0.06 else "WARN", name, "eye/visor %.1f%% of front silhouette (min 6%%)" % (100 * e / filled))


def iou(a, b):
    i = sum(1 for x, y in zip(a, b) if x and y)
    u = sum(1 for x, y in zip(a, b) if x or y)
    return i / u if u else 0


def check_iou(names):
    fam = {n: LOG[n]["family"] for n in names}
    for view in ("sil", "side"):
        ms = {}
        for n in names:
            p = os.path.join(MASKS, "%s_%s.png" % (n, view))
            if os.path.exists(p):
                ms[n] = to64(p)
        worst = (0, None, None)
        for a, b in itertools.combinations(sorted(ms), 2):
            if fam[a] == fam[b]:
                continue
            v = iou(ms[a], ms[b])
            if v > 0.75:
                rec("FAIL", a, "%s IoU %.2f with %s (max 0.75 across families)" % (view, v, b))
            worst = max(worst, (v, a, b))
        if worst[1]:
            rec("OK" if worst[0] <= 0.75 else "FAIL", "all", "worst cross-family %s IoU %.2f (%s vs %s)" % (view, worst[0], worst[1], worst[2]))


def check_palette_siblings():
    sys.path.insert(0, HERE)
    import palette_models as pm
    for fam, v in PAL["families"].items():
        models = v.get("models", {})
        names = sorted(models)
        for a, b in itertools.combinations(names, 2):
            dp = pm.de(models[a]["primary"], models[b]["primary"])
            ds = pm.de(models[a]["secondary"], models[b]["secondary"])
            rec("OK" if max(dp, ds) >= 20 else "FAIL", fam, "siblings %s/%s dE primary %.1f secondary %.1f (one must be >= 20)" % (a, b, dp, ds))
        for a in names:
            d = pm.de(models[a]["primary"], PAL["beam"]["main"])
            rec("OK" if d >= 20 else "FAIL", fam, "%s primary vs beam dE %.1f" % (a, d))


def main():
    # --no-write: check only, leave art/out/robots/lint.json as it is (scripts/check.sh uses it,
    # since the mask checks depend on local renders that a fresh checkout does not have).
    args = sys.argv[1:]
    write = "--no-write" not in args
    names = [a for a in args if a != "--no-write"] or list(LOG)
    summary = {}
    for n in names:
        summary[n] = check_glb(n, LOG[n])
        check_masks(n)
    check_iou(names)
    check_palette_siblings()
    fails = [r for r in results if r[0] == "FAIL"]
    warns = [r for r in results if r[0] == "WARN"]
    rules = [r for r in results if r[0] == "RULE"]
    print("SUMMARY %d checks, %d FAIL, %d RULE (bible 3.1 slot-share misses, reported not blocking), %d WARN" % (len(results), len(fails), len(rules), len(warns)))
    if write:
        with open(os.path.join(OUT, "lint.json"), "w") as f:
            json.dump({"summary": summary, "results": results}, f, indent=1)
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
