// Loads and validates the files in content/. Node only (run by scripts/content.sh).
// Step 1: each file's shape, with the zod schemas in tools/schema/.
// Step 2: rules across fields and files (below): clamps, references between tables, the bot
// part budget, and the economy simulation that keeps every amount below 2^53.
// Later slices add rarity weight sums and their other tables here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import { type Content, contentSchema } from "../tools/schema/content";

/** The content files read so far, by key in Content. */
export const CONTENT_FILES = {
	tow: "tow.json5",
	wrecks: "wrecks.json5",
	bots: "bots.json5",
	economy: "economy.json5",
	dock: "dock.json5",
	flags: "flags.json5",
} as const;

/** 2^53: every stored amount and every intermediate product must stay below it. */
export const SAFE_LIMIT = 2 ** 53;

/** Parts the primitive grammar uses for a bot besides its legs (packages/primitive-bot-grammar). */
export const GRAMMAR_FIXED_PARTS = 8;

export type ValidationResult = { ok: true; content: Content } | { ok: false; errors: string[] };

/** Reads every content file into one object, keyed like Content. Shapes are not checked yet. */
export function readRawContent(contentDir: string): Record<string, unknown> {
	const raw: Record<string, unknown> = {};
	for (const [key, file] of Object.entries(CONTENT_FILES)) {
		const text = readFileSync(join(contentDir, file), "utf8");
		try {
			raw[key] = JSON5.parse<unknown>(text);
		} catch (err) {
			throw new Error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return raw;
}

/** Validates parsed content. Pure: no disk access, so specs can pass objects straight in. */
export function validateContent(raw: unknown): ValidationResult {
	const parsed = contentSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? issue.path.join(".") : "(root)";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, content: parsed.data };
}

/** Reads and validates content/, throwing one error that lists every problem. */
export function loadContent(contentDir: string): Content {
	const result = validateContent(readRawContent(contentDir));
	if (!result.ok) {
		throw new Error(`content is invalid:\n  ${result.errors.join("\n  ")}`);
	}
	return result.content;
}

function crossChecks(content: Content): string[] {
	const errors: string[] = [];
	const { tow } = content;

	if (tow.minWreckMass > tow.maxWreckMass) {
		errors.push(`tow.minWreckMass (${tow.minWreckMass}) is above tow.maxWreckMass (${tow.maxWreckMass})`);
	}
	// The velocity clamp must leave room for a normal tow, or every tow would be clamped.
	if (tow.maxWreckSpeedStudsPerSecond < tow.towSpeedStudsPerSecond) {
		errors.push(
			`tow.maxWreckSpeedStudsPerSecond (${tow.maxWreckSpeedStudsPerSecond}) is below tow.towSpeedStudsPerSecond (${tow.towSpeedStudsPerSecond})`,
		);
	}

	const seen = new Set<string>();
	content.wrecks.wrecks.forEach((wreck, i) => {
		const where = `wrecks.wrecks.${i} (${wreck.id})`;
		if (seen.has(wreck.id)) {
			errors.push(`${where}: duplicate id`);
		}
		seen.add(wreck.id);
		if (wreck.mass < tow.minWreckMass || wreck.mass > tow.maxWreckMass) {
			errors.push(`${where}: mass ${wreck.mass} is outside ${tow.minWreckMass}..${tow.maxWreckMass} (tow.json5)`);
		}
	});
	errors.push(...fleetChecks(content));
	errors.push(...economySim(content).errors);
	return errors;
}

function fleetChecks(content: Content): string[] {
	const errors: string[] = [];
	const { bots, economy, dock } = content;

	const rarityIds = new Set<string>();
	for (const rarity of bots.rarities) {
		if (rarityIds.has(rarity.id)) errors.push(`bots.rarities: duplicate rarity ${rarity.id}`);
		rarityIds.add(rarity.id);
	}
	for (const id of Object.keys(economy.baseByRarity)) {
		if (!rarityIds.has(id)) errors.push(`economy.baseByRarity.${id}: no such rarity in bots.rarities`);
	}

	const modelIds = new Set<string>();
	bots.models.forEach((model, i) => {
		const where = `bots.models.${i} (${model.id})`;
		if (modelIds.has(model.id)) errors.push(`${where}: duplicate id`);
		modelIds.add(model.id);
		const parts = GRAMMAR_FIXED_PARTS + model.legs;
		if (parts > dock.maxPartsPerBot) {
			errors.push(`${where}: the primitive grammar would build ${parts} parts, above ${dock.maxPartsPerBot}`);
		}
		if (model.legs % 2 !== 0) errors.push(`${where}: legs must be even (one pair per side)`);
	});
	if (!modelIds.has(bots.placeholder.model)) {
		errors.push(`bots.placeholder.model: ${bots.placeholder.model} is not in bots.models`);
	}
	if (!rarityIds.has(bots.placeholder.rarity)) {
		errors.push(`bots.placeholder.rarity: ${bots.placeholder.rarity} is not in bots.rarities`);
	}
	if (bots.placeholder.sizeBp > economy.sim.maxSizeBp) {
		errors.push(`bots.placeholder.sizeBp (${bots.placeholder.sizeBp}) is above economy.sim.maxSizeBp`);
	}

	if (dock.padCount > economy.sim.maxPads) {
		errors.push(`dock.padCount (${dock.padCount}) is above economy.sim.maxPads (${economy.sim.maxPads})`);
	}
	if (dock.storageCap < dock.padCount) {
		errors.push(`dock.storageCap (${dock.storageCap}) is below dock.padCount (${dock.padCount})`);
	}
	if (dock.storageCap > economy.sim.maxStorage) {
		errors.push(`dock.storageCap (${dock.storageCap}) is above economy.sim.maxStorage`);
	}
	if (dock.padDiameterStuds > dock.padSpacingStuds) {
		errors.push(`dock.padDiameterStuds (${dock.padDiameterStuds}) is above dock.padSpacingStuds; pads would overlap`);
	}
	return errors;
}

export interface EconomySimResult {
	/** Largest dock rate, in Scrap per second times 10000. */
	maxRateBp: number;
	/** Scrap earned at that rate over economy.sim.years. */
	maxBalance: number;
	/** Largest single offline claim. */
	maxOfflineClaim: number;
	errors: string[];
}

/**
 * The economy simulation: the largest reachable rate, balance and offline claim, computed with
 * the same multiply-then-divide steps as the game (shared/economy/income.ts), with every
 * intermediate product checked against 2^53.
 */
export function economySim(content: Content): EconomySimResult {
	const { economy } = content;
	const sim = economy.sim;
	const errors: string[] = [];
	const check = (what: string, value: number): void => {
		if (!(value < SAFE_LIMIT)) errors.push(`economy sim: ${what} reaches ${value}, not below 2^53`);
	};
	const maxBase = Math.max(...Object.values(economy.baseByRarity));
	// Per bot: base x size in basis points, then each multiplier in basis points, dividing by
	// 10000 after each one.
	let perBot = maxBase * sim.maxSizeBp;
	check("base x size", perBot);
	const factors: Array<[string, number]> = [
		["mutation", 10000 + sim.maxMutationBp],
		["variant", sim.maxVariantBp],
		["core shards", 10000 + sim.maxCoreShards * sim.coreShardBp],
	];
	for (const [name, factor] of factors) {
		check(`rate x ${name}`, perBot * factor);
		perBot = Math.floor((perBot * factor) / 10000);
	}
	const maxRateBp = perBot * sim.maxPads;
	check("dock rate", maxRateBp);
	const seconds = sim.years * 365 * 24 * 3600;
	// The game adds income tick by tick (a few seconds of rate at a time), so only the total is
	// a stored amount; it is computed here in whole Scrap per second to stay exact.
	const maxBalance = Math.ceil(maxRateBp / 10000) * seconds;
	check("balance", maxBalance);
	check("one minute of income in basis points", maxRateBp * 60);
	// Offline: rate x seconds, then / 10000 to Scrap, then x share / 10000.
	const offlineGross = maxRateBp * economy.offlineCapSeconds;
	check("offline rate x cap", offlineGross);
	const offlineScrap = Math.floor(offlineGross / 10000);
	check("offline Scrap x share", offlineScrap * economy.offlineRateBp);
	const maxOfflineClaim = Math.floor((offlineScrap * economy.offlineRateBp) / 10000);
	return { maxRateBp, maxBalance, maxOfflineClaim, errors };
}
