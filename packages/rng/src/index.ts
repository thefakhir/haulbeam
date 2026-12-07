// @haulbeam/rng: pure, deterministic, Roblox-free random helpers.
// hash32 (FNV-1a), xorshift32 and weighted pick over basis-point tables. Golden vectors from the
// independent Python reference (tools/py/ref_rng.py) live in packages/rng/golden/.
// No Roblox services, no task library: this package runs in Lune and on Roblox alike.

import { mixBits } from "./mix";

export { U32_RANGE, toU32, mul32 } from "./u32";
export { hash32 } from "./hash32";
export { ZERO_SEED_STATE, seedState, xorshift32, Rng } from "./xorshift32";
export {
	BASIS_POINTS_TOTAL,
	checkBasisPoints,
	weightsOf,
	pickIndex,
	pickWeighted,
	rollFromHash,
	type Weighted,
} from "./weighted";

/**
 * Slice-0 placeholder, kept so src/shared/formulas.ts still builds. New code should use hash32
 * or Rng; remove this once wreckSeed moves to them.
 */
export function placeholderHash(seed: number): number {
	return mixBits(seed, 0x9e3779b9);
}
