// Zod schemas for the collection content (slice 4): rarities, sizes, variants, families, bot
// models and per-zone spawn tables. Shapes only; rules across fields and files (basis-point sums,
// references, sibling features) live in content/collection.ts.
// Node only (run by scripts/content.sh); nothing here ships to Roblox.
import { z } from "zod";

const idSchema = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
const hexSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "use #RRGGBB");
const nameSchema = z.string().trim().min(1).max(40);
/** One entry's weight in a basis-point table: an integer from 0 to 10,000. */
const weightSchema = z.number().int().min(0).max(10000);
/** A multiplier in basis points of 1.0x (10,000 = 1.0x). Capped at 10x to keep products small. */
const multiplierBpSchema = z.number().int().min(1).max(100000);

/** Rarity tier ids: Common, Uncommon, Rare, Epic, Legendary. */
export const RARITY_IDS = ["C", "U", "R", "E", "L"] as const;
export const rarityIdSchema = z.enum(RARITY_IDS);

export const rarityLookSchema = z.strictObject({
	/** How far the Glow colour (eyes, visor) is lerped from the tier colour toward white. */
	glowLerpToWhite: z.number().finite().min(0).max(0.3),
	/** One see-through shell in the rarity colour (Epic). */
	shell: z.boolean(),
	/** Glow pulse tween (Legendary); counts against the per-client pulse budget. */
	pulse: z.boolean(),
	/** A PointLight in the rarity colour; dropped in Lite mode. */
	pointLight: z.boolean(),
	/** Card frame extras (bible 6.5). */
	frameBrackets: z.number().int().min(0).max(4),
	frameGlowPx: z.number().int().min(0).max(32),
	/** Seconds between shimmer sweeps on the card; 0 = no shimmer. */
	shimmerSeconds: z.number().finite().min(0).max(30),
	sparks: z.number().int().min(0).max(8),
	doubleStroke: z.boolean(),
});

export const raritySchema = z.strictObject({
	id: rarityIdSchema,
	displayName: nameSchema,
	weight: weightSchema,
	colorHex: hexSchema,
	look: rarityLookSchema,
});

export const raritiesSchema = z.strictObject({
	epicShellOpacity: z.number().finite().gt(0).lte(0.45),
	epicShellScale: z.number().finite().gt(1).lte(1.2),
	legendaryPulseSeconds: z.number().finite().positive(),
	/** Never past 0.3: more washes the gold toward the reserved Mythic white (bible 2.7). */
	legendaryPulseLerpToWhite: z.number().finite().min(0).max(0.3),
	legendaryLightBrightness: z.number().finite().positive(),
	legendaryLightBrightnessLow: z.number().finite().nonnegative(),
	legendaryLightRangePerHeight: z.number().finite().positive(),
	pulseBudgetPerClient: z.number().int().positive(),
	rarities: z.array(raritySchema).min(1),
});

export const sizeSchema = z.strictObject({
	id: idSchema,
	displayName: nameSchema,
	multiplierBp: multiplierBpSchema,
	weight: weightSchema,
});

export const sizesSchema = z.strictObject({
	sizes: z.array(sizeSchema).min(1).max(30),
});

/** A paint slot: a colour, or one of the model's own pair. */
export const paintSchema = z.union([z.enum(["model.primary", "model.secondary"]), hexSchema]);

export const variantSchema = z.strictObject({
	id: idSchema,
	displayName: nameSchema,
	multiplierBp: multiplierBpSchema,
	weight: weightSchema,
	paint: z.strictObject({
		primary: paintSchema,
		secondary: paintSchema,
		metallic: z.boolean().optional(),
		stripeHex: hexSchema.optional(),
		glowHex: hexSchema.optional(),
	}),
});

export const variantsSchema = z.strictObject({
	variants: z.array(variantSchema).min(1).max(30),
});

export const familySchema = z.strictObject({
	id: idSchema,
	displayName: nameSchema,
	primaryHex: hexSchema,
	secondaryHex: hexSchema,
	countedFeature: nameSchema,
});

export const familiesSchema = z.strictObject({
	families: z.array(familySchema).min(1),
});

export const modelSchema = z.strictObject({
	id: idSchema,
	family: idSchema,
	rarity: rarityIdSchema,
	displayName: nameSchema,
	/** The counted feature that sets this model apart from its siblings (bible 4.1). */
	feature: nameSchema,
	/** Real leg count of the mesh; the primitive fallback builds at most MAX_FALLBACK_LEGS. */
	legs: z.number().int().min(0).max(8),
	/** Height at size 1.0, in studs. */
	heightStuds: z.number().finite().positive(),
	primaryHex: hexSchema,
	secondaryHex: hexSchema,
	trimHex: hexSchema,
});

export const botsSchema = z.strictObject({
	models: z.array(modelSchema).min(1),
	/** The roll a docked wreck gets when the server has none for it. */
	placeholder: z.strictObject({
		model: idSchema,
		rarity: rarityIdSchema,
		sizeBp: z.number().int().positive(),
		variant: idSchema,
	}),
});

export const spawnEntrySchema = z.strictObject({
	id: idSchema,
	weight: weightSchema,
});

export const zoneSpawnSchema = z.strictObject({
	zone: idSchema,
	/** Per rarity tier: a basis-point table over models of that tier. */
	models: z.partialRecord(rarityIdSchema, z.array(spawnEntrySchema)),
});

export const spawnsSchema = z.strictObject({
	/** The tables in force from the start (effective from 0). */
	zones: z.array(zoneSpawnSchema).min(1),
	/**
	 * Slice 6: later versions, each in force from its effectiveFrom (Unix seconds, UTC, on a whole
	 * hour) until the next one. Every version lists the same zones as `zones`.
	 */
	scheduled: z
		.array(z.strictObject({ effectiveFrom: z.number().int().positive(), zones: z.array(zoneSpawnSchema).min(1) }))
		.optional(),
});

/** The collection files, one key per file; spread into contentSchema. */
export const collectionShape = {
	rarities: raritiesSchema,
	sizes: sizesSchema,
	variants: variantsSchema,
	families: familiesSchema,
	bots: botsSchema,
	spawns: spawnsSchema,
};

export const collectionSchema = z.strictObject(collectionShape);
export type CollectionContent = z.infer<typeof collectionSchema>;
export type RarityContent = z.infer<typeof raritySchema>;
export type RarityId = z.infer<typeof rarityIdSchema>;
