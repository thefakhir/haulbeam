// Loads and validates content/drive.json5 (slice 12). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/drive.ts.
// Step 2: rules across fields and files: the solo fill time is about 8 minutes, a second player
// makes the meter fill faster, the contributor reward stays below 2^53 in the economy
// simulation, and (once content/mutations.json5 exists) every mutation roll table still sums to
// exactly 10,000 basis points with the Bonus Storm multiplier on top, with no clamping.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import { z } from "zod";
import type { Content } from "../tools/schema/content";
import { type DriveContent, driveFileSchema } from "../tools/schema/drive";
import { SAFE_LIMIT, economySim, loadContent } from "./validate";

export const DRIVE_FILE = "drive.json5";
export const MUTATIONS_FILE = "mutations.json5";
const BP = 10000;
/** The solo fill time must land within this window (minutes) around "about 8 minutes". */
export const SOLO_MINUTES_MIN = 6;
export const SOLO_MINUTES_MAX = 10;

export type DriveValidationResult = { ok: true; drive: DriveContent } | { ok: false; errors: string[] };

/** One row of a mutation roll table: an id ("none" or a mutation) and its weight in bp. */
export interface OddsRow {
	readonly id: string;
	readonly weight: number;
}

/**
 * The Bonus Storm on one roll table, the same rule as src/shared/drive/storm.ts (both are run on
 * the same fixtures, tests/specs/fixtures/stormTables.ts, by tests/node/drive.test.ts and
 * tests/specs/salvageDrive.spec.ts): every row but
 * "none" is multiplied (rounded down), and "none" gives up the difference. `clamped` is true when
 * the multiplied rows alone pass 10,000, which the game would have to scale back down.
 */
export function stormTable(rows: ReadonlyArray<OddsRow>, multiplierBp: number): { rows: OddsRow[]; clamped: boolean } {
	const out = rows.map((r) => (r.id === "none" ? { id: r.id, weight: 0 } : { id: r.id, weight: Math.floor((r.weight * multiplierBp) / BP) }));
	const rest = out.reduce((sum, r) => sum + r.weight, 0);
	const none = out.find((r) => r.id === "none");
	if (none) none.weight = BP - rest;
	return { rows: out, clamped: rest > BP };
}

/** The target for a player count, the same rule as src/shared/drive/meter.ts. */
export function targetFor(drive: DriveContent, players: number): number {
	const n = Math.max(1, Math.floor(players));
	return Math.ceil((drive.soloTargetTows * drive.pointsPerTow * (BP + drive.extraPlayerTargetBp * (n - 1))) / BP);
}

/** Minutes to fill when every player tows at the assumed solo rate. */
export function fillMinutes(drive: DriveContent, players: number): number {
	const n = Math.max(1, Math.floor(players));
	return targetFor(drive, n) / (drive.pointsPerTow * drive.assumedTowsPerMinute * n);
}

const mutationTablesSchema = z.object({
	base: z.array(z.object({ id: z.string(), weight: z.number().int() })),
	boosted: z.record(z.string(), z.array(z.object({ id: z.string(), weight: z.number().int() }))).optional(),
});

export const WEATHERS_FILE = "weathers.json5";

export interface MutationTablesRead {
	/** The tables by name ("base", "boosted.<weather>"); undefined before mutations.json5 exists. */
	readonly tables?: Record<string, OddsRow[]>;
	/** Set when mutations.json5 exists but this check cannot read its tables. */
	readonly errors: string[];
}

/**
 * The mutation roll tables of content/mutations.json5 (slice 6). Before that file lands there is
 * nothing to check. Once it exists it must parse to { base, boosted: { <weather>: rows } }, and
 * once weathers.json5 exists it must hold at least one boosted table: otherwise the Bonus Storm
 * check would pass without checking anything, so this fails loudly instead.
 */
