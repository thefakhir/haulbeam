# tools/py

Python reference scripts, run with `python3 -I` (standard library only).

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
