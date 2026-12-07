# @haulbeam/rng

Pure, deterministic random helpers. No Roblox services and no task library, so the same code
runs in Lune specs and in the game. Never use `Random.new` or `math.random` for anything that
must be reproducible; use this package.

```ts
import { hash32, Rng, pickWeighted, rollFromHash, checkBasisPoints } from "@haulbeam/rng";

hash32("wx:" + slot);                         // FNV-1a over the string's bytes, unsigned 32-bit
const rng = new Rng(seed);                    // xorshift32; any integer seed, 0 is replaced
rng.nextU32(); rng.nextInt(6); rng.nextFloat(); rng.nextBasisPoints();
rng.pick(table);                              // table: { weight: number }[] in basis points
pickWeighted(table, rollFromHash(hash32(key))); // a pick keyed by a hash instead of a generator
checkBasisPoints([3700, 6300]);               // undefined when valid, otherwise a message
```

Rules the code and the golden vectors pin down:

- **hash32** is 32-bit FNV-1a over the bytes of the string (UTF-8 for text). The multiply is
  split into 16-bit halves so it stays exact in a double.
- **Seeds** are wrapped to unsigned 32-bit the way Python's `n % 2**32` does (so `-1` becomes
  `0xFFFFFFFF`). Non-integers and integers beyond 2^53 are an error. A seed that wraps to 0 uses
  `ZERO_SEED_STATE` instead, because 0 is a fixed point of xorshift32.
- **xorshift32** uses shifts 13, 17, 5 with a logical right shift. `nextU32` returns the new state.
  `nextInt(n)` is `nextU32() % n`; `nextFloat()` is `nextU32() / 2^32`.
- **Weighted pick:** weights are integers from 0 to 10,000 summing to exactly 10,000. A roll in
  [0, 10000) picks the first entry whose running total exceeds it, so entry order matters.
  Zero-weight entries are never picked.

Golden vectors come from the independent Python reference, `tools/py/ref_rng.py`
(see `tools/py/README.md`). Run the spec with `scripts/test.sh tests/specs/rng.spec.ts`.

`placeholderHash` is left over from slice 0 for `src/shared/formulas.ts`; remove it once
`wreckSeed` uses `hash32` or `Rng`.
