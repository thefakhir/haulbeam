// Zod schema for content/zones.json5 (slice 5): zones, their gates and fees, spawn tables,
// mass bands, layout and Relay Pad prices. Shapes only; rules that compare fields or files
// live in content/zones.ts. Node only; nothing here ships to Roblox.
import { z } from "zod";

const finite = z.number().finite();
const positive = finite.positive();
const nonNegative = finite.nonnegative();
/** Whole Scrap below 2^53, so every stored amount stays exact. */
const scrapAmount = z.number().int().nonnegative().lt(2 ** 53);

const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");

const vec3 = z.strictObject({ x: finite, y: finite, z: finite });
const halfSize = z.strictObject({ x: positive, y: positive, z: positive });
const box = z.strictObject({ centre: vec3, halfSize });

export const zoneGateSchema = z.strictObject({
	/** The zone that must be unlocked first, or null for the starting zone. */
	requires: snakeId.nullable(),
	beamPower: z.number().int().nonnegative(),
	fee: scrapAmount,
	/** Where the gate stands, local to the zone. The starting zone has none. */
	volume: box.optional(),
});

export const spawnEntrySchema = z.strictObject({
	family: snakeId,
	weight: z.number().int().nonnegative().max(10000),
});

export const zoneSpawnRulesSchema = z.strictObject({
	entryCentre: vec3,
	entrySpread: nonNegative,
	restCentre: vec3,
	restSpread: nonNegative,
	minTravelSeconds: positive,
	maxTravelSeconds: positive,
	lifetime: positive,
});

export const zoneLayoutSchema = z.strictObject({
	origin: vec3,
	/** Half size of the zone's box around its origin. */
	bounds: halfSize,
	arrival: vec3,
	spawn: zoneSpawnRulesSchema,
	relayPad: box,
	landmark: vec3,
});

export const zoneSchema = z.strictObject({
	id: snakeId,
	displayName: z.string().trim().min(1).max(32),
	gate: zoneGateSchema,
	relayPadPrice: scrapAmount.positive(),
	massBand: z.strictObject({ id: snakeId, min: positive, max: positive }),
	spawnTable: z.array(spawnEntrySchema).min(1),
	spawner: z.strictObject({
		targetWrecks: z.number().int().positive().max(32),
		intervalSeconds: positive,
	}),
	layout: zoneLayoutSchema,
});

export const zonesFileSchema = z.strictObject({
	families: z.array(snakeId).min(1),
	zones: z.array(zoneSchema).min(1),
});

export type ZoneContent = z.infer<typeof zoneSchema>;
export type ZonesContent = z.infer<typeof zonesFileSchema>;
