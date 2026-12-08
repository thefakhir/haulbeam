"""The richer space backdrop painted into the sky faces of the shipped zones, and the black hole
sprites the client turns slowly (src/client/controllers/SpaceBackdrop.ts).

sky.py calls paint(zone, d, col) for every direction d after its own zone sky, before the stars.
Only the three shipped zones (dockRing, iceBelt, rustMoon) get extras, so the other zones' faces
stay byte-identical. Every colour comes from art/design/palette.json.

What each zone adds (bible 5.3 keeps each zone's own feature; these are additions around it):
  dockRing  more nebula colour (violet wisps, void violet, a faint magenta guest), a big banded
            ringed planet on the +X side, a small lilac moon on the -X side, two far galaxies
  iceBelt   cold blue nebula, a pale ice giant crescent on the -X side, one far galaxy
  rustMoon  ember nebula above the haze, an amber gas giant crescent high on the +X side
Directions use the sky.py axes: +Z is the side the wrecks drift in from (the Bk face), +X the Rt
face. Every big body sits inside one side face, away from the face edges, so a wrong face
orientation in engine shows as a whole body in the wrong place, never as a body cut in two.

Sprites (written by main()): art/out/environment/backdrop/
  backdrop_bh_disk.png  512 px, the accretion disk seen from above, white-violet, alpha
  backdrop_bh_core.png  512 px, the shadow, photon ring and lensed glow, camera-facing, alpha
Run with Blender's bundled Python (numpy is bundled), isolated:
  art/tools/blender/5.3/python/bin/python3.13 -I art/src/environment/backdrop.py
"""
import math
import os
import sys
import zlib
import struct

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sky as S  # noqa: E402  (sky.py imports nothing from here at module level)

hx = S.hx
SPRITES = os.path.join(S.ART, "out", "environment", "backdrop")


def nrm(v):
    v = np.asarray(v, np.float32)
    return v / np.linalg.norm(v)


def ang_dir(az_deg, el_deg):
    """az 0 = +Z (the wreck side, Bk face), +90 = +X (Rt face); el up from the horizon."""
    a, e = math.radians(az_deg), math.radians(el_deg)
    return nrm([math.sin(a) * math.cos(e), math.sin(e), math.cos(a) * math.cos(e)])


def screen(col, add, a):
    return 1 - (1 - col) * (1 - np.clip(a, 0, 1)[..., None] * add)


def basis(c):
    up = np.array([0, 1, 0], np.float32)
    u = np.cross(up, c)
    u /= np.linalg.norm(u)
    v = np.cross(c, u)
    return u, v


def tangent(d, c, r):
    """Gnomonic coordinates of d around centre c, in units of the body's angular radius r."""
    cosang = d @ c
    front = cosang > 1e-3
    safe = np.where(front, cosang, 1.0)
    u, v = basis(c)
    t = math.tan(r)
    return (d @ u) / safe / t, (d @ v) / safe / t, front


def nebula(col, d, hues, seed, scale=1.8, warp=1.5, lo=0.45, hi=0.75, mask=None):
    """Soft cloud layers. Each hue is (hex, seed offset, opacity); the bible caps wisps at 25%."""
    k = S.smooth(lo, hi, S.fbm(d, scale, 5, seed, warp=warp))
    if mask is not None:
        k = k * mask
    for hexv, s2, a in hues:
        assert a <= 0.25, "bible 2.1: nebula wisps at most 25% opacity"
        m = S.smooth(0.35, 0.7, S.fbm(d, scale * 0.7, 3, seed + s2))
        col = screen(col, hx(hexv), a * k * m)
    return col


