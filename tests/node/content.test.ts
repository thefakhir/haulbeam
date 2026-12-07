// Content validation and codegen specs. They run in Node (node:test through tsx), not Lune,
// because zod and the codegen only run in Node at build time and never ship to Roblox.
// Run: scripts/test-file.sh tests/node/content.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SAFE_LIMIT, economySim, readRawContent, validateContent } from "../../content/validate";
import { GENERATED_PATH, isGeneratedUpToDate, renderGenerated } from "../../tools/codegen";
import type { Content } from "../../tools/schema/content";

const root = resolve(__dirname, "../..");

function committedContent(): Content {
	const result = validateContent(readRawContent(join(root, "content")));
	if (!result.ok) assert.fail(result.errors.join("\n"));
	return result.content;
}

interface RawContent {
	tow: Record<string, unknown>;
	wrecks: { wrecks: Array<Record<string, unknown>> };
	bots: { rarities: Array<Record<string, unknown>>; models: Array<Record<string, unknown>>; placeholder: Record<string, unknown> };
	economy: { baseByRarity: Record<string, unknown>; sim: Record<string, unknown> } & Record<string, unknown>;
	dock: Record<string, unknown>;
	flags: { flags: Record<string, unknown> } & Record<string, unknown>;
	training: {
		massBands: Array<Record<string, unknown>>;
		speedCurve: Array<Record<string, unknown>>;
		capacitor: Record<string, unknown>;
	} & Record<string, unknown>;
	upgrades: { upgrades: Array<{ id: string; levels: Array<{ cost: number; value: number }> } & Record<string, unknown>> };
}

