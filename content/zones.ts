// Loads and validates content/zones.json5 (slice 5). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/zones.ts.
// Step 2: rules across fields and against the other content files (below): wrecks.json5 for the
// wreck mixes, spawns.json5 for the bot tables and families.json5 through it, and
// art/design/palette.json for the zone looks.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { type ZoneContent, type ZonesContent, zonesFileSchema } from "../tools/schema/zones";
import { loadContent } from "./validate";

/** Studs kept between a spawn area and the zone bounds for the drift sway (largest content amplitude is 3). */
const SWAY_MARGIN = 10;

export const ZONES_FILE = "zones.json5";

/** Every weight table sums to exactly this many basis points. */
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

/** The zone keys of art/design/palette.json, the looks a zone may use. */
export function paletteZones(artDir: string): ReadonlySet<string> {
	const palette = JSON.parse(readFileSync(join(artDir, "design", "palette.json"), "utf8")) as { zones?: object };
	return new Set(Object.keys(palette.zones ?? {}));
}

/** Validates parsed zones against the other content. Pure, so specs can pass objects in. */
export function validateZones(raw: unknown, content: Content, looks: ReadonlySet<string>): ZonesValidationResult {
	const parsed = zonesFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `zones.${issue.path.join(".")}` : "zones";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content, looks);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, zones: parsed.data };
}

/** Reads and validates content/zones.json5 against the rest of content/ and the palette. */
export function loadZones(contentDir: string): ZonesContent {
	const content = loadContent(contentDir);
	const looks = paletteZones(join(contentDir, "..", "art"));
	const result = validateZones(readRawZones(contentDir), content, looks);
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

/** True if a point local to `zone` lies, in world space, inside `other`'s box. */
function worldInside(zone: ZoneContent, local: V3, other: ZoneContent): boolean {
	const o = zone.layout.origin;
	const p = other.layout.origin;
	return pointInside({ x: o.x + local.x - p.x, y: o.y + local.y - p.y, z: o.z + local.z - p.z }, other.layout.bounds);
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

function crossChecks(content: ZonesContent, other: Content, looks: ReadonlySet<string>): string[] {
	const errors: string[] = [];
	const wreckTypes = new Set(other.wrecks.wrecks.map((w) => w.id));

	const seen = new Set<string>();
	content.zones.forEach((zone, i) => {
		const where = `zones.zones.${i} (${zone.id})`;
		if (seen.has(zone.id)) errors.push(`${where}: duplicate id`);
		if (!looks.has(zone.look)) errors.push(`${where}: look ${zone.look} is not a zone in art/design/palette.json`);

		// Gate: the first zone is the open start; every other zone requires the zone before it,
		// which keeps the unlock order a simple chain with no cycles.
		const gate = zone.gate;
		if (i === 0) {
			if (gate.requires !== null) errors.push(`${where}: the first zone is the start and must require nothing`);
			if (gate.beamPower !== 0 || gate.fee !== 0) errors.push(`${where}: the start zone must have no gate and no fee`);
			if (gate.volume !== undefined || gate.outside !== undefined) {
				errors.push(`${where}: the start zone has no gate volume and no outside point`);
			}
		} else {
			const prev = content.zones[i - 1];
			if (gate.requires === null) {
				errors.push(`${where}: only the first zone may require nothing`);
			} else if (prev === undefined || gate.requires !== prev.id) {
				errors.push(`${where}: gate.requires ${gate.requires} is not the zone before it`);
			}
			if (gate.volume === undefined) errors.push(`${where}: a gated zone needs a gate volume`);
			if (gate.outside === undefined) {
				errors.push(`${where}: a gated zone needs an outside point`);
			} else if (prev !== undefined && !worldInside(zone, gate.outside, prev)) {
				errors.push(`${where}: gate.outside is not inside ${prev.id}, the zone a refused player goes back to`);
			}
			if (prev !== undefined && (gate.beamPower < prev.gate.beamPower || gate.fee < prev.gate.fee)) {
				errors.push(`${where}: gate beamPower and fee must not go down from the zone before`);
			}
		}
		seen.add(zone.id);

		// Wreck mix: known wreck types, each once, integer weights summing to exactly 10,000.
		const inTable = new Set<string>();
		let total = 0;
		zone.wrecks.forEach((entry, j) => {
			if (!wreckTypes.has(entry.type)) errors.push(`${where}: wrecks.${j}: unknown wreck type ${entry.type}`);
			if (inTable.has(entry.type)) errors.push(`${where}: wrecks.${j}: wreck type ${entry.type} listed twice`);
			inTable.add(entry.type);
			total += entry.weight;
		});
		if (total !== BASIS_POINTS_TOTAL) {
			errors.push(`${where}: wrecks weights sum to ${total}, not ${BASIS_POINTS_TOTAL}`);
		}

		// The relay pad and the arrival point stand on the zone's deck.
		const deck = zone.layout.deck;
		const onDeck = (p: V3) =>
			Math.abs(p.x - deck.centre.x) <= deck.halfSize.x && Math.abs(p.z - deck.centre.z) <= deck.halfSize.z;
		if (!onDeck(zone.layout.relayPad.centre)) errors.push(`${where}: relayPad is not over the deck`);
		if (!onDeck(zone.layout.arrival)) errors.push(`${where}: arrival is not over the deck`);

		// Layout: every point and box sits inside the zone's bounds.
		const { layout } = zone;
		const spawn = layout.spawn;
		if (spawn.minTravelSeconds > spawn.maxTravelSeconds) {
			errors.push(`${where}: spawn.minTravelSeconds is above spawn.maxTravelSeconds`);
		}
		// Wrecks sway a few studs around their path (shared/tow/drift), so the areas keep a margin
		// from the bounds: a wreck never drifts out of the zone that spawned it.
		const spreadBox = (centre: V3, spread: number) =>
			boxInside(centre, { x: spread + SWAY_MARGIN, y: SWAY_MARGIN, z: spread + SWAY_MARGIN }, layout.bounds);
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

	// Every fee and price, and all of them together, stay below 2^53 (whole Scrap stays exact).
	const totalPrices = content.zones.reduce((sum, z) => sum + z.gate.fee + z.relayPadPrice, 0);
	if (!(totalPrices < 2 ** 53)) errors.push(`zones: the fees and Relay Pad prices add up to ${totalPrices}, not below 2^53`);

	// spawns.json5 has one bot table per zone, in the same order.
	const spawnZones = other.spawns.zones.map((z) => z.zone);
	const zoneIds = content.zones.map((z) => z.id);
	if (spawnZones.join(",") !== zoneIds.join(",")) {
		errors.push(`spawns.json5 zones (${spawnZones.join(", ")}) must be the zones of zones.json5 (${zoneIds.join(", ")}), in order`);
	}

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