def planet(col, d, c, r, light, shadow_hex, lit_hex, ring=None, bands=None, seed=1):
    """A lit sphere of angular radius r (radians) at direction c, with an optional ring.

    ring = (roll, tilt, inner, outer, hex): roll and tilt in radians, inner and outer in planet
    radii. The near half of the ring crosses in front of the planet, the far half hides behind it.
    """
    x, y, front = tangent(d, c, r)
    u, v = basis(c)
    rr2 = x * x + y * y
    rho = np.sqrt(rr2)
    inside = (rr2 < 1) & front
    z = np.sqrt(np.clip(1 - rr2, 0, 1))
    n = x[..., None] * u + y[..., None] * v - z[..., None] * c       # sphere normal toward the viewer
    lam = np.clip(n @ light, 0, 1)
    tone = S.smooth(0.0, 0.9, lam)
    base = hx(shadow_hex) + (hx(lit_hex) - hx(shadow_hex)) * tone[..., None]
    if bands is not None:
        wob = 0.6 * S.fbm(d * 3, 4.0, 3, seed)
        bnd = 0.5 + 0.5 * np.sin((y * 7.0 + wob) * math.pi)
        base = base * (1 - 0.2 * bnd[..., None]) + hx(bands) * (0.2 * bnd * tone)[..., None]
    rim = np.exp(-np.clip(1 - rho, 0, 1) / 0.035) * S.smooth(0.0, 0.4, lam + 0.15)
    base = base + hx(lit_hex) * (0.55 * rim)[..., None]
    edge = S.smooth(1.0, 0.97, rho)
    col = np.where(inside[..., None], col * (1 - edge[..., None]) + base * edge[..., None], col)
    # thin atmosphere halo on the lit side
    side = x * float(light @ u) + y * float(light @ v)
    halo = np.exp(-np.maximum(rho - 1, 0) / 0.05) * (rr2 >= 1) * front * S.smooth(-0.2, 0.6, side)
    col = screen(col, hx(lit_hex), 0.45 * halo)
    if ring is not None:
        roll, tilt, rin, rout, ring_hex = ring
        cr, sr = math.cos(roll), math.sin(roll)
        xr = x * cr + y * sr
        yr = -x * sr + y * cr
        ell = np.sqrt(xr ** 2 + (yr / math.sin(tilt)) ** 2)
        band = S.smooth(rin, rin + 0.05, ell) * S.smooth(rout, rout - 0.05, ell)
        grooves = 0.62 + 0.38 * np.sin(ell * 55) * np.sin(ell * 13 + 1.3)
        near = yr < 0                                                   # lower half passes in front
        vis = band * grooves * np.where(inside & ~near, 0.0, 1.0) * front
        lit = np.where(inside, 0.35 + 0.65 * tone, 0.85)
        col = col * (1 - 0.72 * vis[..., None]) + hx(ring_hex) * (0.72 * vis * lit)[..., None]
    return col


def galaxy(col, d, c, r, roll, hex_core, hex_arm, gain=0.5):
    """A small far spiral smudge: a bright core and two faint arms (r in radians)."""
    x, y, front = tangent(d, c, r)
    cr, sr = math.cos(roll), math.sin(roll)
    xr = x * cr + y * sr
    yr = (-x * sr + y * cr) / 0.45                                       # seen at a slant
    rho = np.sqrt(xr ** 2 + yr ** 2)
    th = np.arctan2(yr, xr)
    arms = 0.5 + 0.5 * np.cos(2 * th - 3.2 * np.log(rho + 0.08))
    disc = np.exp(-rho / 0.38) * (0.35 + 0.65 * arms) * front
    core = np.exp(-(rho / 0.12) ** 2) * front
    col = screen(col, hx(hex_arm), gain * 0.7 * disc)
    return screen(col, hx(hex_core), gain * core)


# Key light for the painted bodies: upper front-left as seen from the dock (bible 5.1), so the
# lit edges agree with the world's key.
SUN = nrm([-0.6, 0.55, 0.55])


def bodies(zone):
    """The planets painted into a zone's sky: (centre, angular radius, kwargs for planet())."""
    P = S.PAL
    sp, z = P["space"], P["zones"][zone]
    if zone == "dockRing":
        return [
            (ang_dir(88, 16), 0.24, dict(shadow_hex=sp["planetShadow"], lit_hex=sp["planetLit"], bands=z["key"], seed=5,
                                         ring=(math.radians(-16), math.radians(13), 1.35, 2.15, sp["planetRing"]))),
            (ang_dir(-92, 30), 0.06, dict(shadow_hex=sp["planetShadow"], lit_hex=P["hull"]["paint"])),
        ]
    if zone == "iceBelt":
        return [(ang_dir(-88, 22), 0.15, dict(shadow_hex=z["fog"], lit_hex=z["rim"], bands=z["accent"], seed=9))]
    if zone == "rustMoon":
        return [(ang_dir(92, 34), 0.12, dict(shadow_hex=z["ambient"], lit_hex=z["key"], bands=z["accent"], seed=13))]
    return []


def paint(zone, d, col):
    """The zone's backdrop extras over its base sky; other zones come back unchanged."""
    P = S.PAL
    sp = P["space"]
    z = P["zones"][zone]
    vt = P["zones"]["voidEdge"]
    above = S.smooth(-0.15, 0.1, d[..., 1])
    if zone == "dockRing":
        col = nebula(col, d, [(sp["nebula"], 3, 0.25), (P["mutations"]["ionized"]["aura"], 9, 0.22),
                              (P["rarity"]["epic"], 17, 0.18)], 101)
        col = galaxy(col, d, ang_dir(150, 52), 0.08, 0.6, z["key"], P["rarity"]["epic"], 0.85)
        col = galaxy(col, d, ang_dir(-25, 64), 0.06, -0.4, sp["star"], P["mutations"]["ionized"]["aura"], 0.8)
    elif zone == "iceBelt":
        col = nebula(col, d, [(z["rim"], 5, 0.16), (z["accent"], 13, 0.10), (vt["key"], 19, 0.06)], 211, lo=0.48)
        col = galaxy(col, d, ang_dir(160, 48), 0.04, 0.3, z["key"], z["rim"], 0.45)
    elif zone == "rustMoon":
        col = nebula(col, d, [(z["accent"], 7, 0.14), (z["rim"], 15, 0.07), (sp["nebula"], 23, 0.10)], 307,
                     lo=0.5, mask=above)
    for c, r, kw in bodies(zone):
        col = planet(col, d, c, r, SUN, **kw)
    return col


