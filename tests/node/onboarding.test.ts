// First-session content (content/onboarding.json5): validation, the cross-file rules and the
// codegen drift check (Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/onboarding.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { loadContent } from "../../content/validate";
import { decommissionThreshold, readMutationRows, readRawOnboarding, validateOnboarding } from "../../content/onboarding";
import { GENERATED_ONBOARDING_PATH, renderOnboarding } from "../../tools/codegen-onboarding";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);
const mutations = readMutationRows(contentDir);

type Raw = {
	firstWreck: { wreckType: string; aheadStuds: number };
	firstCatch: { model: string; size: string; variant: string; mutations: Array<{ id: string; displayName: string }> };
	rare: { wreckType: string; model: string; minBeamPower: number };
	firstUpgrade: { upgrade: string; minCost: number };
	decommission: { thresholdBase: number; growthBp: number; maxCount: number };
	[key: string]: unknown;
};

function raw(): Raw {
	return JSON.parse(JSON.stringify(readRawOnboarding(contentDir))) as Raw;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateOnboarding(input, content, mutations);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

describe("onboarding validation passes", () => {
	it("accepts the committed file", () => {
		const result = validateOnboarding(raw(), content, mutations);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
	});
	it("checks the scripted mutation against the mutation table once it exists", () => {
		const table = [{ id: "frosted", displayName: "Frosted" }];
		assert.ok(validateOnboarding(raw(), content, table).ok);
		const wrongName = [{ id: "frosted", displayName: "Icy" }];
		const result = validateOnboarding(raw(), content, wrongName);
		assert.equal(result.ok, false);
		const missing = validateOnboarding(raw(), content, []);
		assert.equal(missing.ok, false);
	});
});

describe("onboarding validation rejects", () => {
	it("unknown ids", () => {
		const r = raw();
		r.firstWreck.wreckType = "space_whale";
		r.firstCatch.model = "nebula_moth";
		r.firstCatch.size = "giant";
		r.firstUpgrade.upgrade = "warp_drive";
		expectErrors(r, "firstWreck.wreckType", "firstCatch.model", "firstCatch.size", "firstUpgrade.upgrade");
	});
	it("a Rare that is not a Rare, or does not spawn in the Dock Ring", () => {
		const r = raw();
		r.rare.model = "scuttler_rustback";
		expectErrors(r, "not a Rare");
		const r2 = raw();
		r2.rare.model = "orbiter_halo";
		expectErrors(r2, "does not spawn in dock_ring");
	});
	it("a Rare wall the first tow already clears, or one charge cannot reach", () => {
		const r = raw();
		r.rare.minBeamPower = 1;
		expectErrors(r, "Capacitor beat never happens");
		const r2 = raw();
		r2.rare.minBeamPower = 50;
		expectErrors(r2, "more than one perfect Capacitor charge");
	});
	it("a first-upgrade floor above the list price", () => {
		const r = raw();
		r.firstUpgrade.minCost = 1_000_000;
		expectErrors(r, "above the first level's price");
	});
	it("a mutation listed twice, an extra key and a bad number", () => {
		const r = raw();
		r.firstCatch.mutations.push({ id: "frosted", displayName: "Frosted" });
		expectErrors(r, "listed twice");
		const r2 = raw();
		r2.surprise = 1;
		expectErrors(r2, "onboarding");
		const r3 = raw();
		r3.firstWreck.aheadStuds = -6;
		expectErrors(r3, "firstWreck.aheadStuds");
	});
	it("a Decommission threshold that reaches 2^53", () => {
		const r = raw();
		r.decommission.growthBp = 1_000_000;
		r.decommission.maxCount = 100;
		expectErrors(r, "2^53");
	});
});

describe("onboarding codegen", () => {
	it("the committed generated file is up to date", () => {
		const result = validateOnboarding(raw(), content, mutations);
		assert.ok(result.ok);
		assert.equal(readFileSync(join(root, GENERATED_ONBOARDING_PATH), "utf8"), renderOnboarding(result.onboarding));
	});
	it("the threshold steps match the game's integer steps", () => {
		assert.equal(decommissionThreshold(250000, 22000, 0), 250000);
		assert.equal(decommissionThreshold(250000, 22000, 1), 550000);
		assert.equal(decommissionThreshold(250000, 22000, 2), 1210000);
	});
});
