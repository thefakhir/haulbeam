// BOLT-9 and daily reward content validation and codegen (Node, node:test through tsx), and the
// anti-cheat edits of scripts/ops-config.sh (tools/liveConfig.ts).
// Run: scripts/test-file.sh tests/node/bolt9.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readRawBolt9, validateBolt9 } from "../../content/bolt9";
import { loadContent } from "../../content/validate";
import { GENERATED_BOLT9_PATH, renderBolt9 } from "../../tools/codegen-bolt9";
import { applyEdit, describeConfig, parseEditArgs } from "../../tools/liveConfig";
import type { Bolt9Content } from "../../tools/schema/bolt9";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);

function raw(): Bolt9Content {
	return JSON.parse(JSON.stringify(readRawBolt9(contentDir))) as Bolt9Content;
}

function expectErrors(input: unknown, fragment: string): void {
	const r = validateBolt9(input, content);
	assert.equal(r.ok, false, `expected an error containing "${fragment}"`);
	if (!r.ok) assert.ok(r.errors.some((e) => e.includes(fragment)), `no error contains "${fragment}":\n${r.errors.join("\n")}`);
}

describe("bolt9.json5", () => {
	it("is valid and the committed generated file is up to date", () => {
		const r = validateBolt9(raw(), content);
		assert.ok(r.ok, r.ok ? "" : r.errors.join("\n"));
		assert.equal(readFileSync(join(root, GENERATED_BOLT9_PATH), "utf8"), renderBolt9(r.bolt9));
	});
	it("starts BOLT-9 at par x 1.15 with 3 s of think time", () => {
		const b = raw();
		assert.equal(b.pace.parMultiplierBp, 11500);
		assert.equal(b.pace.thinkSeconds.easy, 3);
	});
	it("refuses Scrap tiers that do not start at 0, fall, or pass the cap", () => {
		const a = raw();
		a.reward.scrapTiers[0]!.minBeamPower = 5;
		expectErrors(a, "start at minBeamPower 0");
		const b = raw();
		b.reward.scrapTiers[1]!.scrap = 1;
		expectErrors(b, "must not fall");
		const c = raw();
		c.reward.capScrap = 100;
		expectErrors(c, "above capScrap");
	});
	it("refuses a daily reward that would pass 2^53 over the simulated years", () => {
		const a = raw();
		a.reward.capScrap = 2 ** 52;
		for (const t of a.reward.scrapTiers) t.scrap = 1;
		expectErrors(a, "not below 2^53");
	});
	it("needs rising streak tiers, distinct trails and exactly one line per stamp", () => {
		const a = raw();
		a.streakTiers[1]!.days = 3;
		expectErrors(a, "days must rise");
		const b = raw();
		b.streakTiers[1]!.trail = b.streakTiers[0]!.trail;
		expectErrors(b, "used twice");
		const c = raw();
		delete c.lines.streak["7"];
		expectErrors(c, "no line for the 7-day stamp");
		const d = raw();
		d.lines.streak["5"] = "Five.";
		expectErrors(d, "no streak tier has 5 days");
	});
	it("keeps the suspicious share at or above the refusal share, and thresholds in range", () => {
		const a = raw();
		a.antiCheat.floorSuspiciousBp = 8000;
		expectErrors(a, "floorSuspiciousBp must not be below floorRejectBp");
		const b = raw();
		b.antiCheat.speedFlagStuds = 10;
		expectErrors(b, "antiCheat.speedFlagStuds");
	});
	it("refuses free text: lines are short fixed strings", () => {
		const a = raw();
		a.lines.start = ["x".repeat(200)];
		expectErrors(a, "lines.start");
	});
});

describe("ops-config anticheat", () => {
	const OPTS = { now: 1_800_000_000, contentVersion: 3, flagNames: ["debug.grant"] };
	it("sets and clears an override", () => {
		const a = applyEdit(undefined, parseEditArgs(["anticheat", "floorRejectBp", "9000"]), OPTS);
		assert.deepEqual(a["antiCheat"], { floorRejectBp: 9000 });
		const b = applyEdit(a, parseEditArgs(["anticheat", "floorRejectBp", "default"]), OPTS);
		assert.deepEqual(b["antiCheat"], {});
		assert.match(describeConfig(a), /floorRejectBp = 9000/);
	});
	it("refuses an unknown key or a value out of range", () => {
		assert.throws(() => applyEdit(undefined, parseEditArgs(["anticheat", "nope", "1"]), OPTS), /unknown anti-cheat key/);
		assert.throws(() => applyEdit(undefined, parseEditArgs(["anticheat", "speedFlagStuds", "5"]), OPTS), /from 16 to 100/);
		assert.throws(() => parseEditArgs(["anticheat", "speedFlagStuds", "1.5"]), /whole number/);
	});
	it("refuses a stored value that is out of range", () => {
		assert.throws(() => applyEdit({ antiCheat: { graceSamples: 0 } }, { kind: "flag", name: "debug.grant", value: true }, OPTS), /graceSamples/);
	});
});
