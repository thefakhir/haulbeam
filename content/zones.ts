// Loads and validates content/zones.json5 (slice 5). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/zones.ts.
// Step 2: rules across fields and against tow.json5 (below).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { TowContent } from "../tools/schema/content";
import { type ZoneContent, type ZonesContent, zonesFileSchema } from "../tools/schema/zones";
import { loadContent } from "./validate";

export const ZONES_FILE = "zones.json5";

/** Every spawn table sums to exactly this many basis points. */
export const BASIS_POINTS_TOTAL = 10000;

export type ZonesValidationResult = { ok: true; zones: ZonesContent } | { ok: false; errors: string[] };

export function readRawZones(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, ZONES_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${ZONES_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Validates parsed zones against the tow constants. Pure, so specs can pass objects in. */
export function validateZones(raw: unknown, tow: TowContent): ZonesValidationResult {
	const parsed = zonesFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `zones.${issue.path.join(".")}` : "zones";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, tow);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, zones: parsed.data };
}

/** Reads and validates content/zones.json5 (and tow.json5 for the mass clamp). */
export function loadZones(contentDir: string): ZonesContent {
	const tow = loadContent(contentDir).tow;
	const result = validateZones(readRawZones(contentDir), tow);
	if (!result.ok) {
		throw new Error(`${ZONES_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	}
	return result.zones;
}

interface V3 {
	x: number;
	y: number;
	z: number;
}

/** True if a box (centre +- half) lies inside the zone bounds (local, around 0). */
function boxInside(centre: V3, half: V3, bounds: V3): boolean {
	return (
		Math.abs(centre.x) + half.x <= bounds.x &&
		Math.abs(centre.y) + half.y <= bounds.y &&
		Math.abs(centre.z) + half.z <= bounds.z
	);
}

function pointInside(p: V3, bounds: V3): boolean {
	return boxInside(p, { x: 0, y: 0, z: 0 }, bounds);
}

function boxesOverlap(a: ZoneContent, b: ZoneContent): boolean {
	const ao = a.layout.origin;
	const bo = b.layout.origin;
	const ah = a.layout.bounds;
	const bh = b.layout.bounds;
	return (
		Math.abs(ao.x - bo.x) < ah.x + bh.x && Math.abs(ao.y - bo.y) < ah.y + bh.y && Math.abs(ao.z - bo.z) < ah.z + bh.z
	);
}

function crossChecks(content: ZonesContent, tow: TowContent): string[] {
	const errors: string[] = [];
	const families = new Set<string>();
	for (const family of content.families) {
		if (families.has(family)) errors.push(`zones.families: duplicate family ${family}`);
		families.add(family);
	}

	const seen = new Set<string>();
	content.zones.forEach((zone, i) => {
		const where = `zones.zones.${i} (${zone.id})`;
		if (seen.has(zone.id)) errors.push(`${where}: duplicate id`);

		// Gate: the first zone is the open start; every other zone requires an earlier one,
		// which keeps the unlock order a simple chain with no cycles.
		const gate = zone.gate;
		if (i === 0) {
			if (gate.requires !== null) errors.push(`${where}: the first zone is the start and must require nothing`);
			if (gate.beamPower !== 0 || gate.fee !== 0) errors.push(`${where}: the start zone must have no gate and no fee`);
			if (gate.volume !== undefined) errors.push(`${where}: the start zone has no gate volume`);
		} else {
			if (gate.requires === null) {
				errors.push(`${where}: only the first zone may require nothing`);
			} else if (!seen.has(gate.requires)) {
				errors.push(`${where}: gate.requires ${gate.requires} is not an earlier zone`);
			}
			if (gate.volume === undefined) errors.push(`${where}: a gated zone needs a gate volume`);
			const prev = content.zones[i - 1];
			if (prev !== undefined && (gate.beamPower < prev.gate.beamPower || gate.fee < prev.gate.fee)) {
				errors.push(`${where}: gate beamPower and fee must not go down from the zone before`);
			}
		}
		seen.add(zone.id);

		// Spawn table: known families, each once, integer weights summing to exactly 10,000.
		const inTable = new Set<string>();
		let total = 0;
		zone.spawnTable.forEach((entry, j) => {
			if (!families.has(entry.family)) errors.push(`${where}: spawnTable.${j}: unknown family ${entry.family}`);
			if (inTable.has(entry.family)) errors.push(`${where}: spawnTable.${j}: family ${entry.family} listed twice`);
			inTable.add(entry.family);
			total += entry.weight;
		});
		if (total !== BASIS_POINTS_TOTAL) {
			errors.push(`${where}: spawnTable weights sum to ${total}, not ${BASIS_POINTS_TOTAL}`);
		}

		// Mass band: inside the server's mass clamp (tow.json5).
		const band = zone.massBand;
		if (band.min > band.max) errors.push(`${where}: massBand.min (${band.min}) is above massBand.max (${band.max})`);
		if (band.min < tow.minWreckMass || band.max > tow.maxWreckMass) {
			errors.push(
				`${where}: massBand ${band.min}..${band.max} is outside ${tow.minWreckMass}..${tow.maxWreckMass} (tow.json5)`,
			);
		}

		// Layout: every point and box sits inside the zone's bounds.
		const { layout } = zone;
		const spawn = layout.spawn;
		if (spawn.minTravelSeconds > spawn.maxTravelSeconds) {
			errors.push(`${where}: spawn.minTravelSeconds is above spawn.maxTravelSeconds`);
		}
		const spreadBox = (centre: V3, spread: number) => boxInside(centre, { x: spread, y: 0, z: spread }, layout.bounds);
		if (!spreadBox(spawn.entryCentre, spawn.entrySpread)) errors.push(`${where}: spawn entry area leaves the bounds`);
		if (!spreadBox(spawn.restCentre, spawn.restSpread)) errors.push(`${where}: spawn rest area leaves the bounds`);
		if (!boxInside(layout.relayPad.centre, layout.relayPad.halfSize, layout.bounds)) {
			errors.push(`${where}: relayPad leaves the bounds`);
		}
		if (gate.volume !== undefined && !boxInside(gate.volume.centre, gate.volume.halfSize, layout.bounds)) {
			errors.push(`${where}: gate volume leaves the bounds`);
		}
		if (!pointInside(layout.arrival, layout.bounds)) errors.push(`${where}: arrival is outside the bounds`);
		if (!pointInside(layout.landmark, layout.bounds)) errors.push(`${where}: landmark is outside the bounds`);
	});

	// Zones never overlap, so a position belongs to at most one zone.
	for (let i = 0; i < content.zones.length; i++) {
		for (let j = i + 1; j < content.zones.length; j++) {
			const a = content.zones[i];
			const b = content.zones[j];
			if (a !== undefined && b !== undefined && boxesOverlap(a, b)) {
				errors.push(`zones: ${a.id} and ${b.id} overlap`);
			}
		}
	}
	return errors;
}
