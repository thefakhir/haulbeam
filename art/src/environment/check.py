"""Lint every environment .glb against bible 3.1 / 7.3 rules. Run: python3 -I art/src/environment/check.py"""
import json, os, struct, sys
ART = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ART, "out", "environment")
SLOTS = {"HB_Primary", "HB_Secondary", "HB_Trim", "HB_Glow", "HB_Glass"}
bad = 0
for f in sorted(os.listdir(OUT)):
    if not f.endswith(".glb"):
        continue
    b = open(os.path.join(OUT, f), "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    errs = []
    mats = [m["name"] for m in j.get("materials", [])]
    if set(mats) - SLOTS: errs.append(f"bad materials {set(mats) - SLOTS}")
    if j.get("images") or j.get("textures"): errs.append("has images")
    if j.get("skins") or j.get("animations"): errs.append("has skins/animations")
    scene_nodes = j["scenes"][0]["nodes"]
    if any("children" in nd for nd in j["nodes"]): errs.append("has parenting")
    if len(scene_nodes) != len(j["nodes"]): errs.append("nodes not all at root")
    tris = 0; per = []
    acc = j["accessors"]
    lowest = 1e9
    for nd in j["nodes"]:
        mesh = j["meshes"][nd["mesh"]]
        if len(mesh["primitives"]) != 1: errs.append(f"{nd['name']} has {len(mesh['primitives'])} primitives")
        for p in mesh["primitives"]:
            t = acc[p["indices"]]["count"] // 3; tris += t; per.append(t)
            if "COLOR_0" not in p["attributes"]: errs.append(f"{nd['name']} no COLOR_0")
            lowest = min(lowest, acc[p["attributes"]["POSITION"]]["min"][1] + nd.get("translation", [0, 0, 0])[1])
        if not nd["name"].split("_")[0] in ("primary", "secondary", "trim", "glow", "glass"): errs.append(f"name {nd['name']}")
    if max(per) > 10000: errs.append("object over 10k tris")
    if abs(lowest) > 0.01: errs.append(f"lowest Y {lowest:.3f}")
    kb = len(b) / 1024
    print(f"{'OK ' if not errs else 'BAD'} {f:28s} tris={tris:5d} objs={len(per)} maxobj={max(per):5d} kb={kb:6.1f} {'; '.join(errs)}")
    bad += bool(errs)
sys.exit(1 if bad else 0)
