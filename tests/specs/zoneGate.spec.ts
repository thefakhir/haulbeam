// Zone gates and fees: Beam Power gate, Scrap fee through the zone_fee sink, the zone before it.
// Numbers come from content, so the spec follows tuning.
import { START_ZONE, ZONE_IDS, ZONES } from "shared/content/generatedZones";
import { checkGate, planUnlock } from "shared/zones/gate";
import { arrivalPoint, canEnter, deckBox, gateOutside, gateVolume, zoneAt } from "shared/zones/layout";
import { InMemoryScrapLedger, InMemoryZoneProfiles, RecordingZoneAnalytics } from "shared/zones/seams";
import { ZoneLogic } from "shared/zones/service";
import { ZonePlayerState, mayTowFrom } from "shared/zones/state";
import { describe, expect } from "./harness";

const ICE = ZONES.ice_belt.gate;
const RUST = ZONES.rust_moon.gate;

function player(beamPower: number, scrap: number, zones: ZonePlayerState["zones"] = []): ZonePlayerState {
	return { beamPower, scrap, zones, relays: [] };
}

function reasonOf(v: { ok: true } | { ok: false; reason: string }): string {
	return v.ok ? "ok" : v.reason;
}

describe("content gates", (it) => {
	it("start with an open zone that has no gate and no fee", () => {
		expect(ZONE_IDS[0]).toBe(START_ZONE);
		expect(ZONES[START_ZONE].gate.beamPower).toBe(0);
		expect(ZONES[START_ZONE].gate.fee).toBe(0);
		expect(ZONES[START_ZONE].gate.requires).toBe(undefined);
	});
	it("chain Ice Belt after Dock Ring and Rust Moon after Ice Belt", () => {
		expect(ICE.requires).toBe("dock_ring");
		expect(RUST.requires).toBe("ice_belt");
	});
	it("charge whole Scrap and need more for later zones", () => {
		expect(ICE.fee % 1).toBe(0);
		expect(RUST.fee % 1).toBe(0);
		expect(RUST.beamPower >= ICE.beamPower).toBe(true);
		expect(RUST.fee >= ICE.fee).toBe(true);
	});
});

describe("gate check", (it) => {
	it("accepts exactly the Beam Power and the fee", () => {
		expect(reasonOf(checkGate(player(ICE.beamPower, ICE.fee), "ice_belt"))).toBe("ok");
	});
	it("refuses one Beam Power short", () => {
		expect(reasonOf(checkGate(player(ICE.beamPower - 1, ICE.fee * 10), "ice_belt"))).toBe("beam_power_low");
	});
	it("refuses one Scrap short", () => {
		expect(reasonOf(checkGate(player(ICE.beamPower, ICE.fee - 1), "ice_belt"))).toBe("scrap_low");
	});
	it("refuses Rust Moon before Ice Belt, however strong and rich", () => {
		expect(reasonOf(checkGate(player(RUST.beamPower * 10, RUST.fee * 10), "rust_moon"))).toBe("needs_previous");
	});
	it("accepts Rust Moon once Ice Belt is open", () => {
		expect(reasonOf(checkGate(player(RUST.beamPower, RUST.fee, ["ice_belt"]), "rust_moon"))).toBe("ok");
	});
	it("checks the zone before it first, then Beam Power, then Scrap", () => {
		expect(reasonOf(checkGate(player(0, 0), "rust_moon"))).toBe("needs_previous");
		expect(reasonOf(checkGate(player(0, 0), "ice_belt"))).toBe("beam_power_low");
	});
	it("refuses NaN Beam Power and NaN Scrap", () => {
		const nan = 0 / 0;
		expect(reasonOf(checkGate(player(nan, ICE.fee), "ice_belt"))).toBe("beam_power_low");
		expect(reasonOf(checkGate(player(ICE.beamPower, nan), "ice_belt"))).toBe("scrap_low");
	});
	it("refuses an unknown zone", () => {
		expect(reasonOf(checkGate(player(1e9, 1e9), "moon_base" as never))).toBe("unknown_zone");
	});
});

