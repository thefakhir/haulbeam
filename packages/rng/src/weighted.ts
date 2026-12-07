// Weighted pick over basis-point tables. Every table's weights are non-negative integers that
// sum to exactly 10,000 (100.00%). Entry order is part of the contract: a roll walks the table
// from the first entry and lands on the first entry whose running total exceeds it.

/** The total every basis-point table must sum to. */
export const BASIS_POINTS_TOTAL = 10000;

/** Any table entry with a weight in basis points. */
export interface Weighted {
	readonly weight: number;
}

/**
 * Check a list of weights. Returns undefined when they are valid, otherwise a message saying
 * what is wrong. Never throws, so a content validator can collect every problem.
 */
export function checkBasisPoints(weights: ReadonlyArray<number>): string | undefined {
	if (weights.size() === 0) {
		return "the table is empty";
	}
	let total = 0;
	for (let i = 0; i < weights.size(); i++) {
		const w = weights[i];
		if (w !== w || w % 1 !== 0 || w < 0 || w > BASIS_POINTS_TOTAL) {
			return `weight ${i + 1} is ${tostring(w)}; weights must be integers from 0 to ${BASIS_POINTS_TOTAL}`;
		}
		total += w;
	}
	if (total !== BASIS_POINTS_TOTAL) {
		return `weights sum to ${total}, not ${BASIS_POINTS_TOTAL}`;
	}
	return undefined;
}

/** The weights of a table of entries, in order. */
export function weightsOf(entries: ReadonlyArray<Weighted>): Array<number> {
	const out = new Array<number>();
	for (const e of entries) {
		out.push(e.weight);
	}
	return out;
}

/**
 * The 0-based index picked by `roll` (an integer in [0, 10000)). Errors if the weights are not a
 * valid basis-point table or the roll is out of range. Entries with weight 0 are never picked.
 */
export function pickIndex(weights: ReadonlyArray<number>, roll: number): number {
	const problem = checkBasisPoints(weights);
	if (problem !== undefined) {
		error(`rng: invalid basis-point table: ${problem}`, 2);
	}
	if (roll % 1 !== 0 || roll < 0 || roll >= BASIS_POINTS_TOTAL) {
		error(`rng: roll must be an integer in [0, ${BASIS_POINTS_TOTAL}), got ${tostring(roll)}`, 2);
	}
	let running = 0;
	for (let i = 0; i < weights.size(); i++) {
		running += weights[i];
		if (roll < running) {
			return i;
		}
	}
	// Unreachable: the weights sum to 10,000 and roll < 10,000.
	error("rng: pickIndex fell off the end of the table", 2);
}

/** The entry picked by `roll` from a table of entries. See pickIndex. */
export function pickWeighted<T extends Weighted>(entries: ReadonlyArray<T>, roll: number): T {
	return entries[pickIndex(weightsOf(entries), roll)];
}

/** Turn a 32-bit hash into a basis-point roll: `h % 10000`. */
export function rollFromHash(h: number): number {
	return h % BASIS_POINTS_TOTAL;
}
