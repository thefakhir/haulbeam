// Unlock and Relay Pad purchase are idempotent: a second request changes nothing and charges
// nothing, and the stored lists stay clean (known ids, each once, unlock order).
import { START_ZONE, ZONES, ZoneId } from "shared/content/generatedZones";
import { applyUnlock } from "shared/zones/gate";
import { applyRelayPurchase } from "shared/zones/relay";
import { InMemoryScrapLedger, InMemoryZoneProfiles, RecordingZoneAnalytics } from "shared/zones/seams";
import { ZoneLogic, chargeSink } from "shared/zones/service";
import { normalizeRelayList, normalizeZoneList } from "shared/zones/state";
import { audit, mintScrap } from "@haulbeam/ledger";
import { newProfile } from "shared/profile/schema";
import { ProfileAccess, keepAndAdd, profileScrapSink, profileZonePort } from "shared/zones/profilePorts";
import { describe, expect } from "./harness";

const ICE = ZONES.ice_belt;

function joined(list: ReadonlyArray<string>): string {
	return list.join(",");
}

function setup(scrap: number, beamPower = ICE.gate.beamPower) {
	const profiles = new InMemoryZoneProfiles();
	profiles.put(7, { beamPower, scrap, zones: [], relays: [] });
	const ledger = new InMemoryScrapLedger(profiles);
	const analytics = new RecordingZoneAnalytics();
	return { profiles, ledger, analytics, logic: new ZoneLogic({ profiles, ledger, analytics }) };
}

describe("applyUnlock", (it) => {
	it("adds the zone once, however often it is applied", () => {
		const once = applyUnlock([START_ZONE], "ice_belt");
		const twice = applyUnlock(once, "ice_belt");
		const thrice = applyUnlock(applyUnlock(twice, "ice_belt"), "ice_belt");
		expect(joined(once)).toBe("dock_ring,ice_belt");
		expect(joined(twice)).toBe(joined(once));
		expect(joined(thrice)).toBe(joined(once));
	});
	it("always keeps the starting zone, first", () => {
		expect(joined(applyUnlock([], "ice_belt"))).toBe("dock_ring,ice_belt");
		expect(joined(applyUnlock([], START_ZONE))).toBe("dock_ring");
	});
	it("keeps unlock order whatever order the list arrives in", () => {
		expect(joined(applyUnlock(["rust_moon"], "ice_belt"))).toBe("dock_ring,ice_belt,rust_moon");
	});
	it("ignores an unknown zone", () => {
		expect(joined(applyUnlock([START_ZONE], "moon_base" as ZoneId))).toBe("dock_ring");
	});
	it("does not change the list it was given", () => {
		const input: Array<ZoneId> = [START_ZONE];
		applyUnlock(input, "ice_belt");
		expect(input.size()).toBe(1);
	});
});

describe("normalizing stored lists", (it) => {
	it("drops unknown ids and duplicates from a loaded profile", () => {
		expect(joined(normalizeZoneList(["ice_belt", "ice_belt", "bogus", "dock_ring"]))).toBe("dock_ring,ice_belt");
		expect(joined(normalizeRelayList(["rust_moon", "bogus", "rust_moon", "dock_ring"]))).toBe("dock_ring,rust_moon");
	});
	it("does not invent a relay the player never bought", () => {
		expect(normalizeRelayList([]).size()).toBe(0);
	});
});

