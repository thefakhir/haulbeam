// Rules across the weather and mutation content (slice 6) that the zod shapes cannot express.
// Node only, called from content/validate.ts. Every roll table (the weather tables, their rule
// tables, the base mutation table and every boosted one) must be integer basis points summing to
// exactly 10,000; tests/specs/weather.spec.ts asserts the same generated tables with
// @haulbeam/rng's checkBasisPoints in Lune.
import type { Content } from "../tools/schema/content";
import { basisPointProblems } from "./collection";

/** The weather content files, by key in Content. */
export const WEATHER_FILES = {
	weathers: "weathers.json5",
	mutations: "mutations.json5",
} as const;

/** The id of the no-weather state and of the "no mutation" roll entry. */
export const CLEAR_ID = "clear";
export const NONE_ID = "none";

const HOUR = 3600;

function duplicates(ids: ReadonlyArray<string>): string[] {
	const seen = new Set<string>();
	const dup = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) dup.add(id);
		seen.add(id);
	}
	return [...dup];
}

function sameIds(where: string, got: ReadonlyArray<string>, want: ReadonlyArray<string>): string[] {
	if (got.length === want.length && got.every((id, i) => id === want[i])) return [];
	return [`${where}: ids must be ${want.join(", ")} in that order (got ${got.join(", ")})`];
}

export function weatherChecks(c: Content): string[] {
	const errors: string[] = [];
	const { weathers, mutations, economy } = c;

	// Mutations: unique ids, bonuses within the cap, the cap within the economy simulation.
	const mutationIds = mutations.mutations.map((m) => m.id);
	for (const id of duplicates(mutationIds)) errors.push(`mutations.mutations: duplicate id ${id}`);
	if (mutationIds.includes(NONE_ID)) errors.push(`mutations.mutations: "${NONE_ID}" is reserved for the roll tables`);
	if (mutations.capBp > economy.sim.maxMutationBp) {
		errors.push(`mutations.capBp (${mutations.capBp}) is above economy.sim.maxMutationBp (${economy.sim.maxMutationBp})`);
	}
	for (const m of mutations.mutations) {
		if (m.bonusBp > mutations.capBp) errors.push(`mutations.mutations (${m.id}): bonusBp is above capBp`);
	}

	// The base roll table: "none" first, then every spawnable mutation once, in content order.
	const spawnable = mutations.mutations.filter((m) => m.spawnable).map((m) => m.id);
	const rollIds = [NONE_ID, ...spawnable];
	errors.push(...sameIds("mutations.base", mutations.base.map((e) => e.id), rollIds));
	errors.push(...basisPointProblems("mutations.base", mutations.base.map((e) => e.weight)));

	// Weathers: unique ids, "clear" first with no boost, boosts name spawnable mutations.
	const weatherIds = weathers.weathers.map((w) => w.id);
	for (const id of duplicates(weatherIds)) errors.push(`weathers.weathers: duplicate id ${id}`);
	const clear = weathers.weathers[0];
	if (clear === undefined || clear.id !== CLEAR_ID || clear.boost !== undefined) {
		errors.push(`weathers.weathers: the first weather must be "${CLEAR_ID}" with no boost`);
	}
	const boosting = new Map<string, { mutation: string; multiplier: number }>();
	weathers.weathers.forEach((w, i) => {
		const where = `weathers.weathers.${i} (${w.id})`;
		if (w.boost === undefined) return;
		if (!spawnable.includes(w.boost.mutation)) errors.push(`${where}: boost names ${w.boost.mutation}, not a spawnable mutation`);
		if (w.colorHex === undefined) errors.push(`${where}: a boosting weather needs colorHex`);
		boosting.set(w.id, w.boost);
	});

	// Boosted tables: exactly one per boosting weather; each is the base table with the boosted
	// mutation's weight times the multiplier and "none" giving up the difference.
	const baseWeight = new Map(mutations.base.map((e) => [e.id, e.weight]));
	for (const key of Object.keys(mutations.boosted)) {
		if (!boosting.has(key)) errors.push(`mutations.boosted.${key}: no weather with that id boosts a mutation`);
	}
	for (const [weather, boost] of boosting) {
		const where = `mutations.boosted.${weather}`;
		const table = mutations.boosted[weather];
		if (table === undefined) {
			errors.push(`${where}: missing (weather ${weather} boosts ${boost.mutation})`);
			continue;
		}
		errors.push(...sameIds(where, table.map((e) => e.id), rollIds));
		errors.push(...basisPointProblems(where, table.map((e) => e.weight)));
		for (const entry of table) {
			if (entry.id === NONE_ID) continue;
			const base = baseWeight.get(entry.id) ?? 0;
			const want = entry.id === boost.mutation ? base * boost.multiplier : base;
			if (entry.weight !== want) {
				errors.push(`${where}: ${entry.id} has weight ${entry.weight}, expected ${want} (base ${base}${entry.id === boost.mutation ? ` x ${boost.multiplier}` : ""})`);
			}
		}
	}

	// Tables: weights over every weather in content order; slots on whole hours; rules valid.
	for (const [name, table] of Object.entries(weathers.tables)) {
		const where = `weathers.tables.${name}`;
		if (HOUR % table.slotSeconds !== 0) errors.push(`${where}: slotSeconds ${table.slotSeconds} does not divide 3600`);
		if (table.windowSeconds > table.slotSeconds) errors.push(`${where}: windowSeconds is longer than slotSeconds`);
		errors.push(...sameIds(`${where}.weights`, table.weights.map((e) => e.id), weatherIds));
		errors.push(...basisPointProblems(`${where}.weights`, table.weights.map((e) => e.weight)));
		const clearWeight = table.weights.find((e) => e.id === CLEAR_ID)?.weight ?? 0;
		if (clearWeight >= 10000) errors.push(`${where}.weights: the table never picks a weather`);
		table.rules.forEach((rule, i) => {
			const rw = `${where}.rules.${i}`;
			if ((rule.fixed === undefined) === (rule.weights === undefined)) {
				errors.push(`${rw}: give exactly one of fixed or weights`);
			}
			if (rule.fixed !== undefined && !weatherIds.includes(rule.fixed)) errors.push(`${rw}: unknown weather ${rule.fixed}`);
			if (rule.weights !== undefined) {
				errors.push(...sameIds(`${rw}.weights`, rule.weights.map((e) => e.id), weatherIds));
				errors.push(...basisPointProblems(`${rw}.weights`, rule.weights.map((e) => e.weight)));
			}
			for (const h of duplicates(rule.startHoursUtc.map(String))) errors.push(`${rw}: hour ${h} repeats`);
		});
	}

	// Versions: the first from 0, then strictly later, on whole hours, naming known tables.
	weathers.versions.forEach((v, i) => {
		const where = `weathers.versions.${i}`;
		if (i === 0 && v.effectiveFrom !== 0) errors.push(`${where}: the first version must take effect at 0`);
		if (v.effectiveFrom % HOUR !== 0) errors.push(`${where}: effectiveFrom must fall on a whole UTC hour`);
		const prev = weathers.versions[i - 1];
		if (prev !== undefined && v.effectiveFrom <= prev.effectiveFrom) errors.push(`${where}: effectiveFrom must be after the version before`);
		if (!(v.table in weathers.tables)) errors.push(`${where}: unknown table ${v.table}`);
	});
	return errors;
}
