// The Registry's rules (slice 7): recording a docked bot, counting models seen per page, the
// rewards those counts earn, owning and equipping cosmetics, and the compact form the server
// publishes to the client. Pure: no Roblox services, so Lune specs drive it directly.
// Slice 11a adds the shop's pass cosmetics (shared/content/generatedShop) to the owning and
// wearing path only: one owned list and one equip path hold both kinds. The reward path
// (earnedCosmetics, syncRewards) still sees Registry cosmetics only.
//
// Rewarded pages count models seen only. Sizes and variants are recorded as bitmasks for the
// stretch pages, and nothing here reads them when it decides a reward.
import { isModelId, isVariantId, sizeBit, sizeIdFromBp, variantBit } from "shared/collection/catalog";
import { BOT_MODELS, FamilyId, ModelId } from "shared/content/generatedCollection";
import {
	COSMETICS,
	Cosmetic,
	CosmeticId,
	CosmeticSlot,
	REGISTRY,
	REGISTRY_PAGES,
	RegistryPage,
} from "shared/content/generatedRegistry";
import { SHOP_COSMETICS, ShopCosmeticId } from "shared/content/generatedShop";
import type { CosmeticsState, RegistryEntry } from "shared/profile/schema";

/** Basis points in a whole. */
const BP = 10000;

export type RegistryBook = Record<string, RegistryEntry>;

/** What a bot needs to be recorded: its model id, size in bp and variant id, as saved. */
export interface SeenBot {
	readonly model: string;
	readonly size: number;
	readonly variant: string;
}

export interface RecordResult {
	/** First time this player has seen the model: the reveal card shows NEW. */
	readonly firstOfModel: boolean;
	readonly newSize: boolean;
	readonly newVariant: boolean;
}

function hasBit(mask: number, bit: number): boolean {
	return bit32.band(mask, bit32.lshift(1, bit)) !== 0;
}

function withBit(mask: number, bit: number): number {
	return bit32.bor(mask, bit32.lshift(1, bit));
}

/** A mask read from a save: a whole number from 0 to 2^31 - 1, else 0. */
function cleanMask(value: unknown): number {
	if (!typeIs(value, "number") || value !== value || value % 1 !== 0 || value < 0 || value > 0x7fffffff) return 0;
	return value;
}

/**
 * Records a bot in the book. Unknown models are ignored (undefined): a save may hold a model this
 * build lacks, and it never counts. An unknown size or variant still records the model.
 */
export function recordSeen(book: RegistryBook, bot: SeenBot): RecordResult | undefined {
	if (!isModelId(bot.model)) return undefined;
	const existing = book[bot.model];
	const firstOfModel = existing === undefined;
	let sizes = existing ? cleanMask(existing.sizes) : 0;
	let variants = existing ? cleanMask(existing.variants) : 0;
	let newSize = false;
	let newVariant = false;
	const size = sizeIdFromBp(bot.size);
	if (size !== undefined && !hasBit(sizes, sizeBit(size))) {
		sizes = withBit(sizes, sizeBit(size));
		newSize = true;
	}
	if (isVariantId(bot.variant) && !hasBit(variants, variantBit(bot.variant))) {
		variants = withBit(variants, variantBit(bot.variant));
		newVariant = true;
	}
	book[bot.model] = { sizes, variants };
	return { firstOfModel, newSize, newVariant };
}

/**
 * Records every bot a save already holds (saves from before the Registry existed, and any bot
 * that arrived without a dock). Idempotent. Returns how many models were new to the book.
 */
export function backfill(book: RegistryBook, bots: Record<string, SeenBot | undefined>): number {
	// Uid order, so the result does not depend on table order.
	const uids = new Array<string>();
	for (const [uid] of pairs(bots)) uids.push(uid as string);
	uids.sort((a, b) => a < b);
	let added = 0;
	for (const uid of uids) {
		const bot = bots[uid];
		if (bot === undefined) continue;
		if (recordSeen(book, bot)?.firstOfModel === true) added += 1;
	}
	return added;
}

/**
 * Makes a loaded book safe to use: a table whose entries are all tables. A hand-edited or corrupt
 * save could hold, say, `scuttler_rustback = 5`, and indexing that would throw in recordSeen and
 * encodeBook. Such entries are dropped (the model is recorded again from the bots the save holds).
 */
export function normalizeBook(value: unknown): RegistryBook {
	const book: RegistryBook = {};
	if (!typeIs(value, "table")) return book;
	for (const [key, entry] of pairs(value as Record<string, unknown>)) {
		if (typeIs(key, "string") && typeIs(entry, "table")) book[key] = entry as RegistryEntry;
	}
	return book;
}

/**
 * Brings a book up to date with the save it belongs to: records every bot the save holds, then
 * grants what is owed. Runs on join and again after a ledger freeze puts an older copy back (that
 * copy may predate the join's backfill). Idempotent. Returns the ids granted now.
 */
