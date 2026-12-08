// Loads and validates content/bolt9.json5 (slice 15). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/bolt9.ts.
// Step 2: rules across fields and files: Scrap tiers start at Beam Power 0 and rise, no tier pays
// more than the cap, one daily reward a day stays below 2^53 on top of the economy simulation,
// streak tiers rise and each has exactly one streak line, trail ids are distinct, and the
// suspicious share of the floor is not below the refusal share.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { type Bolt9Content, bolt9FileSchema } from "../tools/schema/bolt9";
import { SAFE_LIMIT, economySim, loadContent } from "./validate";

export const BOLT9_FILE = "bolt9.json5";

export type Bolt9ValidationResult = { ok: true; bolt9: Bolt9Content } | { ok: false; errors: string[] };

function crossChecks(b: Bolt9Content, content: Content): string[] {
	const errors: string[] = [];
	const tiers = b.reward.scrapTiers;
	if (tiers[0]?.minBeamPower !== 0) errors.push("bolt9.reward.scrapTiers: the first tier must start at minBeamPower 0");
	for (const [i, t] of tiers.entries()) {
		const prev = tiers[i - 1];
		if (prev === undefined) continue;
		if (!(t.minBeamPower > prev.minBeamPower)) errors.push(`bolt9.reward.scrapTiers[${i}]: minBeamPower must rise`);
		if (t.scrap < prev.scrap) errors.push(`bolt9.reward.scrapTiers[${i}]: scrap must not fall as Beam Power rises`);
	}
	for (const [i, t] of tiers.entries()) {
		if (t.scrap > b.reward.capScrap) errors.push(`bolt9.reward.scrapTiers[${i}]: scrap ${t.scrap} is above capScrap ${b.reward.capScrap}`);
	}
	// One capped reward a day for the simulated years, on top of the largest income balance.
	const sim = economySim(content);
	const days = content.economy.sim.years * 366;
	const total = sim.maxBalance + days * b.reward.capScrap;
	if (!(total < SAFE_LIMIT)) errors.push(`bolt9: income plus a daily reward every day reaches ${total}, not below 2^53`);

	const seenTrails = new Set<string>();
	for (const [i, s] of b.streakTiers.entries()) {
		const prev = b.streakTiers[i - 1];
		if (prev !== undefined && !(s.days > prev.days)) errors.push(`bolt9.streakTiers[${i}]: days must rise`);
		if (seenTrails.has(s.trail)) errors.push(`bolt9.streakTiers[${i}]: trail ${s.trail} is used twice`);
		seenTrails.add(s.trail);
		if (b.lines.streak[String(s.days)] === undefined) errors.push(`bolt9.lines.streak: no line for the ${s.days}-day stamp`);
	}
	for (const key of Object.keys(b.lines.streak)) {
		if (!b.streakTiers.some((s) => String(s.days) === key)) errors.push(`bolt9.lines.streak.${key}: no streak tier has ${key} days`);
	}
	if (b.antiCheat.floorSuspiciousBp < b.antiCheat.floorRejectBp) {
		errors.push("bolt9.antiCheat: floorSuspiciousBp must not be below floorRejectBp");
	}
	return errors;
}

/** Validates parsed bolt9 content against the rest of content/. Pure, so specs can pass objects in. */
export function validateBolt9(raw: unknown, content: Content): Bolt9ValidationResult {
	const parsed = bolt9FileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => `${issue.path.length > 0 ? `bolt9.${issue.path.join(".")}` : "bolt9"}: ${issue.message}`);
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, bolt9: parsed.data };
}

export function readRawBolt9(contentDir: string): unknown {
	try {
		return JSON5.parse<unknown>(readFileSync(join(contentDir, BOLT9_FILE), "utf8"));
	} catch (err) {
		throw new Error(`${BOLT9_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Reads and validates content/bolt9.json5 against the rest of content/. */
export function loadBolt9(contentDir: string): Bolt9Content {
	const result = validateBolt9(readRawBolt9(contentDir), loadContent(contentDir));
	if (!result.ok) throw new Error(`${BOLT9_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	return result.bolt9;
}
