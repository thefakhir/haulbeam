#!/usr/bin/env python3
"""Write the beam chevron texture: art/out/ui/beam_chevron.png (original work, this repo).

  python3 -I art/src/ui/beam_chevron.py [--check]

A 128 x 128 RGBA tile: white chevrons on a transparent background, pointing toward the
left edge (U = 0). Roblox's Beam maps U along the beam from Attachment0 (the player's
emitter) to Attachment1 (the wreck), and the client scrolls the texture toward the player,
so the chevrons point and move toward the player (bible 4.3). The colour comes from
Beam.Color at runtime, so the tile itself is white.

Standard library only (zlib + struct), so the bytes are the same on every machine.
--check rebuilds the image in memory and exits 1 if the committed file differs.
"""
import os
import struct
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ART, "out", "ui", "beam_chevron.png")

SIZE = 128
CHEVRONS = 2          # chevrons per tile, so the pattern repeats along the beam
THICKNESS = 0.16      # stroke thickness as a share of the tile height
SOFT = 1.5            # edge softness in pixels


def alpha_at(x, y):
    """Coverage 0..1 of a '<' chevron stroke at pixel centre (x, y)."""
    period = SIZE / CHEVRONS
    u = (x + 0.5) % period          # position inside one chevron cell
    v = (y + 0.5) / SIZE - 0.5      # -0.5 .. 0.5, centre line at 0
    # A '<' shape: the tip sits at u = 0.25 * period; the arms go right as |v| grows.
    tip = 0.25 * period
    arm = tip + abs(v) * period * 1.1
    d = abs(u - arm)                 # horizontal distance to the arm centre line
    half = THICKNESS * SIZE / 2
    if abs(v) > 0.42:
        return 0.0
    cover = (half - d) / SOFT + 0.5
    return max(0.0, min(1.0, cover))


def build():
    rows = []
    for y in range(SIZE):
        row = bytearray([0])  # filter type 0 (None)
        for x in range(SIZE):
            a = int(round(alpha_at(x, y) * 255))
            row += bytes((255, 255, 255, a))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9))
            + chunk(b"IEND", b""))


def main():
    data = build()
    if "--check" in sys.argv:
        same = os.path.exists(OUT) and open(OUT, "rb").read() == data
        print("beam_chevron.png " + ("up to date" if same else "is out of date: run art/src/ui/beam_chevron.py"))
        return 0 if same else 1
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "wb") as f:
        f.write(data)
    print("wrote art/out/ui/beam_chevron.png (%d bytes)" % len(data))
    return 0


if __name__ == "__main__":
    sys.exit(main())
