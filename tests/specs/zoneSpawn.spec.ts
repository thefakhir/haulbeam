// Per-zone spawn tables and spawner configs: bp sums, families per zone, mass bands, and
// Dock Ring matching slice 1's spawn rules so the switch to per-zone spawners changes nothing.
import { BASIS_POINTS_TOTAL, Rng, checkBasisPoints, weightsOf } from "@haulbeam/rng";
import { TOW } from "shared/content/generated";
import { FAMILY_IDS, FamilyId, ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { DOCK_RING_SPAWN, dockBay } from "shared/towserver/rules";
import { Vec3 } from "shared/tow/vec";
import { insideBay } from "shared/towserver/validation";
import { arrivalPoint, gateVolume, landmarkPoint, relayPadBay, zoneAt, zoneBounds } from "shared/zones/layout";
import { FAMILY_PLACEHOLDER_PICKER } from "shared/zones/seams";
import { massForRoll, pickFamily, rollZoneWreck, spawnerConfigFor, spawnerConfigs } from "shared/zones/spawn";
import { describe, expect } from "./harness";

function sameVec(a: Vec3, b: Vec3): boolean {
	return a.x === b.x && a.y === b.y && a.z === b.z;
}

function familiesOf(zone: ZoneId): string {
	const out = new Array<string>();
	for (const e of ZONES[zone].spawnTable) if (e.weight > 0) out.push(e.family);
	out.sort();
	return out.join(",");
}

describe("spawn tables", (it) => {
	it("sum to exactly 10,000 bp in every zone", () => {
		for (const id of ZONE_IDS) {
			expect(checkBasisPoints(weightsOf(ZONES[id].spawnTable))).toBe(undefined);
		}
	});
	it("use whole-number weights only", () => {
		for (const id of ZONE_IDS) {
			for (const e of ZONES[id].spawnTable) expect(e.weight % 1).toBe(0);
		}
	});
	it("spawn Scuttlers and Walkers in Dock Ring", () => {
		expect(familiesOf("dock_ring")).toBe("scuttler,walker");
	});
	it("add Orbiters in Ice Belt", () => {
		expect(familiesOf("ice_belt")).toBe("orbiter,scuttler,walker");
	});
	it("add Haulers and Driftlings in Rust Moon", () => {
		expect(familiesOf("rust_moon")).toBe("driftling,hauler,orbiter,scuttler,walker");
	});
	it("cover every v1 family somewhere", () => {
		for (const f of FAMILY_IDS) {
			let found = false;
			for (const id of ZONE_IDS) for (const e of ZONES[id].spawnTable) if (e.family === f && e.weight > 0) found = true;
			expect(found).toBe(true);
		}
	});
	it("pick by walking the table: roll 0 is the first entry, 9,999 the last", () => {
		for (const id of ZONE_IDS) {
			const entries = ZONES[id].spawnTable;
			expect(pickFamily(id, 0)).toBe(entries[0].family);
			expect(pickFamily(id, BASIS_POINTS_TOTAL - 1)).toBe(entries[entries.size() - 1].family);
		}
	});
	it("pick each family exactly its weight's share of all 10,000 rolls", () => {
		for (const id of ZONE_IDS) {
			const counts = new Map<FamilyId, number>();
			for (let roll = 0; roll < BASIS_POINTS_TOTAL; roll++) {
				const f = pickFamily(id, roll);
				counts.set(f, (counts.get(f) ?? 0) + 1);
			}
			for (const e of ZONES[id].spawnTable) expect(counts.get(e.family) ?? 0).toBe(e.weight);
		}
	});
});

describe("mass bands", (it) => {
	it("sit inside the server's mass clamp", () => {
		for (const id of ZONE_IDS) {
			const band = ZONES[id].massBand;
			expect(band.min >= TOW.minWreckMass && band.max <= TOW.maxWreckMass && band.min <= band.max).toBe(true);
		}
	});
	it("get heavier zone by zone", () => {
		for (let i = 1; i < ZONE_IDS.size(); i++) {
			const prev = ZONES[ZONE_IDS[i - 1]].massBand;
			const cur = ZONES[ZONE_IDS[i]].massBand;
			expect(cur.max > prev.max).toBe(true);
		}
	});
	it("map rolls 0 and 9,999 to the band's ends and clamp anything else", () => {
		const band = ZONES.ice_belt.massBand;
		expect(massForRoll("ice_belt", 0)).toBe(band.min);
		expect(massForRoll("ice_belt", 9999)).toBe(band.max);
		expect(massForRoll("ice_belt", 50000)).toBe(band.max);
		expect(massForRoll("ice_belt", -4)).toBe(band.min);
	});
});

describe("spawner configs", (it) => {
	it("keep Dock Ring identical to slice 1's spawn rules", () => {
		const r = spawnerConfigFor("dock_ring").rules;
		expect(sameVec(r.entryCentre, DOCK_RING_SPAWN.entryCentre)).toBe(true);
		expect(sameVec(r.restCentre, DOCK_RING_SPAWN.restCentre)).toBe(true);
		expect(r.entrySpread).toBe(DOCK_RING_SPAWN.entrySpread);
		expect(r.restSpread).toBe(DOCK_RING_SPAWN.restSpread);
		expect(r.minTravelSeconds).toBe(DOCK_RING_SPAWN.minTravelSeconds);
		expect(r.maxTravelSeconds).toBe(DOCK_RING_SPAWN.maxTravelSeconds);
		expect(r.lifetime).toBe(DOCK_RING_SPAWN.lifetime);
	});
	it("put each zone's spawn points in that zone, in world space", () => {
		for (const id of ZONE_IDS) {
			const r = spawnerConfigFor(id).rules;
			expect(zoneAt(r.entryCentre)).toBe(id);
			expect(zoneAt(r.restCentre)).toBe(id);
		}
	});
	it("put the arrival point, gate, relay pad and landmark in their own zone", () => {
		for (const id of ZONE_IDS) {
			expect(zoneAt(arrivalPoint(id))).toBe(id);
			expect(zoneAt(relayPadBay(id).centre)).toBe(id);
			expect(zoneAt(landmarkPoint(id))).toBe(id);
			const gate = gateVolume(id);
			if (gate !== undefined) expect(zoneAt(gate.centre)).toBe(id);
		}
		expect(gateVolume("dock_ring")).toBe(undefined);
	});
	it("keep the home dock bay in Dock Ring", () => {
		expect(insideBay(dockBay(TOW.dockBayRadiusStuds).centre, zoneBounds("dock_ring"))).toBe(true);
	});
	it("find no zone between zones", () => {
		expect(zoneAt({ x: 400, y: 0, z: 0 })).toBe(undefined);
	});
	it("select one config per zone in unlock order, or only the active ones", () => {
		const all = spawnerConfigs();
		expect(all.size()).toBe(ZONE_IDS.size());
		for (let i = 0; i < all.size(); i++) expect(all[i].zone).toBe(ZONE_IDS[i]);
		const some = spawnerConfigs(["rust_moon"]);
		expect(some.size()).toBe(1);
		expect(some[0].zone).toBe("rust_moon");
		expect(some[0].massBand).toBe(ZONES.rust_moon.massBand.id);
		expect(some[0].targetWrecks).toBe(ZONES.rust_moon.spawner.targetWrecks);
	});
});

describe("rolling a zone wreck", (it) => {
	it("is deterministic for a seed and stays inside the zone's table and band", () => {
		const a = new Rng(12345);
		const b = new Rng(12345);
		for (let i = 0; i < 200; i++) {
			const x = rollZoneWreck("rust_moon", a);
			const y = rollZoneWreck("rust_moon", b);
			expect(x.family).toBe(y.family);
			expect(x.mass).toBe(y.mass);
			expect(x.modelRoll).toBe(y.modelRoll);
			const band = ZONES.rust_moon.massBand;
			expect(x.mass >= band.min && x.mass <= band.max).toBe(true);
			expect(familiesOf("rust_moon").find(x.family)[0] !== undefined).toBe(true);
		}
	});
	it("hands the family to the default model picker", () => {
		const roll = rollZoneWreck("ice_belt", new Rng(9));
		expect(FAMILY_PLACEHOLDER_PICKER.pick(roll.family, roll.modelRoll)).toBe(roll.family);
	});
});
