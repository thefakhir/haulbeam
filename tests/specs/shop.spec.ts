// The cosmetic shop (slice 11a): pass lookups that never match id 0, granting a pass's cosmetics
// (nothing for a pass that does not exist yet), equipping them through the Registry's equip path,
// the dock slot, the shop screen's view and price parsing, the debug command, and that a pass
// never touches anything but the cosmetics: Scrap, the ledger, Beam Power, upgrades, bots, rolls
// and the Registry book stay exactly as they were. Also the purchase confirmation (a grant only
// once Roblox confirms, re-checked on a schedule, never taken back) and the price read retry
// (shared/shop/retry).
import { REGISTRY_PAGES } from "shared/content/generatedRegistry";
import { GamePass, PASSES, PassKey, SHOP_COSMETICS } from "shared/content/generatedShop";
import { UPGRADE_IDS } from "shared/content/generated";
import { Bot, CosmeticsState, ProfileV1, newProfile } from "shared/profile/schema";
import {
	RegistryBook,
	beamCosmeticColours,
	decodeOwned,
	earnedCosmetics,
	encodeOwned,
	equip,
	equippedIn,
	isCosmeticId,
	isWearableId,
	normalizeCosmetics,
	recordSeen,
	syncRewards,
	wearableOf,
} from "shared/registry/book";
import {
	grantPass,
	grantPasses,
	isPassLive,
	livePasses,
	ownsPassCosmetics,
	parsePassGrant,
	passById,
	passOf,
} from "shared/shop/passes";
import {
	PRICE_RETRY_WAITS,
	PURCHASE_RECHECK_WAITS,
	PurchaseConfirmDeps,
	confirmPurchase,
	readPriceWithRetry,
} from "shared/shop/retry";
import { PriceInfo, buyStateOf, priceFromInfo, robuxText, shopRows } from "shared/shop/view";
import { describe, expect } from "./harness";

function fresh(): CosmeticsState {
	return { owned: [], equipped: {} };
}

/** A deterministic text form of any value: tables with sorted keys, so two snapshots compare as strings. */
function snapshot(value: unknown): string {
	if (!typeIs(value, "table")) return `${typeOf(value)}:${tostring(value)}`;
	const keys = new Array<string>();
	const byKey = new Map<string, unknown>();
	for (const [k, v] of pairs(value as Record<string, unknown>)) {
		const key = `${typeOf(k)}:${tostring(k)}`;
		keys.push(key);
		byKey.set(key, v);
	}
	keys.sort((a, b) => a < b);
	return `{${keys.map((k) => `${k}=${snapshot(byKey.get(k))}`).join(",")}}`;
}

/** Everything in a profile except the cosmetics, as one string. */
function everythingButCosmetics(p: ProfileV1): string {
	const copy: Record<string, unknown> = {};
	for (const [k, v] of pairs(p as unknown as Record<string, unknown>)) if (k !== "cosmetics") copy[k] = v;
	return snapshot(copy);
}

/** A profile with something in every field a pass must never touch. */
function richProfile(): ProfileV1 {
	const p = newProfile();
	p.scrap = 123456;
	p.ledger.minted.tow_income = 200000;
	p.ledger.burned.upgrade = 76544;
	p.ledger.botsMinted = 2;
	p.beamPower = 4321;
	p.upgrades[UPGRADE_IDS[0]] = 3;
	p.capacitor.gains.push({ at: 1000, amount: 5 });
	p.zones.push("ice_belt");
	p.relays.push("ice_belt");
	const bot = (model: string, rarity: Bot["rarity"], size: number, variant: string): Bot => ({
		model,
		rarity,
		size,
		muts: [],
		variant,
		bound: false,
		state: "owned",
		origin: "tow",
	});
	p.bots.a = bot("scuttler_rustback", "R", 10000, "standard");
	p.bots.b = bot("walker_stomper", "C", 6000, "prototype");
	p.docked.push("a", "b");
	recordSeen(p.registry, { model: "scuttler_rustback", size: 10000, variant: "standard" });
	p.offlinePending = 77;
	p.lastSeen = 1700000000;
	return p;
}

const BEAM: PassKey = "beam_pack";
const DOCK: PassKey = "dock_pack";

/**
 * The content passes with one made live: the beam pack keeps id 0 (not created yet) and the dock
 * pack gets a real-looking id. The content may have 0 for both, or real ids for both once they are
 * pasted in, so the specs below use this list to always test both kinds.
 */
const LIVE_ID = 123;
const FIXTURE: ReadonlyArray<GamePass> = [
	{ ...passOf(BEAM), passId: 0 },
	{ ...passOf(DOCK), passId: LIVE_ID },
];

