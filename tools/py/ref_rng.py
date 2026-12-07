#!/usr/bin/env python3
"""Independent reference for packages/rng, and the writer of its golden vectors.

This file does not share code with the TypeScript package. It uses Python's big integers and
masks with & 0xFFFFFFFF, where the package splits multiplies into 16-bit halves with bit32. When
both agree on every vector, both are very likely right.

Usage (from the repo root; standard library only):
  python3 -I tools/py/ref_rng.py            write the golden files
  python3 -I tools/py/ref_rng.py --check    exit 1 if any golden file differs from fresh output

Outputs:
  packages/rng/golden/vectors.json      standard vectors (the source of truth)
  packages/rng/golden/bit32-edge.json   inputs most likely to expose bit32 differences
  tests/specs/rng-golden.ts             the same data as a TypeScript module for the Lune specs
                                        (compiled specs cannot read files)
"""

import json
import sys
from pathlib import Path

MASK = 0xFFFFFFFF
U32_RANGE = 1 << 32
MAX_EXACT = 1 << 53
FNV_OFFSET_BASIS = 0x811C9DC5
FNV_PRIME = 0x01000193
ZERO_SEED_STATE = 0x9E3779B9
BASIS_POINTS_TOTAL = 10000

ROOT = Path(__file__).resolve().parent.parent.parent
GOLDEN_DIR = ROOT / "packages" / "rng" / "golden"
TS_FIXTURE = ROOT / "tests" / "specs" / "rng-golden.ts"


# ---- reference implementation -------------------------------------------------------------


def to_u32(n: int) -> int:
    if not isinstance(n, int) or n > MAX_EXACT or n < -MAX_EXACT:
        raise ValueError(f"expected an integer within +/-2^53, got {n!r}")
    return n % U32_RANGE


def mul32(a: int, b: int) -> int:
    return (a * b) & MASK


def hash32(s: str) -> int:
    h = FNV_OFFSET_BASIS
    for byte in s.encode("utf-8"):
        h = ((h ^ byte) * FNV_PRIME) & MASK
    return h


def seed_state(seed: int) -> int:
    s = to_u32(seed)
    return ZERO_SEED_STATE if s == 0 else s


def xorshift32(x: int) -> int:
    x ^= (x << 13) & MASK
    x ^= x >> 17
    x ^= (x << 5) & MASK
    return x & MASK


class Rng:
    def __init__(self, seed: int):
        self.state = seed_state(seed)

    def next_u32(self) -> int:
        self.state = xorshift32(self.state)
        return self.state

    def next_int(self, bound: int) -> int:
        assert 1 <= bound <= U32_RANGE
        return self.next_u32() % bound

    def next_basis_points(self) -> int:
        return self.next_int(BASIS_POINTS_TOTAL)


def pick_index(weights: list[int], roll: int) -> int:
    assert all(isinstance(w, int) and 0 <= w <= BASIS_POINTS_TOTAL for w in weights)
    assert sum(weights) == BASIS_POINTS_TOTAL, weights
    assert 0 <= roll < BASIS_POINTS_TOTAL
    running = 0
    for i, w in enumerate(weights):
        running += w
        if roll < running:
            return i
    raise AssertionError("unreachable")


# ---- self-checks against published values ---------------------------------------------------


def self_check() -> None:
    # Published FNV-1a 32-bit test vectors.
    assert hash32("") == 0x811C9DC5
    assert hash32("a") == 0xE40C292C
    assert hash32("foobar") == 0xBF9CF968
    # Values already checked in Lune by smoke/bit32-golden.luau (slice 0).
    assert hash32("haulbeam") == 0x7DD766E4
    assert hash32("2026-12-07") == 0xBB1ED669
    # xorshift32 (13, 17, 5) from state 1.
    assert xorshift32(1) == 270369
    assert xorshift32(0) == 0
    assert mul32(0xFFFFFFFF, 0xFFFFFFFF) == 1


# ---- vectors ---------------------------------------------------------------------------------

# Tables used only to exercise the pick (the first has the same shape as a 5-entry weather table). Order matters.
TABLES = {
    "five": [3700, 1800, 1800, 1500, 1200],
    "zeros": [0, 2500, 0, 7500, 0],
    "single": [10000],
    "edges": [1, 9998, 1],
}