export function settleBook(
	book: RegistryBook,
	state: CosmeticsState,
	bots: Record<string, SeenBot | undefined>,
): Array<CosmeticId> {
	backfill(book, bots);
	return syncRewards(state, book);
}

/** True when the book has the model. Only known models count. */
export function hasSeen(book: RegistryBook, model: ModelId): boolean {
	return book[model] !== undefined;
}

/** True when `seen` of `total` meets a threshold in bp: seen * 10000 >= total * bp. */
export function meetsThreshold(seen: number, total: number, thresholdBp: number): boolean {
	return total > 0 && seen * BP >= total * thresholdBp;
}

/** The smallest number of models that meets a threshold. */
export function neededFor(total: number, thresholdBp: number): number {
	return math.ceil((total * thresholdBp) / BP);
}

export interface PageProgress {
	readonly family: FamilyId;
	readonly seen: number;
	readonly total: number;
	readonly needed: number;
	readonly rewarded: boolean;
}

export interface RegistryProgress {
	readonly pages: ReadonlyArray<PageProgress>;
	readonly seen: number;
	/** The models-only denominator (content: 25 in v1). */
	readonly total: number;
	readonly needed: number;
	readonly bannerEarned: boolean;
}

function pageProgress(book: RegistryBook, page: RegistryPage): PageProgress {
	let seen = 0;
	for (const model of page.models) if (hasSeen(book, model)) seen += 1;
	const total = page.models.size();
	return {
		family: page.family,
		seen,
		total,
		needed: neededFor(total, REGISTRY.familyThresholdBp),
		rewarded: meetsThreshold(seen, total, REGISTRY.familyThresholdBp),
	};
}

/** Models seen per page and overall, and which rewards that earns. */
export function progressOf(book: RegistryBook): RegistryProgress {
	const pages = REGISTRY_PAGES.map((p) => pageProgress(book, p));
	let seen = 0;
	let total = 0;
	for (const p of pages) {
		seen += p.seen;
		total += p.total;
	}
	return {
		pages,
		seen,
		total,
		needed: neededFor(total, REGISTRY.overallThresholdBp),
		bannerEarned: meetsThreshold(seen, total, REGISTRY.overallThresholdBp),
	};
}

const cosmeticById = new Map<string, Cosmetic>();
for (const c of COSMETICS) cosmeticById.set(c.id, c);

export function isCosmeticId(value: unknown): value is CosmeticId {
	return typeIs(value, "string") && cosmeticById.has(value);
}

export function isCosmeticSlot(value: unknown): value is CosmeticSlot {
	return value === "beam" || value === "banner";
}

/** Any cosmetic a player can own and wear: a Registry reward or a shop pass cosmetic. */
export type WearableId = CosmeticId | ShopCosmeticId;
/** Where a cosmetic is worn: the beam, the dock banner, or the dock plot (shop dock themes). */
export type WearSlot = CosmeticSlot | "dock";

/** What the owning and wearing path needs of any cosmetic. */
export interface Wearable {
	readonly id: WearableId;
	readonly slot: WearSlot;
	readonly displayName: string;
	/** Beam and banner: the main colour. Dock theme: the pad ring colour. */
	readonly mainHex: string;
	/** Beam and banner: the glow colour. Dock theme: the deck plate colour. */
	readonly glowHex: string;
}

const wearableById = new Map<string, Wearable>();
for (const c of COSMETICS) wearableById.set(c.id, c);
for (const c of SHOP_COSMETICS) wearableById.set(c.id, c);

export function isWearableId(value: unknown): value is WearableId {
	return typeIs(value, "string") && wearableById.has(value);
}

export function isWearSlot(value: unknown): value is WearSlot {
	return value === "beam" || value === "banner" || value === "dock";
}

export function wearableOf(id: WearableId): Wearable {
	const c = wearableById.get(id);
	if (c === undefined) error(`registry: unknown cosmetic ${id}`, 2);
	return c;
}

export function cosmeticOf(id: CosmeticId): Cosmetic {
	const c = cosmeticById.get(id);
	if (c === undefined) error(`registry: unknown cosmetic ${id}`, 2);
	return c;
}

/** The cosmetics a book earns, in content order. */
export function earnedCosmetics(book: RegistryBook): Array<CosmeticId> {
	const progress = progressOf(book);
	const rewardedFamilies = new Set<string>();
	for (const p of progress.pages) if (p.rewarded) rewardedFamilies.add(p.family);
	const out = new Array<CosmeticId>();
	for (const c of COSMETICS) {
		if (c.slot === "beam" && c.family !== undefined && rewardedFamilies.has(c.family)) out.push(c.id);
		if (c.slot === "banner" && progress.bannerEarned) out.push(c.id);
	}
	return out;
}