def star_mask(zone, base_mask):
    """sky.py's star mask for the zone, plus: no star in front of a painted planet."""
    bs = bodies(zone)
    if not bs:
        return base_mask

    def mask(v):
        ok = np.ones(len(v), bool) if base_mask is None else base_mask(v)
        for c, r, _ in bs:
            ok = ok & ((v @ c) < math.cos(r * 1.04))
        return ok
    return mask


# ---------------------------------------------------------------- black hole sprites


def write_rgba(path, rgba):
    a = np.clip(np.round(rgba * 255), 0, 255).astype(np.uint8)
    h, w, _ = a.shape
    raw = b"".join(b"\x00" + a[y].tobytes() for y in range(h))

    def chunk(t, dd):
        c = struct.pack(">I", len(dd)) + t + dd
        return c + struct.pack(">I", zlib.crc32(t + dd) & 0xFFFFFFFF)

    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(raw, 9)))
        f.write(chunk(b"IEND", b""))


def grid(n):
    c = (np.arange(n) + 0.5) / n * 2 - 1
    x, y = np.meshgrid(c, -c)
    return x.astype(np.float32), y.astype(np.float32)


def ramp(t, stops):
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,), np.float32)
    for (a0, c0), (a1, c1) in zip(stops[:-1], stops[1:]):
        m = (t >= a0) & (t <= a1)
        tt = ((t - a0) / (a1 - a0))[m]
        out[m] = hx(c0) + (hx(c1) - hx(c0)) * tt[:, None]
    return out


def disk_sprite(n):
    """Top-down accretion disk: hot white-violet inside, void violet outside, spiral streaks.

    The radius runs 0..1 to the image edge; the shadow (radius 0.3) is left empty, the client
    puts the core sprite there. Premultiplied-looking colour on alpha, so it reads on any sky.
    """
    vt = S.PAL["zones"]["voidEdge"]
    x, y = grid(n)
    r = np.sqrt(x * x + y * y)
    th = np.arctan2(y, x)
    p = np.stack([x * 3, y * 3, np.zeros_like(x)], -1)
    streak = 0.6 + 0.4 * np.sin(6 * th + 14 * np.log(r + 0.05) + 1.5 * S.fbm(p, 1.0, 3, 41))
    grain = 0.8 + 0.2 * S.fbm(np.stack([np.cos(th) * 6, np.sin(th) * 6, r * 18], -1), 1.0, 3, 43)
    body = S.smooth(0.30, 0.40, r) * S.smooth(1.0, 0.62, r) * streak * grain
    t = (r - 0.33) / 0.62
    col = ramp(t, [(0.0, vt["accent"]), (0.35, vt["key"]), (1.0, vt["rim"])])
    alpha = np.clip(body * (1.15 - 0.5 * np.clip(t, 0, 1)), 0, 1)
    return np.concatenate([col, alpha[..., None]], -1)


def core_sprite(n):
    """Camera-facing core: a black shadow (radius 0.3), a thin photon ring and a soft lensed glow."""
    sp, vt = S.PAL["space"], S.PAL["zones"]["voidEdge"]
    x, y = grid(n)
    r = np.sqrt(x * x + y * y)
    shadow = S.smooth(0.305, 0.295, r)
    photon = np.exp(-((r - 0.315) / 0.012) ** 2)
    lens = np.exp(-((r - 0.38) / 0.06) ** 2) * (0.55 + 0.45 * S.smooth(-0.4, 0.4, y))   # far disk bent over the top
    glow = np.exp(-np.maximum(r - 0.3, 0) / 0.16) * (r > 0.3)
    col = np.zeros(x.shape + (3,), np.float32)
    a = np.zeros(x.shape, np.float32)
    for c_hex, w in ((vt["rim"], 0.45 * glow), (vt["key"], 0.85 * lens), (vt["accent"], 1.0 * photon)):
        col = col * (1 - w[..., None]) + hx(c_hex) * w[..., None]
        a = 1 - (1 - a) * (1 - np.clip(w, 0, 1))
    col = col * (1 - shadow[..., None]) + hx(sp["zenith"]) * shadow[..., None]
    a = np.maximum(a, shadow)
    return np.concatenate([col, np.clip(a, 0, 1)[..., None]], -1)


def main():
    n = 512
    os.makedirs(SPRITES, exist_ok=True)
    disk, core = disk_sprite(n), core_sprite(n)
    write_rgba(os.path.join(SPRITES, "backdrop_bh_disk.png"), disk)
    write_rgba(os.path.join(SPRITES, "backdrop_bh_core.png"), core)
    print("BACKDROP sprites %dpx: disk alpha mean %.3f, core alpha mean %.3f"
          % (n, float(disk[..., 3].mean()), float(core[..., 3].mean())))


if __name__ == "__main__":
    main()
