// Rules across the collection content (slice 4) that the zod shapes cannot express.
// Node only, called from content/validate.ts. It cannot import @haulbeam/rng (roblox-ts code), so
// the basis-point sum is checked here again; tests/specs/collectionContent.spec.ts asserts the
// same tables with the package's checkBasisPoints in Lune.
import type { CollectionContent } from "../tools/schema/collection";

/** The collection content files, by key in Content. */
export const COLLECTION_FILES = {
	rarities: "rarities.json5",
	sizes: "sizes.json5",
	variants: "variants.json5",
	families: "families.json5",
	bots: "bots.json5",
	spawns: "spawns.json5",
} as const;

/** The total every basis-point table must sum to (same as @haulbeam/rng BASIS_POINTS_TOTAL). */
export const BASIS_POINTS_TOTAL = 10000;

/** Problems with one basis-point table, prefixed with where it is. Empty when it is valid. */
export function basisPointProblems(where: string, weights: ReadonlyArray<number>): string[] {
	if (weights.length === 0) return [`${where}: the table is empty`];
	const total = weights.reduce((sum, w) => sum + w, 0);
	return total === BASIS_POINTS_TOTAL ? [] : [`${where}: weights sum to ${total}, not ${BASIS_POINTS_TOTAL}`];
}

function duplicates(ids: ReadonlyArray<string>): string[] {
	const seen = new Set<string>();
	const dup = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) dup.add(id);
		seen.add(id);
	}
	return [...dup];
}

export function collectionChecks(c: CollectionContent): string[] {
	const errors: string[] = [];
	const { rarities, sizes, variants, families, bots, spawns } = c;

	// Every roll table sums to exactly 10,000 bp.
	errors.push(...basisPointProblems("rarities.rarities", rarities.rarities.map((r) => r.weight)));
	errors.push(...basisPointProblems("sizes.sizes", sizes.sizes.map((s) => s.weight)));
	errors.push(...basisPointProblems("variants.variants", variants.variants.map((v) => v.weight)));

	// Unique ids in every table.
	const tables: Array<[string, ReadonlyArray<string>]> = [
		["rarities.rarities", rarities.rarities.map((r) => r.id)],
		["sizes.sizes", sizes.sizes.map((s) => s.id)],
		["variants.variants", variants.variants.map((v) => v.id)],
		["families.families", families.families.map((f) => f.id)],
		["bots.models", bots.models.map((m) => m.id)],
		["spawns.zones", spawns.zones.map((z) => z.zone)],
	];
	for (const [where, ids] of tables) {
		for (const id of duplicates(ids)) errors.push(`${where}: duplicate id ${id}`);
	}

	// A profile stores a bot's size as its multiplier in bp, so no two sizes may share one.
	for (const bp of duplicates(sizes.sizes.map((s) => String(s.multiplierBp)))) {
		errors.push(`sizes.sizes: two sizes share multiplierBp ${bp}; a stored size could not be read back`);
	}

	// Sizes and variants are bitmask positions in the Registry (bit i = entry i): at most 30.
	// The 1.0x entries exist so an unrolled bot (slice 2's placeholder) has a valid value.
	if (!sizes.sizes.some((s) => s.multiplierBp === BASIS_POINTS_TOTAL)) {
		errors.push("sizes.sizes: no size has multiplierBp 10000 (1.0x)");
	}
	if (variants.variants[0]?.multiplierBp !== BASIS_POINTS_TOTAL) {
		errors.push("variants.variants: the first variant (the standard look) must have multiplierBp 10000 (1.0x)");
	}

	// Models refer to known families; siblings differ in their counted feature (bible 4.1).
	const familyIds = new Set(families.families.map((f) => f.id));
	const modelById = new Map(bots.models.map((m) => [m.id, m]));
	const featuresByFamily = new Map<string, Set<string>>();
	bots.models.forEach((m, i) => {
		const where = `bots.models.${i} (${m.id})`;
		if (!familyIds.has(m.family)) errors.push(`${where}: unknown family ${m.family}`);
		const features = featuresByFamily.get(m.family) ?? new Set<string>();
		if (features.has(m.feature)) errors.push(`${where}: feature "${m.feature}" repeats a sibling's`);
		features.add(m.feature);
		featuresByFamily.set(m.family, features);
	});

	// Spawn tables: each tier with a non-zero rarity weight has a model table summing to 10,000,
	// listing only models of that tier. Slice 6: the same for every scheduled version, which must
	// list the same zones in the same order, on whole hours, each later than the one before.
	const versions: Array<{ prefix: string; zones: CollectionContent["spawns"]["zones"] }> = [
		{ prefix: "spawns.zones", zones: spawns.zones },
	];
	const baseZones = spawns.zones.map((z) => z.zone).join(",");
	(spawns.scheduled ?? []).forEach((v, vi) => {
		const where = `spawns.scheduled.${vi}`;
		const before = (spawns.scheduled ?? [])[vi - 1]?.effectiveFrom ?? 0;
		if (v.effectiveFrom % 3600 !== 0) errors.push(`${where}: effectiveFrom must fall on a whole UTC hour`);
		if (v.effectiveFrom <= before) errors.push(`${where}: effectiveFrom must be after the version before`);
		if (v.zones.map((z) => z.zone).join(",") !== baseZones) errors.push(`${where}: must list the zones ${baseZones} in that order`);
		versions.push({ prefix: `${where}.zones`, zones: v.zones });
	});
	for (const version of versions) {
		version.zones.forEach((zone, zi) => {
			for (const rarity of rarities.rarities) {
				const where = `${version.prefix}.${zi} (${zone.zone}).models.${rarity.id}`;
				const entries = zone.models[rarity.id];
				if (entries === undefined) {
					if (rarity.weight > 0) errors.push(`${where}: missing, but rarity ${rarity.id} has weight ${rarity.weight}`);
					continue;
				}
				errors.push(...basisPointProblems(where, entries.map((e) => e.weight)));
				for (const id of duplicates(entries.map((e) => e.id))) errors.push(`${where}: duplicate model ${id}`);
				for (const entry of entries) {
					const model = modelById.get(entry.id);
					if (model === undefined) errors.push(`${where}: unknown model ${entry.id}`);
					else if (model.rarity !== rarity.id) {
						errors.push(`${where}: model ${entry.id} is ${model.rarity}, not ${rarity.id}`);
					}
				}
			}
		});
	}

	// Every model can spawn somewhere, or it could never be seen.
	const spawnable = new Set<string>();
	for (const zone of spawns.zones) {
		for (const entries of Object.values(zone.models)) {
			for (const e of entries ?? []) if (e.weight > 0) spawnable.add(e.id);
		}
	}
	for (const m of bots.models) {
		if (!spawnable.has(m.id)) errors.push(`bots.models (${m.id}): spawns in no zone`);
	}
	return errors;
}
