# tools/py

Python scripts, run with `python3 -I`. `ref_rng.py` uses the standard library only;
`thumbnail_compose.py` also needs Pillow, like the image scripts in `art/src/ui/`.

## ref_rng.py

An independent reference for `packages/rng` (FNV-1a `hash32`, `xorshift32`, the zero-seed rule
and basis-point weighted pick), written with Python's big integers instead of `bit32`. It writes:

- `packages/rng/golden/vectors.json`: the standard golden vectors.
- `packages/rng/golden/bit32-edge.json`: inputs most likely to expose `bit32` differences (bytes
  at or above 0x80, states with the top bit set, seeds that are negative or 2^32 and above).
- `tests/specs/rng-golden.ts`: the same data as a TypeScript module, because compiled specs
  cannot read files.
- `smoke/rng-golden.luau`: the same data in a Luau Execution smoke script that checks the
  compiled package on Roblox servers (`scripts/smoke-test.sh`).

```sh
python3 -I tools/py/ref_rng.py           # regenerate after changing the reference
python3 -I tools/py/ref_rng.py --check   # exit 1 if any generated file is out of date (check.sh runs this)
```

Before writing, it checks itself against the published FNV-1a test vectors and the slice-0
values in `smoke/bit32-golden.luau`. The Lune spec `tests/specs/rng.spec.ts` checks the compiled
package against every vector.

## econ_weekly.py

Turns the nightly audit reports of one ISO week (`build/audit/`, written by `scripts/audit.sh`)
into `docs/economy/weekly/<target>-<YYYY-Www>.json`: a row per audit, the latest balance
distribution and Gini, invariant counts, and signals compared with last week's file (Gini rising,
median balance up more than 3x, large ledger violations). Aggregates only; no profile keys or
user ids. `--analytics FILE` stores Analytics Query API aggregates for the week as given; fetching
them is not wired yet.

```sh
python3 -I tools/py/econ_weekly.py                 # TEST, the newest report's week
python3 -I tools/py/econ_weekly.py --target PROD --week 2026-W51 --stdout
```

## thumbnail_compose.py

Turns the Blender hero renders (`art/src/hero/hero_frame.py`, bible 8) into the two store
thumbnails (1920x1080) and the 512x512 icon, and, given a PhotoStage capture, the third, in-game
thumbnail. It adds the text layer (the Michroma wordmark, the "HAUL IT IN" ribbon in Titillium
Web Black, the weekly badge) and checks the bible 8 readability rules on each thumbnail scaled
down to 480x270: wordmark contrast of at least 4.5:1, three value groups (dark space, mid-tone
figures, bright beam), and an avatar and a Strider that are big enough and stand apart. It exits 1
if a check fails. Everything it writes goes to the git-ignored `art/renders/thumbnails/`; the
thumbnails are uploaded by hand in Creator Hub at launch.

```sh
scripts/thumbnails.sh                     # render the hero frames in Blender, then compose and check
python3 -I tools/py/thumbnail_compose.py  # compose and check from renders already made
python3 -I tools/py/thumbnail_compose.py --ingame capture.png   # adds thumbnail_c.png
```

The checks are pure functions with specs in `tests/py/test_thumbnail_compose.py`, which draw
their own frames and need no render.
