// The analysis step of scripts/audit.sh (tools/audit.ts): envelope parsing, both ledger
// invariants, drift, the balance distribution, the Scrap Gini and the sample. The fixtures in
// tests/node/fixtures/audit are synthetic ProfileStore entries.
// Run: scripts/test-file.sh tests/node/audit.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
	AuditReport,
	ProfileView,
	bucketOf,
	buildReport,
	distribution,
	gini,
	invariants,
	parseEnvelope,
	sampleKeys,
	smallThreshold,
	summary,
} from "../../tools/audit";

const root = resolve(__dirname, "../..");
const fixtureDir = join(__dirname, "fixtures/audit");

function fixtures(): Array<{ key: string; value: unknown }> {
	return readdirSync(fixtureDir)
		.filter((f) => f.endsWith(".json"))
		.sort()
		.map((f) => ({ key: f.slice(0, -5), value: JSON.parse(readFileSync(join(fixtureDir, f), "utf8")) as unknown }));
}

function view(over: Partial<ProfileView["ledger"]> & { scrap?: number; botCount?: number } = {}): ProfileView {
	const { scrap = 0, botCount = 0, ...ledger } = over;
	return {
		schema: 1,
		scrap,
		botCount,
		frozen: false,
		inSession: false,
		ledger: {
			minted: 0,
			burned: 0,
			xferIn: 0,
			xferOut: 0,
			escrow: 0,
			drift: 0,
			botsMinted: 0,
			botsBurned: 0,
			botsIn: 0,
			botsOut: 0,
			...ledger,
		},
	};
}

describe("invariants (the same cases as tests/specs/ledger.spec.ts)", () => {
	it("catches Scrap that did not go through the ledger", () => {
		assert.deepEqual(invariants(view({ minted: 100, scrap: 107 })), { scrapDelta: 7, botDelta: 0 });
	});
	it("counts escrow as held Scrap", () => {
		assert.deepEqual(invariants(view({ minted: 100, scrap: 60, escrow: 40 })), { scrapDelta: 0, botDelta: 0 });
	});
	it("checks the bot count", () => {
		assert.equal(invariants(view({ botsMinted: 2, botsBurned: 1, botCount: 1 })).botDelta, 0);
		assert.equal(invariants(view({ botsMinted: 2, botsBurned: 1, botCount: 2 })).botDelta, 1);
	});
	it("lets drift absorb a recorded gap, and counts transfers", () => {
		assert.equal(invariants(view({ minted: 100, scrap: 103, drift: 3 })).scrapDelta, 0);
		assert.equal(invariants(view({ minted: 100, burned: 30, xferIn: 5, xferOut: 10, scrap: 65 })).scrapDelta, 0);
	});
	it("uses the game's small threshold", () => {
		assert.equal(smallThreshold(0), 1000);
		assert.equal(smallThreshold(500000), 5000);
	});
});

describe("parseEnvelope", () => {
	it("reads a saved profile and sums the source and sink books", () => {
		const r = parseEnvelope(fixtures().find((f) => f.key === "P_101")?.value);
		assert.ok(r.ok);
		assert.equal(r.profile.scrap, 400);
		assert.equal(r.profile.ledger.minted, 600);
		assert.equal(r.profile.ledger.burned, 200);
		assert.equal(r.profile.botCount, 2);
		assert.equal(r.profile.inSession, false);
	});
	it("accepts empty Luau tables saved as []", () => {
		const r = parseEnvelope(fixtures().find((f) => f.key === "P_102")?.value);
		assert.ok(r.ok);
		assert.equal(r.profile.botCount, 0);
		assert.equal(r.profile.ledger.minted, 0);
	});
	it("tells non-profiles from profiles with corrupt books, without throwing", () => {
		assert.deepEqual(parseEnvelope({ GlobalUpdates: [0, []] }), { ok: false, reason: "no_data" });
		assert.deepEqual(parseEnvelope("x"), { ok: false, reason: "not_an_envelope" });
		assert.deepEqual(parseEnvelope({ Data: { scrap: 1 } }), { ok: false, reason: "no_ledger" });
		const bad = { Data: { scrap: 1, ledger: { minted: { a: "1" }, burned: {} } } };
		assert.deepEqual(parseEnvelope(bad), { ok: false, reason: "bad_ledger" });
		const frac = JSON.parse(readFileSync(join(fixtureDir, "P_101.json"), "utf8")) as { Data: { scrap: number } };
		frac.Data.scrap = 1.5;
		assert.deepEqual(parseEnvelope(frac), { ok: false, reason: "bad_scrap" });
	});
	it("sees a held session and a freeze", () => {
		const r = parseEnvelope(fixtures().find((f) => f.key === "P_105")?.value);
		assert.ok(r.ok);
		assert.equal(r.profile.inSession, true);
		assert.equal(r.profile.frozen, true);
	});
});

