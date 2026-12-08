// Relay Pad dock claims: relay checks first, then slice 1's validateDockClaim on the pad's bay.
// Uses the real content tow constants and the real pad layout.
import { TOW } from "shared/content/generated";
import { ZONES, ZoneId } from "shared/content/generatedZones";
import { SERVER_TOW_RULES, dockBay } from "shared/towserver/rules";
import { TowTrack, validateDockClaim } from "shared/towserver/validation";
import { Vec3, add, vec } from "shared/tow/vec";
import { relayPadBay } from "shared/zones/layout";
import {
	inOwnedRelayPad,
	isSoftRelayReject,
	pickClaimTarget,
	planRelayPurchase,
	relayPadAt,
	validateRelayClaim,
} from "shared/zones/relay";
import { InMemoryScrapLedger, InMemoryZoneProfiles, RecordingZoneAnalytics } from "shared/zones/seams";
import { ZoneLogic } from "shared/zones/service";
import { ZonePlayerState } from "shared/zones/state";
import { describe, expect } from "./harness";

const SPEED = TOW.towSpeedStudsPerSecond;

/** A straight tow at `speed` from `from` to `to`, sampled at 10 Hz from time 0. */
function straightTow(from: Vec3, to: Vec3, speed: number): [TowTrack, number] {
	const track = new TowTrack(0, from, TOW, SERVER_TOW_RULES);
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const dz = to.z - from.z;
	const dist = math.sqrt(dx * dx + dy * dy + dz * dz);
	const duration = dist / speed;
	const steps = math.max(1, math.ceil(duration * 10));
	for (let i = 1; i <= steps; i++) {
		const k = i / steps;
		track.add(vec(from.x + dx * k, from.y + dy * k, from.z + dz * k), duration * k);
	}
	return [track, duration];
}

function reasonOf(v: { ok: true } | { ok: false; reason: string }): string {
	return v.ok ? "ok" : v.reason;
}

const OWNS_DOCK_RING: ZonePlayerState = { beamPower: 0, scrap: 0, zones: [], relays: ["dock_ring"] };
const OWNS_NOTHING: ZonePlayerState = { beamPower: 0, scrap: 0, zones: [], relays: [] };

/** A tow into `zone`'s pad from 60 studs out, with the character standing 8 studs short of it. */
function towInto(zone: ZoneId) {
	const pad = relayPadBay(zone).centre;
	const from = add(pad, vec(0, 0, 60));
	const [track, t] = straightTow(from, pad, SPEED);
	return { pad, track, t, character: add(pad, vec(0, -3, 8)) };
}

describe("relay claim accepts", (it) => {
	it("a smooth tow onto an owned Dock Ring pad", () => {
		const c = towInto("dock_ring");
		const v = validateRelayClaim(
			{ track: c.track, wreckPosition: c.pad, characterPosition: c.character, now: c.t, zone: "dock_ring", player: OWNS_DOCK_RING },
			TOW,
		);
		expect(reasonOf(v)).toBe("ok");
		if (v.ok) expect(v.zone).toBe("dock_ring");
	});
	it("a tow onto an owned pad in an unlocked zone", () => {
		const c = towInto("ice_belt");
		const v = validateRelayClaim(
			{
				track: c.track,
				wreckPosition: c.pad,
				characterPosition: c.character,
				now: c.t,
				zone: "ice_belt",
				player: { zones: ["ice_belt"], relays: ["ice_belt"] },
			},
			TOW,
		);
		expect(reasonOf(v)).toBe("ok");
	});
});

describe("relay claim rejects (relay checks)", (it) => {
	it("a pad the player does not own, without touching the track", () => {
		const c = towInto("dock_ring");
		const before = c.track.pathLength();
		const v = validateRelayClaim(
			{ track: c.track, wreckPosition: c.pad, characterPosition: c.character, now: c.t, zone: "dock_ring", player: OWNS_NOTHING },
			TOW,
		);
		expect(reasonOf(v)).toBe("relay_not_owned");
		expect(c.track.pathLength()).toBe(before);
	});
	it("an owned pad in a zone the player no longer has open", () => {
		const c = towInto("ice_belt");
		const v = validateRelayClaim(
			{
				track: c.track,
				wreckPosition: c.pad,
				characterPosition: c.character,
				now: c.t,
				zone: "ice_belt",
				player: { zones: [], relays: ["ice_belt"] },
			},
			TOW,
		);
		expect(reasonOf(v)).toBe("zone_locked");
	});
	it("a zone with no pad", () => {
		const c = towInto("dock_ring");
		const v = validateRelayClaim(
			{
				track: c.track,
				wreckPosition: c.pad,
				characterPosition: c.character,
				now: c.t,
				zone: "moon_base" as ZoneId,
				player: OWNS_DOCK_RING,
			},
			TOW,
		);
		expect(reasonOf(v)).toBe("no_relay");
	});
});

