// Registry content validation and codegen (slice 7; Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/registry.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { colourDistance, neededFor, readRawRegistry, validateRegistry } from "../../content/registry";
import { loadContent } from "../../content/validate";
import { GENERATED_REGISTRY_PATH, renderRegistry } from "../../tools/codegen-registry";
import type { RegistryContent } from "../../tools/schema/registry";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);

type Raw = Record<string, unknown> & {
	pages: string[];
	denominator: number;
	stretchPages: Array<Record<string, unknown>>;
	cosmetics: Array<Record<string, unknown>>;
};

function raw(): Raw {
	return JSON.parse(JSON.stringify(readRawRegistry(contentDir))) as Raw;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateRegistry(input, content);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

describe("registry content", () => {
	it("is valid as committed", () => {
		const result = validateRegistry(raw(), content);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
	});

	it("asserts the models-only denominator of 25", () => {
		const r = raw();
		assert.equal(r.denominator, 25);
		r.denominator = 26;
		expectErrors(r, "registry.denominator: 26, but the pages hold 25 models");
	});

	it("a page for a family that does not exist, or a duplicate page, is refused", () => {
		const r = raw();
		r.pages.push("sentinels_x");
		expectErrors(r, "not a family in families.json5");
		const d = raw();
		d.pages.push("scuttlers");
		expectErrors(d, "duplicate page");
	});

	it("a family with models but no page is refused, even when the denominator still matches", () => {
		const first = content.bots.models[0]!;
		const extended = {
			...content,
			bots: { ...content.bots, models: [...content.bots.models, { ...first, id: "sentinel_x", family: "sentinels" }] },
		} as typeof content;
		const result = validateRegistry(raw(), extended);
		assert.equal(result.ok, false, "expected validation to fail");
		if (result.ok) return;
		assert.ok(
			result.errors.some((e) => e.includes("family sentinels has models in bots.json5 but no Registry page")),
			result.errors.join("\n"),
		);
		assert.ok(!result.errors.some((e) => e.includes("registry.denominator")), "the denominator alone would not catch it");
	});

	it("a stretch page cannot carry a reward (strict shape)", () => {
		const r = raw();
		r.stretchPages[0] = { ...r.stretchPages[0], reward: "beam_scuttlers" };
		expectErrors(r, "registry.stretchPages.0");
	});

	it("there is no mutation stretch page, so Echo and limited mutations never count", () => {
		const r = raw();
		r.stretchPages.push({ kind: "mutations", displayName: "Mutations" });
		expectErrors(r, "registry.stretchPages.2.kind");
	});

	it("needs exactly one beam colour per page and one banner", () => {
		const r = raw();
		r.cosmetics = r.cosmetics.filter((c) => c.id !== "beam_walkers");
		expectErrors(r, "page walkers needs exactly one beam cosmetic, has 0");
		const b = raw();
		b.cosmetics = b.cosmetics.filter((c) => c.slot !== "banner");
		expectErrors(b, "exactly one banner cosmetic is needed, found 0");
	});

	it("keeps beam colours clear of the default, strain and overload colours", () => {
		const r = raw();
		const beam = r.cosmetics[0]!;
		beam.mainHex = "#FFB030";
		expectErrors(r, "too close to the beam's strain colour");
		const c = raw();
		c.cosmetics[0]!.mainHex = "#3FF0F0";
		expectErrors(c, "too close to the beam's main colour");
		assert.ok(colourDistance("#000000", "#FFFFFF") > 440);
	});

	it("refuses cosmetic ids longer than a remote string", () => {
		const r = raw();
		r.cosmetics[0]!.id = "beam_" + "x".repeat(40);
		expectErrors(r, "registry.cosmetics.0.id");
	});

	it("computes 4 of 5 and 19 of 25 at 7500 bp", () => {
		assert.equal(neededFor(5, 7500), 4);
		assert.equal(neededFor(25, 7500), 19);
		const r = raw();
		r.familyThresholdBp = 10001;
		expectErrors(r, "registry.familyThresholdBp");
	});

	it("the committed generated file matches the content", () => {
		const result = validateRegistry(raw(), content);
		assert.ok(result.ok);
		const rendered = renderRegistry((result as { registry: RegistryContent }).registry, content);
		assert.equal(readFileSync(join(root, GENERATED_REGISTRY_PATH), "utf8"), rendered);
		assert.match(rendered, /denominator: 25,/);
	});
});