describe("unlock plan", (it) => {
	it("asks the zone_fee sink for the content fee, tagged with the zone", () => {
		const plan = planUnlock(player(ICE.beamPower, ICE.fee + 5), "ice_belt");
		expect(plan.kind).toBe("charge");
		if (plan.kind !== "charge") return;
		expect(plan.request.sink).toBe("zone_fee");
		expect(plan.request.amount).toBe(ICE.fee);
		expect(plan.request.ref).toBe("ice_belt");
	});
	it("asks nothing for the starting zone", () => {
		expect(planUnlock(player(0, 0), START_ZONE).kind).toBe("already");
	});
	it("passes the refusal through", () => {
		const plan = planUnlock(player(0, 0), "ice_belt");
		expect(plan.kind).toBe("rejected");
		if (plan.kind === "rejected") expect(plan.reason).toBe("beam_power_low");
	});
});

describe("zone service charges the fee", (it) => {
	function setup(state: ZonePlayerState) {
		const profiles = new InMemoryZoneProfiles();
		profiles.put(1, state);
		const ledger = new InMemoryScrapLedger(profiles);
		const analytics = new RecordingZoneAnalytics();
		return { profiles, ledger, analytics, logic: new ZoneLogic({ profiles, ledger, analytics }) };
	}

	it("takes the fee once and opens the zone", () => {
		const s = setup(player(ICE.beamPower, ICE.fee + 100));
		expect(reasonOf(s.logic.unlock(1, "ice_belt"))).toBe("ok");
		expect(s.profiles.read(1)!.scrap).toBe(100);
		expect(s.profiles.read(1)!.zones.includes("ice_belt")).toBe(true);
		expect(s.ledger.burned.zone_fee).toBe(ICE.fee);
		expect(s.ledger.burned.relay).toBe(0);
		expect(s.analytics.unlocks.size()).toBe(1);
		expect(s.analytics.spends[0].sink).toBe("zone_fee");
	});
	it("leaves Scrap and zones alone when the gate refuses", () => {
		const s = setup(player(ICE.beamPower - 1, ICE.fee));
		expect(reasonOf(s.logic.unlock(1, "ice_belt"))).toBe("beam_power_low");
		expect(s.profiles.read(1)!.scrap).toBe(ICE.fee);
		expect(s.profiles.read(1)!.zones.includes("ice_belt")).toBe(false);
		expect(s.ledger.history.size()).toBe(0);
	});
	it("does not open the zone when the ledger refuses (frozen economy)", () => {
		const s = setup(player(ICE.beamPower, ICE.fee));
		s.ledger.freeze(1);
		expect(reasonOf(s.logic.unlock(1, "ice_belt"))).toBe("frozen");
		expect(s.profiles.read(1)!.zones.includes("ice_belt")).toBe(false);
		expect(s.profiles.read(1)!.scrap).toBe(ICE.fee);
		expect(s.analytics.unlocks.size()).toBe(0);
	});
	it("refuses a player whose profile is not loaded", () => {
		const s = setup(player(ICE.beamPower, ICE.fee));
		expect(reasonOf(s.logic.unlock(2, "ice_belt"))).toBe("no_profile");
	});
	it("opens both zones in order and burns both fees", () => {
		const s = setup(player(RUST.beamPower, ICE.fee + RUST.fee));
		expect(reasonOf(s.logic.unlock(1, "rust_moon"))).toBe("needs_previous");
		expect(reasonOf(s.logic.unlock(1, "ice_belt"))).toBe("ok");
		expect(reasonOf(s.logic.unlock(1, "rust_moon"))).toBe("ok");
		expect(s.profiles.read(1)!.scrap).toBe(0);
		expect(s.ledger.burned.zone_fee).toBe(ICE.fee + RUST.fee);
		const zones = s.profiles.read(1)!.zones;
		expect(zones.size()).toBe(3);
		expect(zones[0]).toBe("dock_ring");
		expect(zones[1]).toBe("ice_belt");
		expect(zones[2]).toBe("rust_moon");
	});
});

