#!/usr/bin/env python3
"""Summarise every .glb under art/out/ as JSON: triangles, bounds and slot list per file.

  python3 -I art/tools/glb_stats.py > stats.json
  python3 -I art/tools/glb_stats.py --diff before.json after.json

art-rebuild.sh uses it to compare a fresh rebuild with the committed files. Byte-identical
rebuilds are not promised (plan 1.10), so the comparison is on these numbers, not on bytes.
Standard library only.
"""
import json
import os
import struct
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def stats(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    g = json.loads(b[20:20 + n])
    tris = 0
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    slots = set()
    for m in g.get("meshes", []):
        for p in m["primitives"]:
            acc = g["accessors"]
            tris += acc[p["indices"]]["count"] // 3 if "indices" in p else acc[p["attributes"]["POSITION"]]["count"] // 3
            pos = acc[p["attributes"]["POSITION"]]
            lo = [min(a, b) for a, b in zip(lo, pos["min"])]
            hi = [max(a, b) for a, b in zip(hi, pos["max"])]
            if "material" in p:
                slots.add(g["materials"][p["material"]].get("name", "?"))
    return {"tris": tris, "min": [round(v, 3) for v in lo], "max": [round(v, 3) for v in hi], "slots": sorted(slots)}


def collect():
    out = {}
    base = os.path.join(ROOT, "art", "out")
    for d, _, names in os.walk(base):
        for n in sorted(names):
            if n.endswith(".glb"):
                p = os.path.join(d, n)
                out[os.path.relpath(p, ROOT)] = stats(p)
    return dict(sorted(out.items()))


def diff(a, b):
    lines = []
    for k in sorted(set(a) | set(b)):
        if k not in a:
            lines.append("NEW     " + k)
        elif k not in b:
            lines.append("GONE    " + k)
        elif a[k] != b[k]:
            lines.append("CHANGED %s: %s -> %s" % (k, a[k], b[k]))
    return lines


def main(argv):
    if argv[:1] == ["--diff"]:
        a = json.load(open(argv[1]))
        b = json.load(open(argv[2]))
        lines = diff(a, b)
        print("\n".join(lines) if lines else "no differences in triangles, bounds or slots")
        return 1 if lines else 0
    json.dump(collect(), sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