/** A deep copy of the committed content as plain JSON, for specs to break. */
function rawCopy(): RawContent {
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
		assert.equal(content.wrecks.wrecks.length, 3);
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

describe("fleet and economy content", () => {
	it("passes the economy simulation with every amount below 2^53", () => {
		const sim = economySim(committedContent());
		assert.deepEqual(sim.errors, []);
		assert.ok(sim.maxBalance < SAFE_LIMIT);
		assert.ok(sim.maxRateBp > 0);
		assert.ok(sim.maxOfflineClaim > 0);
	});
	it("fails the simulation when a base rate could overflow 2^53", () => {
		const raw = rawCopy();
		raw.economy.baseByRarity.L = 1e12;
		expectErrors(raw, "economy sim:");
	});
	it("fails on a placeholder model that does not exist", () => {
		const raw = rawCopy();
		raw.bots.placeholder.model = "no_such_bot";
		expectErrors(raw, "bots.placeholder.model");
	});
	it("fails on a bot the grammar would build with more than 12 parts", () => {
		const raw = rawCopy();
		const model = raw.bots.models[0];
		assert.ok(model);
		model.legs = 6;
		expectErrors(raw, "would build 14 parts");
	});
	it("fails on more pads than the simulation covers", () => {
		const raw = rawCopy();
		raw.dock.padCount = 13;
		expectErrors(raw, "dock.padCount (13) is above economy.sim.maxPads");
	});
	it("fails on an offline share above 100%", () => {
		const raw = rawCopy();
		raw.economy.offlineRateBp = 10001;
		expectErrors(raw, "economy.offlineRateBp");
	});
	it("fails on a fractional base rate", () => {
		const raw = rawCopy();
		raw.economy.baseByRarity.C = 1.5;
		expectErrors(raw, "economy.baseByRarity.C");
	});
	it("fails on an unknown flag", () => {
		const raw = rawCopy();
		raw.flags.flags["debug.everything"] = true;
		expectErrors(raw, "debug.everything");
	});
	it("lists only the TEST universe for debug commands, never PROD", () => {
		const ids = committedContent().flags.debugUniverseIds;
		assert.ok(ids.length <= 1, "debugUniverseIds holds the TEST universe only");
		// The universe ids are public values in the committed .envrc (empty on some branches).
		const envrc = (() => {
			try {
				return readFileSync(join(root, ".envrc"), "utf8");
			} catch {
				return "";
			}
		})();
		const idOf = (name: string): number | undefined => {
			const m = new RegExp(`^export ${name}=["']?(\\d+)["']?\\s*$`, "m").exec(envrc);
			const v = m?.[1] ?? process.env[name];
			return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
		};
		const prod = idOf("HB_PROD_UNIVERSE_ID");
		const test = idOf("HB_TEST_UNIVERSE_ID");
		if (prod !== undefined) assert.ok(!ids.includes(prod), "the PROD universe must never allow debug commands");
		if (test !== undefined) assert.deepEqual(ids, [test]);
	});
});

describe("weight and training content (slice 3)", () => {
	it("fails when wreck spawn weights do not sum to 10000", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[0];
		assert.ok(wreck);
		wreck.spawnWeightBp = 5999;
		expectErrors(raw, "spawnWeightBp: weights sum to 9999, not 10000");
	});
	it("fails on a fractional spawn weight", () => {
		const raw = rawCopy();
		const wreck = raw.wrecks.wrecks[1];
		assert.ok(wreck);
		wreck.spawnWeightBp = 2800.5;
		expectErrors(raw, "wrecks.wrecks.1.spawnWeightBp");
	});
	it("fails when mass bands do not rise or stop short of the mass clamp", () => {
		const raw = rawCopy();
		const band = raw.training.massBands[1];
		assert.ok(band);
		band.maxMass = 4;
		expectErrors(raw, "maxMass must be above the band before it");
		const raw2 = rawCopy();
		const last = raw2.training.massBands[2];
		assert.ok(last);
		last.maxMass = 30;
		expectErrors(raw2, "below tow.maxWreckMass");
	});
	it("fails when the speed curve falls or skips pull 0", () => {
		const raw = rawCopy();
		const point = raw.training.speedCurve[2];
		assert.ok(point);
		point.factorBp = 1000;
		expectErrors(raw, "factorBp must not fall");
		const raw2 = rawCopy();
		const first = raw2.training.speedCurve[0];
		assert.ok(first);
		first.pull = 0.1;
		expectErrors(raw2, "the first point must be at pull 0");
	});
	it("fails when the fastest tow would trip the overspeed clamp", () => {
		const raw = rawCopy();
		raw.tow.maxWreckSpeedStudsPerSecond = 20;
		expectErrors(raw, "the fastest tow");
	});
	it("fails when the hysteresis release is not below the overload line", () => {
		const raw = rawCopy();
		raw.tow.overloadReleaseTension = 1.2;
		expectErrors(raw, "overloadReleaseTension must be below");
	});
	it("fails when the Capacitor cap is below one perfect charge", () => {
		const raw = rawCopy();
		raw.training.capacitor.perMinuteCap = 3;
		expectErrors(raw, "perMinuteCap is below perfectGain");
	});
	it("fails when upgrade costs or values do not rise", () => {
		const raw = rawCopy();
		const speed = raw.upgrades.upgrades.find((u) => u.id === "tow_speed");
		assert.ok(speed && speed.levels[1]);
		speed.levels[1].cost = 10;
		expectErrors(raw, "upgrades.tow_speed.levels.1: cost must rise");
	});
	it("fails when Dock Pads goes past the simulated pad count", () => {
		const raw = rawCopy();
		const pads = raw.upgrades.upgrades.find((u) => u.id === "pad_slots");
		assert.ok(pads);
		pads.levels.push({ cost: 100000, value: 13 });
		expectErrors(raw, "above economy.sim.maxPads");
	});
	it("fails on an upgrade cost that is not whole", () => {
		const raw = rawCopy();
		const first = raw.upgrades.upgrades[0];
		assert.ok(first && first.levels[0]);
		first.levels[0].cost = 0.5;
		expectErrors(raw, "upgrades.upgrades.0.levels.0.cost");
	});
	it("fails on a missing upgrade", () => {
		const raw = rawCopy();
		raw.upgrades.upgrades.pop();
		expectErrors(raw, "upgrades.upgrades");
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
