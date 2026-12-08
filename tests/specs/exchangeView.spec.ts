// The KZ-4 board text, odds and payload reader, and the KZ-4 and stall primitive fallbacks.
import { MAX_BOT_PARTS, TICKER_PART, buildExchangeStallSpec, buildKz4Spec, partsInSlot, specHeight } from "@haulbeam/primitive-bot-grammar";
import { DOCK } from "shared/content/generated";
import { EXCHANGE } from "shared/content/generatedExchange";
import {
	distanceToStall,
	EXCHANGE_PROMPT_RANGE,
	EXCHANGE_STALL_POSITION,
	promptAnchorPosition,
} from "shared/exchange/contract";
import { versionAt } from "shared/exchange/board";
import { buildView } from "shared/exchange/service";
import { botLabel, clockText, orderOdds, parseView, percentText, premiumText, reasonText, wantTitle } from "shared/exchange/view";
import { rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { newProfile } from "shared/profile/schema";
import { plotOrigin } from "shared/fleet/layout";
import { CENTRAL_BAY, plotBay } from "shared/tow/bay";
import { BayVolume } from "shared/towserver/rules";
import { CAPACITOR_RIG_POSITION, DOCK_BAY_CENTRE } from "shared/towserver/rules";
import { describe, expect } from "./harness";

const NOON = 1796644800;

describe("board text", (it) => {
	it("titles wants by rarity, family and minimum size", () => {
		expect(wantTitle({ rarity: "C", family: "walkers" })).toBe("Common Walker");
		expect(wantTitle({ rarity: "U", minSize: "huge" })).toBe("Uncommon bot, Huge or bigger");
		expect(wantTitle({ rarity: "R", family: "orbiters", minSize: "large" })).toBe("Rare Orbiter, Large or bigger");
	});
	it("formats premiums, odds and clocks", () => {
		expect(premiumText(13000)).toBe("1.30x");
		expect(percentText(1250)).toBe("12.50%");
		expect(clockText(754)).toBe("12:34");
		expect(clockText(3725)).toBe("1:02:05");
		expect(clockText(-5)).toBe("0:00");
	});
	it("labels bots with size and a non-standard variant", () => {
		expect(botLabel({ model: "walker_stomper", size: 13000, variant: "standard" })).toBe("Stomper · Large");
		expect(botLabel({ model: "walker_stomper", size: 6000, variant: "chrome" })).toBe("Stomper · Tiny · Chrome");
	});
	it("has a sentence for every refusal the server sends", () => {
		const reasons = ["disabled", "locked", "no_order", "order_cap", "daily_cap", "not_wanted", "restocked", "missing", "listed", "bound", "mint_refused", "too_far"];
		for (const r of reasons) expect(reasonText(r) !== reasonText("something_else")).toBe(true);
	});
});

describe("order odds", (it) => {
	it("shows every order table, and each table's odds add up to exactly 100%", () => {
		const version = versionAt(EXCHANGE.versions, NOON);
		const groups = orderOdds(version);
		expect(groups.size()).toBe(EXCHANGE.ordersPerSlot);
		version.orderTables.forEach((t, i) => {
			let total = 0;
			for (const w of t.wants) total += w.weight;
			expect(total).toBe(10000);
			expect(groups[i].rows.size()).toBe(t.wants.size());
		});
		expect(groups[0].heading).toBe("Order 1 · Dock Ring");
	});
});

describe("the ExchangeState payload", (it) => {
	it("survives the round trip through parseView", () => {
		const data = newProfile();
		data.playSeconds = EXCHANGE.unlockPlaySeconds;
		const ids = new CountingIds("b");
		for (const model of ["walker_stomper", "scuttler_rustback", "walker_hopper"]) {
			rebootBot(data, { model, rarity: model === "walker_hopper" ? "U" : "C", size: 13000, muts: [], variant: "standard", bound: false, state: "owned", origin: "tow" }, ids, { padCount: DOCK.padCount, storageCap: DOCK.storageCap }, 0);
		}
		const view = buildView(data, { t: NOON, enabled: true });
		const parsed = parseView(view);
		expect(parsed !== undefined).toBe(true);
		expect(parsed!.orders.size()).toBe(view.orders.size());
		expect(parsed!.salvage.size()).toBe(3);
		expect(parsed!.slotEndsAt).toBe(view.slotEndsAt);
		for (let i = 0; i < view.orders.size(); i++) {
			expect(parsed!.orders[i].candidates.size()).toBe(view.orders[i].candidates.size());
		}
	});
	it("refuses junk", () => {
		expect(parseView(undefined) === undefined).toBe(true);
		expect(parseView({ enabled: true }) === undefined).toBe(true);
		expect(parseView("board") === undefined).toBe(true);
	});
});

/** The Registry terminal stands on the Capacitor Rig's spot mirrored across the spawn (RegistryTerminal.ts). */
const REGISTRY_TERMINAL = { x: -CAPACITOR_RIG_POSITION.x, y: CAPACITOR_RIG_POSITION.y, z: CAPACITOR_RIG_POSITION.z };
/** The Registry terminal's prompt range (PROMPT_DISTANCE in RegistryTerminal.ts). */
const REGISTRY_PROMPT_RANGE = 10;
/** About half the stall's footprint on the deck (the counter, back wall and canopy are 7 studs across). */
const STALL_HALF_STUDS = 5;

/** Studs on the deck from the stall's centre to the nearest edge of a dock bay box. */
function bayGap(bay: BayVolume): number {
	const p = EXCHANGE_STALL_POSITION;
	const dx = math.max(0, math.abs(p.x - bay.centre.x) - bay.halfSize.x);
	const dz = math.max(0, math.abs(p.z - bay.centre.z) - bay.halfSize.z);
	return math.sqrt(dx * dx + dz * dz);
}

describe("KZ-4 and the stall", (it) => {
	it("fallbacks stay within the part budget, with a glow ticker part", () => {
		for (const spec of [buildKz4Spec(), buildExchangeStallSpec()]) {
			expect(spec.size() <= MAX_BOT_PARTS).toBe(true);
			const ticker = spec.find((p) => p.name === TICKER_PART);
			expect(ticker !== undefined && ticker.slot === "glow").toBe(true);
			expect(partsInSlot(spec, "glow").size() >= 1).toBe(true);
		}
	});
	it("KZ-4 is about 4 studs tall (bible: counter-height kiosk)", () => {
		const h = specHeight(buildKz4Spec());
		expect(h > 3.5 && h <= 4.2).toBe(true);
	});
	it("the stall stands clear of the spawn, the Capacitor Rig, the Registry terminal, the dock bays and every plot", () => {
		const spawn = { x: 0, y: 0, z: -10 };
		expect(distanceToStall(spawn) > 12).toBe(true);
		expect(distanceToStall(CAPACITOR_RIG_POSITION) > 20).toBe(true);
		expect(distanceToStall(REGISTRY_TERMINAL) > 20).toBe(true);
		expect(distanceToStall(DOCK_BAY_CENTRE) > 20).toBe(true);
		for (let i = 0; i < DOCK.plotCount; i++) expect(distanceToStall(plotOrigin(i)) > 25).toBe(true);
		for (let i = 0; i < DOCK.plotCount; i++) expect(bayGap(plotBay(i)) > STALL_HALF_STUDS + 1).toBe(true);
		expect(bayGap(CENTRAL_BAY) > STALL_HALF_STUDS + 1).toBe(true);
		expect(EXCHANGE_STALL_POSITION.y).toBe(0);
	});
	it("the Trade prompt never shows together with the Registry terminal's prompt", () => {
		const a = promptAnchorPosition();
		const dx = a.x - REGISTRY_TERMINAL.x;
		const dz = a.z - REGISTRY_TERMINAL.z;
		expect(math.sqrt(dx * dx + dz * dz) > EXCHANGE_PROMPT_RANGE + REGISTRY_PROMPT_RANGE).toBe(true);
	});
	it("the Trade prompt does not reach the spawn pad, and shows well inside the server's trade range", () => {
		const a = promptAnchorPosition();
		// Spawn pad: 8 x 8 studs centred on (0, -10); its far corners are about 5.7 studs out.
		const fromSpawn = math.sqrt(a.x * a.x + (a.z + 10) * (a.z + 10));
		expect(fromSpawn - 5.7 > EXCHANGE_PROMPT_RANGE).toBe(true);
		expect(distanceToStall(a) + EXCHANGE_PROMPT_RANGE <= EXCHANGE.tradeRangeStuds).toBe(true);
		expect(a.y > 2 && a.y < 3).toBe(true);
	});
});
