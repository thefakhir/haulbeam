// KZ-4 Exchange: the board, prices, the 15-minute unlock, buy-order fills, Salvage, the caps (also
// across a rejoin), assertOwnedAndFree on every consumer, and the ledger after every sale.
import { audit } from "@haulbeam/ledger";
import { modelOf } from "shared/collection/catalog";
import { DOCK } from "shared/content/generated";
import { BOT_MODELS, ModelId, PLACEHOLDER_ROLLS, RarityId } from "shared/content/generatedCollection";
import { EXCHANGE, ExchangeConstants, ExchangeWant } from "shared/content/generatedExchange";
import { START_ZONE } from "shared/content/generatedZones";
import { Order, boardFor, fillsWant, obtainableIn, orderKey, slotAt, slotStart, versionAt } from "shared/exchange/board";
import { capsAt, normalizeCaps, utcDay } from "shared/exchange/caps";
import { orderPayout, refScrap, salvagePayout, salvageValue } from "shared/exchange/price";
import {
	ExchangeContext,
	SOURCE_EXCHANGE_FILL,
	SOURCE_SALVAGE,
	addPlayTime,
	buildView,
	fillOrder,
	isUnlocked,
	salvage,
	unlockInSeconds,
} from "shared/exchange/service";
import { assertOwnedAndFree, consumeBot } from "shared/fleet/consume";
import { FleetCaps, placeholderBot, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { Bot, ProfileV1, botCount, newProfile } from "shared/profile/schema";
import { openProfile } from "shared/profile/session";
import { ProfileStoreFake } from "./fakes/profileStoreFake";
import { describe, expect } from "./harness";

const CAPS: FleetCaps = { padCount: DOCK.padCount, storageCap: DOCK.storageCap };
/** 2026-12-07 12:00:00 UTC, a slot start (1800 divides it). */
const NOON = 1796644800;
const OPEN: ExchangeContext = { t: NOON, enabled: true };

function model(id: ModelId) {
	return modelOf(id);
}

/** A bot of `id`, size `sizeBp`, Standard, no mutations. */
function botOf(id: ModelId, sizeBp = 10000, over: Partial<Bot> = {}): Bot {
	const m = model(id);
	return { model: id, rarity: m.rarity, size: sizeBp, muts: [], variant: "standard", bound: false, state: "owned", origin: "tow", ...over };
}

/** A profile past the unlock with these bots minted through the ledger. */
function profileWith(bots: ReadonlyArray<Bot>, ids = new CountingIds("b")): { data: ProfileV1; uids: Array<string> } {
	const data = newProfile();
	data.playSeconds = EXCHANGE.unlockPlaySeconds;
	const uids = new Array<string>();
	for (const bot of bots) {
		const r = rebootBot(data, bot, ids, CAPS, 0);
		if (!r.ok) error("storage full");
		uids.push(r.uid);
	}
	return { data, uids };
}

function ledgerOk(data: ProfileV1): boolean {
	return audit(data, botCount(data)).ok;
}

/** A model that fills `want` (first in content order). */
function modelFor(want: ExchangeWant): ModelId {
	for (const m of BOT_MODELS) {
		if (m.rarity === want.rarity && (want.family === undefined || m.family === want.family)) return m.id;
	}
	error(`no model for ${want.id}`);
}

const LARGE = 13000;

/** A bot that fills the order (large enough for any minSize up to Large; Huge wants get Colossal). */
function fillerFor(order: Order): Bot {
	const size = order.want.minSize === "huge" ? 22000 : LARGE;
	return botOf(modelFor(order.want), size);
}

/** The board at unix time t. */
function boardAt(t: number): Array<Order> {
	return boardFor(slotAt(t));
}

describe("the order board", (it) => {
	it("is the same for the same slot and has ordersPerSlot orders", () => {
		const a = boardFor(1000);
		const b = boardFor(1000);
		expect(a.size()).toBe(EXCHANGE.ordersPerSlot);
		for (let i = 0; i < a.size(); i++) expect(a[i].want.id).toBe(b[i].want.id);
		expect(a[2].key).toBe(orderKey(1000, 2));
	});
	it("changes from slot to slot (not one fixed board over 48 slots)", () => {
		const seen = new Set<string>();
		for (let s = 0; s < 48; s++) seen.add(boardFor(900000 + s).map((o) => o.want.id).join(","));
		expect(seen.size() > 10).toBe(true);
	});
	it("never shows the same want twice on one board (1,000 slots)", () => {
		let dup = 0;
		for (let s = 0; s < 1000; s++) {
			const ids = new Set<string>();
			for (const o of boardFor(980000 + s)) {
				if (ids.has(o.want.id)) dup += 1;
				ids.add(o.want.id);
			}
		}
		expect(dup).toBe(0);
	});
	it("has at least 2 orders fillable from the Dock Ring in each of 1,000 slots", () => {
		let worst = EXCHANGE.ordersPerSlot;
		for (let s = 0; s < 1000; s++) {
			let fillable = 0;
			for (const o of boardFor(980000 + s * 7)) if (obtainableIn(o.want, START_ZONE)) fillable += 1;
			worst = math.min(worst, fillable);
		}
		expect(worst >= 2).toBe(true);
	});
	it("draws every order with its own table's odds (draws within 2% of the weights over 5,000 slots)", () => {
		const counts = new Map<string, number>();
		const n = 5000;
		for (let s = 0; s < n; s++) {
			for (const o of boardFor(970000 + s)) counts.set(o.want.id, (counts.get(o.want.id) ?? 0) + 1);
		}
		let worst = 0;
		for (const orderTable of versionAt(EXCHANGE.versions, 0).orderTables) {
			for (const w of orderTable.wants) {
				const share = ((counts.get(w.id) ?? 0) / n) * 10000;
				worst = math.max(worst, math.abs(share - w.weight));
			}
		}
		expect(worst < 200).toBe(true);
	});
	it("uses the version in force at the slot start (effective dating)", () => {
		const altered: ExchangeConstants = {
			...EXCHANGE,
			versions: [
				EXCHANGE.versions[0],
				{
					effectiveFrom: slotStart(500),
					orderTables: EXCHANGE.versions[0].orderTables.map((t) => ({
						tier: t.tier,
						wants: [{ ...t.wants[0], id: `${t.wants[0].id}_v2`, weight: 10000 }],
					})),
				},
			],
		};
		expect(boardFor(499, altered)[0].want.id === EXCHANGE.versions[0].orderTables[0].wants[0].id + "_v2").toBe(false);
		expect(boardFor(500, altered)[0].want.id).toBe(`${EXCHANGE.versions[0].orderTables[0].wants[0].id}_v2`);
		expect(boardFor(10000, altered)[3].want.id).toBe(`${EXCHANGE.versions[0].orderTables[3].wants[0].id}_v2`);
	});
	it("keeps every premium inside 1.2x..1.6x", () => {
		for (const v of EXCHANGE.versions) {
			for (const t of v.orderTables) {
				for (const w of t.wants) expect(w.premiumBp >= 12000 && w.premiumBp <= 16000).toBe(true);
			}
		}
	});
});

describe("wants", (it) => {
	const want: ExchangeWant = { id: "t", rarity: "C", family: "walkers", minSize: "large", premiumBp: 13000, weight: 10000 };
	it("take a bot of the rarity, family and minimum size", () => {
		expect(fillsWant(want, botOf("walker_stomper", 13000))).toBe(true);
		expect(fillsWant(want, botOf("walker_stomper", 22000))).toBe(true);
	});
	it("refuse another family, rarity, a smaller size, or a restocked bot", () => {
		expect(fillsWant(want, botOf("scuttler_rustback", 13000))).toBe(false);
		expect(fillsWant(want, botOf("walker_hopper", 13000))).toBe(false);
		expect(fillsWant(want, botOf("walker_stomper", 10000))).toBe(false);
		expect(fillsWant(want, botOf("walker_stomper", 13000, { origin: "exchange" }))).toBe(false);
	});
});

describe("prices", (it) => {
	it("ref is baseRef x size x variant, floored after each step", () => {
		expect(refScrap(botOf("scuttler_rustback"))).toBe(EXCHANGE.baseRef.C);
		expect(refScrap(botOf("scuttler_rustback", 6000))).toBe(math.floor((EXCHANGE.baseRef.C * 6000) / 10000));
		const proto = botOf("walker_strider", 22000, { variant: "prototype" });
		expect(refScrap(proto)).toBe(math.floor((math.floor((EXCHANGE.baseRef.L * 22000) / 10000) * 20000) / 10000));
	});
	it("an order pays ref x premium; Salvage pays ref x 0.4 up to the daily cap", () => {
		const bot = botOf("walker_stomper", 13000);
		const w: ExchangeWant = { id: "t", rarity: "C", family: undefined, minSize: undefined, premiumBp: 13000, weight: 10000 };
		expect(orderPayout(bot, w)).toBe(math.floor((refScrap(bot) * 13000) / 10000));
		expect(salvageValue(bot)).toBe(math.floor((refScrap(bot) * EXCHANGE.salvageBp) / 10000));
		expect(salvagePayout(bot, EXCHANGE.salvageDailyScrapCap - 3)).toBe(math.min(3, salvageValue(bot)));
		expect(salvagePayout(bot, EXCHANGE.salvageDailyScrapCap)).toBe(0);
	});
	it("an unknown rarity prices at 0", () => {
		expect(refScrap(botOf("walker_stomper", 10000, { rarity: "X" as RarityId }))).toBe(0);
	});
});

describe("the 15-minute unlock", (it) => {
	it("is locked before 900 s of play and open from then, with the time left counted down", () => {
		const data = newProfile();
		expect(isUnlocked(data)).toBe(false);
		expect(unlockInSeconds(data)).toBe(EXCHANGE.unlockPlaySeconds);
		for (let i = 0; i < 14; i++) addPlayTime(data, 60);
		expect(isUnlocked(data)).toBe(false);
		expect(unlockInSeconds(data)).toBe(60);
		addPlayTime(data, 59.5);
		expect(isUnlocked(data)).toBe(false);
		addPlayTime(data, 0.5);
		expect(isUnlocked(data)).toBe(true);
		expect(unlockInSeconds(data)).toBe(0);
	});
	it("cuts a long step to a minute and ignores bad steps", () => {
		const data = newProfile();
		addPlayTime(data, 3600);
		addPlayTime(data, -100);
		addPlayTime(data, 0 / 0);
		expect(data.playSeconds).toBe(60);
	});
	it("refuses fills and Salvage while locked, changing nothing", () => {
		const { data, uids } = profileWith([botOf("scuttler_rustback")]);
		data.playSeconds = EXCHANGE.unlockPlaySeconds - 1;
		const order = boardAt(NOON)[0];
		const a = fillOrder(data, slotAt(NOON), order.index, uids[0], OPEN);
		const b = salvage(data, uids[0], OPEN);
		expect(!a.ok && a.reason === "locked").toBe(true);
		expect(!b.ok && b.reason === "locked").toBe(true);
		expect(botCount(data)).toBe(1);
		expect(data.scrap).toBe(0);
	});
	it("treats a save without playSeconds as 0 played", () => {
		const data = newProfile();
		(data as unknown as { playSeconds: unknown }).playSeconds = undefined;
		expect(isUnlocked(data)).toBe(false);
		addPlayTime(data, 10);
		expect(data.playSeconds).toBe(10);
	});
});

describe("filling a buy order", (it) => {
	it("burns the bot as exchange_fill, mints the payout as exchange_fill, and the ledger holds", () => {
		const order = boardAt(NOON)[0];
		const bot = fillerFor(order);
		const { data, uids } = profileWith([bot]);
		const out = fillOrder(data, slotAt(NOON), order.index, uids[0], OPEN);
		expect(out.ok).toBe(true);
		const paid = orderPayout(bot, order.want);
		expect(data.scrap).toBe(paid);
		expect(data.ledger.minted[SOURCE_EXCHANGE_FILL]).toBe(paid);
		expect(data.ledger.botsBurned).toBe(1);
		expect(data.ledger.botsBurnedBy![SOURCE_EXCHANGE_FILL]).toBe(1);
		expect(data.bots[uids[0]] === undefined).toBe(true);
		expect(data.docked.includes(uids[0])).toBe(false);
		expect(ledgerOk(data)).toBe(true);
		expect(data.exchange.fills[order.key]).toBe(1);
		expect(data.exchange.fillsToday).toBe(1);
	});
	it("refuses a bot that does not fill the order, changing nothing", () => {
		const order = boardAt(NOON)[0];
		// A Legendary never fills a Dock Ring Common/Uncommon order.
		const { data, uids } = profileWith([botOf("walker_strider")]);
		const out = fillOrder(data, slotAt(NOON), order.index, uids[0], OPEN);
		expect(!out.ok && out.reason === "not_wanted").toBe(true);
		expect(botCount(data)).toBe(1);
		expect(ledgerOk(data)).toBe(true);
	});
	it("refuses an order index that is not on the board", () => {
		const { data, uids } = profileWith([botOf("scuttler_rustback")]);
		const out = fillOrder(data, slotAt(NOON), EXCHANGE.ordersPerSlot, uids[0], OPEN);
		expect(!out.ok && out.reason === "no_order").toBe(true);
	});
	it("refuses a sale against the board of another slot (a sale at the slot change), changing nothing", () => {
		// Find adjacent slots where one bot fills the same order index on both boards, so only the
		// slot check stops the sale going into an order the player never saw.
		let found: { slot: number; index: number; bot: Bot } | undefined;
		for (let s = slotAt(NOON); s < slotAt(NOON) + 2000 && found === undefined; s++) {
			const before = boardFor(s);
			const after = boardFor(s + 1);
			for (let i = 0; i < before.size() && found === undefined; i++) {
				const bot = fillerFor(before[i]);
				if (fillsWant(after[i].want, bot)) found = { slot: s, index: i, bot };
			}
		}
		const f = found!;
		const t = slotStart(f.slot + 1);
		const { data, uids } = profileWith([f.bot]);
		const scrapBefore = data.scrap;
		const stale = fillOrder(data, f.slot, f.index, uids[0], { t, enabled: true });
		expect(!stale.ok && stale.reason === "no_order").toBe(true);
		expect(botCount(data)).toBe(1);
		expect(data.scrap).toBe(scrapBefore);
		expect(capsAt(data.exchange, t).fillsToday).toBe(0);
		expect(ledgerOk(data)).toBe(true);
		// A board from the future is refused too.
		const ahead = fillOrder(data, f.slot + 2, f.index, uids[0], { t, enabled: true });
		expect(!ahead.ok && ahead.reason === "no_order").toBe(true);
		// The same bot does fill the new board's order, so the refusal is the slot check alone.
		expect(fillOrder(data, f.slot + 1, f.index, uids[0], { t, enabled: true }).ok).toBe(true);
	});
	it("refuses a restocked bot (no buy-and-resell loop)", () => {
		const order = boardAt(NOON)[0];
		const { data, uids } = profileWith([{ ...fillerFor(order), origin: "exchange" }]);
		const out = fillOrder(data, slotAt(NOON), order.index, uids[0], OPEN);
		expect(!out.ok && out.reason === "restocked").toBe(true);
	});
	it("allows 2 fills per order, then refuses the third", () => {
		const order = boardAt(NOON)[0];
		const { data, uids } = profileWith([fillerFor(order), fillerFor(order), fillerFor(order)]);
		expect(fillOrder(data, slotAt(NOON), order.index, uids[0], OPEN).ok).toBe(true);
		expect(fillOrder(data, slotAt(NOON), order.index, uids[1], OPEN).ok).toBe(true);
		const third = fillOrder(data, slotAt(NOON), order.index, uids[2], OPEN);
		expect(!third.ok && third.reason === "order_cap").toBe(true);
		expect(botCount(data)).toBe(1);
	});
	it("allows 10 fills a UTC day over all orders, then refuses the 11th, and a new day resets it", () => {
		const bots = new Array<Bot>();
		// Six slots x up to 2 fills of order 0 = 12 attempts in one UTC day.
		for (let s = 0; s < 6; s++) {
			const order = boardAt(NOON + s * EXCHANGE.slotSeconds)[0];
			bots.push(fillerFor(order), fillerFor(order));
		}
		const { data, uids } = profileWith(bots);
		let ok = 0;
		let lastReason = "";
		for (let s = 0; s < 6; s++) {
			const ctx = { t: NOON + s * EXCHANGE.slotSeconds, enabled: true };
			for (let k = 0; k < 2; k++) {
				const out = fillOrder(data, slotAt(ctx.t), 0, uids[s * 2 + k], ctx);
				if (out.ok) ok += 1;
				else lastReason = out.reason;
			}
		}
		expect(ok).toBe(EXCHANGE.dailyFillCap);
		expect(lastReason).toBe("daily_cap");
		// Next UTC day: counters reset.
		const tomorrow = NOON + 86400;
		const order = boardAt(tomorrow)[0];
		const extra = rebootBot(data, fillerFor(order), new CountingIds("x"), CAPS, 0);
		if (!extra.ok) error("storage full");
		expect(fillOrder(data, slotAt(tomorrow), 0, extra.uid, { t: tomorrow, enabled: true }).ok).toBe(true);
		expect(data.exchange.fillsToday).toBe(1);
		expect(data.exchange.day).toBe(utcDay(tomorrow));
		expect(ledgerOk(data)).toBe(true);
	});
	it("gives Registry credit for Rare-or-better requests only, and only while a Registry is wired", () => {
		// Find a slot whose order 1 is the Rare request.
		let found: Order | undefined;
		for (let s = 0; s < 5000 && found === undefined; s++) {
			const o = boardFor(980000 + s)[1];
			if (o.want.rarity === "R") found = o;
		}
		const order = found!;
		const t = slotStart(order.slot);
		const { data, uids } = profileWith([fillerFor(order), fillerFor(boardFor(order.slot)[0])]);
		const wired: ExchangeContext = { t, enabled: true, registry: true };
		const viewWired = buildView(data, wired);
		expect(viewWired.orders[1].registryCredit).toBe(true);
		expect(viewWired.orders[0].registryCredit).toBe(false);
		// With no Registry wired (the default), the board promises nothing and the receipt says so.
		const viewBare = buildView(data, { t, enabled: true });
		for (const o of viewBare.orders) expect(o.registryCredit).toBe(false);
		const { data: data2, uids: uids2 } = profileWith([fillerFor(order)]);
		const bare = fillOrder(data2, slotAt(t), 1, uids2[0], { t, enabled: true });
		expect(bare.ok && !bare.receipt.registryCredit).toBe(true);
		const rare = fillOrder(data, slotAt(t), 1, uids[0], wired);
		const common = fillOrder(data, slotAt(t), 0, uids[1], wired);
		expect(rare.ok && rare.receipt.registryCredit).toBe(true);
		expect(common.ok && !common.receipt.registryCredit).toBe(true);
	});
	it("refuses everything while exchange.enabled is off", () => {
		const order = boardAt(NOON)[0];
		const { data, uids } = profileWith([fillerFor(order)]);
		const off = { t: NOON, enabled: false };
		const a = fillOrder(data, slotAt(NOON), 0, uids[0], off);
		const b = salvage(data, uids[0], off);
		expect(!a.ok && a.reason === "disabled").toBe(true);
		expect(!b.ok && b.reason === "disabled").toBe(true);
		expect(botCount(data)).toBe(1);
	});
	it("refuses a payout that would take Scrap to 2^53, changing nothing", () => {
		const order = boardAt(NOON)[0];
		const { data, uids } = profileWith([fillerFor(order)]);
		data.scrap = 9007199254740991;
		data.ledger.drift = 9007199254740991;
		const out = fillOrder(data, slotAt(NOON), 0, uids[0], OPEN);
		expect(!out.ok && out.reason === "mint_refused").toBe(true);
		expect(botCount(data)).toBe(1);
	});
});

describe("Salvage", (it) => {
	it("pays 0.4x ref as salvage, burns the bot as salvage, and the ledger holds", () => {
		const bot = botOf("walker_hopper", 13000);
		const { data, uids } = profileWith([bot]);
		const out = salvage(data, uids[0], OPEN);
		expect(out.ok).toBe(true);
		expect(data.scrap).toBe(salvageValue(bot));
		expect(data.ledger.minted[SOURCE_SALVAGE]).toBe(salvageValue(bot));
		expect(data.ledger.botsBurnedBy![SOURCE_SALVAGE]).toBe(1);
		expect(data.exchange.salvageScrapToday).toBe(salvageValue(bot));
		expect(ledgerOk(data)).toBe(true);
	});
	it("past the daily cap still removes the bot, for 0 Scrap, with no mint", () => {
		const bots = new Array<Bot>();
		for (let i = 0; i < 40; i++) bots.push(botOf("walker_trekker", 22000));
		const { data, uids } = profileWith(bots);
		let paid = 0;
		for (const uid of uids) {
			const out = salvage(data, uid, OPEN);
			expect(out.ok).toBe(true);
			if (out.ok) paid += out.receipt.scrap;
		}
		expect(paid).toBe(EXCHANGE.salvageDailyScrapCap);
		expect(data.scrap).toBe(EXCHANGE.salvageDailyScrapCap);
		expect(botCount(data)).toBe(0);
		expect(data.ledger.botsBurned).toBe(40);
		expect(ledgerOk(data)).toBe(true);
	});
	it("takes docked bots off their pad", () => {
		const { data, uids } = profileWith([botOf("scuttler_rustback")]);
		expect(data.docked.includes(uids[0])).toBe(true);
		expect(salvage(data, uids[0], OPEN).ok).toBe(true);
		expect(data.docked.size()).toBe(0);
	});
});

describe("selling a docked bot", (it) => {
	it("puts the first stored bot on the freed pad and moves no other bot", () => {
		const bots = new Array<Bot>();
		for (let i = 0; i < DOCK.padCount + 2; i++) bots.push(botOf("scuttler_rustback"));
		const { data, uids } = profileWith(bots);
		const before = [...data.docked];
		expect(before.size()).toBe(DOCK.padCount);
		const sold = before[2];
		expect(salvage(data, sold, OPEN).ok).toBe(true);
		expect(data.docked.size()).toBe(DOCK.padCount);
		for (let i = 0; i < before.size(); i++) if (i !== 2) expect(data.docked[i]).toBe(before[i]);
		const stored = uids.filter((u) => !before.includes(u)).sort((a, b) => a < b);
		expect(data.docked[2]).toBe(stored[0]);
		expect(ledgerOk(data)).toBe(true);
	});
	it("with nothing stored, moves only the last pad's bot into the gap", () => {
		const { data } = profileWith([botOf("scuttler_rustback"), botOf("scuttler_rustback"), botOf("scuttler_rustback")]);
		const [a, b, c] = [data.docked[0], data.docked[1], data.docked[2]];
		expect(salvage(data, a, OPEN).ok).toBe(true);
		expect(data.docked.size()).toBe(2);
		expect(data.docked[0]).toBe(c);
		expect(data.docked[1]).toBe(b);
	});
	it("selling the last pad's bot just empties that pad", () => {
		const { data } = profileWith([botOf("scuttler_rustback"), botOf("scuttler_rustback")]);
		const first = data.docked[0];
		expect(salvage(data, data.docked[1], OPEN).ok).toBe(true);
		expect(data.docked.size()).toBe(1);
		expect(data.docked[0]).toBe(first);
	});
});

describe("assertOwnedAndFree on every consumer", (it) => {
	const cases: ReadonlyArray<[string, Partial<Bot>, string]> = [
		["a listed bot", { state: "listed" }, "listed"],
		["a soulbound (Echo) bot", { bound: true }, "bound"],
	];
	for (const [name, over, reason] of cases) {
		it(`fill refuses ${name}`, () => {
			const order = boardAt(NOON)[0];
			const { data, uids } = profileWith([{ ...fillerFor(order), ...over }]);
			const out = fillOrder(data, slotAt(NOON), 0, uids[0], OPEN);
			expect(!out.ok && out.reason === reason).toBe(true);
			expect(botCount(data)).toBe(1);
		});
		it(`Salvage refuses ${name}`, () => {
			const { data, uids } = profileWith([{ ...botOf("scuttler_rustback"), ...over }]);
			const out = salvage(data, uids[0], OPEN);
			expect(!out.ok && out.reason === reason).toBe(true);
			expect(botCount(data)).toBe(1);
		});
	}
	it("fill and Salvage refuse a bot the player does not own (or already sold)", () => {
		const order = boardAt(NOON)[0];
		const { data, uids } = profileWith([fillerFor(order)]);
		expect(salvage(data, uids[0], OPEN).ok).toBe(true);
		const again = salvage(data, uids[0], OPEN);
		const fill = fillOrder(data, slotAt(NOON), 0, uids[0], OPEN);
		expect(!again.ok && again.reason === "missing").toBe(true);
		expect(!fill.ok && fill.reason === "missing").toBe(true);
		expect(data.ledger.botsBurned).toBe(1);
	});
	it("consumeBot itself refuses what the guard refuses", () => {
		const { data, uids } = profileWith([{ ...botOf("scuttler_rustback"), bound: true }]);
		expect(assertOwnedAndFree(data, uids[0]).ok).toBe(false);
		expect(consumeBot(data, uids[0], "test") === undefined).toBe(true);
		expect(data.ledger.botsBurned).toBe(0);
	});
});

describe("caps persist across a rejoin", (it) => {
	it("a reloaded save keeps per-order and daily fills and Salvage Scrap, and still refuses", () => {
		const store = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
		const deps = { ids: new CountingIds("n"), nowUnix: () => NOON };
		const order = boardAt(NOON)[0];
		const p1 = store.StartSessionAsync("P_7")!;
		const o1 = openProfile(p1, 7, deps);
		if (!o1.ok) error("did not open");
		p1.Data.playSeconds = EXCHANGE.unlockPlaySeconds;
		const ids = new CountingIds("r");
		const uids = new Array<string>();
		for (let i = 0; i < 3; i++) {
			const r = rebootBot(p1.Data, fillerFor(order), ids, CAPS, 0);
			if (r.ok) uids.push(r.uid);
		}
		const extra = rebootBot(p1.Data, botOf("walker_trekker", 22000), ids, CAPS, 0);
		expect(fillOrder(p1.Data, slotAt(NOON), 0, uids[0], OPEN).ok).toBe(true);
		expect(fillOrder(p1.Data, slotAt(NOON), 0, uids[1], OPEN).ok).toBe(true);
		if (extra.ok) expect(salvage(p1.Data, extra.uid, OPEN).ok).toBe(true);
		const salvaged = p1.Data.exchange.salvageScrapToday;
		p1.EndSession();

		const p2 = store.StartSessionAsync("P_7")!;
		const o2 = openProfile(p2, 7, deps);
		if (!o2.ok) error("did not reopen");
		expect(o2.session.frozen()).toBe(false);
		expect(p2.Data.exchange.fills[order.key]).toBe(2);
		expect(p2.Data.exchange.fillsToday).toBe(2);
		expect(p2.Data.exchange.salvageScrapToday).toBe(salvaged);
		expect(p2.Data.playSeconds).toBe(EXCHANGE.unlockPlaySeconds);
		const third = fillOrder(p2.Data, slotAt(NOON), 0, uids[2], OPEN);
		expect(!third.ok && third.reason === "order_cap").toBe(true);
	});
	it("a save from before slice 10 gets empty caps and 0 play time from Reconcile", () => {
		const store = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
		const old = newProfile() as unknown as { [k: string]: unknown };
		old.exchange = undefined;
		old.playSeconds = undefined;
		store.seed("P_8", old);
		const p = store.StartSessionAsync("P_8")!;
		const opened = openProfile(p, 8, { ids: new CountingIds("n"), nowUnix: () => NOON });
		expect(opened.ok).toBe(true);
		expect(p.Data.playSeconds).toBe(0);
		expect(p.Data.exchange.fillsToday).toBe(0);
		expect(p.Data.exchange.day).toBe("");
	});
});

describe("caps maths", (it) => {
	it("utcDay matches known dates", () => {
		expect(utcDay(0)).toBe("19700101");
		expect(utcDay(951782400)).toBe("20000229");
		expect(utcDay(1796644800)).toBe("20261207");
		expect(utcDay(1798761599)).toBe("20261231");
		expect(utcDay(1798761600)).toBe("20270101");
	});
	it("drops fill counts of past slots and keeps the current slot's", () => {
		const slot = slotAt(NOON);
		const caps = capsAt(
			{ day: utcDay(NOON), fills: { [orderKey(slot - 1, 0)]: 2, [orderKey(slot, 1)]: 1 }, fillsToday: 3, salvageScrapToday: 0, restockToday: 0 },
			NOON,
		);
		expect(caps.fills[orderKey(slot - 1, 0)] === undefined).toBe(true);
		expect(caps.fills[orderKey(slot, 1)]).toBe(1);
		expect(caps.fillsToday).toBe(3);
	});
	it("keeps the day counters when the clock is behind the saved day, and resets on a later day", () => {
		const justAfterMidnight = NOON + 12 * 3600 + 60; // 2026-12-08 00:01 UTC
		const justBefore = NOON + 12 * 3600 - 60; // 2026-12-07 23:59 UTC, a server whose clock is behind
		const saved = { day: utcDay(justAfterMidnight), fills: {}, fillsToday: EXCHANGE.dailyFillCap, salvageScrapToday: 5000, restockToday: 1 };
		const behind = capsAt(saved, justBefore);
		expect(behind.day).toBe(utcDay(justAfterMidnight));
		expect(behind.fillsToday).toBe(EXCHANGE.dailyFillCap);
		expect(behind.salvageScrapToday).toBe(5000);
		expect(behind.restockToday).toBe(1);
		// That server's own midnight is the saved day: still no reset.
		expect(capsAt(behind, justBefore + 120).fillsToday).toBe(EXCHANGE.dailyFillCap);
		// The day after the saved day resets.
		const nextDay = capsAt(behind, justAfterMidnight + 86400);
		expect(nextDay.fillsToday).toBe(0);
		expect(nextDay.salvageScrapToday).toBe(0);
		expect(nextDay.day).toBe(utcDay(justAfterMidnight + 86400));
	});
	it("a fill on a server whose clock is behind still meets the daily cap", () => {
		const justAfterMidnight = NOON + 12 * 3600 + 60;
		const justBefore = NOON + 12 * 3600 - 60;
		const order = boardAt(justBefore)[0];
		const { data, uids } = profileWith([fillerFor(order)]);
		data.exchange = { day: utcDay(justAfterMidnight), fills: {}, fillsToday: EXCHANGE.dailyFillCap, salvageScrapToday: 0, restockToday: 0 };
		const out = fillOrder(data, slotAt(justBefore), 0, uids[0], { t: justBefore, enabled: true });
		expect(!out.ok && out.reason === "daily_cap").toBe(true);
		expect(botCount(data)).toBe(1);
	});
	it("normalizes junk to empty caps", () => {
		expect(normalizeCaps({ day: "zzzzzzzz" }).day).toBe("");
		expect(normalizeCaps({ day: "2026120" }).day).toBe("");
		expect(normalizeCaps({ day: "20261207" }).day).toBe("20261207");
		const caps = normalizeCaps({ day: 5, fills: { bad: 1, "12:1": -3, "13:0": 2 }, fillsToday: "x", salvageScrapToday: 1.5 });
		expect(caps.day).toBe("");
		expect(caps.fills["bad"] === undefined).toBe(true);
		expect(caps.fills["12:1"] === undefined).toBe(true);
		expect(caps.fills["13:0"]).toBe(2);
		expect(caps.fillsToday).toBe(0);
		expect(caps.salvageScrapToday).toBe(0);
	});
});

describe("the board view", (it) => {
	it("lists each order's candidates best payout first, and every free bot for Salvage, stored first", () => {
		const order = boardAt(NOON)[0];
		const small = { ...fillerFor(order), size: order.want.minSize === undefined ? 10000 : LARGE };
		const big = { ...fillerFor(order), size: 22000 };
		const { data, uids } = profileWith([small, big, { ...botOf("scuttler_rustback"), bound: true }]);
		// Move the first bot to storage so the list shows a stored bot first.
		data.docked = [uids[1]];
		const view = buildView(data, OPEN);
		expect(view.unlocked).toBe(true);
		expect(view.orders.size()).toBe(EXCHANGE.ordersPerSlot);
		const first = view.orders[0];
		expect(first.candidates.size()).toBe(2);
		expect(first.candidates[0].uid).toBe(uids[1]);
		expect(first.fillsLeft).toBe(EXCHANGE.perOrderFillCap);
		expect(view.salvage.size()).toBe(2);
		expect(view.salvage[0].docked).toBe(false);
		expect(view.slotEndsAt).toBe(slotStart(slotAt(NOON) + 1));
	});
	it("shows the fills left after the daily cap is used", () => {
		const { data } = profileWith([]);
		data.exchange = { day: utcDay(NOON), fills: {}, fillsToday: EXCHANGE.dailyFillCap, salvageScrapToday: 0, restockToday: 0 };
		const view = buildView(data, OPEN);
		for (const o of view.orders) expect(o.fillsLeft).toBe(0);
	});
});

describe("the placeholder bot", (it) => {
	it("is a Dock Ring Common that fills some Dock Ring Common order", () => {
		const bot = placeholderBot(PLACEHOLDER_ROLLS);
		let fits = false;
		for (const t of EXCHANGE.versions[0].orderTables) for (const w of t.wants) if (fillsWant(w, bot)) fits = true;
		expect(fits).toBe(true);
	});
});