HASH_INPUTS = [
    "",
    "a",
    "foobar",
    "haulbeam",
    "2026-12-07",
    "wx:0",
    "wx:1",
    "wx:1786000",
    "kz4:0",
    "kz4:98123",
    "wreck:42:7",
    "The quick brown fox jumps over the lazy dog",
]


def standard_vectors() -> dict:
    hash_vectors = [{"input": s, "expected": hash32(s)} for s in HASH_INPUTS]

    seq_seeds = [1, 2, 42, 12345, 2463534242, 0x7FFFFFFF]
    sequences = []
    for seed in seq_seeds:
        r = Rng(seed)
        sequences.append({"seed": seed, "outputs": [r.next_u32() for _ in range(8)]})

    next_int = []
    for seed, bound in [(7, 6), (99, 100), (2026, 10000), (31337, 1)]:
        r = Rng(seed)
        next_int.append({"seed": seed, "bound": bound, "outputs": [r.next_int(bound) for _ in range(8)]})

    weighted = []
    for name, rolls in [
        ("five", [0, 3699, 3700, 5499, 5500, 7299, 7300, 8799, 8800, 9999]),
        ("zeros", [0, 2499, 2500, 9999]),
        ("single", [0, 5000, 9999]),
        ("edges", [0, 1, 9998, 9999]),
    ]:
        for roll in rolls:
            weighted.append(
                {"table": name, "weights": TABLES[name], "roll": roll, "index": pick_index(TABLES[name], roll)}
            )

    keyed = []
    for key in ["wx:0", "wx:1", "wx:2", "wx:1786000", "wx:1786001", "kz4:98123"]:
        roll = hash32(key) % BASIS_POINTS_TOTAL
        keyed.append(
            {"key": key, "weights": TABLES["five"], "roll": roll, "index": pick_index(TABLES["five"], roll)}
        )

    picks = []
    for seed, name in [(5, "five"), (777, "zeros"), (0, "edges")]:
        r = Rng(seed)
        picks.append(
            {
                "seed": seed,
                "table": name,
                "weights": TABLES[name],
                "picks": [pick_index(TABLES[name], r.next_basis_points()) for _ in range(10)],
            }
        )

    return {
        "about": "Golden vectors for packages/rng, written by tools/py/ref_rng.py. Do not edit by hand.",
        "hash32": hash_vectors,
        "sequences": sequences,
        "nextInt": next_int,
        "weighted": weighted,
        "keyed": keyed,
        "picks": picks,
    }


def bit32_vectors() -> dict:
    # Strings with bytes at or above 0x80 (valid UTF-8, including a 4-byte character).
    hash_inputs = [
        "é",  # 2 bytes: C3 A9
        "ÿþ",
        "€100",  # 3-byte euro sign
        "\U0001F680",  # 4-byte rocket
        "naïve café",
        "日本",
        "tab\there",
        "~" * 64,
    ]
    hash_vectors = [{"input": s, "expected": hash32(s)} for s in hash_inputs]

    # Single steps from raw states: top bit set, all ones, values where an arithmetic right shift
    # (arshift) would differ from the logical one (rshift), and left-shift overflow.
    step_states = [
        1,
        0x80000000,
        0xFFFFFFFF,
        0x80000001,
        0xC0000000,
        0x7FFFFFFF,
        0x00080000,
        0x00040000,
        0xDEADBEEF,
        0xFFFF0000,
        0x0000FFFF,
    ]
    steps = [{"state": s, "next": xorshift32(s)} for s in step_states]
    assert any(
        (s ^ ((s << 13) & MASK)) & 0x80000000 for s in step_states
    ), "need a state whose intermediate value has the top bit set"

    # Seed normalisation: zero, negatives, 2^32 and above, up to 2^53.
    seed_inputs = [0, 1, -1, -2, -(1 << 31), (1 << 31), U32_RANGE, U32_RANGE + 5, -U32_RANGE, MAX_EXACT, -MAX_EXACT]
    seeds = []
    for seed in seed_inputs:
        r = Rng(seed)
        seeds.append({"seed": seed, "state": seed_state(seed), "first": r.next_u32()})

    mul = [
        {"a": a, "b": b, "expected": mul32(a, b)}
        for a, b in [
            (0xFFFFFFFF, 0xFFFFFFFF),
            (0x811C9DC5, 0x01000193),
            (0x80000000, 2),
            (0xFFFF0000, 0x00010000),
            (0x0000FFFF, 0xFFFFFFFF),
            (0x9E3779B9, 0x85EBCA6B),
        ]
    ]

    return {
        "about": "bit32-sensitive vectors for packages/rng, written by tools/py/ref_rng.py. Do not edit by hand.",
        "hash32": hash_vectors,
        "steps": steps,
        "seeds": seeds,
        "mul32": mul,
    }


