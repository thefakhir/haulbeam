// Zod schemas for the files in content/. They check the shape of each file: field names,
// types and ranges. Rules that compare fields or files live in content/validate.ts.
// Node only (run by scripts/content.sh); nothing here ships to Roblox.
import { z } from "zod";
import { collectionShape } from "./collection";

const positive = z.number().finite().positive();
const nonNegative = z.number().finite().nonnegative();

export const towSchema = z.strictObject({
	beamLengthStuds: positive,
	lockSlackStuds: nonNegative,
	lockDriftToleranceStuds: nonNegative,
	towSpeedStudsPerSecond: positive,
	dockBayRadiusStuds: positive,
	dockMaxCharacterDistanceStuds: positive,
	minElapsedTimeFactor: z.number().finite().gt(0).lte(1),
	maxPathStepFactor: z.number().finite().gte(1),
	maxWreckSpeedStudsPerSecond: positive,
	minWreckMass: positive,
	maxWreckMass: positive,
});

export const wreckIdSchema = z
	.string()
	.regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");

export const wreckTypeSchema = z.strictObject({
	id: wreckIdSchema,
	displayName: z.string().trim().min(1).max(40),
	sizeStuds: z.strictObject({ x: positive, y: positive, z: positive }),
	mass: positive,
	driftAmplitudeStuds: nonNegative,
	driftPeriodSeconds: positive,
	colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "use #RRGGBB"),
});

export const wrecksSchema = z.strictObject({
	wrecks: z.array(wreckTypeSchema).min(1),
});

/** Everything in content/, one key per file. */
export const contentSchema = z.strictObject({
	tow: towSchema,
	wrecks: wrecksSchema,
	// Slice 4: rarities, sizes, variants, families, bots, spawns (tools/schema/collection.ts).
	...collectionShape,
});

export type TowContent = z.infer<typeof towSchema>;
export type WreckTypeContent = z.infer<typeof wreckTypeSchema>;
export type Content = z.infer<typeof contentSchema>;
