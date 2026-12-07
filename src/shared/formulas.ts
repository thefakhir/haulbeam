// Shared game formulas.
import { hash32, toU32 } from "@haulbeam/rng";

/**
 * A stable seed for a wreck from a server seed and the wreck's index: hash32 of
 * "wreck:<serverSeed>:<index>", with the server seed wrapped to 32 bits first so the key never
 * holds a number Luau would print in exponent form. The slice-1 spawner draws its wreck seeds
 * from one generator per server instead (shared/towserver/wreckTable); this formula is for code
 * that needs a wreck's seed without replaying the spawn order.
 */
export function wreckSeed(serverSeed: number, index: number): number {
	return hash32(string.format("wreck:%d:%d", toU32(serverSeed), index));
}
