// Roll tables: what a spawn roll draws from. The base tables come straight from content; later
// slices swap the source (see RollTableSource). Pure: no Roblox services.
import { versionIndexAt } from "@haulbeam/utc-schedule";
import { RARITIES, SIZES, SPAWN_VERSIONS, VARIANTS } from "shared/content/generatedCollection";
import type { ModelId, RarityId, SizeId, SpawnZoneId, VariantId } from "shared/content/generatedCollection";
import type { MutationRollId } from "shared/content/generatedWeather";

/** One entry of a basis-point table. Rows from content fit this shape as they are. */
export interface WeightedId<T extends string> {
	readonly id: T;
	readonly weight: number;
}

/** Everything one roll needs. Each table sums to 10,000 bp; order is the roll contract. */
export interface RollTables {
	readonly rarity: ReadonlyArray<WeightedId<RarityId>>;
	/** Per tier, the models of that tier that can spawn here. */
	readonly models: { readonly [K in RarityId]?: ReadonlyArray<WeightedId<ModelId>> };
	readonly sizes: ReadonlyArray<WeightedId<SizeId>>;
	readonly variants: ReadonlyArray<WeightedId<VariantId>>;
	/**
	 * Slice 6: the mutation roll table ("none" plus mutations). Absent = no mutation roll; the
	 * weather source (shared/weather/rollSource.ts) adds the table in force at spawn time.
	 */
	readonly mutations?: ReadonlyArray<WeightedId<MutationRollId>>;
	/** Shown by the odds viewer above the tables, e.g. "Tutorial bonus" (slice 8). */
	readonly label?: string;
}

/** Where and when a wreck spawns. `now` is server time in seconds (effective-dated tables, slice 6). */
export interface RollContext {
	readonly zone: SpawnZoneId;
	readonly now: number;
}

/**
 * SEAM: which tables a roll uses. The default returns the base tables for the zone.
 * Slice 5 adds zones (content only), slice 6 effective-dated and boosted tables, slice 8 the
 * tutorial roll, slice 12 Bonus Storm. The odds viewer reads the same source, so it stays truthful.
 */
export interface RollTableSource {
	tablesFor(context: RollContext): RollTables;
}

/**
 * The base (unboosted) tables for a zone, from content, with the spawn-table version in force at
 * `now` (unix seconds; the first version when omitted). Errors on a zone with no spawn table.
 */
export function baseTables(zone: SpawnZoneId, now?: number): RollTables {
	const version = SPAWN_VERSIONS[now === undefined ? 0 : versionIndexAt(SPAWN_VERSIONS, now)];
	for (const spawn of version.zones) {
		if (spawn.zone === zone) {
			return { rarity: RARITIES, models: spawn.models, sizes: SIZES, variants: VARIANTS };
		}
	}
	error(`collection: no spawn table for zone ${zone}`, 2);
}

/** The base RollTableSource: the spawn tables in force at the time, with no mutation roll. */
export const baseRollTableSource: RollTableSource = {
	tablesFor(context) {
		return baseTables(context.zone, context.now);
	},
};
