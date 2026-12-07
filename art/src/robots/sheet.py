"""Contact sheet of the robot hero renders: python3 -I art/src/robots/sheet.py [suffix]
Writes art/renders/robots/_sheet.png (or _sheet<suffix>.png: "_lite" for the Lite renders, "_epic" and
"_legendary" for the rarity-look previews of render.py --rarity)."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
REN = os.path.join(ART, "renders", "robots")
LOG = json.load(open(os.path.join(ART, "out", "robots", "build_log.json")))
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
suffix = sys.argv[1] if len(sys.argv) > 1 else ""
COLS, T, LAB = 5, 320, 46
# The rarity previews exist only for bots, so the characters are left off those sheets.
names = [n for n in LOG if suffix not in ("_epic", "_legendary") or LOG[n]["rarity"]]
rows = (len(names) + COLS - 1) // COLS
sheet = Image.new("RGB", (COLS * T, rows * (T + LAB)), (11, 8, 22))
d = ImageDraw.Draw(sheet)
font = None
for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
    if os.path.exists(f):
        font = ImageFont.truetype(f, 15)
        small = ImageFont.truetype(f.replace("-Bold", ""), 12)
        break
if font is None:
    font = small = ImageFont.load_default()
for i, n in enumerate(names):
    info = LOG[n]
    x, y = (i % COLS) * T, (i // COLS) * (T + LAB)
    p = os.path.join(REN, n + suffix + ".png")
    if os.path.exists(p):
        sheet.paste(Image.open(p).convert("RGB").resize((T, T), Image.LANCZOS), (x, y))
    tier = suffix.lstrip("_") if suffix in ("_epic", "_legendary") else (info["rarity"] or "character")
    g = (PAL["rarity"][tier] if suffix in ("_epic", "_legendary") else info["glow"]).lstrip("#")
    col = tuple(int(g[k:k + 2], 16) for k in (0, 2, 4))
    d.rectangle([x, y + T, x + T - 1, y + T + LAB - 1], fill=(21, 16, 39))
    d.rectangle([x, y + T, x + 5, y + T + LAB - 1], fill=col)
    d.text((x + 12, y + T + 5), n, fill=(243, 240, 255), font=font)
    d.text((x + 12, y + T + 25), "%s  |  %d tris  |  %.0f KB" % (tier, info["tris"], info["kb"]), fill=(181, 173, 217), font=small)
out = os.path.join(REN, "_sheet%s.png" % suffix)
sheet.save(out)
print("wrote", out, sheet.size)
