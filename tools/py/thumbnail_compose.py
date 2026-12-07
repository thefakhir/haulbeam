"""Turn the Blender hero renders into the store thumbnails and the icon (bible 8).

  python3 -I tools/py/thumbnail_compose.py [--renders DIR] [--out DIR] [--ingame PNG]
                                           [--badge TEXT] [--fallback] [--no-check]

Reads, from --renders (default art/renders/hero, written by art/src/hero/hero_frame.py):
  hero_base.png + hero_base.json   the hero frame and where its subjects land on screen
  hero_aura.png + hero_aura.json   the mutation-aura variant
  hero_icon.png + hero_icon.json   the 1024 px close-up of the Strider's face
Writes, to --out (default art/renders/thumbnails, which git ignores):
  thumbnail_a.png   1920x1080, the hero frame with the text layer
  thumbnail_b.png   1920x1080, the aura variant with the text layer
  thumbnail_c.png   1920x1080, only with --ingame: the PhotoStage capture with the same text layer
  icon_512.png      512x512, the Strider's face on violet, no text
  report.json       the readability numbers below, per thumbnail

--fallback builds the frame from the contact-sheet renders (art/renders/robots/walker_strider.png
and art/renders/ship-beam-props/avatar_hauler.png, from scripts/art-render.sh) when a hero render
is missing, so a thumbnail can still be made without the Blender hero scene.

--ingame does not need the Blender renders: it composes thumbnail_c.png, re-composes A, B and the
icon only when their renders are there (skipping the others with a note), and keeps the entries
of report.json it did not rewrite.

Size: a hero render smaller than its target (a --percent quick look) is marked "draft" in
report.json and fails the run, so an upscaled draft cannot pass as final. An in-game capture may
be scaled up to 1.5 times (a 1280x720 window); a smaller one fails the same way.

The text layer (bible 8): the "HAULBEAM" wordmark in Michroma, 96 px at 1080p, bottom-left, a
white-to-cyan vertical gradient with a cyan glow; the "HAUL IT IN" ribbon in Titillium Web Black
on a #FFC23D band with #0A0718 text, tilted 4 degrees, above the wordmark; and a 160 px #FF4FD8
weekly badge in the top-right corner. The central 60% of the frame stays free of text. A soft
dark scrim sits behind the wordmark and ribbon so the letters read whatever stands behind them.

Readability checks (bible 8 rules), run on each thumbnail scaled down to 480x270:
  - the wordmark's contrast against what is right around it is at least 4.5:1 (WCAG ratio,
    taken conservatively: the dim quarter of the letters against the bright quarter around them);
  - squinting (a blur), the frame splits into three value groups: dark space, mid-tone figures
    and a bright beam, each clearly apart and each a real share of the frame, and the beam lies
    in the bright group;
  - the avatar, the Strider and the beam are each big enough and stand apart from what is
    around them.
Exits 1 if any check fails (--no-check writes the files anyway and only reports).

Fonts are the OFL files in art/tools/fonts/; only the rendered letters end up in the PNGs. The
thumbnails are uploaded by hand in Creator Hub, never by a script. Needs Pillow (like
art/src/ui/decals.py); everything else is the standard library.
"""
import json, math, os, sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FONTS = os.path.join(ROOT, "art", "tools", "fonts")
MICHROMA = os.path.join(FONTS, "michroma", "Michroma-Regular.ttf")
TITILLIUM_BLACK = os.path.join(FONTS, "titilliumweb", "TitilliumWeb-Black.ttf")

THUMB = (1920, 1080)
ICON = 512
SMALL = (480, 270)

WHITE = (255, 255, 255)
CYAN = (0x3F, 0xF0, 0xFF)
GOLD = (0xFF, 0xC2, 0x3D)
INK = (0x0A, 0x07, 0x18)
MAGENTA = (0xFF, 0x4F, 0xD8)
SPACE_TOP = (0x05, 0x03, 0x0D)
SPACE_HORIZON = (0x34, 0x18, 0x6B)

MIN_CONTRAST = 4.5
SCRIM_ALPHA = 0.7  # how dark the soft scrim behind the wordmark and ribbon gets
CENTRE = 0.6  # the central share of the frame kept free of text
# A Blender render must be full size: a --percent quick look upscaled to 1920x1080 would pass every
# other check and look final. An in-game capture may be scaled up a little (a 1280x720 window).
MAX_UPSCALE_RENDER = 1.0
MAX_UPSCALE_CAPTURE = 1.5


