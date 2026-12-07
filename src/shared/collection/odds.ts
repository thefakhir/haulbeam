// Odds viewer data: the displayed odds, computed from the same RollTables the roller uses, so
// what players see is what the server rolls. Integer math only; percentages are rounded half up
// to two decimals. Pure: no Roblox services.
import { familyOf, modelOf, rarityOf, sizeOf, variantOf } from "./catalog";
import { RollTables } from "./tables";

export interface OddsRow {
	readonly id: string;
	readonly label: string;
	/** Probability in parts per 100,000,000 (bp x bp), so rows of nested tables stay exact. */
	readonly parts: number;
	/** "60.00%", or "<0.01%" for a non-zero chance below 0.005%. */
	readonly percentText: string;
	/** "1 in 500" for chances below 1%, otherwise undefined. */
	readonly oneInText?: string;
	/** Extra column: the multiplier ("x2.2") or the family name. */
	readonly detail?: string;
	readonly colorHex?: string;
}

export interface OddsSection {
	readonly title: string;
	readonly rows: ReadonlyArray<OddsRow>;
}

export interface OddsViewerData {
	/** e.g. "Tutorial bonus" (slice 8) or a boosted-weather label (slice 6). */
	readonly label?: string;
	readonly sections: ReadonlyArray<OddsSection>;
}

/** 100% in parts. */
export const PARTS_TOTAL = 100000000;
const PARTS_PER_BP = 10000;

/** "60.00%" from parts per 100,000,000, rounded half up to 0.01%. */
export function formatPercent(parts: number): string {
	if (parts <= 0) return "0.00%";
	const hundredths = math.floor((parts + 5000) / 10000);
	if (hundredths === 0) return "<0.01%";
	const whole = math.floor(hundredths / 100);
	const frac = hundredths % 100;
	return `${whole}.${frac < 10 ? "0" : ""}${frac}%`;
}

/** "1 in 500" for chances below 1%; undefined otherwise. Rounded to the nearest whole number. */
export function formatOneIn(parts: number): string | undefined {
	if (parts <= 0 || parts >= PARTS_TOTAL / 100) return undefined;
	return `1 in ${math.floor((2 * PARTS_TOTAL + parts) / (2 * parts))}`;
}

/** "x2.2" from a multiplier in bp. */
export function formatMultiplier(bp: number): string {
	const tenths = math.floor((bp + 500) / 1000);
	return `x${math.floor(tenths / 10)}.${tenths % 10}`;
}

function row(id: string, label: string, parts: number, detail?: string, colorHex?: string): OddsRow {
	return { id, label, parts, percentText: formatPercent(parts), oneInText: formatOneIn(parts), detail, colorHex };
}

/** The sections the odds viewer shows: rarity, each bot, size, variant. Zero-weight rows are left out. */
export function oddsViewerData(tables: RollTables): OddsViewerData {
	const rarityRows = new Array<OddsRow>();
	const botRows = new Array<OddsRow>();
	for (const r of tables.rarity) {
		if (r.weight === 0) continue;
		const rarity = rarityOf(r.id);
		rarityRows.push(row(r.id, rarity.displayName, r.weight * PARTS_PER_BP, undefined, rarity.colorHex));
		for (const m of tables.models[r.id] ?? []) {
			if (m.weight === 0) continue;
			const model = modelOf(m.id);
			botRows.push(row(m.id, model.displayName, r.weight * m.weight, familyOf(model.family).displayName, rarity.colorHex));
		}
	}
	const sizeRows = new Array<OddsRow>();
	for (const s of tables.sizes) {
		if (s.weight === 0) continue;
		const size = sizeOf(s.id);
		sizeRows.push(row(s.id, size.displayName, s.weight * PARTS_PER_BP, formatMultiplier(size.multiplierBp)));
	}
	const variantRows = new Array<OddsRow>();
	for (const v of tables.variants) {
		if (v.weight === 0) continue;
		const variant = variantOf(v.id);
		variantRows.push(row(v.id, variant.displayName, v.weight * PARTS_PER_BP, formatMultiplier(variant.multiplierBp)));
	}
	return {
		label: tables.label,
		sections: [
			{ title: "Rarity", rows: rarityRows },
			{ title: "Bots", rows: botRows },
			{ title: "Size", rows: sizeRows },
			{ title: "Variant", rows: variantRows },
		],
	};
}
