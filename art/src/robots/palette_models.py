"""Derive per-model colour pairs (bible 2.6) and write them to palette.json.

Run: python3 -I art/src/robots/palette_models.py
Deterministic. Each model pair comes from the family base pair by moving hue by at
most +-15 degrees and Lab L by at most +-18 (primary and secondary separately).
Siblings must differ by dE76 >= 20 in primary OR secondary, and every model
primary must be >= 20 from the beam. The script fails loudly if a rule breaks.
"""
import json, math, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PAL = os.path.normpath(os.path.join(HERE, "..", "..", "design", "palette.json"))

# family -> [(model, (dHue_p, dL_p), (dHue_s, dL_s))]. First model = base pair.
MODELS = {
    "scuttlers":  [("rustback", (0, 0), (0, 0)), ("platebug", (12, 16), (-10, -16))],
    "orbiters":   [("lens", (0, 0), (0, 0)), ("halo", (15, -18), (0, -18))],
    "walkers":    [("strider", (0, 0), (0, 0)), ("stomper", (-12, -14), (0, 14))],
    "driftlings": [("jelly", (0, 0), (0, 0)), ("wisp", (-15, 12), (12, -16))],
    # grabber: was (-15, 18), which came out tan (#C2B462) and left the olive family. Now a lighter olive.
    "haulers":    [("dozer", (0, 0), (0, 0)), ("grabber", (0, 6), (-15, -14))],
    # warden: its base red (#E23B4E) read as Epic pink next to its pink eye, so it moves to a deeper
    # orange-red; beacon goes the other way (crimson) to keep the sibling dE above 20.
    "sentinels":  [("warden", (0, 0), (12, -10)), ("beacon", (0, -18), (-12, -18))],
}


def hex2rgb(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def rgb2hex(c):
    return "#%02X%02X%02X" % tuple(max(0, min(255, round(x * 255))) for x in c)


def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def unlin(c):
    return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def rgb2lab(rgb):
    r, g, b = (lin(x) for x in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = (0.2126 * r + 0.7152 * g + 0.0722 * b)
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]


def lab2rgb(lab):
    L, a, b = lab
    fy = (L + 16) / 116
    fx, fz = fy + a / 500, fy - b / 200
    g = lambda t: t ** 3 if t ** 3 > 0.008856 else (t - 16 / 116) / 7.787
    x, y, z = g(fx) * 0.95047, g(fy), g(fz) * 1.08883
    r = 3.2406 * x - 1.5372 * y - 0.4986 * z
    gg = -0.9689 * x + 1.8758 * y + 0.0415 * z
    bb = 0.0557 * x - 0.2040 * y + 1.0570 * z
    return [unlin(max(0.0, min(1.0, v))) for v in (r, gg, bb)]


def de(h1, h2):
    a, b = rgb2lab(hex2rgb(h1)), rgb2lab(hex2rgb(h2))
    return math.dist(a, b)


def shift(hexc, dh, dl):
    L, a, b = rgb2lab(hex2rgb(hexc))
    C, H = math.hypot(a, b), math.atan2(b, a) + math.radians(dh)
    return rgb2hex(lab2rgb([max(0, min(100, L + dl)), C * math.cos(H), C * math.sin(H)]))


def main():
    p = json.load(open(PAL))
    beam = p["beam"]["main"]
    errors = []
    for fam, rows in MODELS.items():
        base = p["families"][fam]
        models = {}
        for name, (hp, lp), (hs, ls) in rows:
            assert abs(hp) <= 15 and abs(lp) <= 18 and abs(hs) <= 15 and abs(ls) <= 18
            models[name] = {"primary": shift(base["primary"], hp, lp),
                            "secondary": shift(base["secondary"], hs, ls)}
        names = list(models)
        for i in range(len(names)):
            m = models[names[i]]
            if de(m["primary"], beam) < 20:
                errors.append("%s.%s primary too close to beam" % (fam, names[i]))
            for j in range(i + 1, len(names)):
                n = models[names[j]]
                dp, ds = de(m["primary"], n["primary"]), de(m["secondary"], n["secondary"])
                print("%-10s %s vs %s: dE primary %.1f, secondary %.1f" % (fam, names[i], names[j], dp, ds))
                if max(dp, ds) < 20:
                    errors.append("%s siblings %s/%s too similar" % (fam, names[i], names[j]))
        base["models"] = models
    if errors:
        print("FAIL", errors)
        sys.exit(1)
    # Targeted line edit: only the six family lines change, the rest of the file
    # keeps its hand formatting. Re-running replaces the "models" part in place.
    lines = open(PAL).read().split("\n")
    for fam in MODELS:
        pat = re.compile(r'^(\s*"%s":\s*\{ "primary": "#[0-9A-Fa-f]{6}", "secondary": "#[0-9A-Fa-f]{6}")(.*?)( \},?)$' % fam)
        hits = [i for i, l in enumerate(lines) if pat.match(l)]
        if len(hits) != 1:
            sys.exit("could not find one line for family %s" % fam)
        i = hits[0]
        m = pat.match(lines[i])
        mods = ", ".join('"%s": { "primary": "%s", "secondary": "%s" }' % (k, v["primary"], v["secondary"])
                         for k, v in p["families"][fam]["models"].items())
        lines[i] = m.group(1) + ', "models": { ' + mods + ' }' + m.group(3)
    text = "\n".join(lines)
    json.loads(text)  # must still parse
    with open(PAL, "w") as f:
        f.write(text)
    print("wrote", PAL)


if __name__ == "__main__":
    main()
