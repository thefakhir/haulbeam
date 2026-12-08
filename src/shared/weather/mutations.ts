// Mutations: lookups, the roll table in force under each weather, the income term and the text
// the reveal card and odds viewer show. The roll itself lives with the other spawn rolls
// (shared/collection/roll.ts rollMutations). Pure: no Roblox services.
import {
	BoostingWeatherId,
	MUTATIONS,
	MUTATION_BASE_TABLE,
	MUTATION_BOOSTED_TABLES,
	MUTATION_SETTINGS,
	Mutation,
	MutationId,
	MutationRollId,
	WeatherId,
	WeightedEntry,
} from "shared/content/generatedWeather";
import { weatherOf } from "./schedule";

/** 10,000 bp = 1.0x. */
const BP_ONE = 10000;
/** The roll-table entry for "no mutation". */
export const NO_MUTATION: MutationRollId = "none";

const mutationById = new Map<MutationId, Mutation>();
for (const m of MUTATIONS) mutationById.set(m.id, m);

export function isMutationId(value: unknown): value is MutationId {
	return typeIs(value, "string") && mutationById.has(value as MutationId);
}

export function mutationOf(id: MutationId): Mutation {
	const m = mutationById.get(id);
	if (m === undefined) error(`mutation: unknown mutation ${id}`, 2);
	return m;
}

/** The mutation roll table in force while `weather` holds: its boosted table, or the base one. */
export function mutationTableFor(weather: WeatherId): ReadonlyArray<WeightedEntry<MutationRollId>> {
	const boosted = (MUTATION_BOOSTED_TABLES as { readonly [K in WeatherId]?: ReadonlyArray<WeightedEntry<MutationRollId>> })[
		weather
	];
	return boosted ?? MUTATION_BASE_TABLE;
}

/** True when `weather` boosts a mutation (has a boosted table). */
export function isBoostingWeather(weather: WeatherId): weather is BoostingWeatherId {
	return weatherOf(weather).boost !== undefined;
}

/** "Ionized x3" for a boosting weather; undefined for Clear. */
export function boostText(weather: WeatherId): string | undefined {
	const boost = weatherOf(weather).boost;
	if (boost === undefined) return undefined;
	return `${mutationOf(boost.mutation).displayName} x${boost.multiplier}`;
}

/**
 * The mutations a stored bot earns from: known ids only, each once, at most maxPerBot, in the
 * order stored. A save from a later build may hold an id this build lacks; it earns nothing
 * rather than stopping the income tick.
 */
export function countedMutations(muts: ReadonlyArray<string> | undefined): Array<MutationId> {
	const out = new Array<MutationId>();
	// A bot saved by hand or by an old build may lack the field; it has no mutations.
	if (!typeIs(muts, "table")) return out;
	for (const id of muts) {
		if (out.size() >= MUTATION_SETTINGS.maxPerBot) break;
		if (isMutationId(id) && !out.includes(id)) out.push(id);
	}
	return out;
}

/** The sum of a bot's mutation bonuses in bp, capped at capBp (30,000 = +300%). */
export function mutationBonusBp(muts: ReadonlyArray<string> | undefined): number {
	let total = 0;
	for (const id of countedMutations(muts)) total += mutationOf(id).bonusBp;
	return math.min(total, MUTATION_SETTINGS.capBp);
}

/** The mutation term of the income formula in bp: 10,000 + the capped bonus. */
export function mutationTermBp(muts: ReadonlyArray<string> | undefined): number {
	return BP_ONE + mutationBonusBp(muts);
}

/** "Frosted" or "Frosted + Ionized" for a list of mutation ids (unknown ids left out). */
export function mutationNames(muts: ReadonlyArray<string> | undefined): string {
	const names = new Array<string>();
	for (const id of countedMutations(muts)) names.push(mutationOf(id).displayName);
	return names.join(" + ");
}