export function readMutationTables(contentDir: string): MutationTablesRead {
	const path = join(contentDir, MUTATIONS_FILE);
	if (!existsSync(path)) return { errors: [] };
	let raw: unknown;
	try {
		raw = JSON5.parse<unknown>(readFileSync(path, "utf8"));
	} catch (err) {
		return { errors: [`drive: cannot read ${MUTATIONS_FILE} for the Bonus Storm check: ${err instanceof Error ? err.message : String(err)}`] };
	}
	const parsed = mutationTablesSchema.safeParse(raw);
	if (!parsed.success) {
		const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
		return {
			errors: [`drive: ${MUTATIONS_FILE} no longer has the { base, boosted } roll tables the Bonus Storm check reads (${issues.join("; ")}); update content/drive.ts`],
		};
	}
	const tables: Record<string, OddsRow[]> = { base: parsed.data.base };
	for (const [k, rows] of Object.entries(parsed.data.boosted ?? {})) tables[`boosted.${k}`] = rows;
	if (existsSync(join(contentDir, WEATHERS_FILE)) && Object.keys(parsed.data.boosted ?? {}).length === 0) {
		return { tables, errors: [`drive: ${WEATHERS_FILE} exists but ${MUTATIONS_FILE} has no boosted tables for the Bonus Storm check`] };
	}
	return { tables, errors: [] };
}

function crossChecks(drive: DriveContent, content: Content, mutationTables?: Record<string, OddsRow[]>): string[] {
	const errors: string[] = [];
	const solo = fillMinutes(drive, 1);
	if (solo < SOLO_MINUTES_MIN || solo > SOLO_MINUTES_MAX) {
		errors.push(`drive: one player fills the meter in ${solo.toFixed(1)} min; keep it between ${SOLO_MINUTES_MIN} and ${SOLO_MINUTES_MAX} (about 8)`);
	}
	if (drive.extraPlayerTargetBp >= BP) {
		errors.push("drive.extraPlayerTargetBp: must be below 10000, or a second player does not fill the meter faster");
	}
	for (let n = 2; n <= content.dock.plotCount; n++) {
		if (!(fillMinutes(drive, n) < fillMinutes(drive, n - 1))) errors.push(`drive: ${n} players do not fill the meter faster than ${n - 1}`);
	}
	if (drive.storm.mutationOddsBp !== 20000) {
		errors.push(`drive.storm.mutationOddsBp: the Bonus Storm doubles mutation odds (20000), not ${drive.storm.mutationOddsBp}`);
	}
	// The reward: rewardDockSeconds of the largest dock rate, and at most one storm per storm
	// length (the meter is locked while a storm runs), over the simulated years.
	const sim = economySim(content);
	const rewardBp = sim.maxRateBp * drive.rewardDockSeconds;
	if (!(rewardBp < SAFE_LIMIT)) errors.push(`drive: the largest reward reaches ${rewardBp} bp, not below 2^53`);
	const maxReward = Math.max(drive.rewardMinScrap, Math.floor(rewardBp / BP));
	const storms = Math.ceil((content.economy.sim.years * 365 * 24 * 3600) / drive.storm.durationSeconds);
	const total = sim.maxBalance + storms * maxReward;
	if (!(total < SAFE_LIMIT)) errors.push(`drive: income plus every Drive reward reaches ${total}, not below 2^53`);
	for (const [name, rows] of Object.entries(mutationTables ?? {})) {
		if (!rows.some((r) => r.id === "none")) {
			errors.push(`drive: mutation table ${name} has no "none" row for the Bonus Storm to take from`);
			continue;
		}
		const boosted = stormTable(rows, drive.storm.mutationOddsBp);
		const sum = boosted.rows.reduce((s, r) => s + r.weight, 0);
		if (boosted.clamped || sum !== BP) errors.push(`drive: mutation table ${name} with the Bonus Storm sums to ${sum} (clamped: ${boosted.clamped})`);
	}
	return errors;
}

/** Validates parsed drive content against the rest of content/. Pure, so specs can pass objects in. */
export function validateDrive(raw: unknown, content: Content, mutationTables?: Record<string, OddsRow[]>): DriveValidationResult {
	const parsed = driveFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => `${issue.path.length > 0 ? `drive.${issue.path.join(".")}` : "drive"}: ${issue.message}`);
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content, mutationTables);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, drive: parsed.data };
}

export function readRawDrive(contentDir: string): unknown {
	try {
		return JSON5.parse<unknown>(readFileSync(join(contentDir, DRIVE_FILE), "utf8"));
	} catch (err) {
		throw new Error(`${DRIVE_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Reads and validates content/drive.json5 against the rest of content/. */
export function loadDrive(contentDir: string): DriveContent {
	const mutations = readMutationTables(contentDir);
	const result = validateDrive(readRawDrive(contentDir), loadContent(contentDir), mutations.tables);
	const errors = [...mutations.errors, ...(result.ok ? [] : result.errors)];
	if (errors.length > 0 || !result.ok) throw new Error(`${DRIVE_FILE} is invalid:\n  ${errors.join("\n  ")}`);
	return result.drive;
}
