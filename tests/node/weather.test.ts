// Weather and mutation content (slice 6) validation and codegen specs, in Node (zod and the
// codegen only run at build time). Run: scripts/test-file.sh tests/node/weather.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readRawContent, validateContent } from "../../content/validate";
import { WEATHER_GENERATED_PATH, renderWeather } from "../../tools/codegenWeather";
import { COLLECTION_GENERATED_PATH, renderCollection } from "../../tools/codegenCollection";
import type { Content } from "../../tools/schema/content";

const root = resolve(__dirname, "../..");

function committedContent(): Content {
	const result = validateContent(readRawContent(join(root, "content")));
	if (!result.ok) assert.fail(result.errors.join("\n"));
	return result.content;
}

type Entry = { id: string; weight: number };
interface Raw {
	weathers: {
		weathers: Array<Record<string, unknown>>;
		tables: Record<string, { slotSeconds: number; windowSeconds: number; weights: Entry[]; rules: Array<Record<string, unknown>> }>;
		versions: Array<{ effectiveFrom: number; table: string }>;
	};
	mutations: { capBp: number; mutations: Array<Record<string, unknown>>; base: Entry[]; boosted: Record<string, Entry[]> };
	spawns: { zones: unknown[]; scheduled?: Array<{ effectiveFrom: number; zones: unknown[] }> };
	[key: string]: unknown;
}

function rawCopy(): Raw {
	return JSON.parse(JSON.stringify(committedContent())) as Raw;
}

function entry(rows: Entry[], id: string): Entry {
	const row = rows.find((r) => r.id === id);
	assert.ok(row, `no entry ${id}`);
	return row;
}