describe("relay claim rejects (slice 1 dock rules on the pad)", (it) => {
	it("when the player is not towing", () => {
		const c = towInto("dock_ring");
		const v = validateRelayClaim(
			{ track: undefined, wreckPosition: c.pad, characterPosition: c.character, now: c.t, zone: "dock_ring", player: OWNS_DOCK_RING },
			TOW,
		);
		expect(reasonOf(v)).toBe("not_towing");
	});
	it("a wreck short of the pad (soft: the tow goes on)", () => {
		const pad = relayPadBay("dock_ring");
		const short = add(pad.centre, vec(0, 0, pad.halfSize.z + 3));
		const [track, t] = straightTow(add(pad.centre, vec(0, 0, 60)), short, SPEED);
		const v = validateRelayClaim(
			{ track, wreckPosition: short, characterPosition: add(pad.centre, vec(0, 0, 10)), now: t, zone: "dock_ring", player: OWNS_DOCK_RING },
			TOW,
		);
		expect(reasonOf(v)).toBe("not_in_bay");
	});
	it("a character more than 20 studs from the pad", () => {
		const c = towInto("dock_ring");
		const far = add(c.pad, vec(0, 0, TOW.dockMaxCharacterDistanceStuds + 1));
		const v = validateRelayClaim(
			{ track: c.track, wreckPosition: c.pad, characterPosition: far, now: c.t, zone: "dock_ring", player: OWNS_DOCK_RING },
			TOW,
		);
		expect(reasonOf(v)).toBe("too_far_from_bay");
	});
	it("a tow that arrived too soon for its path", () => {
		const c = towInto("dock_ring");
		const v = validateRelayClaim(
			{
				track: c.track,
				wreckPosition: c.pad,
				characterPosition: c.character,
				// Far below the minimum even at the effective speed (tow + walk speed).
				now: c.t * TOW.minElapsedTimeFactor * 0.2,
				zone: "dock_ring",
				player: OWNS_DOCK_RING,
			},
			TOW,
		);
		// The claim-time sample lands before the last one, so only the time check can fail.
		expect(reasonOf(v)).toBe("too_fast");
	});
	it("a teleport onto the pad at claim time", () => {
		const pad = relayPadBay("dock_ring").centre;
		const [track, t] = straightTow(add(pad, vec(0, 0, 120)), add(pad, vec(0, 0, 60)), SPEED);
		const v = validateRelayClaim(
			{ track, wreckPosition: pad, characterPosition: add(pad, vec(0, 0, 8)), now: t + 0.1, zone: "dock_ring", player: OWNS_DOCK_RING },
			TOW,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("gives the same answer as slice 1's validator on the pad's bay", () => {
		const a = towInto("rust_moon");
		const b = towInto("rust_moon");
		const far = add(a.pad, vec(30, 0, 0));
		const relay = validateRelayClaim(
			{
				track: a.track,
				wreckPosition: a.pad,
				characterPosition: far,
				now: a.t,
				zone: "rust_moon",
				player: { zones: ["ice_belt", "rust_moon"], relays: ["rust_moon"] },
			},
			TOW,
		);
		const dock = validateDockClaim(
			{ track: b.track, wreckPosition: b.pad, characterPosition: far, bay: relayPadBay("rust_moon"), now: b.t },
			TOW,
		);
		expect(reasonOf(relay)).toBe(reasonOf(dock));
	});
});

describe("claim target", (it) => {
	const home = dockBay(TOW.dockBayRadiusStuds);
	it("is the home dock when the wreck is in the dock bay", () => {
		expect(pickClaimTarget(home.centre, home, OWNS_DOCK_RING).kind).toBe("dock");
	});
	it("is the pad the wreck sits in", () => {
		const t = pickClaimTarget(relayPadBay("dock_ring").centre, home, OWNS_DOCK_RING);
		expect(t.kind === "relay" && t.zone === "dock_ring").toBe(true);
	});
	it("is the pad even when not owned, so the refusal says so", () => {
		const t = pickClaimTarget(relayPadBay("ice_belt").centre, home, OWNS_NOTHING);
		expect(t.kind === "relay" && t.zone === "ice_belt").toBe(true);
	});
	it("is an owned pad the wreck is just short of", () => {
		const pad = relayPadBay("dock_ring");
		const t = pickClaimTarget(add(pad.centre, vec(0, 0, pad.halfSize.z + 3)), home, OWNS_DOCK_RING);
		expect(t.kind === "relay" && t.zone === "dock_ring").toBe(true);
	});
	it("is none in open space", () => {
		expect(pickClaimTarget(vec(0, 6, 200), home, OWNS_DOCK_RING).kind).toBe("none");
	});
	it("finds each zone's pad by position", () => {
		for (const id of ["dock_ring", "ice_belt", "rust_moon"] as const) {
			expect(relayPadAt(relayPadBay(id).centre)).toBe(id);
		}
	});
	it("never puts a pad inside the home dock bay", () => {
		expect(relayPadAt(home.centre)).toBe(undefined);
	});
});

describe("soft and hard relay rejects", (it) => {
	it("keep the tow for the lag- and timing-shaped refusals only", () => {
		expect(isSoftRelayReject("not_in_bay")).toBe(true);
		expect(isSoftRelayReject("too_far_from_bay")).toBe(true);
		expect(isSoftRelayReject("path_jump")).toBe(false);
		expect(isSoftRelayReject("too_fast")).toBe(true);
	});
	it("treat the relay-only refusals as hard", () => {
		expect(isSoftRelayReject("no_relay")).toBe(false);
		expect(isSoftRelayReject("relay_not_owned")).toBe(false);
		expect(isSoftRelayReject("zone_locked")).toBe(false);
	});
});

describe("client claim trigger", (it) => {
	it("fires only inside a pad the player owns", () => {
		const pad = relayPadBay("dock_ring");
		expect(inOwnedRelayPad(pad.centre, OWNS_DOCK_RING)).toBe(true);
		expect(inOwnedRelayPad(pad.centre, OWNS_NOTHING)).toBe(false);
		expect(inOwnedRelayPad(add(pad.centre, vec(0, 0, pad.halfSize.z + 3)), OWNS_DOCK_RING)).toBe(false);
	});
});

describe("Relay Pad purchase request", (it) => {
	it("asks the relay sink for the content price", () => {
		const plan = planRelayPurchase({ beamPower: 0, scrap: 1e9, zones: ["ice_belt"], relays: [] }, "ice_belt");
		expect(plan.kind).toBe("charge");
		if (plan.kind !== "charge") return;
		expect(plan.request.sink).toBe("relay");
		expect(plan.request.amount).toBe(ZONES.ice_belt.relayPadPrice);
		expect(plan.request.ref).toBe("ice_belt");
	});
	it("checks relay ownership from the profile in the service", () => {
		const profiles = new InMemoryZoneProfiles();
		profiles.put(3, OWNS_DOCK_RING);
		const logic = new ZoneLogic({
			profiles,
			ledger: new InMemoryScrapLedger(profiles),
			analytics: new RecordingZoneAnalytics(),
		});
		const c = towInto("dock_ring");
		const ok = logic.checkRelayClaim(
			3,
			{ track: c.track, wreckPosition: c.pad, characterPosition: c.character, now: c.t, zone: "dock_ring" },
			TOW,
		);
		expect(reasonOf(ok)).toBe("ok");
		const d = towInto("dock_ring");
		const stranger = logic.checkRelayClaim(
			4,
			{ track: d.track, wreckPosition: d.pad, characterPosition: d.character, now: d.t, zone: "dock_ring" },
			TOW,
		);
		expect(reasonOf(stranger)).toBe("relay_not_owned");
	});
});