# ---------- colour maths ----------

def _lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rel_luminance(rgb):
    """WCAG relative luminance of an sRGB colour (0-255 channels)."""
    r, g, b = (_lin(v) for v in rgb[:3])
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast_ratio(l1, l2):
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _percentile(values, q):
    if not values:
        return 0.0
    s = sorted(values)
    i = min(len(s) - 1, max(0, int(round(q * (len(s) - 1)))))
    return s[i]


# ---------- the text layer ----------

def central_box(size):
    w, h = size
    m = (1 - CENTRE) / 2
    return (w * m, h * m, w * (1 - m), h * (1 - m))


def overlaps(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _vertical_gradient(size, top, bottom):
    w, h = size
    g = Image.new("RGB", (1, max(h, 1)))
    for y in range(h):
        t = y / max(h - 1, 1)
        g.putpixel((0, y), tuple(int(round(top[i] + (bottom[i] - top[i]) * t)) for i in range(3)))
    return g.resize((w, h))


def text_layer(size, badge="WEEKLY\nUPDATES"):
    """The bible 8 text layer as an RGBA image, the wordmark's glyph mask (L) and the boxes of
    the wordmark, ribbon and badge in pixels."""
    w, h = size
    s = h / 1080.0
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    boxes = {}

    # wordmark: bottom-left, Michroma 96 px at 1080p
    wm_font = ImageFont.truetype(MICHROMA, max(8, int(round(96 * s))))
    text = "HAULBEAM"
    l, t, r, b = wm_font.getbbox(text)
    x0 = int(round(64 * s)) - l
    y0 = h - int(round(60 * s)) - b
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).text((x0, y0), text, font=wm_font, fill=255)
    box = mask.getbbox() or (0, 0, 1, 1)
    boxes["wordmark"] = box
    # A soft dark scrim behind the lockup, so the letters keep their contrast whatever stands
    # behind them (the avatar's legs are bottom-left too).
    scrim_mask = Image.new("L", size, 0)
    pad = int(round(70 * s))
    ImageDraw.Draw(scrim_mask).ellipse((box[0] - 3 * pad, box[1] - 2 * pad, box[2] + 2 * pad, h + 3 * pad), fill=int(255 * SCRIM_ALPHA))
    scrim = Image.new("RGBA", size, SPACE_TOP + (0,))
    scrim.putalpha(scrim_mask.filter(ImageFilter.GaussianBlur(40 * s)))
    layer = Image.alpha_composite(layer, scrim)
    glow = Image.new("RGBA", size, CYAN + (0,))
    glow.putalpha(mask.filter(ImageFilter.GaussianBlur(10 * s)).point(lambda v: int(v * 0.85)))
    layer = Image.alpha_composite(layer, glow)
    grad = Image.new("RGB", size, WHITE)
    grad.paste(_vertical_gradient((box[2] - box[0], box[3] - box[1]), WHITE, CYAN), (box[0], box[1]))
    fill = grad.convert("RGBA")
    fill.putalpha(mask)
    layer = Image.alpha_composite(layer, fill)

    # ribbon: "HAUL IT IN" on a gold band, tilted 4 degrees, above the wordmark
    rb_font = ImageFont.truetype(TITILLIUM_BLACK, max(8, int(round(46 * s))))
    rl, rt, rr, rbm = rb_font.getbbox("HAUL IT IN")
    pad_x, pad_y = int(round(22 * s)), int(round(8 * s))
    band = Image.new("RGBA", (rr - rl + 2 * pad_x, rbm - rt + 2 * pad_y), GOLD + (255,))
    ImageDraw.Draw(band).text((pad_x - rl, pad_y - rt), "HAUL IT IN", font=rb_font, fill=INK + (255,))
    band = band.rotate(4, resample=Image.BICUBIC, expand=True)
    bx = box[0]
    by = box[1] - band.size[1] - int(round(14 * s))
    layer.alpha_composite(band, (bx, by))
    boxes["ribbon"] = (bx, by, bx + band.size[0], by + band.size[1])

    # weekly badge: a 160 px magenta circle in the top-right corner
    d = int(round(160 * s))
    m = int(round(48 * s))
    bx0, by0 = w - m - d, m
    ss = 4
    disc = Image.new("L", (d * ss, d * ss), 0)
    ImageDraw.Draw(disc).ellipse((0, 0, d * ss - 1, d * ss - 1), fill=255)
    disc = disc.resize((d, d), Image.LANCZOS)
    circle = Image.new("RGBA", (d, d), MAGENTA + (0,))
    circle.putalpha(disc)
    bd = ImageDraw.Draw(circle)
    lines = badge.split("\n")
    bf = ImageFont.truetype(TITILLIUM_BLACK, max(8, int(round((34 if len(lines) > 1 else 40) * s))))
    heights = [bf.getbbox(ln)[3] - bf.getbbox(ln)[1] for ln in lines]
    gap = int(round(6 * s))
    y = (d - sum(heights) - gap * (len(lines) - 1)) / 2
    for ln, lh in zip(lines, heights):
        bl, bt, br, _ = bf.getbbox(ln)
        bd.text(((d - (br - bl)) / 2 - bl, y - bt), ln, font=bf, fill=INK + (255,))
        y += lh + gap
    layer.alpha_composite(circle, (bx0, by0))
    boxes["badge"] = (bx0, by0, bx0 + d, by0 + d)
    return layer, mask, boxes


