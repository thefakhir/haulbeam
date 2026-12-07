// Unsigned 32-bit helpers shared by the hash and the generator.
// All arithmetic stays exact in a double: values are integers below 2^53 at every step.

/** 2^32, the number of distinct unsigned 32-bit values. */
export const U32_RANGE = 4294967296;

/** Largest integer a double holds exactly (2^53). Seeds beyond this are rejected. */
const MAX_EXACT = 9007199254740992;

/**
 * Wrap any integer into the unsigned 32-bit range [0, 2^32), the same way Python's `n % 2**32` does.
 * Negative numbers wrap too: -1 becomes 0xFFFFFFFF. Errors on non-integers, NaN, infinities and
 * integers beyond 2^53 (where a double is no longer exact).
 */
export function toU32(n: number): number {
	if (n !== n || n % 1 !== 0 || n > MAX_EXACT || n < -MAX_EXACT) {
		error(`rng: expected an integer within +/-2^53, got ${tostring(n)}`, 2);
	}
	// Luau's % takes the sign of the divisor, so the result is never negative.
	return n % U32_RANGE;
}

/**
 * (a * b) mod 2^32 for unsigned 32-bit a and b. A plain 32x32 multiply can reach 2^64 and lose
 * bits in a double, so `a` is split into 16-bit halves and each partial product stays below 2^48.
 */
export function mul32(a: number, b: number): number {
	const lo = bit32.band(a, 0xffff);
	const hi = bit32.rshift(a, 16);
	const low = (lo * b) % U32_RANGE;
	const high = ((hi * b) % 65536) * 65536;
	return (low + high) % U32_RANGE;
}
