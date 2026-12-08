// What the KZ-4 board says: order titles, bot labels, refusal text, the odds of every order
// table, and a guarded reader for the ExchangeState payload. The client UI only draws these.
// Pure: no Roblox services.
import {
	isModelId,
	isRarityId,
	isSizeId,
	isVariantId,
	modelOf,
	rarityOf,
	sizeIdFromBp,
	sizeOf,
	variantOf,
} from "shared/collection/catalog";
import { FAMILIES } from "shared/content/generatedCollection";
import { ExchangeVersion } from "shared/content/generatedExchange";
import { ZONES } from "shared/content/generatedZones";
import { isZoneId } from "shared/zones/state";
import { BotOffer, ExchangeView, OrderView } from "./service";

/** "Common Walker", "Uncommon bot, Large or bigger", "Rare Orbiter". */
export function wantTitle(want: { readonly rarity: string; readonly family?: string; readonly minSize?: string }): string {
	const rarity = isRarityId(want.rarity) ? rarityOf(want.rarity).displayName : want.rarity;
	let noun = "bot";
	if (want.family !== undefined) {
		const name = FAMILIES.find((f) => f.id === want.family)?.displayName ?? want.family;
		// "Walkers" -> "Walker": the family names are regular plurals.
		noun = string.sub(name, -1) === "s" ? string.sub(name, 1, -2) : name;
	}
	const title = `${rarity} ${noun}`;
	if (want.minSize !== undefined && isSizeId(want.minSize)) return `${title}, ${sizeOf(want.minSize).displayName} or bigger`;
	return title;
}

/** A premium as "1.30x". */
export function premiumText(bp: number): string {
	return string.format("%.2fx", bp / 10000);
}

/** A share of 10,000 as "30.00%". */
export function percentText(bp: number): string {
	return string.format("%.2f%%", bp / 100);
}

/** Seconds as "m:ss" (or "h:mm:ss" from an hour). */
export function clockText(seconds: number): string {
	const s = math.max(0, math.floor(seconds));
	const h = math.floor(s / 3600);
	const m = math.floor((s % 3600) / 60);
	const r = s % 60;
	return h > 0 ? string.format("%d:%02d:%02d", h, m, r) : string.format("%d:%02d", m, r);
}

/** "Stomper · Large · Chrome" (the variant only when it is not Standard). */
export function botLabel(offer: Pick<BotOffer, "model" | "size" | "variant">): string {
	const name = isModelId(offer.model) ? modelOf(offer.model).displayName : offer.model;
	const size = sizeIdFromBp(offer.size);
	const parts = [name, size !== undefined ? sizeOf(size).displayName : string.format("%.1fx", offer.size / 10000)];
	if (isVariantId(offer.variant) && offer.variant !== "standard") parts.push(variantOf(offer.variant).displayName);
	return parts.join(" · ");
}

const REASONS: { readonly [reason: string]: string } = {
	disabled: "KZ-4 is closed right now",
	locked: "KZ-4 trades after 15 minutes of play",
	no_order: "That order is gone; the board changed",
	order_cap: "You have filled this order twice already",
	daily_cap: "You have used today's 10 fills",
	not_wanted: "KZ-4 does not want that bot for this order",
	restocked: "Bots bought from KZ-4 cannot fill orders",
	missing: "That bot is not in your fleet any more",
	listed: "That bot is listed for sale",
	bound: "Soulbound bots cannot be sold",
	mint_refused: "Your Scrap is full",
	too_far: "Walk up to KZ-4 to trade",
	frozen: "Trading is paused for a moment",
};

export function reasonText(reason: string): string {
	return REASONS[reason] ?? "KZ-4 could not do that";
}

/** One row of the order odds. */
export interface OddsRow {
	readonly title: string;
	readonly odds: string;
	readonly premium: string;
}

/** The odds of one order slot on the board. */
export interface OrderOdds {
	readonly heading: string;
	readonly rows: ReadonlyArray<OddsRow>;
}

/** The true odds of every order on the board, from the version in force (each table is 10,000 bp). */
export function orderOdds(version: ExchangeVersion): Array<OrderOdds> {
	return version.orderTables.map((t, i) => ({
		heading: `Order ${i + 1} · ${ZONES[t.tier].displayName}`,
		rows: t.wants.map((w) => ({ title: wantTitle(w), odds: percentText(w.weight), premium: premiumText(w.premiumBp) })),
	}));
}

function num(v: unknown): number | undefined {
	return typeIs(v, "number") && v === v ? v : undefined;
}

function str(v: unknown): string | undefined {
	return typeIs(v, "string") ? v : undefined;
}

function readOffer(raw: unknown): BotOffer | undefined {
	if (!typeIs(raw, "table")) return undefined;
	const r = raw as { [k: string]: unknown };
	const uid = str(r.uid);
	const model = str(r.model);
	const rarity = str(r.rarity);
	const size = num(r.size);
	const variant = str(r.variant);
	const payout = num(r.payout);
	if (uid === undefined || model === undefined || rarity === undefined || size === undefined) return undefined;
	if (variant === undefined || payout === undefined || !typeIs(r.docked, "boolean")) return undefined;
	return { uid, model, rarity, size, variant, payout, docked: r.docked };
}

function readOffers(raw: unknown): Array<BotOffer> {
	const out = new Array<BotOffer>();
	if (!typeIs(raw, "table")) return out;
	for (const item of raw as Array<unknown>) {
		const o = readOffer(item);
		if (o !== undefined) out.push(o);
	}
	return out;
}

function readOrder(raw: unknown): OrderView | undefined {
	if (!typeIs(raw, "table")) return undefined;
	const r = raw as { [k: string]: unknown };
	const index = num(r.index);
	const tier = r.tier;
	const wantId = str(r.wantId);
	const rarity = r.rarity;
	const premiumBp = num(r.premiumBp);
	const fillsLeft = num(r.fillsLeft);
	if (index === undefined || !isZoneId(tier) || wantId === undefined || !isRarityId(rarity)) return undefined;
	if (premiumBp === undefined || fillsLeft === undefined || !typeIs(r.registryCredit, "boolean")) return undefined;
	return {
		index,
		tier,
		wantId,
		rarity,
		family: str(r.family),
		minSize: str(r.minSize),
		premiumBp,
		fillsLeft,
		registryCredit: r.registryCredit,
		candidates: readOffers(r.candidates),
	};
}

/** The ExchangeState payload, checked field by field; undefined when it is not a board. */
export function parseView(raw: unknown): ExchangeView | undefined {
	if (!typeIs(raw, "table")) return undefined;
	const r = raw as { [k: string]: unknown };
	const fields = [r.unlockInSeconds, r.slot, r.slotEndsAt, r.fillsToday, r.dailyFillCap, r.salvagePaidToday, r.salvageCap];
	const nums = new Array<number>();
	for (const f of fields) {
		const n = num(f);
		if (n === undefined) return undefined;
		nums.push(n);
	}
	if (!typeIs(r.enabled, "boolean") || !typeIs(r.unlocked, "boolean") || !typeIs(r.orders, "table")) return undefined;
	const orders = new Array<OrderView>();
	for (const item of r.orders as Array<unknown>) {
		const o = readOrder(item);
		if (o !== undefined) orders.push(o);
	}
	return {
		enabled: r.enabled,
		unlocked: r.unlocked,
		unlockInSeconds: nums[0],
		slot: nums[1],
		slotEndsAt: nums[2],
		fillsToday: nums[3],
		dailyFillCap: nums[4],
		salvagePaidToday: nums[5],
		salvageCap: nums[6],
		orders,
		salvage: readOffers(r.salvage),
	};
}
