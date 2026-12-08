// KZ-4 Exchange rules over a loaded profile: the 15-minute unlock, filling a buy order, Salvage,
// and the board view the client draws. Every bot goes through assertOwnedAndFree and is burned
// through the ledger under a named sink; every Scrap paid is minted under a named source
// (exchange_fill, salvage). Each operation checks everything first, then changes the profile in
// one step with no yield, so a refusal changes nothing.
// Pure: no Roblox services. The server wraps it with the Sell remote (server/services/Exchange.ts).
import { SAFE_LIMIT, mintScrap } from "@haulbeam/ledger";
import { rarityRank } from "shared/collection/catalog";
import type { RarityId } from "shared/content/generatedCollection";
import { EXCHANGE, ExchangeConstants } from "shared/content/generatedExchange";
import { ZoneId } from "shared/content/generatedZones";
import { NotFreeReason, assertOwnedAndFree, consumeBot } from "shared/fleet/consume";
import { Bot, ProfileV1 } from "shared/profile/schema";
import { Order, WantRefusal, boardFor, slotAt, slotStart, wantRefusal } from "./board";
import { capsAt } from "./caps";
import { orderPayout, salvagePayout, salvageValue } from "./price";

/** Ledger sources (Scrap paid) and sinks (bots taken). */
export const SOURCE_EXCHANGE_FILL = "exchange_fill";
export const SOURCE_SALVAGE = "salvage";

/** Candidate bots sent per order (the board draws this many; the rest are on the Salvage list). */
export const VIEW_CANDIDATES = 4;

/** Longest stretch one play-time step may add; a longer gap (a stalled server) is cut to this. */
export const MAX_PLAY_STEP_SECONDS = 60;

/** What the caller knows that the profile does not: the time and the live flag. */
export interface ExchangeContext {
	/** Unix seconds (UTC). */
	readonly t: number;
	/** The exchange.enabled flag as it stands now. */
	readonly enabled: boolean;
	/**
	 * A Registry is wired to record rare-request sales. Until one is, no order is shown or
	 * receipted as giving Registry credit, so the board never promises what is not recorded.
	 */
	readonly registry?: boolean;
}

export type SellRefusal =
	| "disabled"
	| "locked"
	| "no_order"
	| "order_cap"
	| "daily_cap"
	| "mint_refused"
	| WantRefusal
	| NotFreeReason;

export interface SellReceipt {
	readonly kind: "order" | "salvage";
	readonly uid: string;
	readonly bot: Bot;
	/** Scrap paid (0 for Salvage past the daily cap). */
	readonly scrap: number;
	/** The order filled, for kind "order". */
	readonly order?: Order;
	/** The order was a rare request and a Registry is wired: the bot sold counts for it. */
	readonly registryCredit: boolean;
}

export type SellOutcome = { readonly ok: true; readonly receipt: SellReceipt } | { readonly ok: false; readonly reason: SellRefusal };

/** Seconds played, read from a save that may predate the field. */
export function playSecondsOf(data: ProfileV1): number {
	const v = data.playSeconds as unknown;
	return typeIs(v, "number") && v === v && v > 0 ? v : 0;
}

/** Adds play time (seconds, cut to MAX_PLAY_STEP_SECONDS) to the profile. */
export function addPlayTime(data: ProfileV1, seconds: number): void {
	const step = seconds === seconds ? math.clamp(seconds, 0, MAX_PLAY_STEP_SECONDS) : 0;
	data.playSeconds = playSecondsOf(data) + step;
}

export function isUnlocked(data: ProfileV1, ex: ExchangeConstants = EXCHANGE): boolean {
	return playSecondsOf(data) >= ex.unlockPlaySeconds;
}

/** Whole seconds of play left before KZ-4 trades; 0 once open. */
export function unlockInSeconds(data: ProfileV1, ex: ExchangeConstants = EXCHANGE): number {
	return math.max(0, math.ceil(ex.unlockPlaySeconds - playSecondsOf(data)));
}

/** True when an order for `rarity` gives Registry credit. */
export function givesRegistryCredit(rarity: RarityId, ex: ExchangeConstants = EXCHANGE): boolean {
	return rarityRank(rarity) >= rarityRank(ex.registryCreditMinRarity);
}

