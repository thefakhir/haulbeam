// Loads and validates content/exchange.json5 (slice 10). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/exchange.ts.
// Step 2: rules across fields and against the other content files (below):
//   - every wants table is a basis-point table summing to exactly 10,000;
//   - every want can be filled from its tier's zone: some model of its rarity and family has a
//     non-zero weight in that zone's bot table (spawns.json5), the rarity has a non-zero roll
//     weight, and a size at or above minSize has a non-zero weight. The first dockRingOrders
//     tables are the starting zone's, so those orders can always be filled from the Dock Ring;
//   - the largest payout, a full day of the largest payouts, and the economy sim's largest
//     balance plus that day repeated for the simulated years stay below 2^53.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { type ExchangeContent, type ExchangeWantContent, exchangeFileSchema } from "../tools/schema/exchange";
import { basisPointProblems } from "./collection";
import { SAFE_LIMIT, economySim, loadContent } from "./validate";
import { loadZones } from "./zones";

export const EXCHANGE_FILE = "exchange.json5";
const BP = 10000;
const SECONDS_PER_DAY = 86400;

export type ExchangeValidationResult = { ok: true; exchange: ExchangeContent } | { ok: false; errors: string[] };

export function readRawExchange(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, EXCHANGE_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${EXCHANGE_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Validates parsed exchange content. zoneIds are the zones of zones.json5 in unlock order. */
export function validateExchange(raw: unknown, content: Content, zoneIds: ReadonlyArray<string>): ExchangeValidationResult {
	const parsed = exchangeFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `exchange.${issue.path.join(".")}` : "exchange";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content, zoneIds);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, exchange: parsed.data };
}

