// Spawn rolls: determinism, independence of attributes, and the distribution over many rolls
// drawn through the production seeding path (createDrawnSeedSource -> rollBot, with a fixed
// xorshift32 stream standing in for the server's Random), checked with a
// chi-square statistic against the content's basis-point tables at p = 0.001.
import { BASIS_POINTS_TOTAL, Rng } from "@haulbeam/rng";
import { attributeRoll, BotRoll, createDrawnSeedSource, createSeedSource, rollBot } from "shared/collection/roll";
import { SpawnRollBook } from "shared/collection/rollBook";
import { RollTables, baseRollTableSource, baseTables } from "shared/collection/tables";
import { modelOf } from "shared/collection/catalog";
import { RARITIES, SIZES, VARIANTS } from "shared/content/generatedCollection";
import { toBotFields } from "shared/collection/bot";
import { rebootBot, rolledBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { newProfile } from "shared/profile/schema";
import { DOCK_RING_SPAWN } from "shared/towserver/rules";
import { WreckTable } from "shared/towserver/wreckTable";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

// Golden rolls, computed independently with tools/py/ref_rng.py (hash32, xorshift32 and
// pick_index there) over the same tables: "roll:<seed>:<attribute>" -> one xorshift32 step -> % 10000.
const GOLDEN_1 = "E/scuttler_pincer/tiny/standard";
const GOLDEN_2 = "U/scuttler_platebug/large/standard";
const GOLDEN_RARITY_ROLL_1 = 9913;

const TABLES = baseTables("dock_ring");
const N = 100000;

/** Chi-square critical values at p = 0.001, by degrees of freedom. */
const CHI2_CRIT_001: { [df: number]: number } = { 1: 10.828, 3: 16.266, 4: 18.467, 5: 20.515, 9: 27.877 };

function chiSquare(counts: Map<string, number>, expectedParts: Map<string, number>, total: number, partsTotal: number): number {
	let chi = 0;
	for (const [id, parts] of expectedParts) {
		const expected = (total * parts) / partsTotal;
		const observed = counts.get(id) ?? 0;
		chi += ((observed - expected) * (observed - expected)) / expected;
	}
	return chi;
}

function bump(m: Map<string, number>, key: string): void {
	m.set(key, (m.get(key) ?? 0) + 1);
}

// One shared sample for the distribution tests.
const rolls = new Array<BotRoll>();
{
	const stream = new Rng(20261207);
	const seeds = createDrawnSeedSource(() => stream.nextInt(2147483647));
	for (let i = 0; i < N; i++) rolls.push(rollBot(seeds.nextSeed(), TABLES));
}

describe("rollBot", (it) => {
	it("is deterministic for a seed", () => {
		const a = rollBot(42, TABLES);
		const b = rollBot(42, TABLES);
		expect(a.model).toBe(b.model);
		expect(a.size).toBe(b.size);
		expect(a.variant).toBe(b.variant);
		expect(a.rarity).toBe(b.rarity);
	});
	it("matches golden rolls from the Python reference", () => {
		const g1 = rollBot(1, TABLES);
		const g2 = rollBot(0xdeadbeef, TABLES);
		expect(`${g1.rarity}/${g1.model}/${g1.size}/${g1.variant}`).toBe(GOLDEN_1);
		expect(`${g2.rarity}/${g2.model}/${g2.size}/${g2.variant}`).toBe(GOLDEN_2);
		expect(attributeRoll(1, "rarity")).toBe(GOLDEN_RARITY_ROLL_1);
	});
	it("always gives a model of the rolled tier", () => {
		for (const r of rolls) expect(modelOf(r.model).rarity).toBe(r.rarity);
	});
	it("gives attribute rolls in [0, 10000)", () => {
		for (let s = 0; s < 1000; s++) {
			const v = attributeRoll(s, "size");
			expect(v >= 0 && v < BASIS_POINTS_TOTAL && v % 1 === 0).toBe(true);
		}
	});
	it("errors when a tier has no model table", () => {
		const broken: RollTables = { ...TABLES, models: {} };
		const [ok] = pcall(() => rollBot(1, broken));
		expect(ok).toBe(false);
	});
});

describe("roll distribution over 100,000 seeded rolls (chi-square, p = 0.001)", (it) => {
	it("rarity matches the rarity table", () => {
		const counts = new Map<string, number>();
		const expected = new Map<string, number>();
		for (const r of rolls) bump(counts, r.rarity);
		for (const r of RARITIES) expected.set(r.id, r.weight);
		const chi = chiSquare(counts, expected, N, BASIS_POINTS_TOTAL);
		expect(chi < CHI2_CRIT_001[RARITIES.size() - 1]).toBe(true);
	});
	it("the test has power: a table off by 1 percentage point is rejected", () => {
		const counts = new Map<string, number>();
		const skewed = new Map<string, number>();
		for (const r of rolls) bump(counts, r.rarity);
		RARITIES.forEach((r, i) => skewed.set(r.id, r.weight + (i === 0 ? -100 : i === 1 ? 100 : 0)));
		expect(chiSquare(counts, skewed, N, BASIS_POINTS_TOTAL) > CHI2_CRIT_001[RARITIES.size() - 1]).toBe(true);
	});
	it("size matches the size table", () => {
		const counts = new Map<string, number>();
		const expected = new Map<string, number>();
		for (const r of rolls) bump(counts, r.size);
		for (const s of SIZES) expected.set(s.id, s.weight);
		expect(chiSquare(counts, expected, N, BASIS_POINTS_TOTAL) < CHI2_CRIT_001[SIZES.size() - 1]).toBe(true);
	});
	it("variant matches the variant table, Prototype included (1 in 500)", () => {
		const counts = new Map<string, number>();
		const expected = new Map<string, number>();
		for (const r of rolls) bump(counts, r.variant);
		for (const v of VARIANTS) expected.set(v.id, v.weight);
		expect(chiSquare(counts, expected, N, BASIS_POINTS_TOTAL) < CHI2_CRIT_001[VARIANTS.size() - 1]).toBe(true);
		// 200 expected; a 4-sigma band is about 143..257.
		const proto = counts.get("prototype") ?? 0;
		expect(proto > 143 && proto < 257).toBe(true);
	});
	it("models match rarity x model weights", () => {
		const counts = new Map<string, number>();
		const expected = new Map<string, number>();
		for (const r of rolls) bump(counts, r.model);
		for (const r of RARITIES) {
			for (const m of TABLES.models[r.id] ?? []) expected.set(m.id, r.weight * m.weight);
		}
		const chi = chiSquare(counts, expected, N, BASIS_POINTS_TOTAL * BASIS_POINTS_TOTAL);
		expect(chi < CHI2_CRIT_001[9]).toBe(true);
	});
	it("rarity and variant are independent (2x2 contingency: Common or not, Standard or not)", () => {
		let a = 0; // common & standard
		let b = 0; // common & other
		let c = 0; // other & standard
		let d = 0; // other & other
		for (const r of rolls) {
			const common = r.rarity === "C";
			const standard = r.variant === "standard";
			if (common && standard) a++;
			else if (common) b++;
			else if (standard) c++;
			else d++;
		}
		const chi = (N * (a * d - b * c) * (a * d - b * c)) / ((a + b) * (c + d) * (a + c) * (b + d));
		expect(chi < CHI2_CRIT_001[1]).toBe(true);
	});
	it("rarity and size are independent (2x2 contingency: Common or not, Tiny or not)", () => {
		let a = 0;
		let b = 0;
		let c = 0;
		let d = 0;
		for (const r of rolls) {
			const common = r.rarity === "C";
			const tiny = r.size === "tiny";
			if (common && tiny) a++;
			else if (common) b++;
			else if (tiny) c++;
			else d++;
		}
		const chi = (N * (a * d - b * c) * (a * d - b * c)) / ((a + b) * (c + d) * (a + c) * (b + d));
		expect(chi < CHI2_CRIT_001[1]).toBe(true);
	});
});

describe("seed source", (it) => {
	it("gives different seeds for different secrets and steps", () => {
		const a = createSeedSource(1);
		const b = createSeedSource(2);
		const a1 = a.nextSeed();
		expect(a1 !== a.nextSeed()).toBe(true);
		expect(a1 !== b.nextSeed()).toBe(true);
	});
	it("repeats for the same secret", () => {
		expect(createSeedSource(7).nextSeed()).toBe(createSeedSource(7).nextSeed());
	});
	it("draws two fresh values for every live seed and keeps no counter", () => {
		const draws = [5, 9, 5, 9, 9, 5];
		let at = 0;
		const seeds = createDrawnSeedSource(() => draws[at++]);
		const s1 = seeds.nextSeed();
		const s2 = seeds.nextSeed();
		const s3 = seeds.nextSeed();
		expect(at).toBe(6);
		// Same draws, same seed, whatever came before: the seed carries no position in the stream.
		expect(s1).toBe(s2);
		expect(s1 !== s3).toBe(true);
	});
});

describe("SpawnRollBook", (it) => {
	it("rolls once per wreck and keeps the roll until taken", () => {
		const book = new SpawnRollBook(createSeedSource(5), baseRollTableSource);
		const first = book.rollAtSpawn("w1", { zone: "dock_ring", now: 0 });
		const again = book.rollAtSpawn("w1", { zone: "dock_ring", now: 10 });
		expect(again).toBe(first);
		expect(book.count()).toBe(1);
		expect(book.peek("w1")).toBe(first);
		expect(book.take("w1")).toBe(first);
		expect(book.take("w1")).toBe(undefined);
		expect(book.count()).toBe(0);
	});
	it("forgets expired wrecks", () => {
		const book = new SpawnRollBook(createSeedSource(5), baseRollTableSource);
		book.rollAtSpawn("w2", { zone: "dock_ring", now: 0 });
		book.discard("w2");
		expect(book.peek("w2")).toBe(undefined);
	});
	it("asks the table source with the spawn context", () => {
		let seenZone = "";
		let seenNow = -1;
		const book = new SpawnRollBook(createSeedSource(5), {
			tablesFor(ctx) {
				seenZone = ctx.zone;
				seenNow = ctx.now;
				return baseTables(ctx.zone);
			},
		});
		book.rollAtSpawn("w3", { zone: "dock_ring", now: 123 });
		expect(seenZone).toBe("dock_ring");
		expect(seenNow).toBe(123);
	});
});

// The server's spawn loop (Spawn.ts) rolls every wreck it spawns and discards the roll of every
// wreck that expires; a dock takes the roll (Fleet.onDocked). This drives the same calls with a
// fake clock and checks the book always matches the live wrecks.
describe("spawn rolls follow the wreck table", (it) => {
	it("keeps exactly one roll per live wreck and none for expired or docked ones", () => {
		const clock = new FakeClock(0);
		const wrecks = new WreckTable(77, clock, DOCK_RING_SPAWN, { amplitude: 3, period: 12 });
		const book = new SpawnRollBook(createSeedSource(9), baseRollTableSource);
		const live = new Set<string>();
		const spawned = new Array<string>();
		for (let tick = 0; tick < 200; tick++) {
			for (const id of wrecks.removeExpired()) {
				book.discard(id);
				live.delete(id);
			}
			if (wrecks.count() < 5) {
				const entry = wrecks.spawn();
				book.rollAtSpawn(entry.id, { zone: "dock_ring", now: clock.now() });
				live.add(entry.id);
				spawned.push(entry.id);
			}
			// Every 7th tick a player docks the oldest live wreck.
			if (tick % 7 === 6) {
				const oldest = spawned.find((id) => live.has(id));
				if (oldest !== undefined) {
					expect(book.take(oldest) !== undefined).toBe(true);
					wrecks.remove(oldest);
					live.delete(oldest);
				}
			}
			expect(book.count()).toBe(live.size());
			for (const id of live) expect(book.peek(id) !== undefined).toBe(true);
			clock.advance(6);
		}
	});
	it("stores the rolled model, tier, size and variant on the rebooted bot", () => {
		const book = new SpawnRollBook(createSeedSource(3), baseRollTableSource);
		book.rollAtSpawn("w1", { zone: "dock_ring", now: 0 });
		const roll = book.take("w1");
		expect(roll !== undefined).toBe(true);
		if (!roll) return;
		const data = newProfile();
		const r = rebootBot(data, rolledBot(toBotFields(roll)), new CountingIds("b"), { padCount: 6, storageCap: 10 });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const bot = data.bots[r.uid];
		expect(bot.model).toBe(roll.model);
		expect(bot.rarity).toBe(roll.rarity);
		expect(bot.size).toBe(toBotFields(roll).size);
		expect(bot.variant).toBe(roll.variant);
		expect(bot.origin).toBe("tow");
	});
});
