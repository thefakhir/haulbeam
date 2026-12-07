# Put raw renders on the Haulbeam backdrop (bible 2.1 gradient, 5.2 vignette + bloom) and build the contact sheet.
# Usage: python3 -I composite.py   (system python with Pillow; reads palette.json; no network)
import json, os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

ART = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
RAW = ART + "/renders/ship-beam-props/_raw"
OUTD = ART + "/renders/ship-beam-props"
PAL = json.load(open(ART + "/design/palette.json"))
BUILD = json.load(open(ART + "/out/ship-beam-props/_build.json"))


def hx(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def backdrop(W, H):
    stops = [(s["at"], hx(s["hex"])) for s in PAL["space"]["gradientStops"]]
    img = Image.new("RGB", (W, H))
    px = img.load()
    for y in range(H):
        t = y / (H - 1)
        for i in range(len(stops) - 1):
            if stops[i][0] <= t <= stops[i + 1][0]:
                a, ca = stops[i]
                b, cb = stops[i + 1]
                f = (t - a) / (b - a)
                col = tuple(int(ca[k] + (cb[k] - ca[k]) * f) for k in range(3))
                break
        for x in range(W):
            px[x, y] = col
    # soft horizon glow behind the subject
    glow = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(glow)
    d.ellipse((W * 0.12, H * 0.25, W * 0.88, H * 0.95), fill=110)
    glow = glow.filter(ImageFilter.GaussianBlur(W * 0.12))
    img = Image.composite(Image.new("RGB", (W, H), hx(PAL["space"]["horizon"])), img, glow)
    # vignette 15% at the corners
    vig = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(vig)
    d.ellipse((-W * 0.25, -H * 0.25, W * 1.25, H * 1.25), fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(W * 0.15))
    dark = Image.new("RGB", (W, H), (0, 0, 0))
    vig = vig.point(lambda v: int(255 - (255 - v) * 0.15 / 0.6 if v < 255 else 255))
    img = Image.composite(img, dark, vig)
    return img


def bloom(name, size):
    """Bloom from the emission-only pass (only the Glow slot blooms; painted surfaces never do)."""
    p = f"{RAW}/{name}_emit.png"
    if not os.path.exists(p):
        return Image.new("RGB", size)
    e = Image.open(p).convert("RGB").resize(size, Image.BILINEAR)
    b1 = e.filter(ImageFilter.GaussianBlur(6))
    b2 = e.filter(ImageFilter.GaussianBlur(18))
    return ImageChops.add(ImageChops.multiply(b1, Image.new("RGB", size, (150, 150, 150))),
                          ImageChops.multiply(b2, Image.new("RGB", size, (120, 120, 120))))


def comp(name):
    raw = Image.open(f"{RAW}/{name}.png").convert("RGBA")
    # grade (bible 5.2): slight contrast lift and +10% saturation on the subject
    from PIL import ImageEnhance
    a = raw.split()[3]
    g = ImageEnhance.Color(ImageEnhance.Contrast(raw.convert("RGB")).enhance(1.06)).enhance(1.10)
    raw = Image.merge("RGBA", (*g.split(), a))
    W, H = raw.size
    bg = backdrop(W, H).convert("RGBA")
    out = Image.alpha_composite(bg, raw).convert("RGB")
    out = ImageChops.add(out, bloom(name, raw.size))
    out.save(f"{OUTD}/{name}.png")
    return out


def sheet(names, cols=5, cell=256):
    rows = (len(names) + cols - 1) // cols
    lab = 40
    W = Image.new("RGB", (cols * cell, rows * (cell + lab) + 50), hx(PAL["ui"]["bg"]))
    d = ImageDraw.Draw(W)
    try:
        f1 = ImageFont.truetype("DejaVuSans-Bold.ttf", 13)
        f2 = ImageFont.truetype("DejaVuSans.ttf", 11)
        f0 = ImageFont.truetype("DejaVuSans-Bold.ttf", 20)
    except Exception:
        f1 = f2 = f0 = ImageFont.load_default()
    d.text((12, 12), "HAULBEAM  ship-beam-props  (restyled CC0 sources)", fill=hx(PAL["ui"]["textPrimary"]), font=f0)
    for i, n in enumerate(names):
        im = Image.open(f"{OUTD}/{n}.png").resize((cell, cell), Image.LANCZOS)
        x, y = (i % cols) * cell, 50 + (i // cols) * (cell + lab)
        W.paste(im, (x, y))
        b = BUILD.get(n, {})
        d.text((x + 6, y + cell + 3), n, fill=hx(PAL["ui"]["textPrimary"]), font=f1)
        d.text((x + 6, y + cell + 20), f"{b.get('tris','?')} tris  {b.get('kb','?')} KB  {len(b.get('objects',[]))} obj", fill=hx(PAL["ui"]["textSecondary"]), font=f2)
    W.save(f"{OUTD}/_sheet.png")
    print("sheet", W.size)


names = sys.argv[1:] or sorted(f[:-4] for f in os.listdir(RAW) if f.endswith(".png") and not f.endswith(("_lite.png", "_emit.png")))
for n in names:
    comp(n)
allnames = sorted(f[:-4] for f in os.listdir(RAW) if f.endswith(".png") and not f.endswith(("_lite.png", "_emit.png")))
sheet(allnames)