# ---- output ----------------------------------------------------------------------------------


def to_json(data: dict) -> str:
    return json.dumps(data, indent="\t", ensure_ascii=False, sort_keys=True) + "\n"


TS_HEADER = """\
// Generated by tools/py/ref_rng.py from packages/rng/golden/*.json. Do not edit by hand.
// Compiled specs cannot read files, so the golden vectors are repeated here as a module.
// Regenerate with: python3 -I tools/py/ref_rng.py

export interface HashVector {
\treadonly input: string;
\treadonly expected: number;
}
export interface SequenceVector {
\treadonly seed: number;
\treadonly outputs: ReadonlyArray<number>;
}
export interface NextIntVector {
\treadonly seed: number;
\treadonly bound: number;
\treadonly outputs: ReadonlyArray<number>;
}
export interface WeightedVector {
\treadonly table: string;
\treadonly weights: ReadonlyArray<number>;
\treadonly roll: number;
\treadonly index: number;
}
export interface KeyedVector {
\treadonly key: string;
\treadonly weights: ReadonlyArray<number>;
\treadonly roll: number;
\treadonly index: number;
}
export interface PicksVector {
\treadonly seed: number;
\treadonly table: string;
\treadonly weights: ReadonlyArray<number>;
\treadonly picks: ReadonlyArray<number>;
}
export interface StepVector {
\treadonly state: number;
\treadonly next: number;
}
export interface SeedVector {
\treadonly seed: number;
\treadonly state: number;
\treadonly first: number;
}
export interface Mul32Vector {
\treadonly a: number;
\treadonly b: number;
\treadonly expected: number;
}

export interface StandardGolden {
\treadonly about: string;
\treadonly hash32: ReadonlyArray<HashVector>;
\treadonly sequences: ReadonlyArray<SequenceVector>;
\treadonly nextInt: ReadonlyArray<NextIntVector>;
\treadonly weighted: ReadonlyArray<WeightedVector>;
\treadonly keyed: ReadonlyArray<KeyedVector>;
\treadonly picks: ReadonlyArray<PicksVector>;
}
export interface Bit32Golden {
\treadonly about: string;
\treadonly hash32: ReadonlyArray<HashVector>;
\treadonly steps: ReadonlyArray<StepVector>;
\treadonly seeds: ReadonlyArray<SeedVector>;
\treadonly mul32: ReadonlyArray<Mul32Vector>;
}
"""


def to_ts(standard: dict, edge: dict) -> str:
    def literal(data: dict) -> str:
        return json.dumps(data, indent="\t", ensure_ascii=False, sort_keys=True)

    return (
        TS_HEADER
        + "\nexport const STANDARD: StandardGolden = "
        + literal(standard)
        + ";\n\nexport const BIT32_EDGE: Bit32Golden = "
        + literal(edge)
        + ";\n"
    )


def outputs() -> dict[Path, str]:
    standard = standard_vectors()
    edge = bit32_vectors()
    return {
        GOLDEN_DIR / "vectors.json": to_json(standard),
        GOLDEN_DIR / "bit32-edge.json": to_json(edge),
        TS_FIXTURE: to_ts(standard, edge),
    }


def main(argv: list[str]) -> int:
    check = "--check" in argv
    unknown = [a for a in argv if a != "--check"]
    if unknown:
        print(f"unknown argument: {unknown[0]}", file=sys.stderr)
        return 2
    self_check()
    stale = []
    for path, text in outputs().items():
        rel = path.relative_to(ROOT)
        if check:
            if not path.is_file() or path.read_text(encoding="utf-8") != text:
                stale.append(str(rel))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            print(f"wrote {rel}")
    if stale:
        print("golden files are out of date (run python3 -I tools/py/ref_rng.py):", file=sys.stderr)
        for s in stale:
            print(f"  {s}", file=sys.stderr)
        return 1
    if check:
        print("golden files are up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