function expectErrors(raw: unknown, ...fragments: string[]): void {
	const result = validateContent(raw);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

interface Palette {
	mutations: Record<string, { aura: string; shell?: string; bonusPct: number }>;
	weather: Record<string, string | null>;
}

/** palette.json keys are camelCase; content ids are snake_case. */
function camel(id: string): string {
	return id.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

describe("weather content passes", () => {
	it("accepts the committed content", () => {
		const c = committedContent();
		assert.equal(c.weathers.versions[0]?.table, "launch_week");
		assert.equal(c.mutations.base.reduce((s, e) => s + e.weight, 0), 10000);
	});
	it("matches art/design/palette.json: mutation auras, the Void shell, bonuses and weather colours", () => {
		const palette = JSON.parse(readFileSync(join(root, "art/design/palette.json"), "utf8")) as Palette;
		const c = committedContent();
		for (const m of c.mutations.mutations) {
			const p = palette.mutations[camel(m.id)];
			assert.ok(p, `palette.json has no mutation ${m.id}`);
			assert.equal(m.auraHex.toUpperCase(), p.aura.toUpperCase(), `${m.id} aura`);
			assert.equal(m.bonusBp, p.bonusPct * 100, `${m.id} bonus`);
			if (p.shell !== undefined) assert.equal(m.shellHex?.toUpperCase(), p.shell.toUpperCase(), `${m.id} shell`);
		}
		for (const w of c.weathers.weathers) {
			const hex = palette.weather[camel(w.id)];
			assert.ok(hex !== undefined, `palette.json has no weather ${w.id}`);
			assert.equal(w.colorHex?.toUpperCase(), hex === null ? undefined : hex.toUpperCase(), `${w.id} colour`);
		}
	});
	it("generates the weather and collection modules byte for byte", () => {
		const c = committedContent();
		assert.equal(readFileSync(join(root, WEATHER_GENERATED_PATH), "utf8"), renderWeather(c));
		assert.equal(readFileSync(join(root, COLLECTION_GENERATED_PATH), "utf8"), renderCollection(c));
		assert.equal(renderWeather(c), renderWeather(c));
	});
});

describe("weather content fails", () => {
	it("on a weather table that does not sum to 10,000", () => {
		const raw = rawCopy();
		entry(raw.weathers.tables.launch_week!.weights, "clear").weight = 3600;
		expectErrors(raw, "weathers.tables.launch_week.weights: weights sum to 9900");
	});
	it("on a prime-time table that does not sum to 10,000", () => {
		const raw = rawCopy();
		const rule = raw.weathers.tables.standard!.rules[1] as { weights: Entry[] };
		entry(rule.weights, "cryo_drift").weight = 2858;
		expectErrors(raw, "weathers.tables.standard.rules.1.weights: weights sum to 10001");
	});
	it("on a base mutation table that does not sum to 10,000", () => {
		const raw = rawCopy();
		entry(raw.mutations.base, "none").weight = 9301;
		expectErrors(raw, "mutations.base: weights sum to 10001");
	});
	it("on a boosted table that is not the base times the multiplier", () => {
		const raw = rawCopy();
		const ion = raw.mutations.boosted.ion_storm!;
		entry(ion, "ionized").weight = 370;
		entry(ion, "none").weight = 9050;
		expectErrors(raw, "mutations.boosted.ion_storm: ionized has weight 370, expected 360");
	});
	it("on a boosted table that does not sum to 10,000", () => {
		const raw = rawCopy();
		entry(raw.mutations.boosted.cryo_drift!, "none").weight = 8000;
		expectErrors(raw, "mutations.boosted.cryo_drift: weights sum to 9200");
	});
	it("on a boosting weather with no boosted table", () => {
		const raw = rawCopy();
		delete raw.mutations.boosted.solar_flare;
		expectErrors(raw, "mutations.boosted.solar_flare: missing");
	});
	it("on Echo (not spawnable) in the roll table", () => {
		const raw = rawCopy();
		raw.mutations.base.push({ id: "echo", weight: 0 });
		expectErrors(raw, "mutations.base: ids must be");
	});
	it("on a cap above the economy simulation's", () => {
		const raw = rawCopy();
		raw.mutations.capBp = 40000;
		expectErrors(raw, "mutations.capBp (40000) is above economy.sim.maxMutationBp");
	});
	it("on a slot length that does not divide an hour", () => {
		const raw = rawCopy();
		raw.weathers.tables.launch_week!.slotSeconds = 700;
		expectErrors(raw, "slotSeconds 700 does not divide 3600");
	});
	it("on a version that is not on a whole hour or not in order", () => {
		const raw = rawCopy();
		raw.weathers.versions.push({ effectiveFrom: 1800000123, table: "standard" });
		expectErrors(raw, "weathers.versions.1: effectiveFrom must fall on a whole UTC hour");
		const raw2 = rawCopy();
		raw2.weathers.versions.push({ effectiveFrom: 0, table: "standard" });
		expectErrors(raw2, "weathers.versions.1: effectiveFrom must be after the version before");
	});
	it("on a version naming an unknown table", () => {
		const raw = rawCopy();
		raw.weathers.versions.push({ effectiveFrom: 1800000000 + 2400, table: "monsoon" });
		expectErrors(raw, "unknown table monsoon");
	});
	it("on a rule with both fixed and weights", () => {
		const raw = rawCopy();
		const rule = raw.weathers.tables.launch_week!.rules[0] as Record<string, unknown>;
		rule.weights = raw.weathers.tables.launch_week!.weights;
		expectErrors(raw, "give exactly one of fixed or weights");
	});
	it("on a scheduled spawn version off the hour or with other zones", () => {
		const raw = rawCopy();
		raw.spawns.scheduled = [{ effectiveFrom: 1800000123, zones: raw.spawns.zones.slice(0, 1) }];
		expectErrors(raw, "spawns.scheduled.0: effectiveFrom must fall on a whole UTC hour", "spawns.scheduled.0: must list the zones");
	});
	it("emits a scheduled spawn version into SPAWN_VERSIONS", () => {
		const raw = rawCopy();
		raw.spawns.scheduled = [{ effectiveFrom: 1800003600, zones: raw.spawns.zones }];
		const result = validateContent(raw);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
		if (!result.ok) return;
		assert.match(renderCollection(result.content), /\{ effectiveFrom: 1800003600, zones: \[/);
	});
});