describe("gini and distribution", () => {
	it("is 0 for no one, for all-zero and for equal balances", () => {
		assert.equal(gini([]), 0);
		assert.equal(gini([0, 0, 0]), 0);
		assert.equal(gini([5, 5, 5, 5]), 0);
	});
	it("is (n-1)/n when one player holds everything", () => {
		assert.equal(gini([0, 0, 0, 100]), 0.75);
	});
	it("matches a hand-worked case", () => {
		// sorted 1, 2, 3, 4: 2*(1+4+9+16)/(4*10) - 5/4 = 0.25
		assert.ok(Math.abs(gini([4, 1, 3, 2]) - 0.25) < 1e-12);
	});
	it("buckets by powers of ten", () => {
		assert.equal(bucketOf(0), "0");
		assert.equal(bucketOf(1), "1-9");
		assert.equal(bucketOf(9), "1-9");
		assert.equal(bucketOf(10), "10-99");
		assert.equal(bucketOf(1000), "1000-9999");
		assert.equal(bucketOf(999999), "100000-999999");
	});
	it("gives nearest-rank percentiles", () => {
		const d = distribution([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
		assert.equal(d.p10, 10);
		assert.equal(d.p50, 50);
		assert.equal(d.p90, 90);
		assert.equal(d.p99, 100);
		assert.equal(d.mean, 55);
		assert.equal(distribution([]).count, 0);
	});
});

describe("buildReport on the fixture entries", () => {
	const meta = { generatedAt: "2026-12-07T00:00:00Z", target: "TEST", universeId: 1, store: "Profiles_v1", listed: 7, listComplete: true };
	const report = buildReport(fixtures(), meta);
	it("parses six profiles and skips the one with no Data", () => {
		assert.equal(report.sampled, 7);
		assert.equal(report.parsed, 6);
		assert.deepEqual(report.skipped, { no_data: 1 });
		assert.equal(report.invariants.corrupt, 0);
		assert.equal(report.invariants.large, 2);
		assert.deepEqual(report.schemas, { "1": 6 });
	});
	it("reports both invariants with small and large gaps", () => {
		assert.deepEqual(report.invariants.violations, [
			{ key: "P_103", scrapDelta: 50, botDelta: 0, kind: "small" },
			{ key: "P_104", scrapDelta: 0, botDelta: 1, kind: "large" },
			{ key: "P_107", scrapDelta: 50000, botDelta: 0, kind: "large" },
		]);
		assert.equal(report.invariants.scrapViolations, 2);
		assert.equal(report.invariants.botViolations, 1);
	});
	it("reports profiles with corrupt books as large violations with their key", () => {
		const base = JSON.parse(readFileSync(join(fixtureDir, "P_101.json"), "utf8")) as {
			Data: Record<string, unknown> & { ledger: Record<string, unknown> };
		};
		const variant = (edit: (d: typeof base) => void) => {
			const copy = JSON.parse(JSON.stringify(base)) as typeof base;
			edit(copy);
			return copy;
		};
		const extra = [
			{ key: "P_901", value: variant((d) => (d.Data.scrap = 1.5)) },
			{ key: "P_902", value: variant((d) => (d.Data.scrap = 1e300)) },
			{ key: "P_903", value: variant((d) => (d.Data.scrap = "400")) },
			{ key: "P_904", value: variant((d) => delete (d.Data as Record<string, unknown>).ledger) },
			{ key: "P_905", value: variant((d) => (d.Data.ledger.xferIn = 2 ** 53)) },
			{ key: "P_906", value: variant((d) => (d.Data.bots = 7)) },
			{ key: "P_907", value: { GlobalUpdates: [0, []] } },
		];
		const r = buildReport([...fixtures(), ...extra], { ...meta, listed: 14 });
		assert.deepEqual(r.invariants.corruptProfiles, [
			{ key: "P_901", reason: "bad_scrap" },
			{ key: "P_902", reason: "bad_scrap" },
			{ key: "P_903", reason: "bad_scrap" },
			{ key: "P_904", reason: "no_ledger" },
			{ key: "P_905", reason: "bad_ledger" },
			{ key: "P_906", reason: "bad_bots" },
		]);
		assert.equal(r.invariants.corrupt, 6);
		assert.equal(r.invariants.large, 2 + 6);
		assert.deepEqual(r.skipped, { no_data: 2 });
		assert.equal(r.parsed, 6);
		const text = summary(r);
		assert.match(text, /\(1 small, 8 large\); 6 corrupt profiles \(counted as large\)/);
		assert.doesNotMatch(text, /P_\d+/);
	});
	it("reports drift, freezes and held sessions", () => {
		assert.deepEqual(report.drift, { profiles: 1, total: 30, maxAbs: 30 });
		assert.equal(report.frozen, 1);
		assert.equal(report.inSession, 1);
	});
	it("summarises balances", () => {
		assert.equal(report.scrap.total, 400 + 0 + 450 + 100 + 970 + 60000);
		assert.equal(report.scrap.distribution.p50, 400);
		assert.equal(report.scrap.distribution.max, 60000);
		assert.ok(report.scrap.gini > 0.7 && report.scrap.gini < 0.9, String(report.scrap.gini));
	});
	it("keeps keys out of the printed summary", () => {
		assert.doesNotMatch(summary(report), /P_\d+/);
	});
});

describe("sampleKeys", () => {
	const keys = Array.from({ length: 50 }, (_, i) => `P_${i + 1}`);
	it("keeps only profile keys, without duplicates", () => {
		assert.deepEqual(sampleKeys(["P_1", "P_1", "Ghost", "P_0", "P_x", "P_2"], 10, 1).sort(), ["P_1", "P_2"]);
	});
	it("is repeatable with a seed and differs between seeds", () => {
		assert.deepEqual(sampleKeys(keys, 10, 42), sampleKeys(keys, 10, 42));
		assert.notDeepEqual(sampleKeys(keys, 10, 42), sampleKeys(keys, 10, 43));
		assert.equal(new Set(sampleKeys(keys, 10, 42)).size, 10);
	});
	it("returns everything when the limit is larger", () => {
		assert.equal(sampleKeys(keys, 500, 1).length, 50);
	});
});

describe("tools/audit.ts CLI", () => {
	const tsx = join(root, "node_modules/.bin/tsx");
	it("writes a report from a folder of entries and summarises it", () => {
		const r = spawnSync(
			tsx,
			[join(root, "tools/audit.ts"), "report", "--dir", fixtureDir, "--target", "TEST", "--universe", "1", "--listed", "7"],
			{ encoding: "utf8" },
		);
		assert.equal(r.status, 0, r.stderr);
		const report = JSON.parse(r.stdout) as AuditReport;
		assert.equal(report.parsed, 6);
		assert.equal(report.listComplete, true);
		const s = spawnSync(tsx, [join(root, "tools/audit.ts"), "summary"], { input: r.stdout, encoding: "utf8" });
		assert.equal(s.status, 0, s.stderr);
		assert.match(s.stdout, /invariants: 2 Scrap, 1 bot \(1 small, 2 large\)/);
	});
});