/** Makes a loaded cosmetics value safe to use: lists of strings, equipped slots of strings. */
export function normalizeCosmetics(value: unknown): CosmeticsState {
	const out: CosmeticsState = { owned: [], equipped: {} };
	if (!typeIs(value, "table")) return out;
	const t = value as { owned?: unknown; equipped?: unknown };
	if (typeIs(t.owned, "table")) {
		const seen = new Set<string>();
		for (const id of t.owned as Array<unknown>) {
			if (typeIs(id, "string") && !seen.has(id)) {
				seen.add(id);
				out.owned.push(id);
			}
		}
	}
	if (typeIs(t.equipped, "table")) {
		const e = t.equipped as { beam?: unknown; banner?: unknown; dock?: unknown };
		if (typeIs(e.beam, "string")) out.equipped.beam = e.beam;
		if (typeIs(e.banner, "string")) out.equipped.banner = e.banner;
		if (typeIs(e.dock, "string")) out.equipped.dock = e.dock;
	}
	return out;
}

/**
 * Grants every cosmetic the book has earned and the player does not own yet. Idempotent, so it
 * runs after a load, after each dock and after a ledger freeze puts older data back. A newly
 * granted cosmetic is worn at once when its slot is empty. Returns the ids granted now.
 * Rewards are never taken back: once owned, a cosmetic stays owned.
 */
export function syncRewards(state: CosmeticsState, book: RegistryBook): Array<CosmeticId> {
	const owned = new Set(state.owned);
	const granted = new Array<CosmeticId>();
	for (const id of earnedCosmetics(book)) {
		if (owned.has(id)) continue;
		owned.add(id);
		state.owned.push(id);
		granted.push(id);
		const slot = cosmeticOf(id).slot;
		if (state.equipped[slot] === undefined) state.equipped[slot] = id;
	}
	return granted;
}

export type EquipResult = { readonly ok: true; readonly changed: boolean } | { readonly ok: false; readonly reason: "not_owned" | "wrong_slot" };

/** Wears a cosmetic in a slot, or takes the slot off with "" (the default look). */
export function equip(state: CosmeticsState, slot: WearSlot, id: WearableId | ""): EquipResult {
	if (id === "") {
		const changed = state.equipped[slot] !== undefined;
		state.equipped[slot] = undefined;
		return { ok: true, changed };
	}
	if (wearableOf(id).slot !== slot) return { ok: false, reason: "wrong_slot" };
	if (!state.owned.includes(id)) return { ok: false, reason: "not_owned" };
	const changed = state.equipped[slot] !== id;
	state.equipped[slot] = id;
	return { ok: true, changed };
}

/** The cosmetic worn in a slot, if it is a known one the player owns. */
export function equippedIn(state: CosmeticsState, slot: WearSlot): Wearable | undefined {
	const id = state.equipped[slot];
	if (!isWearableId(id) || !state.owned.includes(id)) return undefined;
	const c = wearableOf(id);
	return c.slot === slot ? c : undefined;
}

/** The beam colours of a worn beam cosmetic id (a player attribute), or undefined for the default. */
export function beamCosmeticColours(id: unknown): { mainHex: string; glowHex: string } | undefined {
	if (!isWearableId(id)) return undefined;
	const c = wearableOf(id);
	return c.slot === "beam" ? { mainHex: c.mainHex, glowHex: c.glowHex } : undefined;
}

/**
 * The book as a short string for a player attribute, one field per model in content order
 * (BOT_MODELS): "" when unseen, else "<sizes>.<variants>". Unknown keys are left out.
 */
export function encodeBook(book: RegistryBook): string {
	const fields = BOT_MODELS.map((m) => {
		const e = book[m.id];
		return e === undefined ? "" : `${cleanMask(e.sizes)}.${cleanMask(e.variants)}`;
	});
	return fields.join(",");
}

/** Reads encodeBook's string back. Anything malformed reads as unseen. */
export function decodeBook(text: unknown): RegistryBook {
	const book: RegistryBook = {};
	if (!typeIs(text, "string") || text === "") return book;
	const fields = text.split(",");
	BOT_MODELS.forEach((m, i) => {
		const field = fields[i];
		if (field === undefined || field === "") return;
		const [sizesText, variantsText] = [field.split(".")[0], field.split(".")[1]];
		const sizes = tonumber(sizesText);
		const variants = tonumber(variantsText);
		if (sizes === undefined || variants === undefined) return;
		book[m.id] = { sizes: cleanMask(sizes), variants: cleanMask(variants) };
	});
	return book;
}

/** Owned cosmetic ids as a comma list for a player attribute (known ids only). */
export function encodeOwned(state: CosmeticsState): string {
	return state.owned.filter((id) => isWearableId(id)).join(",");
}

export function decodeOwned(text: unknown): Array<WearableId> {
	const out = new Array<WearableId>();
	if (!typeIs(text, "string") || text === "") return out;
	for (const id of text.split(",")) if (isWearableId(id)) out.push(id);
	return out;
}
