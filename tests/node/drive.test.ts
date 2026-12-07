// Salvage Drive content validation and codegen (Node, node:test through tsx): the fill time for
// one player is about 8 minutes, more players fill it faster, the reward stays below 2^53, and the
// Bonus Storm keeps every mutation table at exactly 10,000 basis points.
// Run: scripts/test-file.sh tests/node/drive.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { type OddsRow, fillMinutes, readMutationTables, readRawDrive, stormTable, targetFor, validateDrive } from "../../content/drive";
import { loadContent } from "../../content/validate";
import { GENERATED_DRIVE_PATH, renderDrive } from "../../tools/codegen-drive";
import type { DriveContent } from "../../tools/schema/drive";
import { STORM_FIXTURES } from "../specs/fixtures/stormTables";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);

function raw(): DriveContent {
	return JSON.parse(JSON.stringify(readRawDrive(contentDir))) as DriveContent;
}

function valid(): DriveContent {
	const r = validateDrive(raw(), content);
	assert.ok(r.ok, r.ok ? "" : r.errors.join("\n"));
	return r.drive;
}

function expectErrors(input: unknown, fragment: string, tables?: Record<string, OddsRow[]>): void {
	const r = validateDrive(input, content, tables);
	assert.equal(r.ok, false, "expected validation to fail");
	if (!r.ok) assert.ok(r.errors.some((e) => e.includes(fragment)), `no error with "${fragment}" in:\n${r.errors.join("\n")}`);
}

// The slice 6 mutation tables (base and one weather-boosted table), as fixtures.
const BASE: OddsRow[] = [
	{ id: "none", weight: 9300 },
	{ id: "frosted", weight: 250 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 60 },
];
const ECLIPSE: OddsRow[] = [
	{ id: "none", weight: 9060 },
	{ id: "frosted", weight: 250 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 300 },
];

describe("drive content", () => {
	it("is valid", () => {
		valid();
	});
	it("fills in about 8 minutes for one player", () => {
		const d = valid();
		const minutes = fillMinutes(d, 1);
		assert.ok(minutes >= 7.5 && minutes <= 8.5, `solo ${minutes} min`);
	});
	it("raises the target with players but fills faster", () => {
		const d = valid();
		for (let n = 2; n <= content.dock.plotCount; n++) {
			assert.ok(targetFor(d, n) > targetFor(d, n - 1), `target ${n}`);
			assert.ok(fillMinutes(d, n) < fillMinutes(d, n - 1), `time ${n}`);
		}
		assert.equal(targetFor(d, 2), 39);
	});
	it("refuses a target that grows as fast as the player count", () => {
		const d = raw();
		d.extraPlayerTargetBp = 10000;
		expectErrors(d, "second player");
	});
	it("refuses a solo fill time far from 8 minutes", () => {
		const d = raw();
		d.soloTargetTows = 90;
		expectErrors(d, "one player fills");
	});
	it("refuses a storm that is not x2", () => {
		const d = raw();
		d.storm.mutationOddsBp = 30000;
		expectErrors(d, "doubles mutation odds");
	});
	it("refuses a reward that would pass 2^53", () => {
		const d = raw();
		d.rewardDockSeconds = 2 ** 40;
		expectErrors(d, "2^53");
	});
});

describe("Bonus Storm odds", () => {
	it("doubles every mutation and keeps 10,000 bp (base and weather-boosted)", () => {
		for (const table of [BASE, ECLIPSE]) {
			const out = stormTable(table, 20000);
			assert.equal(out.clamped, false);
			assert.equal(out.rows.reduce((s, r) => s + r.weight, 0), 10000);
			for (const r of table) {
				if (r.id !== "none") assert.equal(out.rows.find((o) => o.id === r.id)?.weight, r.weight * 2);
			}
		}
		assert.equal(stormTable(BASE, 20000).rows[0]?.weight, 8600);
	});
	it("matches the game's storm rule on the shared fixtures", () => {
		for (const f of STORM_FIXTURES) {
			const out = stormTable(f.rows, f.multiplierBp);
			assert.equal(out.clamped, false, f.name);
			assert.deepEqual(out.rows.map((r) => r.weight), [...f.expected], f.name);
		}
	});
	it("accepts the slice 6 tables", () => {
		const r = validateDrive(raw(), content, { base: BASE, "boosted.void_eclipse": ECLIPSE });
		assert.ok(r.ok, r.ok ? "" : r.errors.join("\n"));
	});
	it("refuses a table the storm would push past 10,000", () => {
		expectErrors(raw(), "with the Bonus Storm", { base: [{ id: "none", weight: 4000 }, { id: "frosted", weight: 6000 }] });
	});
	it("refuses a table with no none row", () => {
		expectErrors(raw(), "no \"none\" row", { base: [{ id: "frosted", weight: 10000 }] });
	});
});

describe("reading the mutation tables", () => {
	function withContent(files: Record<string, string>, run: (dir: string) => void): void {
		const dir = mkdtempSync(join(tmpdir(), "haulbeam-drive-"));
		try {
			for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
			run(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
	const rows = JSON.stringify(BASE);
	it("has nothing to check before mutations.json5 exists", () => {
		withContent({}, (dir) => {
			const r = readMutationTables(dir);
			assert.equal(r.tables, undefined);
			assert.deepEqual(r.errors, []);
		});
	});
	it("reads base and every boosted table", () => {
		withContent({ "mutations.json5": `{ base: ${rows}, boosted: { void_eclipse: ${JSON.stringify(ECLIPSE)} } }`, "weathers.json5": "{}" }, (dir) => {
			const r = readMutationTables(dir);
			assert.deepEqual(r.errors, []);
			assert.deepEqual(Object.keys(r.tables ?? {}).sort(), ["base", "boosted.void_eclipse"]);
		});
	});
	it("fails when the file changes shape instead of skipping the check", () => {
		withContent({ "mutations.json5": `{ tables: { base: ${rows} } }` }, (dir) => {
			const r = readMutationTables(dir);
			assert.equal(r.errors.length, 1);
			assert.match(r.errors[0] ?? "", /no longer has/);
		});
		withContent({ "mutations.json5": `{ base: [{ id: "none", weight: 9999.5 }] }` }, (dir) => {
			assert.equal(readMutationTables(dir).errors.length, 1);
		});
		withContent({ "mutations.json5": "{ base: [" }, (dir) => {
			assert.match(readMutationTables(dir).errors[0] ?? "", /cannot read/);
		});
	});
	it("fails when weathers exist but no boosted table does", () => {
		withContent({ "mutations.json5": `{ base: ${rows} }`, "weathers.json5": "{}" }, (dir) => {
			assert.match(readMutationTables(dir).errors[0] ?? "", /no boosted tables/);
		});
	});
});

describe("drive codegen", () => {
	it("matches the committed file", () => {
		assert.equal(readFileSync(join(root, GENERATED_DRIVE_PATH), "utf8"), renderDrive(valid()));
	});
});
