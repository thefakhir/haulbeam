// xorshift32 (Marsaglia 2003, shifts 13, 17, 5): the game's only random generator.
// Never use Random.new or math.random for anything that must be reproducible.

import { BASIS_POINTS_TOTAL, pickWeighted, type Weighted } from "./weighted";
import { toU32, U32_RANGE } from "./u32";

/**
 * State used in place of a zero seed. Zero is a fixed point of xorshift32 (it would return 0
 * forever), and hash32 can return 0, so a zero seed is replaced by this constant.
 */
export const ZERO_SEED_STATE = 0x9e3779b9;

/** Turn any integer seed (negative, or 2^32 and above, are wrapped) into a valid, non-zero state. */
export function seedState(seed: number): number {
	const s = toU32(seed);
	return s === 0 ? ZERO_SEED_STATE : s;
}

/** One xorshift32 step. `state` must be an unsigned 32-bit integer; 0 stays 0. */
export function xorshift32(state: number): number {
	let x = state;
	x = bit32.bxor(x, bit32.lshift(x, 13));
	x = bit32.bxor(x, bit32.rshift(x, 17));
	x = bit32.bxor(x, bit32.lshift(x, 5));
	return x;
}

/** A seeded xorshift32 generator. The same seed always gives the same sequence. */
export class Rng {
	private state: number;

	constructor(seed: number) {
		this.state = seedState(seed);
	}

	/** The current state. `new Rng(rng.getState())` continues the same sequence. */
	getState(): number {
		return this.state;
	}

	/** Advance once and return the new state, an unsigned integer in [1, 2^32). */
	nextU32(): number {
		this.state = xorshift32(this.state);
		return this.state;
	}

	/**
	 * An integer in [0, bound), as `nextU32() % bound`. `bound` must be an integer in [1, 2^32].
	 * The modulo bias is below bound / 2^32, which is negligible for game-sized bounds.
	 */
	nextInt(bound: number): number {
		if (bound % 1 !== 0 || bound < 1 || bound > U32_RANGE) {
			error(`rng: nextInt bound must be an integer in [1, 2^32], got ${tostring(bound)}`, 2);
		}
		return this.nextU32() % bound;
	}

	/** A number in [0, 1): `nextU32() / 2^32`. Exact in a double. */
	nextFloat(): number {
		return this.nextU32() / U32_RANGE;
	}

	/** A roll in [0, 10000) for a basis-point table. */
	nextBasisPoints(): number {
		return this.nextInt(BASIS_POINTS_TOTAL);
	}

	/** Pick an entry from a basis-point table with the next roll. See pickWeighted. */
	pick<T extends Weighted>(entries: ReadonlyArray<T>): T {
		return pickWeighted(entries, this.nextBasisPoints());
	}
}
