// Shared game formulas. Placeholder until slice 1 adds the tow constants.
import { placeholderHash } from "@haulbeam/rng";
import { CONTENT_VERSION } from "./version";

/** Placeholder: a stable seed for a wreck from the server seed and its index. */
export function wreckSeed(serverSeed: number, index: number): number {
	return placeholderHash(serverSeed + index * CONTENT_VERSION);
}