describe("unlock through the service", (it) => {
	it("charges once for two requests in a row", () => {
		const s = setup(ICE.gate.fee * 3);
		const first = s.logic.unlock(7, "ice_belt");
		const second = s.logic.unlock(7, "ice_belt");
		expect(first.ok && first.changed).toBe(true);
		expect(second.ok && !second.changed).toBe(true);
		expect(s.ledger.history.size()).toBe(1);
		expect(s.profiles.read(7)!.scrap).toBe(ICE.gate.fee * 2);
		expect(s.analytics.unlocks.size()).toBe(1);
	});
	it("treats the starting zone as already open and never charges", () => {
		const s = setup(1000, 0);
		const out = s.logic.unlock(7, START_ZONE);
		expect(out.ok && !out.changed).toBe(true);
		expect(s.ledger.history.size()).toBe(0);
		expect(s.profiles.read(7)!.scrap).toBe(1000);
	});
	it("says already open even when the player could no longer afford it", () => {
		const s = setup(ICE.gate.fee);
		s.logic.unlock(7, "ice_belt");
		expect(s.profiles.read(7)!.scrap).toBe(0);
		const again = s.logic.unlock(7, "ice_belt");
		expect(again.ok).toBe(true);
	});
});

describe("Relay Pad purchase through the service", (it) => {
	it("burns the content price once through the relay sink", () => {
		const price = ZONES.dock_ring.relayPadPrice;
		const s = setup(price * 2);
		const first = s.logic.buyRelay(7, "dock_ring");
		const second = s.logic.buyRelay(7, "dock_ring");
		expect(first.ok && first.changed).toBe(true);
		expect(second.ok && !second.changed).toBe(true);
		expect(s.ledger.burned.relay).toBe(price);
		expect(s.ledger.burned.zone_fee).toBe(0);
		expect(s.ledger.history[0].sink).toBe("relay");
		expect(s.profiles.read(7)!.scrap).toBe(price);
		expect(joined(s.profiles.read(7)!.relays)).toBe("dock_ring");
	});
	it("refuses a pad in a locked zone and one the player cannot afford", () => {
		const s = setup(1e9);
		const locked = s.logic.buyRelay(7, "ice_belt");
		expect(!locked.ok && locked.reason === "zone_locked").toBe(true);
		const poor = setup(ZONES.dock_ring.relayPadPrice - 1);
		const short = poor.logic.buyRelay(7, "dock_ring");
		expect(!short.ok && short.reason === "scrap_low").toBe(true);
		expect(poor.ledger.history.size()).toBe(0);
	});
	it("keeps applyRelayPurchase idempotent", () => {
		const once = applyRelayPurchase([], "ice_belt");
		expect(joined(applyRelayPurchase(once, "ice_belt"))).toBe("ice_belt");
	});
});

describe("zone purchases on a real profile (shared/zones/profilePorts)", (it) => {
	it("burns the fee and the pad price through the ledger and keeps the save audit clean", () => {
		const data = newProfile();
		const fee = ICE.gate.fee;
		const price = ICE.relayPadPrice;
		expect(mintScrap(data, "tow_income", fee + price + 5)).toBe(true);
		data.beamPower = ICE.gate.beamPower;
		let changes = 0;
		let frozen = false;
		const access: ProfileAccess = {
			dataOf(userId) {
				return userId === 7 ? data : undefined;
			},
			isFrozen() {
				return frozen;
			},
			changed() {
				changes += 1;
			},
		};
		const logic = new ZoneLogic({
			profiles: profileZonePort(access),
			ledger: profileScrapSink(access),
			analytics: new RecordingZoneAnalytics(),
		});
		expect(logic.unlock(7, "ice_belt").ok).toBe(true);
		expect(logic.buyRelay(7, "ice_belt").ok).toBe(true);
		expect(data.scrap).toBe(5);
		expect(data.ledger.burned.zone_fee).toBe(fee);
		expect(data.ledger.burned.relay).toBe(price);
		expect(joined(data.zones)).toBe("dock_ring,ice_belt");
		expect(joined(data.relays)).toBe("ice_belt");
		expect(changes >= 4).toBe(true);
		expect(audit(data, 0).ok).toBe(true);
		// Idempotent on the real profile too, and refused while frozen or without a profile.
		expect(logic.unlock(7, "ice_belt").ok).toBe(true);
		expect(data.ledger.burned.zone_fee).toBe(fee);
		frozen = true;
		const v = logic.unlock(7, "rust_moon");
		expect(v.ok).toBe(false);
		const missing = logic.unlock(8, "ice_belt");
		expect(!missing.ok && missing.reason === "no_profile").toBe(true);
	});
	it("refuses a purchase that would overdraw, leaving the profile as it was", () => {
		const data = newProfile();
		mintScrap(data, "tow_income", ICE.gate.fee - 1);
		data.beamPower = ICE.gate.beamPower;
		const access: ProfileAccess = {
			dataOf() {
				return data;
			},
			isFrozen() {
				return false;
			},
			changed() {},
		};
		const logic = new ZoneLogic({
			profiles: profileZonePort(access),
			ledger: profileScrapSink(access),
			analytics: new RecordingZoneAnalytics(),
		});
		expect(logic.unlock(7, "ice_belt").ok).toBe(false);
		expect(data.scrap).toBe(ICE.gate.fee - 1);
		expect(data.zones.size()).toBe(0);
		expect(audit(data, 0).ok).toBe(true);
	});
});

