// Placeholder for the seeded RNG package (hash32, xorshift32, weighted pick).
// Slice 1 replaces this with the real implementation and golden vectors.
// Pure logic only: no Roblox services, no task library.

import { mixBits } from "./mix";

/** Placeholder: returns a 32-bit unsigned value derived from the seed. */
export function placeholderHash(seed: number): number {
	return mixBits(seed, 0x9e3779b9);
}
