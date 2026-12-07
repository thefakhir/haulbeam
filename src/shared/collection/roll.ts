// Spawn rolls: which model, rarity, size and variant a wreck reboots into. Made on the server at
// spawn from a server-only seed (never the drift seed, which clients see in the wreck feed).
// Pure and deterministic: same seed and tables, same roll. Uses @haulbeam/rng only.
import { hash32, Rng, pickWeighted, toU32 } from "@haulbeam/rng";
import type { ModelId, RarityId, SizeId, VariantId } from "shared/content/generatedCollection";
import { RollTables } from "./tables";

/** What a spawn roll decides. Rarity is the model's tier (kept here so callers need no lookup). */
export interface BotRoll {
	readonly model: ModelId;
	readonly rarity: RarityId;
	readonly size: SizeId;
	readonly variant: VariantId;
}

/**
 * The basis-point roll for one attribute: one xorshift32 step from hash32("roll:<seed>:<name>").
 * Each attribute has its own domain, so adding an attribute later (slice 6 mutations) never
 * shifts the existing ones, and the attributes are independent of each other.
 */
export function attributeRoll(seed: number, attribute: string): number {
	return new Rng(hash32(string.format("roll:%d:%s", toU32(seed), attribute))).nextBasisPoints();
}

/** Roll a bot: tier, then a model of that tier, then size and variant. */
export function rollBot(seed: number, tables: RollTables): BotRoll {
	const rarity = pickWeighted(tables.rarity, attributeRoll(seed, "rarity")).id;
	const models = tables.models[rarity];
	if (models === undefined) error(`collection: no models for rarity ${rarity}`, 2);
	return {
		rarity,
		model: pickWeighted(models, attributeRoll(seed, "model")).id,
		size: pickWeighted(tables.sizes, attributeRoll(seed, "size")).id,
		variant: pickWeighted(tables.variants, attributeRoll(seed, "variant")).id,
	};
}

/**
 * SEAM: where spawn-roll seeds come from. The default (createSeedSource) hashes a per-server
 * secret with a counter. Only the server holds the secret, so clients cannot predict rolls.
 */
export interface RollSeedSource {
	nextSeed(): number;
}

/** Seeds hash32("rollseed:<secret>:<n>") for n = 1, 2, 3... */
export function createSeedSource(secret: number): RollSeedSource {
	const key = toU32(secret);
	let counter = 0;
	return {
		nextSeed() {
			counter += 1;
			return hash32(string.format("rollseed:%d:%d", key, counter));
		},
	};
}
