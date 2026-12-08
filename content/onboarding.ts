// Loads and validates content/onboarding.json5 (slice 8). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/onboarding.ts.
// Step 2: rules against the other content files: wreck types, bot models, sizes, variants and
// upgrades exist; both scripted bots can spawn in the Dock Ring; the Rare is a Rare; the Rare's
// Beam Power wall is above what the first tow gives and within one perfect Capacitor charge of it;
// the scripted mutations match the mutation table once one exists; the largest Decommission
// threshold stays below 2^53.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { type OnboardingContent, onboardingSchema } from "../tools/schema/onboarding";
import { loadContent } from "./validate";

export const ONBOARDING_FILE = "onboarding.json5";
/** The mutation table of the weather slice. Checked against when it exists. */
export const MUTATIONS_FILE = "mutations.json5";
/** The zone both scripted wrecks drift in. */
export const ONBOARDING_ZONE = "dock_ring";

export type OnboardingValidationResult = { ok: true; onboarding: OnboardingContent } | { ok: false; errors: string[] };

/** A mutation row as far as this check reads it. */
export interface MutationRow {
	readonly id: string;
	readonly displayName: string;
}

export function readRawOnboarding(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, ONBOARDING_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${ONBOARDING_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** The mutation rows of content/mutations.json5, or undefined when the file does not exist yet. */
export function readMutationRows(contentDir: string): ReadonlyArray<MutationRow> | undefined {
	const path = join(contentDir, MUTATIONS_FILE);
	if (!existsSync(path)) return undefined;
	const raw = JSON5.parse<{ mutations?: Array<{ id?: unknown; displayName?: unknown }> }>(readFileSync(path, "utf8"));
	return (raw.mutations ?? []).map((m) => ({ id: String(m.id), displayName: String(m.displayName) }));
}

/** Integer Decommission threshold after n Decommissions (the same steps as the game's). */
export function decommissionThreshold(base: number, growthBp: number, n: number): number {
	let t = base;
	for (let i = 0; i < n; i++) t = Math.floor((t * growthBp) / 10000);
	return t;
}

/** Validates parsed onboarding content against the rest of content/. Pure, so specs can pass objects in. */
export function validateOnboarding(
	raw: unknown,
	content: Content,
	mutations: ReadonlyArray<MutationRow> | undefined,
): OnboardingValidationResult {
	const parsed = onboardingSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `onboarding.${issue.path.join(".")}` : "onboarding";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content, mutations);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, onboarding: parsed.data };
}

export function loadOnboarding(contentDir: string): OnboardingContent {
	const result = validateOnboarding(readRawOnboarding(contentDir), loadContent(contentDir), readMutationRows(contentDir));
	if (!result.ok) {
		throw new Error(`${ONBOARDING_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	}
	return result.onboarding;
}

function crossChecks(o: OnboardingContent, content: Content, mutations: ReadonlyArray<MutationRow> | undefined): string[] {
	const errors: string[] = [];
	const wreckTypes = new Map(content.wrecks.wrecks.map((w) => [w.id, w]));
	const models = new Map(content.bots.models.map((m) => [m.id, m]));
	const sizes = new Set(content.sizes.sizes.map((s) => s.id));
	const variants = new Set(content.variants.variants.map((v) => v.id));
	const zone = content.spawns.zones.find((z) => z.zone === ONBOARDING_ZONE);
	const zoneModels = new Set(Object.values(zone?.models ?? {}).flatMap((rows) => (rows ?? []).map((r) => r.id)));

	const bot = (where: string, b: { model: string; size: string; variant: string }) => {
		if (!models.has(b.model)) errors.push(`onboarding.${where}.model: unknown bot model "${b.model}"`);
		else if (!zoneModels.has(b.model)) errors.push(`onboarding.${where}.model: "${b.model}" does not spawn in ${ONBOARDING_ZONE}`);
		if (!sizes.has(b.size)) errors.push(`onboarding.${where}.size: unknown size "${b.size}"`);
		if (!variants.has(b.variant)) errors.push(`onboarding.${where}.variant: unknown variant "${b.variant}"`);
	};
	bot("firstCatch", o.firstCatch);
	bot("rare", o.rare);
	if (models.get(o.rare.model)?.rarity !== "R") errors.push(`onboarding.rare.model: "${o.rare.model}" is not a Rare (tier R)`);

	const firstType = wreckTypes.get(o.firstWreck.wreckType);
	if (firstType === undefined) errors.push(`onboarding.firstWreck.wreckType: unknown wreck type "${o.firstWreck.wreckType}"`);
	if (!wreckTypes.has(o.rare.wreckType)) errors.push(`onboarding.rare.wreckType: unknown wreck type "${o.rare.wreckType}"`);

	// The Rare's wall: above what the first tow gives, and one perfect charge clears it.
	if (firstType !== undefined) {
		const band = content.training.massBands.find((b) => firstType.mass <= b.maxMass) ?? content.training.massBands.at(-1);
		const afterFirst = band?.beamPowerGain ?? 0;
		if (o.rare.minBeamPower <= afterFirst) {
			errors.push(`onboarding.rare.minBeamPower: ${o.rare.minBeamPower} is not above the ${afterFirst} the first tow gives, so the Capacitor beat never happens`);
		}
		if (o.rare.minBeamPower > afterFirst + content.training.capacitor.perfectGain) {
			errors.push(`onboarding.rare.minBeamPower: ${o.rare.minBeamPower} needs more than one perfect Capacitor charge after the first tow`);
		}
	}

	const ids = new Set<string>();
	for (const m of o.firstCatch.mutations) {
		if (ids.has(m.id)) errors.push(`onboarding.firstCatch.mutations: "${m.id}" is listed twice`);
		ids.add(m.id);
		if (mutations === undefined) continue;
		const row = mutations.find((r) => r.id === m.id);
		if (row === undefined) errors.push(`onboarding.firstCatch.mutations: unknown mutation "${m.id}" (${MUTATIONS_FILE})`);
		else if (row.displayName !== m.displayName) {
			errors.push(`onboarding.firstCatch.mutations: "${m.id}" is "${row.displayName}" in ${MUTATIONS_FILE}, not "${m.displayName}"`);
		}
	}

	const upgrade = content.upgrades.upgrades.find((u) => u.id === o.firstUpgrade.upgrade);
	if (upgrade === undefined) errors.push(`onboarding.firstUpgrade.upgrade: unknown upgrade "${o.firstUpgrade.upgrade}"`);
	else if (o.firstUpgrade.minCost > (upgrade.levels[0]?.cost ?? 0)) {
		errors.push(`onboarding.firstUpgrade.minCost: ${o.firstUpgrade.minCost} is above the first level's price`);
	}

	const d = o.decommission;
	if (decommissionThreshold(d.thresholdBase, d.growthBp, d.maxCount) * (d.growthBp / 10000) >= 2 ** 53) {
		errors.push("onboarding.decommission: the largest threshold reaches 2^53");
	}
	return errors;
}
