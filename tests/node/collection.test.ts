// Collection content (slice 4) validation and codegen specs, in Node (zod and the codegen only
// run at build time). Run: scripts/test-file.sh tests/node/collection.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readRawContent, validateContent } from "../../content/validate";
import { COLLECTION_GENERATED_PATH, renderCollection } from "../../tools/codegenCollection";
import type { Content } from "../../tools/schema/content";

const root = resolve(__dirname, "../..");

function committedContent(): Content {
	const result = validateContent(readRawContent(join(root, "content")));
	if (!result.ok) assert.fail(result.errors.join("\n"));
	return result.content;
}

type Row = Record<string, unknown>;
interface RawCollection {
	rarities: { rarities: Row[] };
	sizes: { sizes: Row[] };
	variants: { variants: Row[] };
	families: { families: Row[] };
	bots: { models: Row[] };
	spawns: { zones: Array<{ zone: string; models: Record<string, Array<{ id: string; weight: number }>> }> };
	[key: string]: unknown;
}

/** A deep copy of the committed content as plain JSON, for specs to break. */
function rawCopy(): RawCollection {
	return JSON.parse(JSON.stringify(committedContent())) as RawCollection;
}

function first<T>(rows: T[]): T {
	const row = rows[0];
	assert.ok(row !== undefined);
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

describe("collection content passes", () => {
	it("accepts the committed content", () => {
		const c = committedContent();
		assert.equal(c.bots.models.length, 25);
		assert.equal(c.rarities.rarities.reduce((s, r) => s + r.weight, 0), 10000);
		assert.equal(c.sizes.sizes.reduce((s, r) => s + r.weight, 0), 10000);
		assert.equal(c.variants.variants.reduce((s, r) => s + r.weight, 0), 10000);
	});
});

describe("collection content fails", () => {
	it("on a rarity table that does not sum to 10,000", () => {
		const raw = rawCopy();
		first(raw.rarities.rarities).weight = 5999;
		expectErrors(raw, "rarities.rarities: weights sum to 9999, not 10000");
	});
	it("on a size table that does not sum to 10,000", () => {
		const raw = rawCopy();
		first(raw.sizes.sizes).weight = 1501;
		expectErrors(raw, "sizes.sizes: weights sum to 10001");
	});
	it("on a variant table that does not sum to 10,000", () => {
		const raw = rawCopy();
		raw.variants.variants.pop();
		expectErrors(raw, "variants.variants: weights sum to 9980");
	});
	it("on a non-integer weight", () => {
		const raw = rawCopy();
		first(raw.sizes.sizes).weight = 1500.5;
		expectErrors(raw, "sizes.sizes.0.weight");
	});
	it("on a spawn tier table that does not sum to 10,000", () => {
		const raw = rawCopy();
		const common = first(raw.spawns.zones).models.C;
		assert.ok(common);
		first(common).weight = 4000;
		expectErrors(raw, "spawns.zones.0 (dock_ring).models.C: weights sum to 9000");
	});
	it("on a missing tier with a non-zero weight", () => {
		const raw = rawCopy();
		delete first(raw.spawns.zones).models.L;
		expectErrors(raw, "models.L: missing, but rarity L has weight 50");
	});
	it("on a model listed under the wrong tier", () => {
		const raw = rawCopy();
		const common = first(raw.spawns.zones).models.C;
		assert.ok(common);
		first(common).id = "walker_strider";
		expectErrors(raw, "model walker_strider is L, not C");
	});
	it("on an unknown model in a spawn table", () => {
		const raw = rawCopy();
		const rare = first(raw.spawns.zones).models.R;
		assert.ok(rare);
		first(rare).id = "nebula_moth";
		expectErrors(raw, "unknown model nebula_moth");
	});
	it("on a model of an unknown family", () => {
		const raw = rawCopy();
		first(raw.bots.models).family = "voidlings";
		expectErrors(raw, "unknown family voidlings");
	});
	it("on siblings with the same counted feature", () => {
		const raw = rawCopy();
		const models = raw.bots.models;
		assert.ok(models[1]);
		models[1].feature = first(models).feature;
		expectErrors(raw, "repeats a sibling's");
	});
	it("on an unknown rarity id", () => {
		const raw = rawCopy();
		first(raw.bots.models).rarity = "M";
		expectErrors(raw, "bots.models.0.rarity");
	});
	it("on a model that spawns nowhere", () => {
		const raw = rawCopy();
		raw.bots.models.push({ ...first(raw.bots.models), id: "scuttler_extra", feature: "10 legs" });
		expectErrors(raw, "bots.models (scuttler_extra): spawns in no zone");
	});
	it("on two sizes with the same multiplier", () => {
		const raw = rawCopy();
		const sizes = raw.sizes.sizes;
		assert.ok(sizes[1]);
		sizes[1].multiplierBp = first(sizes).multiplierBp;
		expectErrors(raw, "two sizes share multiplierBp 6000");
	});
	it("on a first variant that is not 1.0x", () => {
		const raw = rawCopy();
		first(raw.variants.variants).multiplierBp = 10500;
		expectErrors(raw, "the first variant (the standard look) must have multiplierBp 10000");
	});
	it("on a missing collection file", () => {
		const raw = rawCopy();
		const partial: Partial<RawCollection> = raw;
		delete partial.spawns;
		expectErrors(raw, "spawns");
	});
});

describe("collection codegen", () => {
	it("is deterministic", () => {
		assert.equal(renderCollection(committedContent()), renderCollection(committedContent()));
	});
	it("matches the committed generated file", () => {
		const committed = readFileSync(join(root, COLLECTION_GENERATED_PATH), "utf8");
		assert.equal(committed, renderCollection(committedContent()), "run scripts/content.sh");
	});
	it("emits no absolute paths or timestamps", () => {
		const text = renderCollection(committedContent());
		assert.doesNotMatch(text, /\/home\/|\/Users\/|[A-Z]:\\/);
		assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/);
		assert.ok(text.endsWith("\n"));
	});
});