describe("zone lists from a newer build (shared/zones/profilePorts)", (it) => {
	it("keeps zone and relay ids this build does not know when it writes a purchase", () => {
		const data = newProfile();
		expect(mintScrap(data, "tow_income", ICE.gate.fee + ICE.relayPadPrice)).toBe(true);
		data.beamPower = ICE.gate.beamPower;
		data.zones = ["future_zone"];
		data.relays = ["future_zone"];
		const access: ProfileAccess = {
			dataOf() {
				return data;
			},
			isFrozen() {
				return false;
			},
			changed() {},
		};
		const profiles = profileZonePort(access);
		// Reads see known ids only.
		expect(joined(profiles.read(7)?.zones ?? [])).toBe("dock_ring");
		expect(joined(profiles.read(7)?.relays ?? [])).toBe("");
		const logic = new ZoneLogic({ profiles, ledger: profileScrapSink(access), analytics: new RecordingZoneAnalytics() });
		expect(logic.unlock(7, "ice_belt").ok).toBe(true);
		expect(logic.buyRelay(7, "ice_belt").ok).toBe(true);
		expect(data.zones.includes("future_zone")).toBe(true);
		expect(data.zones.includes("ice_belt")).toBe(true);
		expect(joined(data.relays)).toBe("future_zone,ice_belt");
		expect(audit(data, 0).ok).toBe(true);
	});
	it("adds each id once and never removes one", () => {
		expect(joined(keepAndAdd(["a", "b"], ["b", "c"]))).toBe("a,b,c");
		expect(joined(keepAndAdd([], []))).toBe("");
	});
});

describe("zero-Scrap charges", (it) => {
	it("are refused by the in-memory ledger, like the real one", () => {
		const { ledger } = setup(100);
		expect(ledger.spend(7, { sink: "zone_fee", amount: 0, ref: "ice_belt" })).toBe("insufficient");
		const data = newProfile();
		const real = profileScrapSink({
			dataOf() {
				return data;
			},
			isFrozen() {
				return false;
			},
			changed() {},
		});
		expect(real.spend(7, { sink: "zone_fee", amount: 0, ref: "ice_belt" })).toBe("insufficient");
	});
	it("count as paid without a ledger call or an economy event, so a free gate can open", () => {
		const { ledger, analytics } = setup(100);
		expect(chargeSink({ ledger, analytics }, 7, { sink: "zone_fee", amount: 0, ref: "ice_belt" })).toBe("spent");
		expect(ledger.history.size()).toBe(0);
		expect(analytics.spends.size()).toBe(0);
		expect(chargeSink({ ledger, analytics }, 7, { sink: "zone_fee", amount: 40, ref: "ice_belt" })).toBe("spent");
		expect(ledger.history.size()).toBe(1);
		expect(analytics.spends.size()).toBe(1);
	});
});
