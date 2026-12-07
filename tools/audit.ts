// The analysis step of scripts/audit.sh: picks the sample of profile keys, then parses the saved
// ProfileStore entries the script downloaded, checks both ledger invariants and drift, and
// summarises balances (distribution and Scrap Gini) into a report for tools/py/econ_weekly.py.
// It never talks to the network and never sees a key: the script does the HTTP calls through
// scripts/lib-cloud.sh.
//
// Usage:
//   tsx tools/audit.ts sample --limit <n> --seed <n>            keys on stdin, one per line
//   tsx tools/audit.ts report --dir <dir> --target TEST|PROD --universe <id> --listed <n>
//       [--list-complete true|false]
//       <dir> holds one <key>.json per downloaded entry: the Open Cloud entry's value, as saved.
//   tsx tools/audit.ts summary                                  report JSON on stdin
//
// The invariants are the ones the game checks on every save (packages/ledger, audit()):
//   Scrap: scrap + escrow == sum(minted) - sum(burned) + xferIn - xferOut + drift
//   Bots:  botsMinted - botsBurned + botsIn - botsOut == count(bots)
// packages/ledger is roblox-ts code (pairs, math) that does not run in Node, so the two formulas
// are restated here; tests/node/audit.test.ts pins them to the same cases as
// tests/specs/ledger.spec.ts. Keep the two in step.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Profile keys are P_<userId> (src/server/services/Profile.ts). */
export const PROFILE_KEY = /^P_[1-9][0-9]{0,19}$/;

export interface LedgerView {
	minted: number;
	burned: number;
	xferIn: number;
	xferOut: number;
	escrow: number;
	drift: number;
	botsMinted: number;
	botsBurned: number;
	botsIn: number;
	botsOut: number;
}

/** What the audit reads from one profile. */
export interface ProfileView {
	schema: number;
	scrap: number;
	ledger: LedgerView;
	botCount: number;
	frozen: boolean;
	/** MetaData.ActiveSession is set: a server holds the profile right now. */
	inSession: boolean;
}

export type Parsed = { ok: true; profile: ProfileView } | { ok: false; reason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isWhole(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v);
}

/**
 * A Luau table saved to a DataStore comes back as a JSON object, or as [] when it was empty
 * (an empty table is encoded as an array). Returns the values of a map-like table, or undefined
 * when it is neither.
 */
function tableValues(v: unknown): Array<unknown> | undefined {
	if (Array.isArray(v)) return v;
	if (isRecord(v)) return Object.values(v);
	return undefined;
}

function sumAmounts(v: unknown): number | undefined {
	const values = tableValues(v);
	if (values === undefined) return undefined;
	let total = 0;
	for (const amount of values) {
		if (!isWhole(amount)) return undefined;
		total += amount;
	}
	return total;
}

/** Parses the ProfileStore envelope ({Data, MetaData, ...}) and the parts of Data the audit needs. */
export function parseEnvelope(value: unknown): Parsed {
	if (!isRecord(value)) return { ok: false, reason: "not_an_envelope" };
	const data = value.Data;
	// An entry with only GlobalUpdates, written for a profile that never loaded, has no Data.
	if (data === undefined || data === null) return { ok: false, reason: "no_data" };
	if (!isRecord(data)) return { ok: false, reason: "bad_data" };
	const ledger = data.ledger;
	if (!isRecord(ledger)) return { ok: false, reason: "no_ledger" };
	const minted = sumAmounts(ledger.minted);
	const burned = sumAmounts(ledger.burned);
	if (minted === undefined || burned === undefined) return { ok: false, reason: "bad_ledger" };
	const numbers = ["xferIn", "xferOut", "escrow", "drift", "botsMinted", "botsBurned", "botsIn", "botsOut"] as const;
	for (const name of numbers) {
		if (!isWhole(ledger[name])) return { ok: false, reason: "bad_ledger" };
	}
	if (!isWhole(data.scrap)) return { ok: false, reason: "bad_scrap" };
	const bots = data.bots === undefined ? [] : tableValues(data.bots);
	if (bots === undefined) return { ok: false, reason: "bad_bots" };
	const meta = isRecord(value.MetaData) ? value.MetaData : {};
	const n = (k: (typeof numbers)[number]): number => ledger[k] as number;
	return {
		ok: true,
		profile: {
			schema: isWhole(data.schema) ? data.schema : 0,
			scrap: data.scrap,
			ledger: {
				minted,
				burned,
				xferIn: n("xferIn"),
				xferOut: n("xferOut"),
				escrow: n("escrow"),
				drift: n("drift"),
				botsMinted: n("botsMinted"),
				botsBurned: n("botsBurned"),
				botsIn: n("botsIn"),
				botsOut: n("botsOut"),
			},
			botCount: bots.filter((b) => b !== null).length,
			frozen: typeof data.frozenReason === "string" && data.frozenReason.length > 0,
			inSession: meta.ActiveSession !== undefined && meta.ActiveSession !== null,
		},
	};
}