describe("collection content agrees with the art design files", () => {
	interface Palette {
		families: Record<string, { models: Record<string, { primary: string; secondary: string }> }>;
		rarity: Record<string, string>;
	}
	interface RarityLooks {
		tiers: Record<string, { glowLerpToWhite: number; shell?: unknown; pulse?: unknown; pointLight?: unknown }> & {
			epic: { shell: { transparency: number; scale: number } };
			legendary: {
				pulse: { periodSeconds: number; glowLerpToWhite: [number, number] };
				pointLight: { brightness: number; brightnessPulse: [number, number]; rangeStudsPerHeightStud: number };
			};
		};
		models: Record<string, unknown>;
	}
	const read = (name: string): unknown => JSON.parse(readFileSync(join(root, "art", "design", name), "utf8"));
	const palette = () => read("palette.json") as Palette;
	const rarityLooks = () => read("rarity-looks.json") as RarityLooks;
	const TIER_NAMES: Record<string, string> = { C: "common", U: "uncommon", R: "rare", E: "epic", L: "legendary" };

	it("gives every model the primary and secondary from palette.json", () => {
		const families = palette().families;
		for (const row of committedContent().bots.models) {
			const short = row.id.slice(row.id.indexOf("_") + 1);
			const pair = families[row.family]?.models[short];
			assert.ok(pair, `palette.json has no pair for ${row.id}`);
			assert.equal(row.primaryHex, pair.primary, `${row.id} primary`);
			assert.equal(row.secondaryHex, pair.secondary, `${row.id} secondary`);
		}
	});
	it("uses the rarity colours from palette.json", () => {
		const rarity = palette().rarity;
		for (const r of committedContent().rarities.rarities) {
			assert.equal(r.colorHex, rarity[TIER_NAMES[r.id] ?? ""], `${r.id} colour`);
		}
	});
	it("has the look numbers of rarity-looks.json", () => {
		const looks = rarityLooks();
		const c = committedContent().rarities;
		for (const r of c.rarities) {
			const tier = looks.tiers[TIER_NAMES[r.id] ?? ""];
			assert.ok(tier, `rarity-looks.json has no tier for ${r.id}`);
			assert.equal(r.look.glowLerpToWhite, tier.glowLerpToWhite, `${r.id} glowLerpToWhite`);
			assert.equal(r.look.shell, tier.shell !== undefined, `${r.id} shell`);
			assert.equal(r.look.pulse, tier.pulse !== undefined, `${r.id} pulse`);
			assert.equal(r.look.pointLight, tier.pointLight !== undefined, `${r.id} pointLight`);
		}
		const shell = looks.tiers.epic.shell;
		assert.equal(c.epicShellOpacity, 1 - shell.transparency);
		assert.equal(c.epicShellScale, shell.scale);
		const pulse = looks.tiers.legendary.pulse;
		assert.equal(c.legendaryPulseSeconds, pulse.periodSeconds);
		assert.equal(c.legendaryPulseLerpToWhite, pulse.glowLerpToWhite[1]);
		assert.ok(c.legendaryPulseLerpToWhite <= 0.3);
		const light = looks.tiers.legendary.pointLight;
		assert.equal(c.legendaryLightBrightness, light.brightness);
		assert.equal(c.legendaryLightBrightnessLow, light.brightnessPulse[0]);
		assert.equal(c.legendaryLightRangePerHeight, light.rangeStudsPerHeightStud);
	});
	it("has a rarity-looks.json entry for every model", () => {
		const looks = rarityLooks();
		for (const row of committedContent().bots.models) assert.ok(looks.models[row.id], row.id);
	});
});
