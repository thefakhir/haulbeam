// Content validation and codegen specs. They run in Node (node:test through tsx), not Lune,
// because zod and the codegen only run in Node at build time and never ship to Roblox.
// Run: scripts/test-file.sh tests/node/content.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readRawContent, validateContent } from "../../content/validate";
import { GENERATED_PATH, isGeneratedUpToDate, renderGenerated } from "../../tools/codegen";
import type { Content } from "../../tools/schema/content";

const root = resolve(__dirname, "../..");

function committedContent(): Content {
	const result = validateContent(readRawContent(join(root, "content")));
	if (!result.ok) assert.fail(result.errors.join("\n"));
	return result.content;
}

/** A deep copy of the committed content as plain JSON, for specs to break. */
function rawCopy(): { tow: Record<string, unknown>; wrecks: { wrecks: Array<Record<string, unknown>> } } {
	return JSON.parse(JSON.stringify(committedContent()));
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

describe("content validation passes", () => {
	it("accepts the committed content", () => {
		const content = committedContent();
		assert.equal(content.wrecks.wrecks.length, 1);
		assert.equal(content.wrecks.wrecks[0]?.id, "hull_fragment");
	});
});

describe("content validation fails", () => {
	it("on a missing field", () => {
		const raw = rawCopy();
		delete raw.tow.beamLengthStuds;
		expectErrors(raw, "tow.beamLengthStuds");
	});
	it("on a missing file", () => {
		const raw = rawCopy();
		expectErrors({ tow: raw.tow }, "wrecks");
	});
	it("on a wrong type", () => {
		const raw = rawCopy();
		raw.tow.towSpeedStudsPerSecond = "fast";
		expectErrors(raw, "tow.towSpeedStudsPerSecond");
	});
	it("on a negative distance", () => {
		const raw = rawCopy();
		raw.tow.lockSlackStuds = -1;
		expectErrors(raw, "tow.lockSlackStuds");
	});
	it("on a zero speed", () => {
		const raw = rawCopy();
		raw.tow.towSpeedStudsPerSecond = 0;
		expectErrors(raw, "tow.towSpeedStudsPerSecond");
	});
	it("on an elapsed-time factor above 1", () => {
		const raw = rawCopy();
		raw.tow.minElapsedTimeFactor = 1.2;
		expectErrors(raw, "tow.minElapsedTimeFactor");
	});
	it("on an unknown key (a typo)", () => {
		const raw = rawCopy();
		raw.tow.beamLenghtStuds = 25;
		expectErrors(raw, "beamLenghtStuds");
	});
	it("on min mass above max mass", () => {
		const raw = rawCopy();
		raw.tow.minWreckMass = 60;
		expectErrors(raw, "tow.minWreckMass (60) is above tow.maxWreckMass");
	});
	it("on a velocity clamp below tow speed", () => {
		const raw = rawCopy();
		raw.tow.maxWreckSpeedStudsPerSecond = 10;
		expectErrors(raw, "tow.maxWreckSpeedStudsPerSecond (10) is below");
	});
	it("on a wreck mass outside the clamp", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[0];
		assert.ok(wreck);
		wreck.mass = 500;
		expectErrors(raw, "wrecks.wrecks.0 (hull_fragment): mass 500 is outside");
	});
	it("on a duplicate wreck id", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[0];
		assert.ok(wreck);
		raw.wrecks.wrecks.push({ ...wreck });
		expectErrors(raw, "duplicate id");
	});
	it("on a wreck id that is not lower_snake_case", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[0];
		assert.ok(wreck);
		wreck.id = "Hull-Fragment";
		expectErrors(raw, "wrecks.wrecks.0.id");
	});
	it("on no wrecks at all", () => {
		const raw = rawCopy();
		raw.wrecks.wrecks = [];
		expectErrors(raw, "wrecks.wrecks");
	});
	it("on a bad colour", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[0];
		assert.ok(wreck);
		wreck.colorHex = "grey";
		expectErrors(raw, "wrecks.wrecks.0.colorHex");
	});
});

describe("codegen", () => {
	it("is deterministic", () => {
		const content = committedContent();
		assert.equal(renderGenerated(content), renderGenerated(committedContent()));
	});
	it("matches the committed generated file (the --check drift test)", () => {
		const committed = readFileSync(join(root, GENERATED_PATH), "utf8");
		assert.ok(isGeneratedUpToDate(committed, committedContent()), "run scripts/content.sh");
	});
	it("reports stale output after a content change", () => {
		const committed = readFileSync(join(root, GENERATED_PATH), "utf8");
		const changed = committedContent();
		changed.tow.towSpeedStudsPerSecond += 1;
		assert.equal(isGeneratedUpToDate(committed, changed), false);
	});
	it("emits no absolute paths or timestamps", () => {
		const text = renderGenerated(committedContent());
		assert.doesNotMatch(text, /\/home\/|\/Users\/|[A-Z]:\\/);
		assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/);
		assert.ok(text.endsWith("\n"));
	});
});