describe("shop content", (it) => {
	it("has the beam colour pack and the dock theme pack, each unlocking cosmetics of one slot", () => {
		expect(PASSES.size()).toBe(2);
		expect(passOf(BEAM).cosmetics.size() > 0).toBe(true);
		expect(passOf(DOCK).cosmetics.size() > 0).toBe(true);
		let ok = true;
		for (const id of passOf(BEAM).cosmetics) if (wearableOf(id).slot !== "beam") ok = false;
		for (const id of passOf(DOCK).cosmetics) if (wearableOf(id).slot !== "dock") ok = false;
		expect(ok).toBe(true);
	});
	it("every shop cosmetic is wearable, fits a remote string and is not a Registry reward", () => {
		let ok = true;
		for (const c of SHOP_COSMETICS) {
			if (!isWearableId(c.id) || c.id.size() > 32 || isCosmeticId(c.id)) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("pass ids are whole numbers, 0 or more; only ids above 0 are live", () => {
		let ok = true;
		for (const p of PASSES) {
			if (p.passId < 0 || p.passId % 1 !== 0) ok = false;
			if (isPassLive(p) !== p.passId > 0) ok = false;
		}
		expect(ok).toBe(true);
		for (const p of livePasses()) expect(p.passId > 0).toBe(true);
	});
});

describe("pass lookups", (it) => {
	it("id 0 never matches a pass, even while passes in content have id 0", () => {
		expect(passById(0) === undefined).toBe(true);
	});
	it("malformed and unknown ids match nothing", () => {
		const bad: Array<unknown> = [-1, 1.5, 0 / 0, math.huge, "123", undefined, {}, 9e15];
		let ok = true;
		for (const id of bad) if (passById(id) !== undefined) ok = false;
		expect(ok).toBe(true);
	});
	it("a live pass is found by its id", () => {
		for (const p of livePasses()) expect(passById(p.passId)?.key).toBe(p.key);
		expect(passById(LIVE_ID, FIXTURE)?.key).toBe(DOCK);
		expect(passById(0, FIXTURE) === undefined).toBe(true);
		expect(passById(LIVE_ID + 1, FIXTURE) === undefined).toBe(true);
	});
	it("only passes with a real id are live", () => {
		const live = livePasses(FIXTURE);
		expect(live.size()).toBe(1);
		expect(live[0].key).toBe(DOCK);
	});
});

describe("pass grants", (it) => {
	it("a pass that does not exist yet (id 0) grants nothing", () => {
		const s = fresh();
		let checked = 0;
		for (const p of FIXTURE) {
			if (isPassLive(p)) continue;
			expect(grantPass(s, p.key, "purchase", false, FIXTURE).size()).toBe(0);
			expect(grantPass(s, p.key, "join", false, FIXTURE).size()).toBe(0);
			checked++;
		}
		expect(checked).toBe(1);
		expect(s.owned.size()).toBe(0);
		expect(s.equipped.beam === undefined && s.equipped.dock === undefined).toBe(true);
		// The content passes still at id 0 grant nothing either (none, once real ids are pasted in).
		for (const p of PASSES) {
			if (isPassLive(p)) continue;
			expect(grantPass(s, p.key, "purchase").size()).toBe(0);
		}
		expect(grantPasses(s, PASSES.filter((p) => !isPassLive(p)).map((p) => p.key)).size()).toBe(0);
		expect(s.owned.size()).toBe(0);
	});
	it("a pass with a real id grants without the debug flag", () => {
		const s = fresh();
		const granted = grantPass(s, DOCK, "join", false, FIXTURE);
		expect(granted.size()).toBe(passOf(DOCK).cosmetics.size());
		expect(ownsPassCosmetics(s.owned, DOCK)).toBe(true);
		expect(s.equipped.dock).toBe(passOf(DOCK).cosmetics[0]);
		expect(grantPass(s, BEAM, "join", false, FIXTURE).size()).toBe(0);
		expect(ownsPassCosmetics(s.owned, BEAM)).toBe(false);
		expect(s.equipped.beam === undefined).toBe(true);
	});
	it("an owned pass grants every cosmetic it unlocks, once", () => {
		const s = fresh();
		const first = grantPass(s, BEAM, "join", true);
		expect(first.size()).toBe(passOf(BEAM).cosmetics.size());
		expect(ownsPassCosmetics(s.owned, BEAM)).toBe(true);
		expect(ownsPassCosmetics(s.owned, DOCK)).toBe(false);
		expect(grantPass(s, BEAM, "join", true).size()).toBe(0);
		expect(s.owned.size()).toBe(passOf(BEAM).cosmetics.size());
	});
	it("join mode wears only into an empty slot", () => {
		const s = fresh();
		s.owned.push("beam_walkers");
		s.equipped.beam = "beam_walkers";
		grantPass(s, BEAM, "join", true);
		expect(s.equipped.beam).toBe("beam_walkers");
		grantPass(s, DOCK, "join", true);
		expect(s.equipped.dock).toBe(passOf(DOCK).cosmetics[0]);
	});
	it("purchase mode wears the pack's first cosmetic at once", () => {
		const s = fresh();
		s.owned.push("beam_walkers");
		s.equipped.beam = "beam_walkers";
		grantPass(s, BEAM, "purchase", true);
		expect(s.equipped.beam).toBe(passOf(BEAM).cosmetics[0]);
	});
	it("a grant never takes away a Registry reward", () => {
		const s = fresh();
		s.owned.push("beam_walkers", "banner_registry");
		grantPass(s, BEAM, "purchase", true);
		grantPass(s, DOCK, "purchase", true);
		expect(s.owned.includes("beam_walkers") && s.owned.includes("banner_registry")).toBe(true);
	});
});

describe("ownership grants and equips", (it) => {
	it("a pass cosmetic cannot be worn before the pass is owned", () => {
		const s = fresh();
		const r = equip(s, "beam", "beam_nova");
		expect(r.ok === false && r.reason === "not_owned").toBe(true);
		const d = equip(s, "dock", "dock_nebula");
		expect(d.ok === false && d.reason === "not_owned").toBe(true);
	});
	it("after the grant it is worn through the Registry equip path, in its own slot only", () => {
		const s = fresh();
		grantPass(s, BEAM, "join", true);
		grantPass(s, DOCK, "join", true);
		expect(equip(s, "beam", "beam_plasma").ok).toBe(true);
		expect(equippedIn(s, "beam")?.id).toBe("beam_plasma");
		expect(equip(s, "dock", "dock_rust").ok).toBe(true);
		expect(equippedIn(s, "dock")?.id).toBe("dock_rust");
		const wrong = equip(s, "beam", "dock_rust");
		expect(wrong.ok === false && wrong.reason === "wrong_slot").toBe(true);
		const banner = equip(s, "banner", "beam_nova");
		expect(banner.ok === false && banner.reason === "wrong_slot").toBe(true);
		expect(equip(s, "dock", "").ok).toBe(true);
		expect(equippedIn(s, "dock") === undefined).toBe(true);
	});
	it("a worn shop beam colour drives the beam like a Registry one; a dock theme does not", () => {
		const nova = beamCosmeticColours("beam_nova");
		expect(nova?.mainHex).toBe(wearableOf("beam_nova").mainHex);
		expect(beamCosmeticColours("dock_nebula") === undefined).toBe(true);
	});
	it("the dock slot survives the save repair, and owned shop ids round-trip the attribute", () => {
		const n = normalizeCosmetics({ owned: ["dock_void", "beam_teal"], equipped: { dock: "dock_void", beam: 4 } });
		expect(n.equipped.dock).toBe("dock_void");
		expect(n.equipped.beam === undefined).toBe(true);
		const back = decodeOwned(encodeOwned(n));
		expect(back.size()).toBe(2);
		expect(back[0]).toBe("dock_void");
	});
});

describe("passes never touch Scrap, rolls, Beam Power or bots", (it) => {
	it("every grant and equip leaves the rest of the profile identical", () => {
		const p = richProfile();
		const before = everythingButCosmetics(p);
		for (const key of [BEAM, DOCK]) {
			grantPass(p.cosmetics, key, "join");
			grantPass(p.cosmetics, key, "purchase");
			grantPass(p.cosmetics, key, "join", true);
			grantPass(p.cosmetics, key, "purchase", true);
			grantPass(p.cosmetics, key, "join", false, FIXTURE);
			grantPass(p.cosmetics, key, "purchase", false, FIXTURE);
		}
		grantPasses(p.cosmetics, [BEAM, DOCK]);
		equip(p.cosmetics, "beam", "beam_teal");
		equip(p.cosmetics, "dock", "dock_void");
		equip(p.cosmetics, "dock", "");
		expect(everythingButCosmetics(p)).toBe(before);
		expect(p.scrap).toBe(123456);
		expect(p.beamPower).toBe(4321);
	});
	it("the Registry reward path never hands out a pass cosmetic", () => {
		const book: RegistryBook = {};
		for (const page of REGISTRY_PAGES) for (const m of page.models) recordSeen(book, { model: m, size: 10000, variant: "standard" });
		let ok = true;
		for (const id of earnedCosmetics(book)) if (!isCosmeticId(id)) ok = false;
		const s = fresh();
		for (const id of syncRewards(s, book)) if (!isCosmeticId(id)) ok = false;
		for (const id of s.owned) if (!isCosmeticId(id)) ok = false;
		expect(ok).toBe(true);
	});
});

describe("shop screen", (it) => {
	it("a pass that does not exist yet is never for sale, whatever price is known", () => {
		let checked = 0;
		for (const p of FIXTURE) {
			if (isPassLive(p)) continue;
			expect(buyStateOf(p.key, [], 99, FIXTURE)).toBe("unavailable");
			const prices = new Map<PassKey, PriceInfo>([[p.key, 99]]);
			const row = shopRows([], { beam: "", dock: "" }, prices, FIXTURE).find((r) => r.key === p.key);
			expect(row?.canPrompt).toBe(false);
			expect(row?.buyText).toBe("COMING SOON");
			checked++;
		}
		expect(checked).toBe(1);
		// The content passes still at id 0 (none, once real ids are pasted in).
		for (const p of PASSES) if (!isPassLive(p)) expect(buyStateOf(p.key, [], 99)).toBe("unavailable");
	});
	it("a pass with a real id is for sale, loading or owned", () => {
		const prices = new Map<PassKey, PriceInfo>([[BEAM, 99], [DOCK, 149]]);
		const rows = shopRows([], { beam: "", dock: "" }, prices, FIXTURE);
		const dock = rows.find((r) => r.key === DOCK)!;
		expect(dock.buy).toBe("buy");
		expect(dock.canPrompt).toBe(true);
		expect(dock.buyText).toBe("R$ 149");
		expect(rows.find((r) => r.key === BEAM)!.canPrompt).toBe(false);
		expect(buyStateOf(DOCK, [], undefined, FIXTURE)).toBe("loading");
		expect(buyStateOf(DOCK, [], "offsale", FIXTURE)).toBe("offsale");
		expect(buyStateOf(DOCK, passOf(DOCK).cosmetics, 149, FIXTURE)).toBe("owned");
	});
	it("swatches show owned and worn, with WEAR and TAKE OFF", () => {
		const s = fresh();
		grantPass(s, BEAM, "join", true);
		const rows = shopRows(s.owned, { beam: "beam_nova", dock: "" }, new Map());
		const beam = rows.find((r) => r.key === BEAM)!;
		const nova = beam.swatches.find((w) => w.id === "beam_nova")!;
		expect(nova.worn && nova.actionText === "TAKE OFF").toBe(true);
		const teal = beam.swatches.find((w) => w.id === "beam_teal")!;
		expect(teal.owned && !teal.worn && teal.actionText === "WEAR").toBe(true);
		const dock = rows.find((r) => r.key === DOCK)!;
		expect(dock.swatches[0].owned).toBe(false);
		expect(dock.swatches[0].actionText).toBe("");
	});
	it("prices read from the product info, and anything odd is off sale", () => {
		expect(priceFromInfo({ IsForSale: true, PriceInRobux: 149 })).toBe(149);
		expect(priceFromInfo({ IsForSale: false, PriceInRobux: 149 })).toBe("offsale");
		expect(priceFromInfo({ IsForSale: true })).toBe("offsale");
		expect(priceFromInfo({ IsForSale: true, PriceInRobux: 1.5 })).toBe("offsale");
		expect(priceFromInfo("x")).toBe("offsale");
		expect(robuxText(99)).toBe("R$ 99");
		expect(robuxText(1250)).toBe("R$ 1,250");
		expect(robuxText(1000000)).toBe("R$ 1,000,000");
	});
});

describe("debug pass grant", (it) => {
	it("reads /passgrant <pass key> and nothing else", () => {
		expect(parsePassGrant("/passgrant beam_pack")).toBe("beam_pack");
		expect(parsePassGrant("  /passgrant dock_pack ")).toBe("dock_pack");
		expect(parsePassGrant("/passgrant scrap") === undefined).toBe(true);
		expect(parsePassGrant("/passgrant") === undefined).toBe(true);
		expect(parsePassGrant("/grant 5") === undefined).toBe(true);
	});
});

/** A scripted purchase confirmation: Roblox's answers in order, and what happened. */
function scriptedConfirm(answers: ReadonlyArray<boolean | undefined>, opts?: { leaveAfterWaits?: number; joinConfirmsAfterWaits?: number }) {
	const log = { asks: 0, waits: new Array<number>(), grants: 0 };
	const deps: PurchaseConfirmDeps = {
		owns: () => {
			const a = answers[log.asks];
			log.asks++;
			return a;
		},
		wait: (seconds) => {
			log.waits.push(seconds);
		},
		present: () => opts?.leaveAfterWaits === undefined || log.waits.size() < opts.leaveAfterWaits,
		alreadyConfirmed: () => opts?.joinConfirmsAfterWaits !== undefined && log.waits.size() >= opts.joinConfirmsAfterWaits,
		grant: () => {
			log.grants++;
		},
	};
	return { deps, log };
}

describe("purchase confirmation", (it) => {
	it("grants at once when Roblox confirms on the first check", () => {
		const { deps, log } = scriptedConfirm([true]);
		expect(confirmPurchase(deps)).toBe("granted");
		expect(log.grants).toBe(1);
		expect(log.waits.size()).toBe(0);
	});
	it("re-checks on the schedule after false or no answer and grants once confirmed", () => {
		const { deps, log } = scriptedConfirm([false, undefined, true]);
		expect(confirmPurchase(deps)).toBe("granted");
		expect(log.grants).toBe(1);
		expect(log.asks).toBe(3);
		expect(log.waits.size()).toBe(2);
		expect(log.waits[0]).toBe(PURCHASE_RECHECK_WAITS[0]);
		expect(log.waits[1]).toBe(PURCHASE_RECHECK_WAITS[1]);
	});
	it("waits 5, 15, 30 and 60 seconds and grants nothing when Roblox never confirms", () => {
		const { deps, log } = scriptedConfirm([false, false, false, false, false, true]);
		expect(confirmPurchase(deps)).toBe("unconfirmed");
		expect(log.grants).toBe(0);
		expect(log.asks).toBe(5);
		expect(log.waits.join(",")).toBe("5,15,30,60");
	});
	it("a purchase event alone grants nothing", () => {
		const { deps, log } = scriptedConfirm([undefined, undefined, undefined, undefined, undefined]);
		expect(confirmPurchase(deps)).toBe("unconfirmed");
		expect(log.grants).toBe(0);
	});
	it("stops without a grant when the player leaves", () => {
		const { deps, log } = scriptedConfirm([false, true], { leaveAfterWaits: 1 });
		expect(confirmPurchase(deps)).toBe("left");
		expect(log.grants).toBe(0);
		expect(log.asks).toBe(1);
	});
	it("stops without a second grant when the join check confirmed the pass meanwhile", () => {
		const { deps, log } = scriptedConfirm([false, true], { joinConfirmsAfterWaits: 1 });
		expect(confirmPurchase(deps)).toBe("already");
		expect(log.grants).toBe(0);
	});
	it("has nothing that takes a pass away", () => {
		// The deps have no revoke: a false answer after a grant can only stop the asking.
		const { deps, log } = scriptedConfirm([true, false]);
		confirmPurchase(deps);
		expect(log.grants).toBe(1);
		expect(log.asks).toBe(1);
	});
});

describe("price read retry", (it) => {
	it("returns the first price read", () => {
		const waits = new Array<number>();
		const price = readPriceWithRetry({ read: () => 99, wait: (s) => waits.push(s), known: () => false });
		expect(price).toBe(99);
		expect(waits.size()).toBe(0);
	});
	it("tries again with back-off after failed reads", () => {
		const waits = new Array<number>();
		let reads = 0;
		const price = readPriceWithRetry({
			read: () => {
				reads++;
				return reads < 3 ? undefined : "offsale";
			},
			wait: (s) => waits.push(s),
			known: () => false,
		});
		expect(price).toBe("offsale");
		expect(waits.join(",")).toBe(`${PRICE_RETRY_WAITS[0]},${PRICE_RETRY_WAITS[1]}`);
	});
	it("gives up with no price (the button keeps showing ...) when every read fails", () => {
		let reads = 0;
		const price = readPriceWithRetry({
			read: () => {
				reads++;
				return undefined;
			},
			wait: () => undefined,
			known: () => false,
		});
		expect(price).toBe(undefined);
		expect(reads).toBe(PRICE_RETRY_WAITS.size() + 1);
		const row = shopRows([], { beam: "", dock: "" }, new Map(), FIXTURE).find((r) => r.key === DOCK)!;
		expect(row.buyText).toBe("...");
		expect(row.canPrompt).toBe(false);
	});
	it("stops when another read already got the price", () => {
		let reads = 0;
		const price = readPriceWithRetry({
			read: () => {
				reads++;
				return undefined;
			},
			wait: () => undefined,
			known: () => reads >= 1,
		});
		expect(price).toBe(undefined);
		expect(reads).toBe(1);
	});
});