/** givesRegistryCredit, and only while a Registry is wired (ctx.registry). */
function creditsRegistry(rarity: RarityId, ctx: ExchangeContext, ex: ExchangeConstants): boolean {
	return ctx.registry === true && givesRegistryCredit(rarity, ex);
}

function canMint(data: ProfileV1, amount: number): boolean {
	return amount === 0 || data.scrap + amount < SAFE_LIMIT;
}

function gate(data: ProfileV1, ctx: ExchangeContext, ex: ExchangeConstants): SellRefusal | undefined {
	if (!ctx.enabled) return "disabled";
	if (!isUnlocked(data, ex)) return "locked";
	return undefined;
}

/**
 * Sells bot `uid` into order `orderIndex` of the board of `slot`, the board the player saw.
 * Refused, with nothing changed, when the exchange is off or locked, `slot` is not the board at
 * ctx.t (the board changed since it was drawn) or has no such order, the bot is not free or does
 * not fill the order, or a cap is reached.
 */
export function fillOrder(
	data: ProfileV1,
	slot: number,
	orderIndex: number,
	uid: string,
	ctx: ExchangeContext,
	ex: ExchangeConstants = EXCHANGE,
): SellOutcome {
	const closed = gate(data, ctx, ex);
	if (closed !== undefined) return { ok: false, reason: closed };
	if (slot !== slotAt(ctx.t, ex)) return { ok: false, reason: "no_order" };
	const order = boardFor(slot, ex)[orderIndex];
	if (order === undefined) return { ok: false, reason: "no_order" };
	const guard = assertOwnedAndFree(data, uid);
	if (!guard.ok) return { ok: false, reason: guard.reason };
	const refusal = wantRefusal(order.want, guard.bot);
	if (refusal !== undefined) return { ok: false, reason: refusal };
	const caps = capsAt(data.exchange, ctx.t, ex);
	if (caps.fillsToday >= ex.dailyFillCap) return { ok: false, reason: "daily_cap" };
	if ((caps.fills[order.key] ?? 0) >= ex.perOrderFillCap) return { ok: false, reason: "order_cap" };
	const scrap = orderPayout(guard.bot, order.want, ex);
	if (!canMint(data, scrap)) return { ok: false, reason: "mint_refused" };

	const bot = consumeBot(data, uid, SOURCE_EXCHANGE_FILL)!;
	if (scrap > 0) mintScrap(data, SOURCE_EXCHANGE_FILL, scrap);
	caps.fills[order.key] = (caps.fills[order.key] ?? 0) + 1;
	caps.fillsToday += 1;
	data.exchange = caps;
	return {
		ok: true,
		receipt: { kind: "order", uid, bot, scrap, order, registryCredit: creditsRegistry(order.want.rarity, ctx, ex) },
	};
}

/**
 * Salvages bot `uid`: KZ-4 takes it for salvageBp of its ref, up to the daily Salvage Scrap cap.
 * Past the cap the bot is still taken, for 0 Scrap, so storage never jams.
 */
export function salvage(data: ProfileV1, uid: string, ctx: ExchangeContext, ex: ExchangeConstants = EXCHANGE): SellOutcome {
	const closed = gate(data, ctx, ex);
	if (closed !== undefined) return { ok: false, reason: closed };
	const guard = assertOwnedAndFree(data, uid);
	if (!guard.ok) return { ok: false, reason: guard.reason };
	const caps = capsAt(data.exchange, ctx.t, ex);
	const scrap = salvagePayout(guard.bot, caps.salvageScrapToday, ex);
	if (!canMint(data, scrap)) return { ok: false, reason: "mint_refused" };

	const bot = consumeBot(data, uid, SOURCE_SALVAGE)!;
	if (scrap > 0) mintScrap(data, SOURCE_SALVAGE, scrap);
	caps.salvageScrapToday += scrap;
	data.exchange = caps;
	return { ok: true, receipt: { kind: "salvage", uid, bot, scrap, registryCredit: false } };
}

/** One of the player's bots as the board shows it. */
export interface BotOffer {
	readonly uid: string;
	readonly model: string;
	readonly rarity: string;
	readonly size: number;
	readonly variant: string;
	/** Scrap this sale pays now. */
	readonly payout: number;
	readonly docked: boolean;
}