describe("zone access (the server sends players back)", (it) => {
	const only = (...has: Array<string>) => (zone: string) => zone === "dock_ring" || has.includes(zone);
	it("lets anyone stand in the Dock Ring and between zones", () => {
		expect(canEnter(only(), arrivalPoint("dock_ring")).ok).toBe(true);
		expect(canEnter(only(), { x: 0, y: 0, z: 5000 }).ok).toBe(true);
	});
	it("sends a player without the Ice Belt to the outside of its gate, in the Dock Ring", () => {
		const v = canEnter(only(), arrivalPoint("ice_belt"));
		expect(v.ok).toBe(false);
		if (!v.ok) {
			expect(v.zone).toBe("ice_belt");
			const out = gateOutside("ice_belt");
			expect(out !== undefined && v.sendTo.z === out.z).toBe(true);
			expect(zoneAt(v.sendTo)).toBe("dock_ring");
		}
	});
	it("sends a player with only the Dock Ring out of the Rust Moon to the furthest zone they have", () => {
		const v = canEnter(only(), arrivalPoint("rust_moon"));
		expect(v.ok).toBe(false);
		if (!v.ok) expect(zoneAt(v.sendTo)).toBe("dock_ring");
	});
	it("sends a player with the Ice Belt out of the Rust Moon into the Ice Belt", () => {
		const v = canEnter(only("ice_belt"), arrivalPoint("rust_moon"));
		expect(v.ok).toBe(false);
		if (!v.ok) expect(zoneAt(v.sendTo)).toBe("ice_belt");
		expect(canEnter(only("ice_belt", "rust_moon"), arrivalPoint("rust_moon")).ok).toBe(true);
	});
	it("puts every gate's outside point in the zone before it, and the gate across the deck", () => {
		for (let i = 1; i < ZONE_IDS.size(); i++) {
			const id = ZONE_IDS[i];
			const out = gateOutside(id);
			expect(out !== undefined && zoneAt(out) === ZONE_IDS[i - 1]).toBe(true);
			const gate = gateVolume(id);
			const deck = deckBox(id);
			expect(gate !== undefined && gate.halfSize.x >= deck.halfSize.x).toBe(true);
		}
	});
	it("joins the decks end to end, so players walk from zone to zone", () => {
		for (let i = 1; i < ZONE_IDS.size(); i++) {
			const a = deckBox(ZONE_IDS[i - 1]);
			const b = deckBox(ZONE_IDS[i]);
			const aEnd = a.centre.z + a.halfSize.z;
			const bStart = b.centre.z - b.halfSize.z;
			expect(math.abs(aEnd - bStart) < 1e-9).toBe(true);
		}
	});
});

describe("wreck zone check (tow lock and dock claim)", (it) => {
	it("lets anyone tow the starting zone's wrecks, even before the profile loads", () => {
		expect(mayTowFrom(player(0, 0), START_ZONE)).toBe(true);
		expect(mayTowFrom(undefined, START_ZONE)).toBe(true);
		expect(mayTowFrom(undefined, undefined)).toBe(true);
	});
	it("refuses a locked zone's wrecks and allows them once the zone is unlocked", () => {
		expect(mayTowFrom(player(0, 0), "ice_belt")).toBe(false);
		expect(mayTowFrom(player(0, 0, ["ice_belt"]), "ice_belt")).toBe(true);
		expect(mayTowFrom(player(0, 0, ["ice_belt"]), "rust_moon")).toBe(false);
		expect(mayTowFrom(player(0, 0, ["ice_belt", "rust_moon"]), "rust_moon")).toBe(true);
	});
	it("refuses every gated zone's wrecks with no loaded profile", () => {
		for (let i = 1; i < ZONE_IDS.size(); i++) expect(mayTowFrom(undefined, ZONE_IDS[i])).toBe(false);
	});
	it("refuses a Rust Moon wreck to a character standing past the zone's far edge", () => {
		// Past the far edge is "between zones", so the access check lets the character stand
		// there; the wreck's own zone is what refuses the tow.
		const box = ZONES.rust_moon.layout;
		const past = { x: box.origin.x, y: box.origin.y, z: box.origin.z + box.bounds.z + 1 };
		expect(zoneAt(past)).toBe(undefined);
		expect(canEnter((zone) => zone === "dock_ring" || zone === "ice_belt", past).ok).toBe(true);
		expect(mayTowFrom(player(0, 0, ["ice_belt"]), "rust_moon")).toBe(false);
	});
});
