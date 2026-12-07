// Spawn rolls: which model, rarity, size and variant a wreck reboots into. Made on the server at
// spawn from a server-only seed (never the drift seed, which clients see in the wreck feed).
// Pure and deterministic: same seed and tables, same roll. Uses @haulbeam/rng only.
import { hash32, Rng, pickWeighted, toU32 } from "@haulbeam/rng";
import type { ModelId, RarityId, SizeId, VariantId } from "shared/content/generatedCollection";
import type { MutationRollId, SpawnMutationId } from "shared/content/generatedWeather";
import { MUTATION_SETTINGS } from "shared/content/generatedWeather";
import { RollTables, WeightedId } from "./tables";

/** What a spawn roll decides. Rarity is the model's tier (kept here so callers need no lookup). */
export interface BotRoll {
	readonly model: ModelId;
	readonly rarity: RarityId;
	readonly size: SizeId;
	readonly variant: VariantId;
	/**
	 * Slice 6: mutations rolled at spawn, in roll order (none = empty). Absent on a roll made
	 * from tables without a mutation table, which reads as no mutations.
	 */
	readonly muts?: ReadonlyArray<SpawnMutationId>;
}

/**
 * The basis-point roll for one attribute: one xorshift32 step from hash32("roll:<seed>:<name>").
 * Each attribute has its own domain, so adding an attribute later (slice 6 mutations) never
 * shifts the existing ones, and the attributes are independent of each other.
 */
export function attributeRoll(seed: number, attribute: string): number {
	return new Rng(hash32(string.format("roll:%d:%s", toU32(seed), attribute))).nextBasisPoints();
}

/**
 * The mutation chain: roll the table once ("mut1"); on a mutation roll again ("mut2"), and on a
 * new mutation again ("mut3"), up to maxPerBot. "none" or a repeat ends the chain. Each roll has
 * its own attribute domain, so the other attributes of the same seed never move.
 */
export function rollMutations(seed: number, entries: ReadonlyArray<WeightedId<MutationRollId>>): Array<SpawnMutationId> {
	const out = new Array<SpawnMutationId>();
	for (let i = 1; i <= MUTATION_SETTINGS.maxPerBot; i++) {
		const id = pickWeighted(entries, attributeRoll(seed, `mut${i}`)).id;
		if (id === "none" || out.includes(id)) break;
		out.push(id);
	}
	return out;
}

/** Roll a bot: tier, then a model of that tier, then size and variant, then mutations. */
export function rollBot(seed: number, tables: RollTables): BotRoll {
	const rarity = pickWeighted(tables.rarity, attributeRoll(seed, "rarity")).id;
	const models = tables.models[rarity];
	if (models === undefined) error(`collection: no models for rarity ${rarity}`, 2);
	return {
		rarity,
		model: pickWeighted(models, attributeRoll(seed, "model")).id,
		size: pickWeighted(tables.sizes, attributeRoll(seed, "size")).id,
		variant: pickWeighted(tables.variants, attributeRoll(seed, "variant")).id,
		muts: tables.mutations !== undefined ? rollMutations(seed, tables.mutations) : undefined,
	};
}

/**
 * SEAM: where spawn-roll seeds come from. The server uses createDrawnSeedSource over one
 * long-lived Random object (server/services/Collection.ts): each seed hashes two fresh draws, so
 * no seed follows from a counter or from the public wreck id, and learning one roll says nothing
 * about the next. createSeedSource (a secret and a counter) stays for specs that need a fixed,
 * repeatable stream.
 */
export interface RollSeedSource {
	nextSeed(): number;
}

/**
 * Seeds hash32("rollseed:<secret>:<n>") for n = 1, 2, 3... Deterministic, for specs only: the
 * whole stream follows from a 32-bit secret, so a client that sees a few reveals and knows n (the
 * wreck ids count up with it) could search for the secret. Never use it on a live server.
 */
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

/**
 * Seeds hash32("rollseed:<a>:<b>") where a and b are two fresh values from `draw` (any
 * non-negative integers; the server passes a long-lived Random). Nothing in a seed depends on how
 * many seeds came before it, so a seed is only as guessable as the draw source's hidden state.
 */
export function createDrawnSeedSource(draw: () => number): RollSeedSource {
	return {
		nextSeed() {
			const a = toU32(draw());
			const b = toU32(draw());
			return hash32(string.format("rollseed:%d:%d", a, b));
		},
	};
}
