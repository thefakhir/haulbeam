"""Rarity card frames and family emblems (bible 6.3 and 6.5): art/out/ui/frame_<tier>.png and
art/out/ui/emblem_<family>.png. Original work (procedural, this repo); uploaded as Image.

  python3 -I art/src/ui/decals.py            write the images
  python3 -I art/src/ui/decals.py --check    exit 1 if a committed image differs from a fresh build

Writes, all RGBA PNG:
  frame_<tier>.png    for common, uncommon, rare, epic, legendary: 448 x 544
                      (a 384 x 480 card, 2x of a 192 x 240 UI card, plus 32 px for the outer glow)
  emblem_<family>.png 256 x 256 (bible 6.3 icon, 24-unit grid drawn at 256 px), one per family
                      the game ships so far (FAMILIES below; add one when a family ships)

Only the static parts are baked. The Epic and Legendary shimmer sweep and the Legendary
sparks are animated by the UI code (bible 6.5), not drawn here. The card fill itself is the
UI's Surface 2 panel; the frame is transparent inside except for the bottom tint. The tier letter
is drawn with Titillium Web Black (OFL-1.1, art/tools/fonts/titilliumweb); only the rendered
letter is in the PNG, the font file is never uploaded.

Deterministic: no randomness, no timestamps; PNGs are saved without metadata. Needs Pillow.
Byte equality across Pillow versions is not promised (resampling and zlib can differ), so
--check compares the decoded pixels, and a write leaves a file alone when only its bytes would
change: a new byte stream would be a new asset id after the next upload.
"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

TIERS = ["common", "uncommon", "rare", "epic", "legendary"]
SS = 4  # supersampling factor for anti-aliased shapes

# bible 6.5, at 1x UI pixels; drawn at 2x
EXTRA = {
    "common": {"brackets": 0, "glow": 0, "double": False},
    "uncommon": {"brackets": 1, "glow": 0, "double": False},
    "rare": {"brackets": 2, "glow": 8, "double": False},
    "epic": {"brackets": 4, "glow": 12, "double": False},
    "legendary": {"brackets": 0, "glow": 16, "double": True},  # bible 6.5 lists no brackets for Legendary
}


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def lighter(c, f=0.4):
    return tuple(round(x + (255 - x) * f) for x in c)


def save(im, path):
    im.save(path, format="PNG", optimize=False, compress_level=9)


def frame(tier, colour, text_on, font_path):
    S = 2                      # 2x of the UI size
    cw, ch = 192 * S, 240 * S  # card
    pad = 16 * S               # room for the widest glow (Legendary 16 px)
    W, H = cw + 2 * pad, ch + 2 * pad
    R = 14 * S                 # card corner radius (bible 6.2)
    stroke = 3 * S
    e = EXTRA[tier]
    col = rgb(colour)
    big = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    box = [pad * SS, pad * SS, (pad + cw) * SS - 1, (pad + ch) * SS - 1]
    # 12% tint of the rarity colour, fading up from the bottom (strongest at the bottom edge)
    tint = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    grad = Image.new("L", (1, ch * SS))
    for y in range(ch * SS):
        t = y / (ch * SS - 1)               # 0 top .. 1 bottom
        grad.putpixel((0, y), round(255 * 0.12 * max(0.0, (t - 0.35) / 0.65)))
    grad = grad.resize((cw * SS, ch * SS))
    mask = Image.new("L", (W * SS, H * SS), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, R * SS, fill=255)
    layer = Image.new("L", (W * SS, H * SS), 0)
    layer.paste(grad, (pad * SS, pad * SS))
    from PIL import ImageChops
    tint_alpha = ImageChops.multiply(layer, mask)
    # art-director pass: paste() with a mask also blended the colour toward the transparent black underneath,
    # so the "tint" came out as a near-black smudge (about 1/8 of the rarity colour). Set colour and alpha apart.
    tint = Image.new("RGBA", tint.size, col + (0,))
    tint.putalpha(tint_alpha)
    big = Image.alpha_composite(big, tint)
    d = ImageDraw.Draw(big)
    d.rounded_rectangle(box, R * SS, outline=col + (255,), width=stroke * SS)
    if e["double"]:  # Legendary: a second, thinner stroke 3 px inside
        g = (stroke + 3 * S) * SS
        d.rounded_rectangle([box[0] + g, box[1] + g, box[2] - g, box[3] - g], (R - 5 * S) * SS, outline=col + (255,), width=max(1, S * SS))
    # corner brackets: L shapes just inside the stroke, in the order TR, BL, BR, TL. The tier tab sits
    # in the top-left corner, so the TL bracket (Epic only) is drawn at the tab's inner corner.
    arm, th, ins = 22 * S * SS, 3 * S * SS, (stroke + 5 * S) * SS
    corners = [("tr", box[2] - ins, box[1] + ins), ("bl", box[0] + ins, box[3] - ins),
               ("br", box[2] - ins, box[3] - ins), ("tl", box[0] + (34 + 5) * S * SS, box[1] + (30 + 5) * S * SS)]
    for name, x, y in corners[:e["brackets"]]:
        sx = -1 if "r" in name else 1
        sy = -1 if name[0] == "b" else 1
        d.rectangle(sorted_box(x, y, x + sx * arm, y + sy * th), fill=col + (255,))
        d.rectangle(sorted_box(x, y, x + sx * th, y + sy * arm), fill=col + (255,))
    # corner tab with the tier letter (top-left, over the stroke)
    tw, tht = 34 * S * SS, 30 * S * SS
    tab = [box[0], box[1], box[0] + tw, box[1] + tht]
    d.rounded_rectangle(tab, R * SS, fill=col + (255,), corners=(True, False, True, False))
    font = ImageFont.truetype(font_path, 22 * S * SS)
    letter = tier[0].upper()
    l, t, r, b = d.textbbox((0, 0), letter, font=font)
    d.text((tab[0] + (tw - (r - l)) / 2 - l, tab[1] + (tht - (b - t)) / 2 - t), letter, font=font, fill=rgb(text_on) + (255,))
    im = big.resize((W, H), Image.LANCZOS)
    if e["glow"]:  # soft outer glow: blurred copy of the stroke, under the frame
        ring = Image.new("L", (W, H), 0)
        ImageDraw.Draw(ring).rounded_rectangle([pad, pad, pad + cw - 1, pad + ch - 1], R, outline=255, width=stroke * 2)
        blur = ring.filter(ImageFilter.GaussianBlur(e["glow"] * S / 2.5))
        blur = blur.point(lambda v: min(255, int(v * 1.6)))
        glow = Image.new("RGBA", (W, H), col + (0,))
        glow.putalpha(blur)
        im = Image.alpha_composite(glow, im)
    return im


def sorted_box(x0, y0, x1, y1):
    return [min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)]


def emblem(family, colour):
    """Bible 6.3: filled rounded shapes, two tones (colour + 40% lighter highlight top-left),
    24-unit grid. Eyes and visor are cut out (transparent), so there is no third colour."""
    N = 256
    u = N * SS / 24.0  # one grid unit
    col, hi = rgb(colour), lighter(rgb(colour))
    shape = Image.new("L", (N * SS, N * SS), 0)
    cut = Image.new("L", (N * SS, N * SS), 0)
    d, c = ImageDraw.Draw(shape), ImageDraw.Draw(cut)
    r = 2 * u / 2  # 2 px radius at 24 px, scaled
    if family == "scuttlers":
        # low wedge body, wider than tall, on four legs splayed out to the sides (knees up, feet out)
        d.rounded_rectangle([5 * u, 8.5 * u, 19 * u, 15 * u], 3 * u, fill=255)
        d.rounded_rectangle([8 * u, 6 * u, 16 * u, 10 * u], 2 * u, fill=255)
        for sx in (-1, 1):
            for hip, knee, foot in (((7, 12.5), (3.2, 10.5), (1.8, 19.5)), ((9.5, 14), (6.8, 16.2), (6.2, 21))):
                pts = [((12 + sx * (12 - x)) * u, y * u) for x, y in (hip, knee, foot)]
                d.line(pts, fill=255, width=int(2.0 * u), joint="curve")
                fx, fy = pts[2]
                d.rounded_rectangle([fx - 1.4 * u, fy - 0.6 * u, fx + 1.4 * u, fy + 1.4 * u], 0.6 * u, fill=255)
        for ex in (9.3, 14.7):
            c.ellipse([(ex - 1.5) * u, 9.6 * u, (ex + 1.5) * u, 12.6 * u], fill=255)
    elif family == "walkers":
        # top-heavy box torso, wide visor bar cut out, two thick legs with big feet
        d.rounded_rectangle([5 * u, 3 * u, 19 * u, 13 * u], 2.5 * u, fill=255)
        for sx in (-1, 1):
            x = 12 + sx * 3.6
            d.rounded_rectangle([(x - 1.9) * u, 12 * u, (x + 1.9) * u, 19 * u], 1 * u, fill=255)
            d.rounded_rectangle([(x - 3.0) * u, 18.5 * u, (x + 3.0) * u, 21.5 * u], 1.2 * u, fill=255)
        c.rounded_rectangle([7 * u, 5.6 * u, 17 * u, 8.4 * u], 1.2 * u, fill=255)
    elif family == "orbiters":
        # sphere inside a tilted ring; a thin gap where the front of the ring crosses the sphere,
        # the lens cut out around a filled glint, a stub thruster below
        d.ellipse([6 * u, 3 * u, 18 * u, 15 * u], fill=255)
        d.ellipse([1.5 * u, 8.5 * u, 22.5 * u, 15.5 * u], fill=255)
        d.rounded_rectangle([10 * u, 16.5 * u, 14 * u, 19 * u], 1 * u, fill=255)
        gap = Image.new("L", shape.size, 0)
        g = ImageDraw.Draw(gap)
        g.ellipse([4.2 * u, 10.2 * u, 19.8 * u, 14.6 * u], fill=255)
        g.ellipse([4.2 * u, 10.2 * u, 19.8 * u, 13.8 * u], fill=0)
        g.rectangle([0, 0, N * SS, 12 * u], fill=0)
        g.rectangle([0, 0, 6.6 * u, N * SS], fill=0)
        g.rectangle([17.4 * u, 0, N * SS, N * SS], fill=0)
        c.bitmap((0, 0), gap, fill=255)
        c.ellipse([9.5 * u, 6.5 * u, 14.5 * u, 11.5 * u], fill=255)
        c.ellipse([10.8 * u, 7.8 * u, 13.2 * u, 10.2 * u], fill=0)
    elif family == "haulers":
        # long low tread base with its wheels cut out, cab at the back with a window, a front
        # blade on an arm (the counted tool)
        d.rounded_rectangle([3 * u, 15 * u, 21 * u, 20 * u], 2.5 * u, fill=255)
        d.rounded_rectangle([10 * u, 7.5 * u, 19.5 * u, 16 * u], 2 * u, fill=255)
        d.rounded_rectangle([4 * u, 12 * u, 11 * u, 16 * u], 1 * u, fill=255)
        d.rounded_rectangle([0.8 * u, 9.5 * u, 3.8 * u, 20.5 * u], 1 * u, fill=255)
        for x in (6, 10, 14, 18):
            c.ellipse([(x - 1.1) * u, 16.4 * u, (x + 1.1) * u, 18.6 * u], fill=255)
        c.rounded_rectangle([14.4 * u, 9.2 * u, 18 * u, 11.8 * u], 0.8 * u, fill=255)
    elif family == "driftlings":
        # tall dome with two tall oval eyes (cut out around a filled glint) and three hanging
        # tentacles that curl in
        for x0, bend in ((7.2, 1.2), (11.0, 0.0), (14.8, -1.2)):
            d.rounded_rectangle([x0 * u, 11 * u, (x0 + 2) * u, 18 * u], 1 * u, fill=255)
            d.ellipse([(x0 + bend - 0.2) * u, 16.8 * u, (x0 + bend + 2.2) * u, 21.6 * u], fill=255)
        d.pieslice([4 * u, 2 * u, 20 * u, 22 * u], 180, 360, fill=255)
        d.rounded_rectangle([4 * u, 11 * u, 20 * u, 14 * u], 1.5 * u, fill=255)
        for x in (8.2, 13.0):
            c.ellipse([x * u, 6.2 * u, (x + 2.8) * u, 11.6 * u], fill=255)
            c.ellipse([(x + 0.8) * u, 7.2 * u, (x + 2.0) * u, 9.6 * u], fill=0)
    else:
        raise ValueError("no emblem drawing for family " + family)
    from PIL import ImageChops
    alpha = ImageChops.subtract(shape, cut)
    # highlight: the top-left part of the shape in the lighter tone (a diagonal split)
    diag = Image.new("L", (N * SS, N * SS), 0)
    ImageDraw.Draw(diag).polygon([(0, 0), (N * SS * 0.62, 0), (0, N * SS * 0.62)], fill=255)
    big = Image.new("RGBA", (N * SS, N * SS), col + (0,))
    big.putalpha(alpha)
    hl = Image.new("RGBA", (N * SS, N * SS), hi + (255,))
    big.paste(hl, (0, 0), ImageChops.multiply(alpha, diag))
    return big.resize((N, N), Image.LANCZOS)


HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ART, "out", "ui")
FONT = os.path.join(ART, "tools", "fonts", "titilliumweb", "TitilliumWeb-Black.ttf")
# Families shipped so far, so families with an emblem (slice 4: the Dock Ring two; slice 5: the
# Ice Belt and Rust Moon three).
FAMILIES = ["scuttlers", "walkers", "orbiters", "haulers", "driftlings"]


def build():
    """{file name: Image} for every image this script makes."""
    with open(os.path.join(ART, "design", "palette.json")) as f:
        pal = json.load(f)
    text_on = pal["ui"].get("textOnAccent", "#0A0718") if isinstance(pal.get("ui"), dict) else "#0A0718"
    out = {}
    for t in TIERS:
        out["frame_%s.png" % t] = frame(t, pal["rarity"][t], text_on, FONT)
    for fam in FAMILIES:
        out["emblem_%s.png" % fam] = emblem(fam, pal["families"][fam]["primary"])
    return out


def same_pixels(path, im):
    if not os.path.exists(path):
        return False
    with Image.open(path) as old:
        return old.mode == im.mode and old.size == im.size and old.tobytes() == im.tobytes()


def main():
    check = "--check" in sys.argv[1:]
    stale = []
    for name, im in build().items():
        path = os.path.join(OUT, name)
        if same_pixels(path, im):
            continue
        if check:
            stale.append(name)
        else:
            os.makedirs(OUT, exist_ok=True)
            save(im, path)
            print("wrote", os.path.relpath(path, os.path.dirname(ART)))
    if stale:
        print("out of date (run python3 -I art/src/ui/decals.py): " + ", ".join(stale))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