export interface Invariants {
	/** Scrap held (scrap + escrow) minus what the ledger says. */
	scrapDelta: number;
	/** Bots held minus what the ledger says. */
	botDelta: number;
}

/** Both invariants, as packages/ledger audit() computes them. */
export function invariants(p: ProfileView): Invariants {
	const l = p.ledger;
	const expectedScrap = l.minted - l.burned + l.xferIn - l.xferOut + l.drift;
	const expectedBots = l.botsMinted - l.botsBurned + l.botsIn - l.botsOut;
	return { scrapDelta: p.scrap + l.escrow - expectedScrap, botDelta: p.botCount - expectedBots };
}

/** packages/ledger smallThreshold: max(1,000, 1% of the balance). */
export function smallThreshold(balance: number): number {
	return Math.max(1000, Math.floor(Math.abs(balance) / 100));
}

/** Gini coefficient of non-negative values: 0 when everyone holds the same (or nobody holds any). */
export function gini(values: ReadonlyArray<number>): number {
	const n = values.length;
	if (n === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	let total = 0;
	let weighted = 0;
	sorted.forEach((v, i) => {
		total += v;
		weighted += (i + 1) * v;
	});
	if (total <= 0) return 0;
	return (2 * weighted) / (n * total) - (n + 1) / n;
}

/** Nearest-rank percentile of sorted values (p in 0..100). */
function percentile(sorted: ReadonlyArray<number>, p: number): number {
	if (sorted.length === 0) return 0;
	const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
	return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

/** Bucket label for a whole balance: "0", "1-9", "10-99", "100-999", ... */
export function bucketOf(v: number): string {
	if (v <= 0) return "0";
	const lo = 10 ** (String(Math.floor(v)).length - 1);
	return `${lo}-${lo * 10 - 1}`;
}

export interface Distribution {
	count: number;
	min: number;
	max: number;
	mean: number;
	p10: number;
	p25: number;
	p50: number;
	p75: number;
	p90: number;
	p99: number;
	buckets: Record<string, number>;
}

export function distribution(values: ReadonlyArray<number>): Distribution {
	const sorted = [...values].sort((a, b) => a - b);
	const buckets: Record<string, number> = {};
	let total = 0;
	for (const v of sorted) {
		total += v;
		const b = bucketOf(v);
		buckets[b] = (buckets[b] ?? 0) + 1;
	}
	return {
		count: sorted.length,
		min: sorted[0] ?? 0,
		max: sorted[sorted.length - 1] ?? 0,
		mean: sorted.length === 0 ? 0 : Math.round((total / sorted.length) * 100) / 100,
		p10: percentile(sorted, 10),
		p25: percentile(sorted, 25),
		p50: percentile(sorted, 50),
		p75: percentile(sorted, 75),
		p90: percentile(sorted, 90),
		p99: percentile(sorted, 99),
		buckets,
	};
}

/**
 * Parse failures that mean a profile's books are broken (a balance or ledger field that is not a
 * safe whole number, or a missing ledger): what an exploit or a save bug would leave behind. They
 * are reported as large violations with their key. Entries that are not profiles at all
 * (not_an_envelope, no_data) are only counted under "skipped".
 */
export const CORRUPT_REASONS: ReadonlySet<string> = new Set(["bad_data", "no_ledger", "bad_ledger", "bad_scrap", "bad_bots"]);

export interface CorruptProfile {
	key: string;
	reason: string;
}

export interface Violation {
	key: string;
	scrapDelta: number;
	botDelta: number;
	/** small: a Scrap-only gap within smallThreshold; large: anything else. */
	kind: "small" | "large";
}

export interface AuditReport {
	reportVersion: 1;
	generatedAt: string;
	target: string;
	universeId: number;
	store: string;
	/** Profile keys seen while listing, and whether the listing reached the end. */
	listed: number;
	listComplete: boolean;
	sampled: number;
	parsed: number;
	skipped: Record<string, number>;
	schemas: Record<string, number>;
	invariants: {
		scrapViolations: number;
		botViolations: number;
		small: number;
		/** Large invariant gaps plus corrupt profiles. */
		large: number;
		/** Keys of the profiles that break an invariant (local report only; never committed). */
		violations: Array<Violation>;
		/** Profiles whose books cannot be read (CORRUPT_REASONS); counted in large. */
		corrupt: number;
		/** Their keys and reasons (local report only; never committed). */
		corruptProfiles: Array<CorruptProfile>;
	};
	drift: { profiles: number; total: number; maxAbs: number };
	frozen: number;
	inSession: number;
	scrap: { distribution: Distribution; gini: number; total: number };
	bots: { distribution: Distribution };
}

export interface ReportMeta {
	generatedAt: string;
	target: string;
	universeId: number;
	store: string;
	listed: number;
	listComplete: boolean;
}

export function buildReport(entries: ReadonlyArray<{ key: string; value: unknown }>, meta: ReportMeta): AuditReport {
	const skipped: Record<string, number> = {};
	const schemas: Record<string, number> = {};
	const violations: Array<Violation> = [];
	const corruptProfiles: Array<CorruptProfile> = [];
	const balances: Array<number> = [];
	const botCounts: Array<number> = [];
	let parsed = 0;
	let driftProfiles = 0;
	let driftTotal = 0;
	let driftMax = 0;
	let frozen = 0;
	let inSession = 0;
	for (const { key, value } of entries) {
		const r = parseEnvelope(value);
		if (!r.ok) {
			if (CORRUPT_REASONS.has(r.reason)) corruptProfiles.push({ key, reason: r.reason });
			else skipped[r.reason] = (skipped[r.reason] ?? 0) + 1;
			continue;
		}
		const p = r.profile;
		parsed += 1;
		schemas[String(p.schema)] = (schemas[String(p.schema)] ?? 0) + 1;
		balances.push(p.scrap);
		botCounts.push(p.botCount);
		if (p.ledger.drift !== 0) {
			driftProfiles += 1;
			driftTotal += p.ledger.drift;
			driftMax = Math.max(driftMax, Math.abs(p.ledger.drift));
		}
		if (p.frozen) frozen += 1;
		if (p.inSession) inSession += 1;
		const inv = invariants(p);
		if (inv.scrapDelta !== 0 || inv.botDelta !== 0) {
			const small = inv.botDelta === 0 && Math.abs(inv.scrapDelta) <= smallThreshold(p.scrap);
			violations.push({ key, scrapDelta: inv.scrapDelta, botDelta: inv.botDelta, kind: small ? "small" : "large" });
		}
	}
	violations.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	corruptProfiles.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	return {
		reportVersion: 1,
		generatedAt: meta.generatedAt,
		target: meta.target,
		universeId: meta.universeId,
		store: meta.store,
		listed: meta.listed,
		listComplete: meta.listComplete,
		sampled: entries.length,
		parsed,
		skipped,
		schemas,
		invariants: {
			scrapViolations: violations.filter((v) => v.scrapDelta !== 0).length,
			botViolations: violations.filter((v) => v.botDelta !== 0).length,
			small: violations.filter((v) => v.kind === "small").length,
			large: violations.filter((v) => v.kind === "large").length + corruptProfiles.length,
			violations,
			corrupt: corruptProfiles.length,
			corruptProfiles,
		},
		drift: { profiles: driftProfiles, total: driftTotal, maxAbs: driftMax },
		frozen,
		inSession,
		scrap: {
			distribution: distribution(balances),
			gini: Math.round(gini(balances) * 10000) / 10000,
			total: balances.reduce((a, b) => a + b, 0),
		},
		bots: { distribution: distribution(botCounts) },
	};
}

/** mulberry32: a small seeded generator, so a sample can be repeated with the same seed. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Up to `limit` distinct profile keys, chosen uniformly with the seed (other keys are ignored). */
export function sampleKeys(keys: ReadonlyArray<string>, limit: number, seed: number): Array<string> {
	const pool = [...new Set(keys.filter((k) => PROFILE_KEY.test(k)))].sort();
	const next = rng(seed);
	for (let i = pool.length - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		const tmp = pool[i] as string;
		pool[i] = pool[j] as string;
		pool[j] = tmp;
	}
	return pool.slice(0, Math.max(0, limit));
}

/** A short plain-text summary of a report (no keys). */
export function summary(r: AuditReport): string {
	const d = r.scrap.distribution;
	const skipped = Object.entries(r.skipped)
		.map(([k, v]) => `${k} ${v}`)
		.join(", ");
	return [
		`audit ${r.target} universe ${r.universeId}, ${r.store}, ${r.generatedAt}`,
		`profiles: ${r.listed} listed${r.listComplete ? "" : " (listing stopped early)"}, ${r.sampled} sampled, ${r.parsed} parsed${skipped ? `, skipped: ${skipped}` : ""}`,
		`invariants: ${r.invariants.scrapViolations} Scrap, ${r.invariants.botViolations} bot (${r.invariants.small} small, ${r.invariants.large} large)` +
			(r.invariants.corrupt > 0 ? `; ${r.invariants.corrupt} corrupt profiles (counted as large)` : ""),
		`drift: ${r.drift.profiles} profiles, total ${r.drift.total}, max |drift| ${r.drift.maxAbs}`,
		`frozen: ${r.frozen}; held by a server now: ${r.inSession}`,
		`Scrap: total ${r.scrap.total}, Gini ${r.scrap.gini}; p10 ${d.p10}, p50 ${d.p50}, p90 ${d.p90}, p99 ${d.p99}, max ${d.max}`,
		`bots per profile: p50 ${r.bots.distribution.p50}, p90 ${r.bots.distribution.p90}, max ${r.bots.distribution.max}`,
	].join("\n");
}

// ----- CLI -----

function option(args: ReadonlyArray<string>, name: string): string | undefined {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
}

function need(args: ReadonlyArray<string>, name: string): string {
	const v = option(args, name);
	if (v === undefined || v.length === 0) throw new Error(`missing ${name}`);
	return v;
}

function wholeArg(args: ReadonlyArray<string>, name: string): number {
	const v = Number(need(args, name));
	if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${name} must be a whole number`);
	return v;
}

function main(argv: ReadonlyArray<string>): number {
	const [cmd, ...args] = argv;
	if (cmd === "sample") {
		const keys = readFileSync(0, "utf8").split("\n").map((l) => l.trim());
		for (const k of sampleKeys(keys, wholeArg(args, "--limit"), wholeArg(args, "--seed"))) console.log(k);
		return 0;
	}
	if (cmd === "report") {
		const dir = need(args, "--dir");
		const entries: Array<{ key: string; value: unknown }> = [];
		for (const name of readdirSync(dir).sort()) {
			if (!name.endsWith(".json")) continue;
			const key = name.slice(0, -".json".length);
			if (!PROFILE_KEY.test(key)) continue;
			entries.push({ key, value: JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown });
		}
		const target = need(args, "--target");
		if (target !== "TEST" && target !== "PROD") throw new Error("--target must be TEST or PROD");
		const report = buildReport(entries, {
			generatedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
			target,
			universeId: wholeArg(args, "--universe"),
			store: "Profiles_v1",
			listed: wholeArg(args, "--listed"),
			listComplete: option(args, "--list-complete") !== "false",
		});
		console.log(JSON.stringify(report, undefined, "\t"));
		return 0;
	}
	if (cmd === "summary") {
		console.log(summary(JSON.parse(readFileSync(0, "utf8")) as AuditReport));
		return 0;
	}
	throw new Error(`unknown command: ${cmd ?? "(none)"} (expected sample, report or summary)`);
}

if (process.argv[1] !== undefined && /audit\.ts$/.test(process.argv[1])) {
	try {
		process.exitCode = main(process.argv.slice(2));
	} catch (err) {
		console.error(`audit.ts: ${err instanceof Error ? err.message : String(err)}`);
		process.exitCode = 2;
	}
}
