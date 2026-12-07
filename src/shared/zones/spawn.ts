// Per-zone spawner config: where wrecks enter and rest, how many drift at once and which wreck
// types (so which mass bands) drift in. Which bot a wreck reboots into is rolled separately from
// the zone's bot table (spawns.json5, shared/collection), so this file knows nothing of models.
// Pure: no Roblox services, so Lune specs can use it.

import { ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { SpawnRules } from "shared/towserver/rules";
import { toWorld } from "./layout";

/** One wreck type with its weight in a zone (the WreckTable spawn type shape). */
export interface ZoneWreckWeight {
	readonly id: string;
	readonly weightBp: number;
}

export interface ZoneSpawnerConfig {
	readonly zone: ZoneId;
	/** Spawn rules in world space, ready for WreckTable. */
	readonly rules: SpawnRules;
	/** Wreck types and their weights here, in content order (a roll contract). */
	readonly wrecks: ReadonlyArray<ZoneWreckWeight>;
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
		wrecks: def.wrecks.map((w) => ({ id: w.type, weightBp: w.weight })),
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
