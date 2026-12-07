#!/usr/bin/env python3
"""Silhouette lint for the robots (bible 9; a step of scripts/check.sh). Needs no keys.

  python3 -I art/tools/check_silhouettes.py            check (standard library only)
  python3 -I art/tools/check_silhouettes.py --write    rebuild art/out/robots/silhouettes.json

The renders the bible's silhouette rule needs live in the git-ignored art/renders/, so a fresh
checkout has none. --write therefore stores each robot's front and side silhouette, cut to its
bounding square and scaled to 64 x 64 px (the same cut check_robots.py uses), in
art/out/robots/silhouettes.json, with the sha256 of the .glb it was rendered from. --write needs
Pillow and the masks from art/src/robots/render.py (scripts/art-render.sh makes them).

The check fails when:
  - a robot in art/out/robots/build_log.json has no silhouette entry, or its .glb changed since
    the entry was written (stale: render the masks again and run --write);
  - two robots of different families overlap by more than 0.75 IoU at 64 px, front or side.
Within a family the bible asks for a different counted feature instead; content/collection.ts
checks that for the models the game ships.
The rules live in check(), which tests/py/test_check_silhouettes.py imports.
"""
import hashlib
import itertools
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, ".."))
OUT = os.path.join(ART, "out", "robots")
DATA = os.path.join(OUT, "silhouettes.json")
MASKS = os.path.join(ART, "renders", "robots", "masks")
SIZE = 64
VIEWS = ("sil", "side")
MAX_CROSS_FAMILY_IOU = 0.75


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pack(bits):
    """64 x 64 bits (1 = inside the silhouette), row by row, as hex."""
    n = 0
    for b in bits:
        n = (n << 1) | (1 if b else 0)
    return "%0*x" % (SIZE * SIZE // 4, n)


def unpack(text):
    n = int(text, 16)
    total = SIZE * SIZE
    return [(n >> (total - 1 - i)) & 1 for i in range(total)]


def iou(a, b):
    inter = sum(1 for x, y in zip(a, b) if x and y)
    union = sum(1 for x, y in zip(a, b) if x or y)
    return inter / union if union else 0.0


def check(log, data, glb_sha):
    """Return (errors, notes).

    log      the robots build log: {name: {"family": ...}}
    data     the parsed silhouettes.json
    glb_sha  {name: sha256 of art/out/robots/<name>.glb as it is now}
    """
    errors, notes = [], []
    models = data.get("models", {})
    masks = {}
    for name in log:
        entry = models.get(name)
        if entry is None:
            errors.append("%s: no silhouette in art/out/robots/silhouettes.json (render its masks, then run --write)" % name)
            continue
        if entry.get("glbSha256") != glb_sha.get(name):
            errors.append("%s: silhouette is stale, the .glb changed since it was rendered (render its masks, then run --write)" % name)
            continue
        masks[name] = {v: unpack(entry[v]) for v in VIEWS}
    for view in VIEWS:
        worst = None
        for a, b in itertools.combinations(sorted(masks), 2):
            if log[a]["family"] == log[b]["family"]:
                continue
            v = iou(masks[a][view], masks[b][view])
            if v > MAX_CROSS_FAMILY_IOU:
                errors.append("%s vs %s: %s IoU %.3f across families (max %.2f)" % (a, b, view, v, MAX_CROSS_FAMILY_IOU))
            if worst is None or v > worst[0]:
                worst = (v, a, b)
        if worst is not None:
            notes.append("worst cross-family %s IoU %.3f (%s vs %s)" % (view, worst[0], worst[1], worst[2]))
    return errors, notes


def load_log():
    with open(os.path.join(OUT, "build_log.json")) as f:
        return json.load(f)


def current_shas(log):
    out = {}
    for name in log:
        p = os.path.join(OUT, name + ".glb")
        if os.path.exists(p):
            out[name] = sha256(p)
    return out


def write(log):
    sys.path.insert(0, os.path.join(ART, "src", "robots"))
    import check_robots  # noqa: E402  (Pillow; the same 64 px cut as the local lint)

    models = {}
    for name, info in log.items():
        paths = {v: os.path.join(MASKS, "%s_%s.png" % (name, v)) for v in VIEWS}
        missing = [p for p in paths.values() if not os.path.exists(p)]
        if missing:
            raise SystemExit("no masks for %s: run scripts/art-render.sh (or render.py --masks) first" % name)
        models[name] = {"family": info["family"], "glbSha256": sha256(os.path.join(OUT, name + ".glb"))}
        for v, p in paths.items():
            models[name][v] = pack(check_robots.to64(p))
    doc = {
        "generatedBy": "art/tools/check_silhouettes.py --write",
        "note": "Front (sil) and side silhouettes of each robot at 64 x 64 px, 1 bit per pixel, row by row, as hex. "
                "Rendered by art/src/robots/render.py from the .glb whose sha256 is recorded.",
        "size": SIZE,
        "models": models,
    }
    with open(DATA, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote", os.path.relpath(DATA, os.path.dirname(ART)), len(models), "robots")


def main():
    log = load_log()
    if "--write" in sys.argv[1:]:
        write(log)
    if not os.path.exists(DATA):
        print("FAIL art/out/robots/silhouettes.json is missing (render the masks, then run --write)")
        return 1
    with open(DATA) as f:
        data = json.load(f)
    errors, notes = check(log, data, current_shas(log))
    for line in notes:
        print("OK   " + line)
    for line in errors:
        print("FAIL " + line)
    print("%d robots, %d failed" % (len(log), len(errors)))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
