// What the zone gate panel and Relay Pad markers show, from content and player state; and the
// zone remotes' payload checks and rate limits; and the ZONES panel's sizes (it scrolls on a phone).
import { ZONES } from "shared/content/generatedZones";
import { RemoteGuardState } from "shared/net/guard";
import { BuyRelayPad, UnlockZone } from "shared/zones/remotes";
import { fitPanel } from "shared/ui/menuRail";
import { weatherBarLayout } from "shared/weather/bar";
import {
	GATE_CARD,
	ZONE_PANEL,
	gateCardHeight,
	gateListHeight,
	zonePanelHeight,
	zonePanelMinHeight,
	zonePanelWidth,
} from "shared/zones/panelLayout";
import { StaticZoneStateSource } from "shared/zones/seams";
import { ZonePlayerState } from "shared/zones/state";
import { formatWhole, gateView, gateViews, relayPadView, relayPadViews } from "shared/zones/view";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const ICE = ZONES.ice_belt.gate;
const FRESH: ZonePlayerState = { beamPower: 0, scrap: 0, zones: [], relays: [] };

describe("number format", (it) => {
	it("groups thousands and floors fractions", () => {
		expect(formatWhole(0)).toBe("0");
		expect(formatWhole(999)).toBe("999");
		expect(formatWhole(1000)).toBe("1,000");
		expect(formatWhole(30000)).toBe("30,000");
		expect(formatWhole(1234567.9)).toBe("1,234,567");
		expect(formatWhole(-5)).toBe("0");
	});
});

describe("gate panel", (it) => {
	it("lists one card per gated zone, in unlock order", () => {
		const views = gateViews(FRESH);
		expect(views.size()).toBe(2);
		expect(views[0].zone).toBe("ice_belt");
		expect(views[1].zone).toBe("rust_moon");
	});
	it("shows Beam Power and fee with what the player has", () => {
		const v = gateView({ ...FRESH, beamPower: 12, scrap: 1500 }, "ice_belt");
		expect(v.status).toBe("locked");
		expect(v.reason).toBe("beam_power_low");
		expect(v.lines.size()).toBe(3);
		expect(v.lines[0].kind).toBe("previous");
		expect(v.lines[0].met).toBe(true);
		expect(v.lines[1].text).toBe(`Beam Power 12 / ${formatWhole(ICE.beamPower)}`);
		expect(v.lines[1].met).toBe(false);
		expect(v.lines[2].text).toBe(`Fee ${formatWhole(ICE.fee)} Scrap (you have 1,500)`);
		expect(v.buttonEnabled).toBe(false);
	});
	it("enables Unlock with the fee on the button once every line is met", () => {
		const v = gateView({ ...FRESH, beamPower: ICE.beamPower, scrap: ICE.fee }, "ice_belt");
		expect(v.status).toBe("unlockable");
		expect(v.buttonEnabled).toBe(true);
		expect(v.buttonLabel).toBe(`Unlock for ${formatWhole(ICE.fee)}`);
		expect(v.progress).toBe(1);
		for (const line of v.lines) expect(line.met).toBe(true);
	});
	it("shows the zone before it as unmet for Rust Moon on a fresh profile", () => {
		const v = gateView(FRESH, "rust_moon");
		expect(v.lines[0].text).toBe("Unlock Ice Belt first");
		expect(v.lines[0].met).toBe(false);
		expect(v.reason).toBe("needs_previous");
	});
	it("reports progress as the weaker of Beam Power and Scrap", () => {
		const v = gateView({ ...FRESH, beamPower: ICE.beamPower, scrap: ICE.fee / 4 }, "ice_belt");
		expect(v.progress).toBe(0.25);
	});
	it("shows an open zone as open with no requirements", () => {
		const v = gateView({ ...FRESH, zones: ["ice_belt"] }, "ice_belt");
		expect(v.status).toBe("open");
		expect(v.lines.size()).toBe(0);
		expect(v.buttonEnabled).toBe(false);
	});
});

describe("Relay Pad markers", (it) => {
	it("draw one marker per zone at the content pad position", () => {
		const views = relayPadViews(FRESH);
		expect(views.size()).toBe(3);
		const dock = views[0];
		const pad = ZONES.dock_ring.layout.relayPad;
		expect(dock.bay.centre.x).toBe(ZONES.dock_ring.layout.origin.x + pad.centre.x);
		expect(dock.bay.centre.z).toBe(ZONES.dock_ring.layout.origin.z + pad.centre.z);
		const ice = views[1];
		expect(ice.bay.centre.x).toBe(ZONES.ice_belt.layout.origin.x + ZONES.ice_belt.layout.relayPad.centre.x);
	});
	it("offer the pad for sale when affordable", () => {
		const price = ZONES.dock_ring.relayPadPrice;
		const v = relayPadView({ ...FRESH, scrap: price }, "dock_ring");
		expect(v.status).toBe("for_sale");
		expect(v.buttonEnabled).toBe(true);
		expect(v.buttonLabel).toBe(`Buy for ${formatWhole(price)}`);
	});
	it("show the price and the shortfall when not affordable", () => {
		const v = relayPadView({ ...FRESH, scrap: 10 }, "dock_ring");
		expect(v.status).toBe("too_expensive");
		expect(v.buttonEnabled).toBe(false);
		expect(v.caption).toBe(`${formatWhole(ZONES.dock_ring.relayPadPrice)} Scrap (you have 10)`);
	});
	it("say a locked zone's pad needs the zone first", () => {
		const v = relayPadView({ ...FRESH, scrap: 1e9 }, "rust_moon");
		expect(v.status).toBe("zone_locked");
		expect(v.caption).toBe("Unlock Rust Moon first");
	});
	it("show an owned pad as owned", () => {
		const v = relayPadView({ ...FRESH, relays: ["dock_ring"] }, "dock_ring");
		expect(v.status).toBe("owned");
		expect(v.buttonEnabled).toBe(false);
	});
});

