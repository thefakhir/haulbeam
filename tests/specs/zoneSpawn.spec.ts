// Per-zone spawning: the bot families each zone rolls (spawns.json5), the wreck-type mix of
// each zone, and the spawner configs, with Dock Ring matching slices 1 and 3 so the switch to
// per-zone spawners changes nothing there.
import { checkBasisPoints } from "@haulbeam/rng";
import { modelOf } from "shared/collection/catalog";
import { RARITIES } from "shared/content/generatedCollection";
import { baseTables } from "shared/collection/tables";
import { TOW, WRECK_TYPES, WRECK_TYPE_IDS, WreckTypeId } from "shared/content/generated";
import { ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { DOCK_RING_SPAWN, dockBay } from "shared/towserver/rules";
import { Vec3 } from "shared/tow/vec";
import { insideBay } from "shared/towserver/validation";
import { arrivalPoint, gateVolume, landmarkPoint, relayPadBay, zoneAt, zoneBounds } from "shared/zones/layout";
import { spawnerConfigFor, spawnerConfigs } from "shared/zones/spawn";
import { describe, expect } from "./harness";

function sameVec(a: Vec3, b: Vec3): boolean {
	return a.x === b.x && a.y === b.y && a.z === b.z;
}

/** The families a zone's bot table can roll, sorted and joined. */
function familiesOf(zone: ZoneId): string {
	const seen = new Set<string>();
	const tables = baseTables(zone);
	for (const r of RARITIES) {
		for (const e of tables.models[r.id] ?? []) if (e.weight > 0) seen.add(modelOf(e.id).family);
	}
	const out = new Array<string>();
	for (const f of seen) out.push(f);
	out.sort();
	return out.join(",");
}

/** The mean wreck mass of a zone's wreck mix, weighted by its basis points. */
function meanMass(zone: ZoneId): number {
	let sum = 0;
	for (const w of ZONES[zone].wrecks) sum += WRECK_TYPES[w.type as WreckTypeId].mass * w.weight;
	return sum / 10000;
}

describe("bot families per zone (spawns.json5)", (it) => {
	it("spawn Scuttlers and Walkers in Dock Ring", () => {
		expect(familiesOf("dock_ring")).toBe("scuttlers,walkers");
	});
	it("add Orbiters in Ice Belt", () => {
		expect(familiesOf("ice_belt")).toBe("orbiters,scuttlers,walkers");
	});
	it("add Haulers and Driftlings in Rust Moon", () => {
		expect(familiesOf("rust_moon")).toBe("driftlings,haulers,orbiters,scuttlers,walkers");
	});
	it("give every tier a model in every zone", () => {
		for (const id of ZONE_IDS) {
			const tables = baseTables(id);
			for (const r of RARITIES) expect(checkBasisPoints((tables.models[r.id] ?? []).map((e) => e.weight))).toBe(undefined);
		}
	});
});

describe("wreck mixes", (it) => {
	it("sum to exactly 10,000 bp of known wreck types in every zone", () => {
		for (const id of ZONE_IDS) {
			const ws = ZONES[id].wrecks;
			expect(checkBasisPoints(ws.map((w) => w.weight))).toBe(undefined);
			for (const w of ws) {
				expect(w.weight % 1).toBe(0);
				expect(WRECK_TYPE_IDS.includes(w.type as WreckTypeId)).toBe(true);
			}
		}
	});
	it("keep Dock Ring on slice 3's spawn weights", () => {
		for (const w of ZONES.dock_ring.wrecks) expect(w.weight).toBe(WRECK_TYPES[w.type as WreckTypeId].spawnWeightBp);
	});
	it("get heavier zone by zone", () => {
		for (let i = 1; i < ZONE_IDS.size(); i++) expect(meanMass(ZONE_IDS[i]) > meanMass(ZONE_IDS[i - 1])).toBe(true);
	});
	it("pass through to the spawner config in content order", () => {
		for (const id of ZONE_IDS) {
			const c = spawnerConfigFor(id);
			expect(c.wrecks.size()).toBe(ZONES[id].wrecks.size());
			c.wrecks.forEach((w, i) => {
				expect(w.id).toBe(ZONES[id].wrecks[i].type);
				expect(w.weightBp).toBe(ZONES[id].wrecks[i].weight);
			});
		}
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
		expect(zoneAt({ x: 0, y: 0, z: 2000 })).toBe(undefined);
	});
	it("select one config per zone in unlock order, or only the active ones", () => {
		const all = spawnerConfigs();
		expect(all.size()).toBe(ZONE_IDS.size());
		for (let i = 0; i < all.size(); i++) expect(all[i].zone).toBe(ZONE_IDS[i]);
		const some = spawnerConfigs(["rust_moon"]);
		expect(some.size()).toBe(1);
		expect(some[0].zone).toBe("rust_moon");
		expect(some[0].targetWrecks).toBe(ZONES.rust_moon.spawner.targetWrecks);
	});
});
