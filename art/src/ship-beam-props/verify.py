# Check every exported glb in art/out/ship-beam-props against the bible rules (9) and Roblox constraints.
# Usage: python3 -I verify.py [names...]   (plain Python, parses the GLB JSON + binary chunks)
import json, os, struct, sys

ART = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ART, "out", "ship-beam-props")
ALLOWED = {"HB_Primary", "HB_Secondary", "HB_Trim", "HB_Glow", "HB_Glass"}
CT = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_glb(p):
    b = open(p, "rb").read()
    assert b[:4] == b"glTF", "not a glb"
    off, j, binc = 12, None, b""
    while off < len(b):
        ln, typ = struct.unpack("<II", b[off:off + 8])
        chunk = b[off + 8:off + 8 + ln]
        if typ == 0x4E4F534A:
            j = json.loads(chunk)
        elif typ == 0x004E4942:
            binc = chunk
        off += 8 + ln
    return j, binc


def accessor(j, binc, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    fmt, sz = CT[a["componentType"]]
    n = NC[a["type"]]
    stride = bv.get("byteStride", sz * n)
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    out = []
    for k in range(a["count"]):
        o = base + k * stride
        out.append(struct.unpack("<" + fmt * n, binc[o:o + sz * n]))
    norm = a.get("normalized", False)
    if norm and fmt in "BH":
        m = 255.0 if fmt == "B" else 65535.0
        out = [tuple(v / m for v in t) for t in out]
    return out


def node_world(j):
    """Node translations only (we never rotate/scale nodes)."""
    res = {}
    for i, nd in enumerate(j["nodes"]):
        res[i] = nd.get("translation", [0, 0, 0])
    return res


PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
BUILD = json.load(open(f"{OUT}/_build.json"))
SLOTNAME = {"HB_Primary": "primary", "HB_Secondary": "secondary", "HB_Trim": "trim", "HB_Glow": "glow", "HB_Glass": "glass"}


def lin_to_srgb_hex(c):
    out = []
    for v in c[:3]:
        v = v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
        out.append(max(0, min(255, round(v * 255))))
    return "#%02X%02X%02X" % tuple(out)


def check(name):
    p = f"{OUT}/{name}.glb"
    j, binc = read_glb(p)
    errs, warns = [], []
    b = BUILD.get(name, {})
    # material values: colour round-trips to the recorded palette hex, glass blend + alpha, glow strength
    for m in j.get("materials", []):
        slot = SLOTNAME.get(m["name"])
        if not slot:
            continue
        bcf = m.get("pbrMetallicRoughness", {}).get("baseColorFactor", [1, 1, 1, 1])
        hx = lin_to_srgb_hex(bcf)
        want = b.get("colours", {}).get(slot)
        if want and hx.upper() != want.upper():
            errs.append(f"{m['name']} colour {hx} != recorded {want}")
        if slot == "glass":
            if m.get("alphaMode") != "BLEND" or abs(bcf[3] - PAL["slots"]["glass"]["alpha"]) > 0.01:
                errs.append(f"HB_Glass alphaMode={m.get('alphaMode')} alpha={bcf[3]:.2f}")
        if slot == "glow":
            ef = m.get("emissiveFactor", [0, 0, 0])
            es = m.get("extensions", {}).get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0)
            if max(ef) <= 0 or abs(es * max(ef) - PAL["slots"]["glow"]["emissiveStrength"]) > 0.05:
                errs.append(f"HB_Glow emissive {ef} x {es}")
    mats = [m["name"] for m in j.get("materials", [])]
    bad = [m for m in mats if m not in ALLOWED]
    if bad:
        errs.append(f"materials not allowed: {bad}")
    if j.get("images") or j.get("textures"):
        errs.append("has images/textures")
    if j.get("animations") or j.get("skins"):
        errs.append("has animation/skin")
    scene = j["scenes"][j.get("scene", 0)]
    for ni, nd in enumerate(j["nodes"]):
        if nd.get("children"):
            errs.append(f"node {nd.get('name')} has children")
        if "mesh" not in nd:
            errs.append(f"node {nd.get('name')} is empty")
        if "rotation" in nd or "scale" in nd:
            warns.append(f"node {nd.get('name')} has rotation/scale")
    if len(scene["nodes"]) != len(j["nodes"]):
        errs.append("not every node is a scene root")
    tris = 0
    mn = [1e9] * 3
    mx = [-1e9] * 3
    col_vals = set()
    glow_z = []
    tr = node_world(j)
    for ni, nd in enumerate(j["nodes"]):
        m = j["meshes"][nd["mesh"]]
        if len(m["primitives"]) != 1:
            errs.append(f"mesh {m.get('name')} has {len(m['primitives'])} primitives")
        for pr in m["primitives"]:
            at = pr["attributes"]
            if "COLOR_0" not in at:
                errs.append(f"{nd.get('name')}: no COLOR_0")
            else:
                for c in accessor(j, binc, at["COLOR_0"])[::7]:
                    col_vals.add(round(c[0], 2))
            if "TEXCOORD_0" in at:
                warns.append(f"{nd.get('name')}: has UVs")
            idx = accessor(j, binc, pr["indices"]) if "indices" in pr else None
            pos = accessor(j, binc, at["POSITION"])
            tris += (len(idx) if idx else len(pos)) // 3
            t = tr[ni]
            for v in pos:
                w = [v[k] + t[k] for k in range(3)]
                for k in range(3):
                    mn[k] = min(mn[k], w[k])
                    mx[k] = max(mx[k], w[k])
            matname = j["materials"][pr["material"]]["name"] if "material" in pr else None
            if matname == "HB_Glow":
                glow_z += [v[2] + t[2] for v in pos]
    if abs(mn[1]) > 0.01:
        errs.append(f"lowest Y is {mn[1]:.3f}, want 0")
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2
    # A kit modelled on a reference body (suit.py) keeps that body's origin, the feet centre.
    if b.get("origin") != "rig" and (abs(cx) > 0.02 or abs(cz) > 0.02):
        errs.append(f"bbox not centred: x={cx:.3f} z={cz:.3f}")
    if col_vals and (min(col_vals) < 0.70 or max(col_vals) > 1.001):
        errs.append(f"COLOR_0 out of range {min(col_vals)}..{max(col_vals)}")
    if b.get("budget_tris") and tris > b["budget_tris"]:
        errs.append(f"{tris} tris > budget {b['budget_tris']}")
    if tris > 20000:
        errs.append("over the Roblox 20k triangle cap")
    kb = os.path.getsize(p) / 1024
    if kb > 300:
        errs.append(f"{kb:.0f} KB > 300 KB")
    if len(j["nodes"]) > 4:
        warns.append(f"{len(j['nodes'])} objects > 4 (bible prop budget)")
    extras = {nd.get("name"): nd.get("extras") for nd in j["nodes"] if nd.get("extras")}
    return {"name": name, "ok": not errs, "errors": errs, "warnings": warns, "tris": tris, "kb": round(kb, 1),
            "objects": [nd.get("name") for nd in j["nodes"]], "materials": mats,
            "size_xyz": [round(mx[k] - mn[k], 3) for k in range(3)],
            "colour_values_seen": sorted(col_vals)[:3] + ["..."] + sorted(col_vals)[-3:] if len(col_vals) > 6 else sorted(col_vals),
            "glow_mean_z": round(sum(glow_z) / len(glow_z), 3) if glow_z else None, "extras": extras}


names = sys.argv[1:] or sorted(f[:-4] for f in os.listdir(OUT) if f.endswith(".glb"))
allok = True
res = []
for n in names:
    r = check(n)
    res.append(r)
    allok &= r["ok"]
    print(("OK   " if r["ok"] else "FAIL ") + json.dumps(r))
json.dump(res, open(f"{OUT}/_verify.json", "w"), indent=1)
sys.exit(0 if allok else 1)