/** Reads and validates content/exchange.json5 against the rest of content/. */
export function loadExchange(contentDir: string): ExchangeContent {
	const content = loadContent(contentDir);
	const zoneIds = loadZones(contentDir).zones.map((z) => z.id);
	const result = validateExchange(readRawExchange(contentDir), content, zoneIds);
	if (!result.ok) throw new Error(`${EXCHANGE_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	return result.exchange;
}

/**
 * True when a bot that fills `want` can roll in `zone`: a model of the want's rarity (and family,
 * if named) with a non-zero weight in the zone's bot table, a non-zero rarity weight, and a
 * non-zero size weight at or above minSize.
 */
export function obtainableIn(want: ExchangeWantContent, zone: string, content: Content): boolean {
	const rarity = content.rarities.rarities.find((r) => r.id === want.rarity);
	if (rarity === undefined || rarity.weight <= 0) return false;
	const minBp = want.minSize === null ? 0 : (content.sizes.sizes.find((s) => s.id === want.minSize)?.multiplierBp ?? Infinity);
	if (!content.sizes.sizes.some((s) => s.weight > 0 && s.multiplierBp >= minBp)) return false;
	const table = content.spawns.zones.find((z) => z.zone === zone)?.models[want.rarity] ?? [];
	return table.some((entry) => {
		if (entry.weight <= 0) return false;
		const model = content.bots.models.find((m) => m.id === entry.id);
		return model !== undefined && model.rarity === want.rarity && (want.family === null || model.family === want.family);
	});
}

/** ref x premium for the dearest bot the sim bounds allow, floored after each step. */
export function maxPayout(exchange: ExchangeContent, content: Content): number {
	const sim = content.economy.sim;
	const base = Math.max(...Object.values(exchange.baseRef));
	const premium = Math.max(
		exchange.salvageBp,
		...exchange.versions.flatMap((v) => v.orderTables.flatMap((t) => t.wants.map((w) => w.premiumBp))),
	);
	let ref = Math.floor((base * sim.maxSizeBp) / BP);
	ref = Math.floor((ref * (BP + sim.maxMutationBp)) / BP);
	ref = Math.floor((ref * sim.maxVariantBp) / BP);
	return Math.floor((ref * premium) / BP);
}

function crossChecks(ex: ExchangeContent, content: Content, zoneIds: ReadonlyArray<string>): string[] {
	const errors: string[] = [];
	const families = new Set(content.families.families.map((f) => f.id));
	const sizes = new Set(content.sizes.sizes.map((s) => s.id));
	const zones = new Set(zoneIds);
	const startZone = zoneIds[0];

	if (SECONDS_PER_DAY % ex.slotSeconds !== 0) errors.push(`exchange.slotSeconds ${ex.slotSeconds} does not divide a day (86400)`);
	if (ex.dockRingOrders < 2) errors.push("exchange.dockRingOrders: at least 2 orders must be fillable from the Dock Ring");
	if (ex.dockRingOrders > ex.ordersPerSlot) errors.push("exchange.dockRingOrders is above ordersPerSlot");
	if (ex.premiumMinBp < 12000 || ex.premiumMaxBp > 16000 || ex.premiumMinBp > ex.premiumMaxBp) {
		errors.push("exchange.premiumMinBp..premiumMaxBp must lie within 1.2x..1.6x (12000..16000)");
	}
	if (ex.perOrderFillCap > ex.dailyFillCap) errors.push("exchange.perOrderFillCap is above dailyFillCap");

	ex.versions.forEach((version, v) => {
		const where = `exchange.versions.${v}`;
		const prev = ex.versions[v - 1];
		if (prev !== undefined && version.effectiveFrom <= prev.effectiveFrom) {
			errors.push(`${where}: effectiveFrom must be later than the version before`);
		}
		if (version.orderTables.length !== ex.ordersPerSlot) {
			errors.push(`${where}: ${version.orderTables.length} order tables, not ordersPerSlot (${ex.ordersPerSlot})`);
		}
		const ids = new Set<string>();
		version.orderTables.forEach((table, t) => {
			const tw = `${where}.orderTables.${t}`;
			if (!zones.has(table.tier)) errors.push(`${tw}: tier ${table.tier} is not a zone in zones.json5`);
			if (t < ex.dockRingOrders && table.tier !== startZone) {
				errors.push(`${tw}: the first ${ex.dockRingOrders} tables must be the starting zone's (${startZone})`);
			}
			errors.push(...basisPointProblems(`${tw}.wants`, table.wants.map((w) => w.weight)));
			table.wants.forEach((want, w) => {
				const ww = `${tw}.wants.${w} (${want.id})`;
				if (ids.has(want.id)) errors.push(`${ww}: id used twice in this version (orders on one board must differ)`);
				ids.add(want.id);
				if (want.family !== null && !families.has(want.family)) errors.push(`${ww}: unknown family ${want.family}`);
				if (want.minSize !== null && !sizes.has(want.minSize)) errors.push(`${ww}: unknown size ${want.minSize}`);
				if (want.premiumBp < ex.premiumMinBp || want.premiumBp > ex.premiumMaxBp) {
					errors.push(`${ww}: premiumBp ${want.premiumBp} is outside ${ex.premiumMinBp}..${ex.premiumMaxBp}`);
				}
				if (zones.has(table.tier) && !obtainableIn(want, table.tier, content)) {
					errors.push(`${ww}: no bot that fills it can roll in ${table.tier} (spawns.json5)`);
				}
			});
		});
	});

	// Every payout and a full day of them stay below 2^53, so whole Scrap stays exact.
	const top = maxPayout(ex, content);
	if (!(top < SAFE_LIMIT)) errors.push(`exchange: the largest payout ${top} is not below 2^53`);
	const perDay = top * ex.dailyFillCap + ex.salvageDailyScrapCap;
	if (!(perDay < SAFE_LIMIT)) errors.push("exchange: a day of the largest payouts is not below 2^53");
	// The economy sim's largest balance plus the largest exchange payouts every day for the same
	// simulated years still stays below 2^53.
	const days = content.economy.sim.years * 365;
	const total = economySim(content).maxBalance + perDay * days;
	if (!(total < SAFE_LIMIT)) {
		errors.push(`exchange: the sim's largest balance plus ${days} days of the largest payouts reaches ${total}, not below 2^53`);
	}
	return errors;
}