describe("client state source (default)", (it) => {
	it("starts fresh, notifies listeners and stops when asked", () => {
		const source = new StaticZoneStateSource();
		expect(source.current().zones.size()).toBe(0);
		let calls = 0;
		const stop = source.subscribe(() => calls++);
		source.set({ ...FRESH, scrap: 5 });
		expect(calls).toBe(1);
		expect(source.current().scrap).toBe(5);
		stop();
		source.set(FRESH);
		expect(calls).toBe(1);
	});
});

describe("zone remotes", (it) => {
	it("accept a known zone id only", () => {
		expect(UnlockZone.parse(["ice_belt"]) !== undefined).toBe(true);
		expect(BuyRelayPad.parse(["dock_ring"]) !== undefined).toBe(true);
		expect(UnlockZone.parse(["moon_base"])).toBe(undefined);
		expect(UnlockZone.parse([42])).toBe(undefined);
		expect(UnlockZone.parse([])).toBe(undefined);
		expect(UnlockZone.parse(["ice_belt", 2500])).toBe(undefined);
		expect(UnlockZone.parse([string.rep("a", 100)])).toBe(undefined);
		expect(BuyRelayPad.parse([{}])).toBe(undefined);
	});
	it("drop a flood silently and strike malformed payloads", () => {
		const clock = new FakeClock(0);
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let dropped = 0;
		for (let i = 0; i < 50; i++) {
			const r = guard.check(1, UnlockZone, ["ice_belt"]);
			if (r.verdict === "accept") accepted++;
			if (r.verdict === "drop") dropped++;
		}
		expect(accepted).toBe(UnlockZone.burst);
		expect(dropped).toBe(50 - UnlockZone.burst);
		expect(guard.strikeCount(1)).toBe(0);
		clock.advance(10);
		expect(guard.check(1, BuyRelayPad, ["nope"]).verdict).toBe("reject");
		expect(guard.strikeCount(1)).toBe(1);
	});
});

describe("ZONES panel sizes", (it) => {
	const lineCounts = (state: ZonePlayerState) => gateViews(state).map((v) => v.lines.size());

	it("sizes a card from its lines: title, requirements, progress and a 40 px Unlock", () => {
		expect(gateCardHeight(0)).toBe(12 + 22 + 4 + 14 + 40 + 12);
		expect(gateCardHeight(3)).toBe(gateCardHeight(0) + 3 * GATE_CARD.linePx);
		expect(gateCardHeight(-1)).toBe(gateCardHeight(0));
		expect(GATE_CARD.buttonPx >= 40).toBe(true);
	});

	it("adds the gaps between cards and the title band above them", () => {
		expect(gateListHeight([])).toBe(0);
		expect(gateListHeight([3])).toBe(gateCardHeight(3));
		expect(gateListHeight([3, 3])).toBe(2 * gateCardHeight(3) + GATE_CARD.gapPx);
		expect(zonePanelHeight([3, 3])).toBe(ZONE_PANEL.titlePx + gateListHeight([3, 3]));
		expect(zonePanelMinHeight()).toBe(ZONE_PANEL.titlePx + gateCardHeight(0));
		expect(zonePanelWidth()).toBe(GATE_CARD.widthPx + ZONE_PANEL.scrollBarPx);
	});

	it("is cut short and scrolls on a phone held sideways, so Rust Moon's Unlock is reachable", () => {
		// A fresh profile: both gates locked, every requirement line shown.
		const counts = lineCounts(FRESH);
		expect(counts.size()).toBe(2);
		const natural = zonePanelHeight(counts);
		for (const v of [
			{ w: 667, h: 317 },
			{ w: 666, h: 316 },
			{ w: 844, h: 332 },
		]) {
			const l = weatherBarLayout(v.w);
			const fit = fitPanel(
				v,
				{ w: zonePanelWidth(), h: natural },
				"right",
				{ weather: { x: l.x, y: l.y, w: l.width, h: l.height } },
				{ minHeight: zonePanelMinHeight() },
			);
			const drawn = fit.rect.h / fit.scale;
			// Taller than the screen allows, so the rail cuts it: the list scrolls.
			expect(drawn < natural).toBe(true);
			expect(drawn >= zonePanelMinHeight() - 1e-6).toBe(true);
			// The scroll window is at least one card's title and button tall.
			expect(drawn - ZONE_PANEL.titlePx >= gateCardHeight(0) - 1e-6).toBe(true);
			// The canvas reaches the bottom of the last card (its Unlock button).
			expect(gateListHeight(counts) > drawn - ZONE_PANEL.titlePx).toBe(true);
			expect(fit.rect.x + fit.rect.w <= v.w).toBe(true);
			expect(fit.rect.y + fit.rect.h <= v.h).toBe(true);
		}
	});

	it("shows every card without scrolling on a tall screen", () => {
		const counts = lineCounts(FRESH);
		const natural = zonePanelHeight(counts);
		const fit = fitPanel({ w: 1920, h: 1020 }, { w: zonePanelWidth(), h: natural }, "right", {}, { minHeight: zonePanelMinHeight() });
		expect(fit.scale).toBe(1);
		expect(fit.rect.h).toBe(natural);
	});
});