def text_clear_of_centre(boxes, size):
    c = central_box(size)
    return [k for k, b in boxes.items() if overlaps(b, c)]


# ---------- frames ----------

def bloom(img, threshold=200, strength=0.55, radius_share=0.012):
    """A mild bloom, as the game's Bloom effect adds: bright parts bleed light around them.
    Cycles renders have none of their own."""
    bright = img.convert("RGB").point(lambda v: max(0, v - threshold) * 255 // max(1, 255 - threshold))
    halo = bright.filter(ImageFilter.GaussianBlur(img.size[1] * radius_share))
    halo = halo.point(lambda v: int(v * strength))
    return ImageChops.add(img.convert("RGB"), halo)


def fit_frame(img, size=THUMB):
    """Scale and centre-crop any frame to exactly size (an in-game capture may be any shape)."""
    img = img.convert("RGB")
    w, h = size
    k = max(w / img.size[0], h / img.size[1])
    nw, nh = int(math.ceil(img.size[0] * k)), int(math.ceil(img.size[1] * k))
    img = img.resize((nw, nh), Image.LANCZOS)
    x, y = (nw - w) // 2, (nh - h) // 2
    return img.crop((x, y, x + w, y + h))


def compose(frame, badge="WEEKLY\nUPDATES", use_bloom=True):
    """A thumbnail: the frame (bloomed if it is a Cycles render) plus the text layer."""
    base = fit_frame(frame)
    if use_bloom:
        base = bloom(base)
    layer, mask, boxes = text_layer(base.size, badge)
    out = Image.alpha_composite(base.convert("RGBA"), layer).convert("RGB")
    return out, mask, boxes


def upscale_factor(size, target=THUMB):
    """How much fit_frame scales a frame of `size` up to cover `target` (1.0 or less: no upscale)."""
    return max(target[0] / size[0], target[1] / size[1])


def source_problems(size, max_upscale, target=THUMB):
    """A problem when the source frame is too small for the target (a draft, not for upload)."""
    if upscale_factor(size, target) > max_upscale + 1e-9:
        return ["draft: the source is %dx%d, too small for %dx%d (a --percent quick look?); not for upload"
                % (size[0], size[1], target[0], target[1])]
    return []


def icon_source_problems(size, size_out=ICON):
    """A problem when the icon render's crop would be scaled up to reach the icon size."""
    side = int(min(size) * 0.94)
    if side < size_out:
        return ["draft: the icon render is %dx%d, its crop (%d px) is smaller than %d px; not for upload"
                % (size[0], size[1], side, size_out)]
    return []


def make_icon(render, visor=None, size=ICON):
    """The icon: a square crop of the 1024 px render around the visor, scaled to 512. No text."""
    img = render.convert("RGB")
    w, h = img.size
    side = int(min(w, h) * 0.94)
    cx = int((visor[0] if visor else 0.5) * w)
    cy = int((visor[1] if visor else 0.5) * h)
    x0 = max(0, min(w - side, cx - side // 2))
    y0 = max(0, min(h - side, cy - side // 2))
    return img.crop((x0, y0, x0 + side, y0 + side)).resize((size, size), Image.LANCZOS)


def fallback_frame(renders_root):
    """A hero frame from the contact-sheet renders: space gradient, the Strider right of centre,
    the avatar bottom-left and a drawn beam between them. Returns (frame, probe)."""
    w, h = THUMB
    frame = _vertical_gradient((w, h), SPACE_TOP, SPACE_HORIZON)
    probe = {"boxes": {}, "points": {}}

    def place(path, cx, cy, height):
        im = Image.open(path).convert("RGB")
        k = height / im.size[1]
        im = im.resize((int(im.size[0] * k), int(height)), Image.LANCZOS)
        soft = Image.new("L", im.size, 0)
        ImageDraw.Draw(soft).ellipse((0, 0, im.size[0] - 1, im.size[1] - 1), fill=255)
        soft = soft.filter(ImageFilter.GaussianBlur(im.size[1] * 0.08))
        x, y = int(cx - im.size[0] / 2), int(cy - im.size[1] / 2)
        frame.paste(im, (x, y), soft)
        return (x / w, y / h, (x + im.size[0]) / w, (y + im.size[1]) / h)

    probe["boxes"]["strider"] = place(os.path.join(renders_root, "robots", "walker_strider.png"), w * 0.64, h * 0.47, h * 0.86)
    probe["boxes"]["avatar"] = place(os.path.join(renders_root, "ship-beam-props", "avatar_hauler.png"), w * 0.2, h * 0.66, h * 0.5)
    a, b = (0.28, 0.62), (0.62, 0.40)
    glow = Image.new("RGB", (w, h), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.line((a[0] * w, a[1] * h, b[0] * w, b[1] * h), fill=CYAN, width=int(h * 0.09))
    frame = ImageChops.add(frame, glow.filter(ImageFilter.GaussianBlur(h * 0.03)).point(lambda v: v // 2))
    ImageDraw.Draw(frame).line((a[0] * w, a[1] * h, b[0] * w, b[1] * h), fill=CYAN, width=int(h * 0.03))
    ImageDraw.Draw(frame).line((a[0] * w, a[1] * h, b[0] * w, b[1] * h), fill=(0xE8, 0xFE, 0xFF), width=int(h * 0.01))
    probe["points"] = {"emitter": list(a), "lock": list(b)}
    probe["boxes"]["beam"] = (a[0], b[1], b[0], a[1])
    return frame, probe


# ---------- readability at 480x270 ----------

def wordmark_contrast(img, mask, box, small=SMALL):
    """WCAG contrast of the wordmark at thumbnail size: the dim quarter of the letter pixels
    against the bright quarter of the pixels just around the letters."""
    sw, sh = small
    im = img.convert("RGB").resize(small, Image.BOX)
    mk = mask.resize(small, Image.BOX)
    kx, ky = sw / img.size[0], sh / img.size[1]
    pad = 4
    x0, y0 = max(0, int(box[0] * kx) - pad), max(0, int(box[1] * ky) - pad)
    x1, y1 = min(sw, int(math.ceil(box[2] * kx)) + pad), min(sh, int(math.ceil(box[3] * ky)) + pad)
    text, around = [], []
    px, pm = im.load(), mk.load()
    for y in range(y0, y1):
        for x in range(x0, x1):
            m = pm[x, y]
            if m >= 191:
                text.append(rel_luminance(px[x, y]))
            elif m <= 13:
                around.append(rel_luminance(px[x, y]))
    lt = _percentile(text, 0.25)
    lb = _percentile(around, 0.75)
    return contrast_ratio(lt, lb), len(text)


def _kmeans_1d(hist, k=3, iters=50):
    """1-D k-means over a 256-bin histogram. Returns centres (sorted), shares and the share of
    the total variance the groups explain."""
    total = float(sum(hist)) or 1.0
    mean = sum(i * n for i, n in enumerate(hist)) / total
    var_t = sum(n * (i - mean) ** 2 for i, n in enumerate(hist)) / total
    centres = [32.0, 128.0, 224.0][:k]
    for _ in range(iters):
        sums = [0.0] * k
        counts = [0.0] * k
        for i, n in enumerate(hist):
            if not n:
                continue
            j = min(range(k), key=lambda c: abs(i - centres[c]))
            sums[j] += i * n
            counts[j] += n
        new = [sums[j] / counts[j] if counts[j] else centres[j] for j in range(k)]
        if all(abs(a - b) < 1e-3 for a, b in zip(new, centres)):
            break
        centres = new
    counts = [0.0] * k
    var_w = 0.0
    for i, n in enumerate(hist):
        if not n:
            continue
        j = min(range(k), key=lambda c: abs(i - centres[c]))
        counts[j] += n
        var_w += n * (i - centres[j]) ** 2
    var_w /= total
    order = sorted(range(k), key=lambda j: centres[j])
    explained = 1.0 - (var_w / var_t if var_t else 1.0)
    return [centres[j] for j in order], [counts[j] / total for j in order], explained


# Three value groups: centres (0-255 luma after a squint blur) at least this far apart, each
# group at least this share of the frame, the darkest group dark and the brightest bright.
GROUP_GAP = 35
GROUP_MIN_SHARE = {"dark": 0.15, "mid": 0.05, "bright": 0.005}
DARK_MAX = 80
BRIGHT_MIN = 150
EXPLAINED_MIN = 0.85


def value_groups(img, beam=None, small=SMALL):
    """Squint test (bible 8): blur the 480x270 frame and split its values into three groups.
    beam: points (x, y) along the beam's centre line, as fractions of the frame. Returns a dict
    with the groups and a list of problems (empty when the frame passes)."""
    im = img.convert("RGB").resize(small, Image.BOX).filter(ImageFilter.GaussianBlur(1.5))
    lum = im.convert("L")
    # Brightest group: the beam is thin, so judge it by its own pixels, not the blurred average.
    centres, shares, explained = _kmeans_1d(lum.histogram())
    problems = []
    names = ("dark", "mid", "bright")
    for name, c, s in zip(names, centres, shares):
        if s < GROUP_MIN_SHARE[name]:
            problems.append("the %s group is only %.1f%% of the frame" % (name, s * 100))
    if centres[0] > DARK_MAX:
        problems.append("the dark group is not dark (luma %.0f)" % centres[0])
    if centres[2] < BRIGHT_MIN:
        problems.append("the bright group is not bright (luma %.0f)" % centres[2])
    for a, b, an, bn in ((centres[0], centres[1], "dark", "mid"), (centres[1], centres[2], "mid", "bright")):
        if b - a < GROUP_GAP:
            problems.append("the %s and %s groups are too close (%.0f apart)" % (an, bn, b - a))
    if explained < EXPLAINED_MIN:
        problems.append("three groups explain only %.0f%% of the values" % (explained * 100))
    beam_luma = None
    if beam is not None:
        sharp = img.convert("RGB").resize(small, Image.BOX).convert("L")
        samples = []
        for fx, fy in beam:
            x = int(fx * small[0])
            y = int(fy * small[1])
            samples.append(max(sharp.getpixel((min(small[0] - 1, x + dx), min(small[1] - 1, y + dy))) for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        beam_luma = _percentile(samples, 0.25)
        cut = (centres[1] + centres[2]) / 2
        if beam_luma < cut:
            problems.append("the beam is not in the bright group (luma %.0f, cut %.0f)" % (beam_luma, cut))
    return {"centres": [round(c, 1) for c in centres], "shares": [round(s, 4) for s in shares],
            "explained": round(explained, 3), "beamLuma": beam_luma, "problems": problems}


# Each subject at 480x270: at least this many pixels tall, and a real figure inside its screen
# box: at least FIGURE_SHARE of the box's pixels differ in luma by FIGURE_DELTA or more from the
# median of the pixels just around the box. (A box is the figure's extent, so it also holds
# background; a median of the surroundings is not swayed by a beam crossing them.)
SUBJECT_MIN_PX = {"avatar": 60, "strider": 120}
FIGURE_DELTA = 40
FIGURE_SHARE = 0.2


def _lumas(im, box, exclude=None):
    px = im.load()
    out = []
    for y in range(max(0, box[1]), min(im.size[1], box[3])):
        for x in range(max(0, box[0]), min(im.size[0], box[2])):
            if exclude and exclude[0] <= x < exclude[2] and exclude[1] <= y < exclude[3]:
                continue
            out.append(px[x, y])
    return out


def subjects_readable(img, boxes, small=SMALL):
    """The avatar and the Strider at 480x270: tall enough, and apart from their surroundings."""
    im = img.convert("L").resize(small, Image.BOX)
    sw, sh = small
    out, problems = {}, []
    for name, min_px in SUBJECT_MIN_PX.items():
        if name not in boxes:
            problems.append("no screen box for the %s" % name)
            continue
        f = boxes[name]
        box = (int(f[0] * sw), int(f[1] * sh), int(math.ceil(f[2] * sw)), int(math.ceil(f[3] * sh)))
        tall = box[3] - box[1]
        pad = max(4, tall // 6)
        ring = (box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad)
        around = _percentile(_lumas(im, ring, exclude=box), 0.5)
        inside = _lumas(im, box)
        sep = sum(1 for v in inside if abs(v - around) >= FIGURE_DELTA) / max(1, len(inside))
        out[name] = {"heightPx": tall, "figureShare": round(sep, 3)}
        if tall < min_px:
            problems.append("the %s is %d px tall at 480x270 (wants %d)" % (name, tall, min_px))
        if sep < FIGURE_SHARE:
            problems.append("the %s does not stand apart from its surroundings (%.0f%% of its box)" % (name, sep * 100))
    return out, problems


def beam_path(probe):
    """Points along the beam (fractions of the frame): the probe's centre line, else nine points on
    the straight line from the emitter to the lock."""
    probe = probe or {}
    if probe.get("beamPath"):
        return probe["beamPath"]
    pts = probe.get("points", {})
    if "emitter" not in pts or "lock" not in pts:
        return None
    (ax, ay), (bx, by) = pts["emitter"], pts["lock"]
    return [(ax + (bx - ax) * i / 10, ay + (by - ay) * i / 10) for i in range(1, 10)]


def check_thumbnail(img, mask, text_boxes, probe):
    """Every readability check for one composed thumbnail. Returns (report, problems)."""
    problems = []
    if img.size != THUMB:
        problems.append("size is %dx%d, wants %dx%d" % (img.size + THUMB))
    blocked = text_clear_of_centre(text_boxes, img.size)
    if blocked:
        problems.append("text in the central %d%% of the frame: %s" % (int(CENTRE * 100), ", ".join(blocked)))
    ratio, n = wordmark_contrast(img, mask, text_boxes["wordmark"])
    if n == 0:
        problems.append("the wordmark has no solid pixels at 480x270")
    if ratio < MIN_CONTRAST:
        problems.append("wordmark contrast %.2f at 480x270 (wants at least %.1f)" % (ratio, MIN_CONTRAST))
    beam = beam_path(probe)
    groups = value_groups(img, beam)
    problems += groups["problems"]
    subjects, sp = subjects_readable(img, (probe or {}).get("boxes", {}))
    problems += sp
    if beam is None:
        problems.append("no beam position to check")
    report = {"size": list(img.size), "wordmarkContrast": round(ratio, 2), "valueGroups": groups, "subjects": subjects}
    return report, problems


# ---------- command line ----------

def _load(renders, shot):
    png = os.path.join(renders, "hero_%s.png" % shot)
    js = os.path.join(renders, "hero_%s.json" % shot)
    if not os.path.exists(png):
        return None, None
    probe = json.load(open(js)) if os.path.exists(js) else None
    return Image.open(png), probe


def _save(img, path):
    img.save(path, format="PNG", optimize=True)


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(prog="thumbnail_compose.py")
    ap.add_argument("--renders", default=os.path.join(ROOT, "art", "renders", "hero"))
    ap.add_argument("--out", default=os.path.join(ROOT, "art", "renders", "thumbnails"))
    ap.add_argument("--ingame", default=None, help="a PhotoStage capture (PNG), for thumbnail_c.png")
    ap.add_argument("--ingame-probe", default=None, help="screen boxes for the capture (JSON, like hero_base.json)")
    ap.add_argument("--badge", default="WEEKLY\\nUPDATES", help="badge text; \\n splits lines")
    ap.add_argument("--fallback", action="store_true", help="use the contact-sheet renders when a hero render is missing")
    ap.add_argument("--no-check", action="store_true")
    a = ap.parse_args(argv)
    badge = a.badge.replace("\\n", "\n")
    os.makedirs(a.out, exist_ok=True)
    # Each job: (letter, frame, probe, use_bloom, largest allowed upscale of the source).
    jobs = []
    for letter, shot in (("a", "base"), ("b", "aura")):
        frame, probe = _load(a.renders, shot)
        if frame is None:
            if a.ingame and not a.fallback:
                # Composing an in-game capture must not need the Blender renders.
                print("thumbnail_compose: skipping thumbnail_%s (no %s)" % (letter, "hero_%s.png" % shot))
                continue
            if not a.fallback:
                sys.exit("thumbnail_compose: %s is missing; run scripts/thumbnails.sh, or pass --fallback" % os.path.join(a.renders, "hero_%s.png" % shot))
            frame, probe = fallback_frame(os.path.join(ROOT, "art", "renders"))
            print("thumbnail_compose: thumbnail_%s uses the contact-sheet fallback" % letter)
        jobs.append((letter, frame, probe, True, MAX_UPSCALE_RENDER))
    if a.ingame:
        probe = json.load(open(a.ingame_probe)) if a.ingame_probe else None
        # The game already blooms; the capture is used as shot.
        jobs.append(("c", Image.open(a.ingame), probe, False, MAX_UPSCALE_CAPTURE))
    report_path = os.path.join(a.out, "report.json")
    report = {}
    if a.ingame and os.path.exists(report_path):
        # A capture-only run keeps the entries of the thumbnails it did not compose.
        with open(report_path) as f:
            report = json.load(f)
    failed = False
    for letter, frame, probe, use_bloom, max_upscale in jobs:
        source = list(frame.size)
        img, mask, boxes = compose(frame, badge, use_bloom)
        path = os.path.join(a.out, "thumbnail_%s.png" % letter)
        _save(img, path)
        rep, problems = check_thumbnail(img, mask, boxes, probe)
        if letter == "c" and probe is None:
            # Without screen boxes for a capture only the text checks apply.
            problems = [p for p in problems if "beam" not in p and "no screen box" not in p]
        problems = source_problems(frame.size, max_upscale) + problems
        rep["sourceSize"] = source
        rep["draft"] = any(p.startswith("draft:") for p in problems)
        rep["problems"] = problems
        report["thumbnail_%s" % letter] = rep
        print("thumbnail_compose: %s  wordmark contrast %.2f, groups %s  %s" % (
            os.path.relpath(path, ROOT), rep["wordmarkContrast"], rep["valueGroups"]["centres"], "ok" if not problems else "; ".join(problems)))
        failed = failed or bool(problems)
    icon_render, icon_probe = _load(a.renders, "icon")
    if icon_render is None and a.ingame and not a.fallback:
        print("thumbnail_compose: skipping icon_512 (no hero_icon.png)")
    else:
        icon_fallback = icon_render is None
        if icon_fallback:
            if not a.fallback:
                sys.exit("thumbnail_compose: hero_icon.png is missing; run scripts/thumbnails.sh, or pass --fallback")
            icon_render = Image.open(os.path.join(ROOT, "art", "renders", "robots", "walker_strider.png"))
            icon_probe = None
            print("thumbnail_compose: icon_512 uses the contact-sheet fallback")
        icon = make_icon(icon_render, (icon_probe or {}).get("visor"))
        _save(icon, os.path.join(a.out, "icon_512.png"))
        # The contact-sheet fallback is a stand-in anyway; only a hero render is held to full size.
        icon_problems = [] if icon_fallback else icon_source_problems(icon_render.size)
        report["icon_512"] = {"size": list(icon.size), "sourceSize": list(icon_render.size),
                              "draft": bool(icon_problems), "problems": icon_problems}
        for p in icon_problems:
            print("thumbnail_compose: icon_512  " + p)
        if icon.size != (ICON, ICON) or icon_problems:
            failed = True
    with open(report_path, "w") as f:
        json.dump(report, f, indent=2, sort_keys=True)
        f.write("\n")
    if failed and not a.no_check:
        print("thumbnail_compose: FAILED the readability checks (see report.json)")
        return 1
    print("thumbnail_compose: wrote %s" % os.path.relpath(a.out, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
