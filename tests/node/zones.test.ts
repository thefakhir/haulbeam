// Zones content validation, codegen and economy walk specs (Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/zones.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { loadContent } from "../../content/validate";
import { walkEconomy } from "../../content/zoneEconomy";
import { paletteZones, readRawZones, validateZones } from "../../content/zones";
import { GENERATED_ZONES_PATH, renderZones } from "../../tools/codegen-zones";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);
const looks = paletteZones(join(root, "art"));

type V3 = { x: number; y: number; z: number };
type RawZone = {
	id: string;
	look: string;
	gate: { requires: string | null; beamPower: number; fee: number; volume?: unknown; outside?: V3 };
	relayPadPrice: number;
	wrecks: Array<{ type: string; weight: number }>;
	layout: { origin: V3; relayPad: { centre: V3 } };
};
type RawZones = { zones: RawZone[] };

function raw(): RawZones {
	return JSON.parse(JSON.stringify(readRawZones(contentDir))) as RawZones;
}

function zone(r: RawZones, i: number): RawZone {
	const z = r.zones[i];
	assert.ok(z, `no zone ${i}`);
	return z;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateZones(input, content, looks);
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
		const result = validateZones(raw(), content, looks);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
		assert.deepEqual(
			result.zones.zones.map((z) => z.id),
			["dock_ring", "ice_belt", "rust_moon"],
		);
	});
});

describe("zones validation rejects", () => {
	it("a wreck mix that does not sum to 10,000 bp", () => {
		const r = raw();
		const entry = zone(r, 1).wrecks[0];
		assert.ok(entry);
		entry.weight += 1;
		expectErrors(r, "ice_belt", "sum to 10001");
	});
	it("a fractional weight", () => {
		const r = raw();
		const entry = zone(r, 0).wrecks[0];
		assert.ok(entry);
		entry.weight = 5500.5;
		expectErrors(r, "wrecks");
	});
	it("an unknown wreck type and a type listed twice", () => {
		const r = raw();
		zone(r, 0).wrecks = [
			{ type: "space_whale", weight: 5000 },
			{ type: "space_whale", weight: 5000 },
		];
		expectErrors(r, "unknown wreck type space_whale", "listed twice");
	});
	it("a look that is not a palette zone", () => {
		const r = raw();
		zone(r, 1).look = "candyLand";
		expectErrors(r, "look candyLand");
	});
	it("an outside point that is not in the zone before", () => {
		const r = raw();
		const outside = zone(r, 1).gate.outside;
		assert.ok(outside);
		outside.z = 0;
		expectErrors(r, "gate.outside is not inside dock_ring");
	});
	it("a starting zone with a fee", () => {
		const r = raw();
		zone(r, 0).gate.fee = 10;
		expectErrors(r, "start zone must have no gate");
	});
	it("a gated zone that requires a later or missing zone", () => {
		const r = raw();
		zone(r, 1).gate.requires = "rust_moon";
		expectErrors(r, "not the zone before it");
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
	it("a relay pad outside its zone", () => {
		const r = raw();
		zone(r, 0).layout.relayPad.centre.x = 10000;
		expectErrors(r, "relayPad leaves the bounds");
	});
	it("two zones that overlap", () => {
		const r = raw();
		zone(r, 1).layout.origin.z = 300;
		expectErrors(r, "overlap");
	});
	it("a duplicate zone id", () => {
		const r = raw();
		zone(r, 2).id = "ice_belt";
		expectErrors(r, "duplicate id");
	});
});

describe("zones and spawns.json5", () => {
	it("refuses a zone without a bot table", () => {
		const r = raw();
		r.zones.push({ ...zone(r, 2), id: "neon_nebula", layout: { ...zone(r, 2).layout, origin: { x: 0, y: 0, z: 1300 } } });
		expectErrors(r, "spawns.json5 zones");
	});
});

describe("zone prices against the economy (content/zoneEconomy.ts)", () => {
	const result = validateZones(raw(), content, looks);
	assert.ok(result.ok);
	const walk = walkEconomy(content, result.zones);
	const minutes = (s: number | undefined) => (s === undefined ? Infinity : s / 60);
	it("opens Ice Belt within the first 10 minutes", () => {
		const at = minutes(walk.unlockAt.ice_belt);
		assert.ok(at >= 4 && at <= 10, `Ice Belt opens at minute ${at}`);
	});
	it("buys the first Relay Pad at about minute 12", () => {
		const first = Math.min(...Object.values(walk.relayAt).map(minutes));
		assert.ok(first >= 10.5 && first <= 13.5, `first Relay Pad at minute ${first}`);
	});
	it("opens Rust Moon between minute 20 and 40", () => {
		const at = minutes(walk.unlockAt.rust_moon);
		assert.ok(at >= 20 && at <= 40, `Rust Moon opens at minute ${at}`);
	});
	it("prices the start zone's pad so it is no earlier a buy than Ice Belt's", () => {
		const start = result.zones.zones[0];
		assert.ok(start);
		assert.ok(start.relayPadPrice >= 0.75 * (result.zones.zones[1]?.relayPadPrice ?? 0));
	});
});

describe("zones codegen", () => {
	it("is committed up to date", () => {
		const result = validateZones(raw(), content, looks);
		assert.ok(result.ok);
		const committed = readFileSync(join(root, GENERATED_ZONES_PATH), "utf8");
		assert.equal(committed, renderZones(result.zones));
	});
	it("is deterministic", () => {
		const result = validateZones(raw(), content, looks);
		assert.ok(result.ok);
		assert.equal(renderZones(result.zones), renderZones(result.zones));
	});
	it("emits the start zone's missing requirement as undefined", () => {
		const result = validateZones(raw(), content, looks);
		assert.ok(result.ok);
		assert.match(renderZones(result.zones), /requires: undefined,/);
	});
});
