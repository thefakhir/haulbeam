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
