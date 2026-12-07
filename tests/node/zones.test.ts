// Zones content validation and codegen specs (Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/zones.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { loadContent } from "../../content/validate";
import { readRawZones, validateZones } from "../../content/zones";
import { GENERATED_ZONES_PATH, renderZones } from "../../tools/codegen-zones";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const tow = loadContent(contentDir).tow;

type RawZone = {
	id: string;
	gate: { requires: string | null; beamPower: number; fee: number; volume?: unknown };
	relayPadPrice: number;
	massBand: { id: string; min: number; max: number };
	spawnTable: Array<{ family: string; weight: number }>;
	layout: { origin: { x: number; y: number; z: number }; relayPad: { centre: { x: number; y: number; z: number } } };
};
type RawZones = { families: string[]; zones: RawZone[] };

function raw(): RawZones {
	return JSON.parse(JSON.stringify(readRawZones(contentDir))) as RawZones;
}

function zone(r: RawZones, i: number): RawZone {
	const z = r.zones[i];
	assert.ok(z, `no zone ${i}`);
	return z;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateZones(input, tow);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

describe("zones validation passes", () => {
	it("accepts the committed zones", () => {
		const result = validateZones(raw(), tow);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
		assert.deepEqual(
			result.zones.zones.map((z) => z.id),
			["dock_ring", "ice_belt", "rust_moon"],
		);
	});
});

describe("zones validation rejects", () => {
	it("a spawn table that does not sum to 10,000 bp", () => {
		const r = raw();
		const entry = zone(r, 1).spawnTable[0];
		assert.ok(entry);
		entry.weight += 1;
		expectErrors(r, "ice_belt", "sum to 10001");
	});
	it("a fractional weight", () => {
		const r = raw();
		const entry = zone(r, 0).spawnTable[0];
		assert.ok(entry);
		entry.weight = 5500.5;
		expectErrors(r, "spawnTable");
	});
	it("an unknown family and a family listed twice", () => {
		const r = raw();
		zone(r, 0).spawnTable = [
			{ family: "sentinel", weight: 5000 },
			{ family: "sentinel", weight: 5000 },
		];
		expectErrors(r, "unknown family sentinel", "listed twice");
	});
	it("a starting zone with a fee", () => {
		const r = raw();
		zone(r, 0).gate.fee = 10;
		expectErrors(r, "start zone must have no gate");
	});
	it("a gated zone that requires a later or missing zone", () => {
		const r = raw();
		zone(r, 1).gate.requires = "rust_moon";
		expectErrors(r, "not an earlier zone");
	});
	it("a later zone that is cheaper than the one before", () => {
		const r = raw();
		zone(r, 2).gate.fee = 1;
		expectErrors(r, "must not go down");
	});
	it("a fee that is not whole Scrap", () => {
		const r = raw();
		zone(r, 1).gate.fee = 10.5;
		expectErrors(r, "gate.fee");
	});
	it("a relay pad price of zero", () => {
		const r = raw();
		zone(r, 1).relayPadPrice = 0;
		expectErrors(r, "relayPadPrice");
	});
	it("a mass band outside the tow mass clamp", () => {
		const r = raw();
		zone(r, 2).massBand.max = tow.maxWreckMass + 1;
		expectErrors(r, "outside");
	});
	it("a relay pad outside its zone", () => {
		const r = raw();
		zone(r, 0).layout.relayPad.centre.x = 10000;
		expectErrors(r, "relayPad leaves the bounds");
	});
	it("two zones that overlap", () => {
		const r = raw();
		zone(r, 1).layout.origin.x = 100;
		expectErrors(r, "overlap");
	});
	it("a duplicate zone id", () => {
		const r = raw();
		zone(r, 2).id = "ice_belt";
		expectErrors(r, "duplicate id");
	});
});

describe("zones codegen", () => {
	it("is committed up to date", () => {
		const result = validateZones(raw(), tow);
		assert.ok(result.ok);
		const committed = readFileSync(join(root, GENERATED_ZONES_PATH), "utf8");
		assert.equal(committed, renderZones(result.zones));
	});
	it("is deterministic", () => {
		const result = validateZones(raw(), tow);
		assert.ok(result.ok);
		assert.equal(renderZones(result.zones), renderZones(result.zones));
	});
	it("emits the start zone's missing requirement as undefined", () => {
		const result = validateZones(raw(), tow);
		assert.ok(result.ok);
		assert.match(renderZones(result.zones), /requires: undefined,/);
	});
});
