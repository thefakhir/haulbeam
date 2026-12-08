// Zod schema for content/feedTemplates.json5 (slice 13): the rare-catch feed's preset templates,
// its lowest tier, rate and length. Shapes only; rules that compare fields or files live in
// content/feed.ts. Node only; nothing here ships to Roblox.
import { z } from "zod";

/** Placeholders a feed template may use. */
export const FEED_PLACEHOLDERS = ["name", "a", "size", "variant", "model", "rarity"] as const;

/** Longest template text, in characters, before the placeholders are filled. */
export const MAX_TEMPLATE_LENGTH = 80;

const templateText = z.string().trim().min(1).max(MAX_TEMPLATE_LENGTH);

export const feedFileSchema = z.strictObject({
	minRarity: z.string().min(1),
	publishIntervalSeconds: z.number().int().min(10).max(600),
	shownLines: z.number().int().min(1).max(5),
	maxNameLength: z.number().int().min(3).max(20),
	templates: z.strictObject({
		named: templateText,
		anonymous: templateText,
	}),
});

export type FeedContent = z.infer<typeof feedFileSchema>;