export interface OrderView {
	readonly index: number;
	readonly tier: ZoneId;
	readonly wantId: string;
	readonly rarity: RarityId;
	readonly family?: string;
	readonly minSize?: string;
	readonly premiumBp: number;
	/** Fills this player has left on this order now (per-order and daily caps). */
	readonly fillsLeft: number;
	readonly registryCredit: boolean;
	/** The player's free bots that fill it, best payout first, at most VIEW_CANDIDATES. */
	readonly candidates: ReadonlyArray<BotOffer>;
}

export interface ExchangeView {
	readonly enabled: boolean;
	readonly unlocked: boolean;
	readonly unlockInSeconds: number;
	readonly slot: number;
	/** Unix seconds the board changes. */
	readonly slotEndsAt: number;
	readonly fillsToday: number;
	readonly dailyFillCap: number;
	readonly salvagePaidToday: number;
	readonly salvageCap: number;
	readonly orders: ReadonlyArray<OrderView>;
	/** Every free bot, stored ones first, then by Salvage value (lowest first). */
	readonly salvage: ReadonlyArray<BotOffer>;
}

interface FreeBot {
	readonly uid: string;
	readonly bot: Bot;
	readonly docked: boolean;
}

/** The profile's free bots, sorted by uid (pairs order is not stable). */
function freeBots(data: ProfileV1): Array<FreeBot> {
	const docked = new Set<string>(data.docked);
	const out = new Array<FreeBot>();
	for (const [uid] of pairs(data.bots)) {
		const guard = assertOwnedAndFree(data, uid);
		if (guard.ok) out.push({ uid, bot: guard.bot, docked: docked.has(uid) });
	}
	out.sort((a, b) => a.uid < b.uid);
	return out;
}

function offer(f: FreeBot, payout: number): BotOffer {
	return { uid: f.uid, model: f.bot.model, rarity: f.bot.rarity, size: f.bot.size, variant: f.bot.variant, payout, docked: f.docked };
}

/** What the board shows this player at ctx.t. Changes nothing. */
export function buildView(data: ProfileV1, ctx: ExchangeContext, ex: ExchangeConstants = EXCHANGE): ExchangeView {
	const caps = capsAt(data.exchange, ctx.t, ex);
	const slot = slotAt(ctx.t, ex);
	const bots = freeBots(data);
	const dailyLeft = math.max(0, ex.dailyFillCap - caps.fillsToday);
	const orders = boardFor(slot, ex).map((order): OrderView => {
		const candidates = new Array<BotOffer>();
		for (const f of bots) {
			if (wantRefusal(order.want, f.bot) === undefined) candidates.push(offer(f, orderPayout(f.bot, order.want, ex)));
		}
		candidates.sort((a, b) => (a.payout !== b.payout ? a.payout > b.payout : a.uid < b.uid));
		while (candidates.size() > VIEW_CANDIDATES) candidates.pop();
		return {
			index: order.index,
			tier: order.tier,
			wantId: order.want.id,
			rarity: order.want.rarity,
			family: order.want.family,
			minSize: order.want.minSize,
			premiumBp: order.want.premiumBp,
			fillsLeft: math.min(dailyLeft, math.max(0, ex.perOrderFillCap - (caps.fills[order.key] ?? 0))),
			registryCredit: creditsRegistry(order.want.rarity, ctx, ex),
			candidates,
		};
	});
	const salvageList = bots.map((f) => offer(f, salvagePayout(f.bot, caps.salvageScrapToday, ex)));
	const value = new Map<string, number>();
	for (const f of bots) value.set(f.uid, salvageValue(f.bot, ex));
	salvageList.sort((a, b) => {
		if (a.docked !== b.docked) return !a.docked;
		const va = value.get(a.uid)!;
		const vb = value.get(b.uid)!;
		return va !== vb ? va < vb : a.uid < b.uid;
	});
	return {
		enabled: ctx.enabled,
		unlocked: isUnlocked(data, ex),
		unlockInSeconds: unlockInSeconds(data, ex),
		slot,
		slotEndsAt: slotStart(slot + 1, ex),
		fillsToday: caps.fillsToday,
		dailyFillCap: ex.dailyFillCap,
		salvagePaidToday: caps.salvageScrapToday,
		salvageCap: ex.salvageDailyScrapCap,
		orders,
		salvage: salvageList,
	};
}
