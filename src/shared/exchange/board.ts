// KZ-4's order board: which orders are up in a UTC slot, and which bots fill them.
// The board depends on the clock alone, so every server shows the same orders: slot s draws
// order 0 with hash32("kz4:" + s) % 10000 from the first order table, then orders 1, 2, ... with
// the next xorshift32 steps seeded by that hash, each from its own table. Tables never share a
// want (a content check), so a board never shows the same order twice, and the odds each table
// shows are the true odds of its order.
// Pure: no Roblox services.
import { Rng, hash32, pickWeighted, rollFromHash } from "@haulbeam/rng";
import { isModelId, modelOf, sizeOf } from "shared/collection/catalog";
import { RARITIES, SIZES, SPAWNS } from "shared/content/generatedCollection";
import { EXCHANGE, ExchangeConstants, ExchangeVersion, ExchangeWant } from "shared/content/generatedExchange";
import { ZoneId } from "shared/content/generatedZones";
import { Bot } from "shared/profile/schema";

/** The key prefix hashed for a slot's board. */
export const BOARD_SEED_PREFIX = "kz4:";

export interface Order {
	/** 0-based place on the board. */
	readonly index: number;
	readonly slot: number;
	/** Saved fill-count key: "<slot>:<index>". */
	readonly key: string;
	readonly tier: ZoneId;
	readonly want: ExchangeWant;
}

/** The board slot holding unix time t. */
export function slotAt(t: number, ex: ExchangeConstants = EXCHANGE): number {
	return math.floor(t / ex.slotSeconds);
}

/** Unix time the slot starts. */
export function slotStart(slot: number, ex: ExchangeConstants = EXCHANGE): number {
	return slot * ex.slotSeconds;
}

/** The fill-count key of an order. */
export function orderKey(slot: number, index: number): string {
	return string.format("%d:%d", slot, index);
}

/**
 * The version in force at t: the last whose effectiveFrom is at or before t (versions ascend).
 * Before the first takes effect, the first is used.
 */
export function versionAt(versions: ReadonlyArray<ExchangeVersion>, t: number): ExchangeVersion {
	if (versions.size() === 0) error("exchange: no versions", 2);
	let found = versions[0];
	for (let i = 1; i < versions.size(); i++) {
		if (versions[i].effectiveFrom <= t) found = versions[i];
		else break;
	}
	return found;
}

/** The orders of a slot, in board order. Same slot, same board, on every server. */
export function boardFor(slot: number, ex: ExchangeConstants = EXCHANGE): Array<Order> {
	const version = versionAt(ex.versions, slotStart(slot, ex));
	const seed = hash32(string.format("%s%d", BOARD_SEED_PREFIX, slot));
	const rng = new Rng(seed);
	const out = new Array<Order>();
	version.orderTables.forEach((orderTable, index) => {
		const roll = index === 0 ? rollFromHash(seed) : rng.nextBasisPoints();
		const want = pickWeighted(orderTable.wants, roll);
		out.push({ index, slot, key: orderKey(slot, index), tier: orderTable.tier, want });
	});
	return out;
}

/** The smallest size multiplier (bp) a want accepts; 0 for any size. */
export function minSizeBp(want: ExchangeWant): number {
	return want.minSize === undefined ? 0 : sizeOf(want.minSize).multiplierBp;
}

export type WantRefusal = "not_wanted" | "restocked";

/**
 * Whether a bot fills a want: same rarity, the named family (if any), at least minSize (if any).
 * A bot bought from KZ-4's restock never fills an order, so buying and reselling cannot loop.
 * A model this build does not know fills no family-specific want.
 */
export function wantRefusal(want: ExchangeWant, bot: Bot): WantRefusal | undefined {
	if (bot.origin === "exchange") return "restocked";
	if (bot.rarity !== want.rarity) return "not_wanted";
	if (want.family !== undefined) {
		if (!isModelId(bot.model) || modelOf(bot.model).family !== want.family) return "not_wanted";
	}
	if (bot.size < minSizeBp(want)) return "not_wanted";
	return undefined;
}

export function fillsWant(want: ExchangeWant, bot: Bot): boolean {
	return wantRefusal(want, bot) === undefined;
}

/**
 * True when a bot that fills `want` can roll in `zone`: a model of its rarity and family with a
 * non-zero weight in the zone's bot table, a non-zero rarity weight, and a non-zero size weight
 * at or above minSize. The content check proves the same over content/ in Node.
 */
export function obtainableIn(want: ExchangeWant, zone: ZoneId): boolean {
	const rarity = RARITIES.find((r) => r.id === want.rarity);
	if (rarity === undefined || rarity.weight <= 0) return false;
	const min = minSizeBp(want);
	if (SIZES.find((s) => s.weight > 0 && s.multiplierBp >= min) === undefined) return false;
	const spawn = SPAWNS.find((z) => z.zone === zone);
	const entries = spawn?.models[want.rarity] ?? [];
	return (
		entries.find((entry) => {
			if (entry.weight <= 0) return false;
			const model = modelOf(entry.id);
			return model.rarity === want.rarity && (want.family === undefined || model.family === want.family);
		}) !== undefined
	);
}
