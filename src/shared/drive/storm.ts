// The Bonus Storm on a mutation roll table. Every row but "none" is multiplied by the storm's
// multiplier (rounded down) and "none" gives up the difference, so the table still sums to
// exactly 10,000 basis points. It works the same on the base table and on a weather-boosted one.
// If the multiplied rows alone pass 10,000 (content checks refuse such tables), they are scaled
// back to 10,000 and "none" gets 0. Pure: no Roblox services.

const BP = 10000;
export const NONE_ROW = "none";

export interface OddsRow {
	readonly id: string;
	readonly weight: number;
}

export function stormTable(rows: ReadonlyArray<OddsRow>, multiplierBp: number): Array<OddsRow> {
	if (multiplierBp === BP) return rows.map((r) => ({ id: r.id, weight: r.weight }));
	let rest = 0;
	const boosted = rows.map((r) => {
		const weight = r.id === NONE_ROW ? 0 : math.floor((r.weight * multiplierBp) / BP);
		rest += weight;
		return { id: r.id, weight };
	});
	if (rest <= BP) {
		return boosted.map((r) => (r.id === NONE_ROW ? { id: r.id, weight: BP - rest } : r));
	}
	// Scale back: each row's share of 10,000 rounded down, the remainder to the largest row.
	let sum = 0;
	const scaled = boosted.map((r) => {
		const weight = math.floor((r.weight * BP) / rest);
		sum += weight;
		return { id: r.id, weight };
	});
	let largest = 0;
	for (let i = 1; i < scaled.size(); i++) if (scaled[i].weight > scaled[largest].weight) largest = i;
	if (scaled.size() > 0) scaled[largest] = { id: scaled[largest].id, weight: scaled[largest].weight + (BP - sum) };
	return scaled;
}

/** Sum of a table's weights. */
export function tableSum(rows: ReadonlyArray<OddsRow>): number {
	let s = 0;
	for (const r of rows) s += r.weight;
	return s;
}
