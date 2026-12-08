// KZ-4 Exchange content validation and codegen specs (Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/exchange.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { maxPayout, readRawExchange, validateExchange } from "../../content/exchange";
import { loadContent } from "../../content/validate";
import { loadZones } from "../../content/zones";
import { GENERATED_EXCHANGE_PATH, renderExchange } from "../../tools/codegen-exchange";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);
const zoneIds = loadZones(contentDir).zones.map((z) => z.id);

type RawWant = { id: string; rarity: string; family: string | null; minSize: string | null; premiumBp: number; weight: number };
type RawTable = { tier: string; wants: RawWant[] };
type RawExchange = {
	dockRingOrders: number;
	slotSeconds: number;
	premiumMinBp: number;
	premiumMaxBp: number;
	baseRef: Record<string, number>;
	versions: Array<{ effectiveFrom: number; orderTables: RawTable[] }>;
};

function raw(): RawExchange {
	return JSON.parse(JSON.stringify(readRawExchange(contentDir))) as RawExchange;
}

function table(r: RawExchange, i: number): RawTable {
	const t = r.versions[0]?.orderTables[i];
	assert.ok(t, `no order table ${i}`);
	return t;
}

function want(r: RawExchange, t: number, w: number): RawWant {
	const x = table(r, t).wants[w];
	assert.ok(x, `no want ${t}.${w}`);
	return x;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateExchange(input, content, zoneIds);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

describe("exchange validation passes", () => {
	it("accepts the committed exchange content", () => {
		const result = validateExchange(raw(), content, zoneIds);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
	});
	it("keeps the largest payout and a full day of them below 2^53", () => {
		const result = validateExchange(raw(), content, zoneIds);
		assert.ok(result.ok);
		assert.ok(maxPayout(result.exchange, content) < 2 ** 53);
	});
	it("the generated file is up to date", () => {
		const result = validateExchange(raw(), content, zoneIds);
		assert.ok(result.ok);
		assert.equal(readFileSync(join(root, GENERATED_EXCHANGE_PATH), "utf8"), renderExchange(result.exchange));
	});
});

describe("exchange validation rejects", () => {
	it("a wants table that does not sum to 10,000 bp", () => {
		const r = raw();
		want(r, 0, 0).weight += 1;
		expectErrors(r, "orderTables.0.wants", "sum to 10001");
	});
	it("a Dock Ring order table whose want cannot roll in the Dock Ring", () => {
		const r = raw();
		want(r, 0, 0).family = "orbiters";
		expectErrors(r, "no bot that fills it can roll in dock_ring");
	});
	it("a first order table that is not the starting zone's", () => {
		const r = raw();
		table(r, 1).tier = "ice_belt";
		expectErrors(r, "must be the starting zone's");
	});
	it("fewer than 2 Dock Ring orders", () => {
		const r = raw();
		r.dockRingOrders = 1;
		expectErrors(r, "at least 2 orders");
	});
	it("a premium outside 1.2x..1.6x", () => {
		const r = raw();
		want(r, 2, 0).premiumBp = 17000;
		expectErrors(r, "premiumBp 17000");
		const r2 = raw();
		r2.premiumMinBp = 11000;
		expectErrors(r2, "1.2x..1.6x");
	});
	it("a want id used twice in a version", () => {
		const r = raw();
		want(r, 1, 0).id = want(r, 0, 0).id;
		expectErrors(r, "id used twice");
	});
	it("an unknown family, size or tier", () => {
		const r = raw();
		want(r, 2, 0).family = "space_whales";
		want(r, 2, 1).minSize = "gigantic";
		table(r, 3).tier = "moon_base";
		expectErrors(r, "unknown family space_whales", "unknown size gigantic", "tier moon_base");
	});
	it("a slot length that does not divide a day", () => {
		const r = raw();
		r.slotSeconds = 7000;
		expectErrors(r, "does not divide a day");
	});
	it("versions out of order", () => {
		const r = raw();
		const first = r.versions[0];
		assert.ok(first);
		r.versions.push(JSON.parse(JSON.stringify(first)) as (typeof r.versions)[number]);
		expectErrors(r, "effectiveFrom must be later");
	});
	it("a reference price so large a payout reaches 2^53", () => {
		const r = raw();
		r.baseRef.L = 2 ** 52;
		expectErrors(r, "not below 2^53");
	});
});
