// Zod schema for content/registry.json5 (slice 7): Registry pages, reward thresholds, stretch
// pages and the cosmetics the rewards unlock. Shapes only; rules that compare fields or files
// live in content/registry.ts. Node only; nothing here ships to Roblox.
import { z } from "zod";

const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
/** Cosmetic ids travel in a remote, whose strings are at most 32 characters. */
const cosmeticId = snakeId.max(32);
const hex = z.string().regex(/^#[0-9A-F]{6}$/, "use #RRGGBB in upper case");
const name = z.string().trim().min(1).max(32);
const thresholdBp = z.number().int().min(1).max(10000);

/** A stretch page: progress only. Strict, so a reward field (or any other) is refused. */
export const stretchPageSchema = z.strictObject({
	kind: z.enum(["sizes", "variants"]),
	displayName: name,
});

export const beamCosmeticSchema = z.strictObject({
	id: cosmeticId,
	slot: z.literal("beam"),
	/** The family whose page unlocks it. */
	family: snakeId,
	displayName: name,
	/** Replaces the beam's calm main colour. */
	mainHex: hex,
	/** Replaces the beam's calm halo colour. */
	glowHex: hex,
});

export const bannerCosmeticSchema = z.strictObject({
	id: cosmeticId,
	slot: z.literal("banner"),
	displayName: name,
	mainHex: hex,
	glowHex: hex,
});

export const cosmeticSchema = z.discriminatedUnion("slot", [beamCosmeticSchema, bannerCosmeticSchema]);

export const registryFileSchema = z.strictObject({
	/** Family ids, one rewarded page each, in display order. */
	pages: z.array(snakeId).min(1),
	/** The number of models on the pages; must match the count from bots.json5. */
	denominator: z.number().int().positive(),
	familyThresholdBp: thresholdBp,
	overallThresholdBp: thresholdBp,
	stretchPages: z.array(stretchPageSchema),
	cosmetics: z.array(cosmeticSchema).min(1),
});

export type RegistryContent = z.infer<typeof registryFileSchema>;
export type CosmeticContent = z.infer<typeof cosmeticSchema>;
