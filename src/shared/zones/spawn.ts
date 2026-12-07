// Per-zone spawner config: where wrecks enter and rest, how many drift at once, which family
// each one is (basis-point table) and how heavy (the zone's mass band).
// The model inside a family is not chosen here: a ModelPicker does it (see seams.ts), so the
// collection slice can plug in its model and rarity tables without changing this file.
// Pure: no Roblox services, so Lune specs can use it.

import { BASIS_POINTS_TOTAL, Rng, pickWeighted } from "@haulbeam/rng";
import { FamilyId, SpawnTableEntry, ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { SpawnRules } from "shared/towserver/rules";
import { toWorld } from "./layout";

export interface ZoneSpawnerConfig {
	readonly zone: ZoneId;
	/** Spawn rules in world space, ready for WreckTable. */
	readonly rules: SpawnRules;
	readonly table: ReadonlyArray<SpawnTableEntry>;
	readonly massMin: number;
	readonly massMax: number;
	/** Mass band id, for tow_overload{zone, massBand}. */
	readonly massBand: string;
	readonly targetWrecks: number;
	readonly intervalSeconds: number;
}

/** The spawner config for one zone. */
export function spawnerConfigFor(zone: ZoneId): ZoneSpawnerConfig {
	const def = ZONES[zone];
	const s = def.layout.spawn;
	return {
		zone,
		rules: {
			entryCentre: toWorld(zone, s.entryCentre),
			entrySpread: s.entrySpread,
			restCentre: toWorld(zone, s.restCentre),
			restSpread: s.restSpread,
			minTravelSeconds: s.minTravelSeconds,
			maxTravelSeconds: s.maxTravelSeconds,
			lifetime: s.lifetime,
		},
		table: def.spawnTable,
		massMin: def.massBand.min,
		massMax: def.massBand.max,
		massBand: def.massBand.id,
		targetWrecks: def.spawner.targetWrecks,
		intervalSeconds: def.spawner.intervalSeconds,
	};
}

/**
 * Spawner configs for the zones a server should run, in unlock order. A server runs every
 * zone (players in different zones share it); `active` narrows it, for example to zones with
 * players in them.
 */
export function spawnerConfigs(active?: ReadonlyArray<ZoneId>): Array<ZoneSpawnerConfig> {
	const out = new Array<ZoneSpawnerConfig>();
	for (const id of ZONE_IDS) {
		if (active === undefined || active.includes(id)) out.push(spawnerConfigFor(id));
	}
	return out;
}

/** The family picked by a basis-point roll in [0, 10000). */
export function pickFamily(zone: ZoneId, roll: number): FamilyId {
	return pickWeighted(ZONES[zone].spawnTable, roll).family;
}

/** A mass inside the zone's band for a roll in [0, 10000): the low end at 0, the high end at 9999. */
export function massForRoll(zone: ZoneId, roll: number): number {
	const band = ZONES[zone].massBand;
	const t = math.clamp(roll, 0, BASIS_POINTS_TOTAL - 1) / (BASIS_POINTS_TOTAL - 1);
	return band.min + (band.max - band.min) * t;
}

/** What the spawner rolls for one wreck, before the model pick. */
export interface ZoneWreckRoll {
	readonly zone: ZoneId;
	readonly family: FamilyId;
	readonly mass: number;
	/** A further roll in [0, 10000) handed to the ModelPicker. */
	readonly modelRoll: number;
}

/** Rolls one wreck for a zone from the server's seeded generator. Server only: rolls stay on the server. */
export function rollZoneWreck(zone: ZoneId, rng: Rng): ZoneWreckRoll {
	const family = pickFamily(zone, rng.nextInt(BASIS_POINTS_TOTAL));
	const mass = massForRoll(zone, rng.nextInt(BASIS_POINTS_TOTAL));
	return { zone, family, mass, modelRoll: rng.nextInt(BASIS_POINTS_TOTAL) };
}
