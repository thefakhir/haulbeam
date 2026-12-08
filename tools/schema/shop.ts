// Zod schema for content/shop.json5 (slice 11a): the game passes and the cosmetics they unlock.
// Shapes only; rules that compare fields or files live in content/shop.ts. Every object is
// strict, so a pass or cosmetic cannot carry a Scrap amount, a bot, an upgrade or anything else
// the shop must never grant. Node only; nothing here ships to Roblox.
import { z } from "zod";

const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
/** Cosmetic ids travel in a remote, whose strings are at most 32 characters. */
const cosmeticId = snakeId.max(32);
const hex = z.string().regex(/^#[0-9A-F]{6}$/, "use #RRGGBB in upper case");
const name = z.string().trim().min(1).max(32);

export const passSchema = z.strictObject({
	key: snakeId.max(32),
	/** The Creator Dashboard game pass id; 0 until the pass exists. */
	passId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
	displayName: name,
	/** Shown in the shop under the name. */
	description: z.string().trim().min(1).max(160),
});

export const shopBeamSchema = z.strictObject({
	id: cosmeticId,
	slot: z.literal("beam"),
	pass: snakeId,
	displayName: name,
	mainHex: hex,
	glowHex: hex,
});

export const shopDockSchema = z.strictObject({
	id: cosmeticId,
	slot: z.literal("dock"),
	pass: snakeId,
	displayName: name,
	/** Colour of the pad rings (the glow slot of every pad). */
	ringHex: hex,
	/** Colour of the deck plate. */
	deckHex: hex,
});

export const shopCosmeticSchema = z.discriminatedUnion("slot", [shopBeamSchema, shopDockSchema]);

export const shopFileSchema = z.strictObject({
	passes: z.array(passSchema).min(1),
	cosmetics: z.array(shopCosmeticSchema).min(1),
});

export type ShopContent = z.infer<typeof shopFileSchema>;
export type ShopCosmeticContent = z.infer<typeof shopCosmeticSchema>;
