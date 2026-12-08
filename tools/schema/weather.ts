// Zod schemas for the weather and mutation content (slice 6): content/weathers.json5 and
// content/mutations.json5. Shapes only; rules across fields and files (basis-point sums, the
// boosted-table rule, slot alignment, references) live in content/weather.ts.
// Node only (run by scripts/content.sh); nothing here ships to Roblox.
import { z } from "zod";

const idSchema = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
const hexSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "use #RRGGBB");
const nameSchema = z.string().trim().min(1).max(40);
const weightSchema = z.number().int().min(0).max(10000);

export const weightedIdSchema = z.strictObject({ id: idSchema, weight: weightSchema });

export const mutationSchema = z.strictObject({
	id: idSchema,
	displayName: nameSchema,
	/** The income bonus in basis points (2,500 = +25%). */
	bonusBp: z.number().int().min(1).max(100000),
	auraHex: hexSchema,
	/** The Void-Touched black glass shell. */
	shellHex: hexSchema.optional(),
	/** A one-character mark on the mutation chip, so colour is never the only signal. */
	glyph: z.string().min(1).max(2),
	/** Rolled at spawn; false for the daily reward (Echo). */
	spawnable: z.boolean(),
	/** Never listed, gifted or sold (Echo). */
	soulbound: z.boolean(),
});

export const mutationsSchema = z.strictObject({
	/** The most the bonuses of one bot add up to, in bp (30,000 = +300%). */
	capBp: z.number().int().min(0).max(100000),
	maxPerBot: z.number().int().min(1).max(5),
	mutations: z.array(mutationSchema).min(1).max(30),
	/** The spawn roll table: "none" plus spawnable mutation ids, in bp. */
	base: z.array(weightedIdSchema).min(2),
	/** Weather id -> the roll table while that weather holds. */
	boosted: z.record(idSchema, z.array(weightedIdSchema).min(2)),
});

export const weatherSchema = z.strictObject({
	id: idSchema,
	displayName: nameSchema,
	colorHex: hexSchema.optional(),
	boost: z.strictObject({ mutation: idSchema, multiplier: z.number().int().min(2).max(10) }).optional(),
});

export const weatherRuleSchema = z.strictObject({
	/** UTC hours (0..23) whose slot starting at minute 0 the rule covers. */
	startHoursUtc: z.array(z.number().int().min(0).max(23)).min(1),
	/** UTC weekdays, 0 = Sunday ... 6 = Saturday. All days when absent. */
	weekdaysUtc: z.array(z.number().int().min(0).max(6)).min(1).optional(),
	/** A fixed weather for these slots... */
	fixed: idSchema.optional(),
	/** ...or a re-pick from this table with the same roll. */
	weights: z.array(weightedIdSchema).optional(),
});

export const weatherTableSchema = z.strictObject({
	slotSeconds: z.number().int().min(60).max(3600),
	windowSeconds: z.number().int().min(30).max(3600),
	weights: z.array(weightedIdSchema).min(1),
	rules: z.array(weatherRuleSchema),
});

export const weathersSchema = z.strictObject({
	weathers: z.array(weatherSchema).min(1).max(30),
	tables: z.record(idSchema, weatherTableSchema),
	versions: z
		.array(z.strictObject({ effectiveFrom: z.number().int().min(0), table: idSchema }))
		.min(1),
});

/** The weather files, one key per file; spread into contentSchema. */
export const weatherShape = {
	weathers: weathersSchema,
	mutations: mutationsSchema,
};

export type WeathersContent = z.infer<typeof weathersSchema>;
export type MutationsContent = z.infer<typeof mutationsSchema>;
