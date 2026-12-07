#!/usr/bin/env python3
"""Checks art/design/palette.json against the rules in art/design/BIBLE.md.

Usage: python3 -I check_palette.py [design_dir] [-v]
Exit code 0 = all checks pass. Standard library only.

The per-model rules (bible 2.6) live in model_checks(), which tests/py/test_check_palette.py
imports. Every comparison uses the unrounded Lab and delta E values; the messages print them to
two decimals so a near miss (20.01 against a floor of 20) is visible.
"""
import itertools
import json
import math
import os
import re
import sys

HEX = re.compile(r"#[0-9A-Fa-f]{6}\b")


def lin(c):
    c /= 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def lum(h):
    r, g, b = (lin(c) for c in rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def lab(h):
    r, g, b = (lin(c) for c in rgb(h))
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def de(a, b):
    """CIE76 delta E."""
    return sum((p - q) ** 2 for p, q in zip(lab(a), lab(b))) ** 0.5


def hue(h):
    """Lab hue angle in degrees."""
    _, a, b = lab(h)
    return math.degrees(math.atan2(b, a))


def hue_shift(a, b):
    """Signed hue angle from a to b in degrees, in -180..180."""
    return (hue(b) - hue(a) + 180) % 360 - 180


# Bible 2.6: how far a model pair may move from its family's base pair.
MAX_HUE_SHIFT = 15.0
MAX_L_SHIFT = 18.0
# The Orbiter exception: their secondary is white, which has no hue to move and cannot get lighter.
ORBITER_SECONDARY_MAX_L_SHIFT = 30.0
# The one named fixed tint (bible 2.6): orbiter_shard's secondary, recorded in palette.json as
# "fixedSecondary": true on that model. No other model may carry the flag.
FIXED_SECONDARY_ALLOWED = {("orbiters", "shard")}
SIBLING_MIN_DE = 20.0
BEAM_MIN_DE = 20.0
# The model lightness band: from shadow metal (the darkest allowed surface) to the lightest paint.
L_FLOOR_HEX = "#1B1E2B"
L_CEIL_HEX = "#F1F5FA"


# Known breaks of the per-model rules in art that was committed before the rules were written.
# A waived check prints as WAIVED on every run instead of failing; the key is
# (family, model, slot, rule). Each entry says why and who fixes it. Keep this list short.
WAIVERS = {
    ("haulers", "grabber", "secondary", "hue"): "committed in slice 1b with a requested -15 deg hue move that "
    "rounds to -15.18 deg in the 8-bit hex. Slice 5 (the Haulers slice) keeps it: 0.18 deg is not visible, and "
    "a fix means a rebuilt .glb, a new silhouette and a new asset id for no visible change.",
}


def model_checks(p, waivers=None):
    """The bible 2.6 per-model rules. Returns [(status, message)], one per rule and colour, where
    status is "PASS", "FAIL" or "WAIVED" (a failure listed in waivers, WAIVERS by default)."""
    waivers = WAIVERS if waivers is None else waivers
    out = []

    def need(ok, msg, key=None):
        if ok:
            out.append(("PASS", msg))
        elif key is not None and key in waivers:
            out.append(("WAIVED", msg + " [waived: " + waivers[key] + "]"))
        else:
            out.append(("FAIL", msg))

    beam = p["beam"]["main"]
    l_floor, l_ceil = lab(L_FLOOR_HEX)[0], lab(L_CEIL_HEX)[0]

    def band(where, h, key=None):
        L = lab(h)[0]
        need(l_floor <= L <= l_ceil, "%s %s Lab L %.2f in %.2f..%.2f" % (where, h, L, l_floor, l_ceil), key)

    for fk, fam in p["families"].items():
        models = fam.get("models", {})
        for mk, m in models.items():
            where = "%s.%s" % (fk, mk)
            fixed = bool(m.get("fixedSecondary"))
            if fixed:
                need((fk, mk) in FIXED_SECONDARY_ALLOWED, "%s fixedSecondary is allowed only for %s" % (
                    where, ", ".join("%s.%s" % x for x in sorted(FIXED_SECONDARY_ALLOWED))))
            for slot in ("primary", "secondary"):
                h, base = m[slot], fam[slot]
                if not (slot == "secondary" and fixed):
                    dh = hue_shift(base, h)
                    dl = lab(h)[0] - lab(base)[0]
                    l_max = ORBITER_SECONDARY_MAX_L_SHIFT if (fk == "orbiters" and slot == "secondary") else MAX_L_SHIFT
                    need(abs(dh) <= MAX_HUE_SHIFT, "%s %s %s hue %+.2f deg from the family %s (max %.0f)" % (where, slot, h, dh, base, MAX_HUE_SHIFT),
                         (fk, mk, slot, "hue"))
                    need(abs(dl) <= l_max, "%s %s %s Lab L %+.2f from the family %s (max %.0f)" % (where, slot, h, dl, base, l_max),
                         (fk, mk, slot, "lightness"))
                v = de(h, beam)
                need(v >= BEAM_MIN_DE, "dE %s %s %s vs beam.main = %.2f (min %.0f)" % (where, slot, h, v, BEAM_MIN_DE), (fk, mk, slot, "beam"))
                band("%s %s" % (where, slot), h, (fk, mk, slot, "band"))
        for (ka, a), (kb, b) in itertools.combinations(sorted(models.items()), 2):
            dp, ds = de(a["primary"], b["primary"]), de(a["secondary"], b["secondary"])
            need(dp >= SIBLING_MIN_DE or ds >= SIBLING_MIN_DE,
                 "dE siblings %s.%s vs %s: primary %.2f, secondary %.2f (one must be >= %.0f)" % (fk, ka, kb, dp, ds, SIBLING_MIN_DE),
                 (fk, ka + "/" + kb, "both", "siblings"))
    for ck, cv in p.get("characters", {}).items():
        for slot in ("primary", "secondary"):
            band("character %s %s" % (ck, slot), cv[slot], ("characters", ck, slot, "band"))
    return out


def walk(node, out):
    if isinstance(node, dict):
        for v in node.values():
            walk(v, out)
    elif isinstance(node, list):
        for v in node:
            walk(v, out)
    elif isinstance(node, str):
        out.update(m.upper() for m in HEX.findall(node))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    d = args[0] if args else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "design")
    p = json.load(open(os.path.join(d, "palette.json"), encoding="utf-8"))
    fails = []
    notes = []
    waived = []

    def need(ok, msg):
        (notes if ok else fails).append(("PASS " if ok else "FAIL ") + msg)

    # 1. every hex in the bible exists in the palette
    known = set()
    walk(p, known)
    bible_path = os.path.join(d, "BIBLE.md")
    if os.path.exists(bible_path):
        used = {m.upper() for m in HEX.findall(open(bible_path, encoding="utf-8").read())}
        missing = sorted(used - known)
        need(not missing, "bible hexes all in palette.json (%d used)%s" % (len(used), " missing: " + ", ".join(missing) if missing else ""))
    else:
        fails.append("FAIL BIBLE.md not found")

    ui = p["ui"]
    # 2. text contrast (WCAG ratio)
    for surf in ("bg", "surface1", "surface2", "surface3", "glassTint"):
        for txt, floor in (("textPrimary", 7.0), ("textSecondary", 4.5)):
            c = contrast(ui[txt], ui[surf])
            need(c >= floor, "contrast %s on %s = %.1f (min %.1f)" % (txt, surf, c, floor))
    for acc in ("accent", "success", "warn", "danger"):
        c = contrast(ui["textOnAccent"], ui[acc])
        need(c >= 4.5, "contrast textOnAccent on %s = %.1f (min 4.5)" % (acc, c))
    for k in ("common", "uncommon", "rare", "epic", "legendary", "mythic"):
        c = contrast(p["rarity"][k], ui["surface1"])
        need(c >= 4.5, "contrast rarity.%s on surface1 = %.1f (min 4.5)" % (k, c))

    # 3. delta E between roles that appear together
    def pairwise(label, items, floor):
        for (ka, a), (kb, b) in itertools.combinations(items, 2):
            v = de(a, b)
            need(v >= floor, "dE %s %s vs %s = %.0f (min %d)" % (label, ka, kb, v, floor))

    pairwise("rarity", [(k, p["rarity"][k]) for k in ("common", "uncommon", "rare", "epic", "legendary", "mythic")], 20)
    fam = p["families"]
    pairwise("family primary", [(k, v["primary"]) for k, v in fam.items()], 20)
    for k, v in fam.items():
        need(de(v["primary"], v["secondary"]) >= 30, "dE family %s primary vs secondary = %.0f (min 30)" % (k, de(v["primary"], v["secondary"])))
        need(de(v["primary"], p["beam"]["main"]) >= 20, "dE family %s primary vs beam.main = %.0f (min 20)" % (k, de(v["primary"], p["beam"]["main"])))
    mut = p["mutations"]
    pairwise("mutation aura", [(k, v["aura"]) for k, v in mut.items()], 20)
    for k, v in mut.items():
        if k == "echo":
            continue  # Echo is a ghost of the beam colour on purpose (bible 2.7)
        need(de(v["aura"], p["beam"]["main"]) >= 20, "dE mutation %s vs beam.main = %.0f (min 20)" % (k, de(v["aura"], p["beam"]["main"])))
    pairwise("status", [(k, ui[k]) for k in ("success", "warn", "danger", "accent")], 30)
    for ck, cv in p["characters"].items():
        for k, v in fam.items():
            need(de(cv["primary"], v["primary"]) >= 15, "dE %s vs family %s = %.0f (min 15)" % (ck, k, de(cv["primary"], v["primary"])))

    # 4. beam must be the brightest saturated thing over every zone fog
    for zk, z in p["zones"].items():
        c = contrast(p["beam"]["main"], z["fog"])
        need(c >= 7.0, "contrast beam.main on zone %s fog = %.1f (min 7)" % (zk, c))
        need(lum(z["skyTop"]) <= lum(z["skyHorizon"]), "zone %s sky gets lighter toward the horizon" % zk)
        for role in ("key", "rim", "accent"):
            if z[role].upper() == p["beam"]["main"].upper():
                continue  # the beam colour itself, used on purpose (deck lines, daily hull)
            v = de(z[role], p["beam"]["main"])
            need(v >= 20, "dE zone %s %s vs beam.main = %.0f (min 20)" % (zk, role, v))
        need(lum(z["fog"]) < 0.05, "zone %s fog is dark (lum %.3f < 0.05)" % (zk, lum(z["fog"])))

    # 5. per-model pairs, the beam distance and the model lightness band (bible 2.6)
    for status, msg in model_checks(p):
        if status == "WAIVED":
            waived.append("WAIVED " + msg)
        else:
            need(status == "PASS", msg)

    # 6. slot names are fixed
    want = {"primary": "HB_Primary", "secondary": "HB_Secondary", "trim": "HB_Trim", "glow": "HB_Glow", "glass": "HB_Glass"}
    for k, n in want.items():
        need(p["slots"][k]["name"] == n, "slot %s is named %s" % (k, n))

    for line in notes:
        if "-v" in sys.argv:
            print(line)
    for line in waived + fails:
        print(line)
    print("%d checks, %d failed, %d waived" % (len(notes) + len(fails) + len(waived), len(fails), len(waived)))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
