// Zod schema for content/exchange.json5 (slice 10): KZ-4's buy orders, reference prices, Salvage
// and caps. Shapes only; rules that compare fields or files live in content/exchange.ts.
// Node only; nothing here ships to Roblox.
import { z } from "zod";
import { rarityIdSchema } from "./collection";

const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
/** Whole Scrap below 2^53. */
const scrapAmount = z.number().int().nonnegative().lt(2 ** 53);
const wholePositive = z.number().int().positive();
const weight = z.number().int().min(0).max(10000);
/** A premium in basis points: 1.0x to 10x. The content check narrows it to premiumMin/MaxBp. */
const premiumBp = z.number().int().min(10000).max(100000);

export const exchangeWantSchema = z.strictObject({
	/** Unique across all tables of a version. */
	id: snakeId.max(24),
	rarity: rarityIdSchema,
	/** A family id (families.json5), or null for any family. */
	family: snakeId.nullable(),
	/** The smallest size id (sizes.json5) that fills the order, or null for any size. */
	minSize: snakeId.nullable(),
	premiumBp,
	/** Basis points in its table. */
	weight,
});

export const exchangeOrderTableSchema = z.strictObject({
	/** The zone tier (zones.json5 id) the wants come from. */
	tier: snakeId,
	wants: z.array(exchangeWantSchema).min(1),
});

export const exchangeVersionSchema = z.strictObject({
	/** Unix seconds; versions are listed in ascending order. */
	effectiveFrom: z.number().int().nonnegative(),
	/** One table per order index on the board. */
	orderTables: z.array(exchangeOrderTableSchema).min(1),
});

export const exchangeFileSchema = z.strictObject({
	unlockPlaySeconds: z.number().int().nonnegative(),
	slotSeconds: wholePositive,
	ordersPerSlot: wholePositive.max(8),
	dockRingOrders: z.number().int().nonnegative(),
	perOrderFillCap: wholePositive,
	dailyFillCap: wholePositive,
	baseRef: z.strictObject({ C: scrapAmount, U: scrapAmount, R: scrapAmount, E: scrapAmount, L: scrapAmount }),
	salvageBp: z.number().int().min(0).max(10000),
	salvageDailyScrapCap: scrapAmount,
	registryCreditMinRarity: rarityIdSchema,
	tradeRangeStuds: z.number().finite().positive().max(100),
	premiumMinBp: premiumBp,
	premiumMaxBp: premiumBp,
	versions: z.array(exchangeVersionSchema).min(1),
});

export type ExchangeWantContent = z.infer<typeof exchangeWantSchema>;
export type ExchangeContent = z.infer<typeof exchangeFileSchema>;
