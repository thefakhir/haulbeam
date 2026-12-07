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
	ropeLengthStuds: positive,
	tensionToleranceStuds: positive,
	tensionSmoothing: z.number().finite().gt(0).lte(1),
	overloadTension: positive,
	overloadReleaseTension: positive,
	overloadSeconds: positive,
	overloadWindowSeconds: positive,
	strainTension: positive,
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
	/** Spawn weight in basis points; the weights of all wreck types sum to exactly 10000. */
	spawnWeightBp: z.number().int().min(0).max(10000),
});

export const wrecksSchema = z.strictObject({
	wrecks: z.array(wreckTypeSchema).min(1),
});

const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "use #RRGGBB");
const wholeNonNegative = z.number().int().nonnegative();
const wholePositive = z.number().int().positive();

export const RARITY_IDS = ["C", "U", "R", "E", "L"] as const;
export const raritySchema = z.enum(RARITY_IDS);

export const botsSchema = z.strictObject({
	rarities: z
		.array(
			z.strictObject({
				id: raritySchema,
				name: z.string().trim().min(1).max(20),
				colorHex: hexColor,
			}),
		)
		.min(1),
	models: z
		.array(
			z.strictObject({
				id: wreckIdSchema,
				displayName: z.string().trim().min(1).max(32),
				family: z.enum(["scuttlers", "orbiters", "walkers", "driftlings", "haulers"]),
				heightStuds: positive,
				legs: z.number().int().min(0).max(8),
				primaryHex: hexColor,
				secondaryHex: hexColor,
				trimHex: hexColor,
				meshAsset: wreckIdSchema,
			}),
		)
		.min(1),
	placeholder: z.strictObject({
		model: wreckIdSchema,
		rarity: raritySchema,
		sizeBp: wholePositive,
		variant: z.literal("standard"),
	}),
});

export const economySchema = z.strictObject({
	baseByRarity: z.strictObject({
		C: wholeNonNegative,
		U: wholeNonNegative,
		R: wholeNonNegative,
		E: wholeNonNegative,
		L: wholeNonNegative,
	}),
	offlineRateBp: z.number().int().min(0).max(10000),
	offlineCapSeconds: wholePositive,
	sim: z.strictObject({
		maxPads: wholePositive,
		maxSizeBp: wholePositive,
		maxMutationBp: wholeNonNegative,
		maxVariantBp: wholePositive,
		maxCoreShards: wholeNonNegative,
		coreShardBp: wholeNonNegative,
		maxStorage: wholePositive,
		years: wholePositive,
	}),
});

export const dockSchema = z.strictObject({
	padCount: wholePositive,
	storageCap: wholePositive,
	plotCount: wholePositive,
	padDiameterStuds: positive,
	padSpacingStuds: positive,
	serverPartBudget: wholePositive,
	maxPartsPerBot: wholePositive,
	idleRadiusStuds: positive,
	liteIdleHz: positive,
	liteAutoFps: positive,
	liteAutoWindowSeconds: positive,
	perfReportSeconds: positive,
});

export const MASS_BAND_IDS = ["light", "medium", "heavy"] as const;

export const trainingSchema = z.strictObject({
	massBands: z
		.array(
			z.strictObject({
				id: z.enum(MASS_BAND_IDS),
				maxMass: positive,
				beamPowerGain: wholePositive,
			}),
		)
		.min(1),
	basePower: positive,
	speedCurve: z
		.array(
			z.strictObject({
				pull: nonNegative,
				factorBp: wholePositive,
			}),
		)
		.min(2),
	capacitor: z.strictObject({
		targetHoldSeconds: positive,
		perfectWindowSeconds: positive,
		goodWindowSeconds: positive,
		perfectGain: wholePositive,
		goodGain: wholeNonNegative,
		cooldownSeconds: nonNegative,
		maxHoldSeconds: positive,
		perMinuteCap: wholePositive,
		rangeStuds: positive,
	}),
});

export const UPGRADE_IDS = ["beam_length", "tow_speed", "tension_tolerance", "pad_slots"] as const;

export const upgradesSchema = z.strictObject({
	upgrades: z
		.array(
			z.strictObject({
				id: z.enum(UPGRADE_IDS),
				displayName: z.string().trim().min(1).max(24),
				levels: z
					.array(z.strictObject({ cost: wholePositive, value: wholePositive }))
					.min(1)
					.max(20),
			}),
		)
		.length(UPGRADE_IDS.length),
});

export const FLAG_NAMES = ["debug.resetme", "debug.grant"] as const;

export const flagsSchema = z.strictObject({
	flags: z.strictObject({
		"debug.resetme": z.boolean(),
		"debug.grant": z.boolean(),
	}),
	debugUniverseIds: z.array(wholePositive),
	debugGrantMax: wholePositive,
});

/** Everything in content/, one key per file. */
export const contentSchema = z.strictObject({
	tow: towSchema,
	wrecks: wrecksSchema,
	economy: economySchema,
	dock: dockSchema,
	flags: flagsSchema,
	training: trainingSchema,
	upgrades: upgradesSchema,
	// Slice 4: rarities, sizes, variants, families, bots, spawns (tools/schema/collection.ts).
	...collectionShape,
});

export type TowContent = z.infer<typeof towSchema>;
export type WreckTypeContent = z.infer<typeof wreckTypeSchema>;
export type BotsContent = z.infer<typeof botsSchema>;
export type EconomyContent = z.infer<typeof economySchema>;
export type DockContent = z.infer<typeof dockSchema>;
export type FlagsContent = z.infer<typeof flagsSchema>;
export type TrainingContent = z.infer<typeof trainingSchema>;
export type UpgradesContent = z.infer<typeof upgradesSchema>;
export type Content = z.infer<typeof contentSchema>;
