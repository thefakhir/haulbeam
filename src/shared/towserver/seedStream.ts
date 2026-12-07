// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// The one place the server's spawn code gets random numbers from a seed, so a server seed
// always gives the same wrecks. The body is a self-contained xorshift32 (the generator
// packages/rng documents); when packages/rng exports its Rng, this file switches to it and
// nothing else changes. The wreck spawn spec pins the numbers, so any change is caught.

export interface SeedStream {
	/** Next unsigned 32-bit integer. */
	readonly nextU32: () => number;
	/** Next number in [0, 1). */
	readonly nextUnit: () => number;
	/** Next number in [min, max). */
	readonly nextRange: (min: number, max: number) => number;
}

const TWO_POW_32 = 4294967296;
const SEED_MIX = 0x9e3779b9;

export function seedStream(seed: number): SeedStream {
	let state = bit32.bxor(bit32.band(seed, 0xffffffff), SEED_MIX);
	if (state === 0) {
		// xorshift32 never leaves zero, so zero is replaced by a fixed non-zero state.
		state = SEED_MIX;
	}
	const nextU32 = () => {
		state = bit32.bxor(state, bit32.lshift(state, 13));
		state = bit32.bxor(state, bit32.rshift(state, 17));
		state = bit32.bxor(state, bit32.lshift(state, 5));
		return state;
	};
	const nextUnit = () => nextU32() / TWO_POW_32;
	return {
		nextU32,
		nextUnit,
		nextRange: (min, max) => min + (max - min) * nextUnit(),
	};
}
