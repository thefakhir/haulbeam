// Loads and validates the files in content/. Node only (run by scripts/content.sh).
// Step 1: each file's shape, with the zod schemas in tools/schema/.
// Step 2: rules across fields and files (below): clamps, references between tables, the bot
// part budget, and the economy simulation that keeps every amount below 2^53.
// Slice 3 adds the wreck spawn weights (basis points summing to 10000), mass bands, the speed
// curve, tension, the Capacitor and the upgrade tables. Later slices add their tables here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import { type Content, contentSchema } from "../tools/schema/content";
import { COLLECTION_FILES, collectionChecks } from "./collection";
import { WEATHER_FILES, weatherChecks } from "./weather";

/** The content files read so far, by key in Content. */
export const CONTENT_FILES = {
	tow: "tow.json5",
	wrecks: "wrecks.json5",
	economy: "economy.json5",
	dock: "dock.json5",
	flags: "flags.json5",
	training: "training.json5",
	upgrades: "upgrades.json5",
	...COLLECTION_FILES,
	...WEATHER_FILES,
} as const;

/** 2^53: every stored amount and every intermediate product must stay below it. */
export const SAFE_LIMIT = 2 ** 53;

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
	errors.push(...trainingChecks(content));
	errors.push(...upgradeChecks(content));
	errors.push(...economySim(content).errors);
	errors.push(...collectionChecks(content));
	errors.push(...weatherChecks(content));
	return errors;
}

/** The basis-point rule: whole weights from 0 to 10000 that sum to exactly 10000. */
export function basisPointProblem(weights: ReadonlyArray<number>): string | undefined {
	if (weights.length === 0) return "the table is empty";
	let total = 0;
	for (const w of weights) {
		if (!Number.isInteger(w) || w < 0 || w > 10000) return `weight ${w} is not a whole number from 0 to 10000`;
		total += w;
	}
	return total === 10000 ? undefined : `weights sum to ${total}, not 10000`;
}

/** The fastest tow anyone can reach: the top of the speed curve with the top Tow Speed level. */
export function maxTowSpeed(content: Content): number {
	const factor = Math.max(...content.training.speedCurve.map((p) => p.factorBp));
	const speedUpgrade = content.upgrades.upgrades.find((u) => u.id === "tow_speed");
	const bonus = speedUpgrade ? Math.max(...speedUpgrade.levels.map((l) => l.value)) : 0;
	return (content.tow.towSpeedStudsPerSecond * factor * (10000 + bonus)) / 1e8;
}

function trainingChecks(content: Content): string[] {
	const errors: string[] = [];
	const { tow, wrecks, training } = content;

	const spawn = basisPointProblem(wrecks.wrecks.map((w) => w.spawnWeightBp));
	if (spawn !== undefined) errors.push(`wrecks.wrecks spawnWeightBp: ${spawn}`);

	const bands = training.massBands;
	const bandIds = new Set<string>();
	bands.forEach((band, i) => {
		if (bandIds.has(band.id)) errors.push(`training.massBands.${i}: duplicate id ${band.id}`);
		bandIds.add(band.id);
		const prev = bands[i - 1];
		if (prev && !(band.maxMass > prev.maxMass)) {
			errors.push(`training.massBands.${i} (${band.id}): maxMass must be above the band before it`);
		}
		if (prev && band.beamPowerGain < prev.beamPowerGain) {
			errors.push(`training.massBands.${i} (${band.id}): beamPowerGain must not fall as mass rises`);
		}
	});
	const heaviest = bands[bands.length - 1];
	if (heaviest && heaviest.maxMass < tow.maxWreckMass) {
		errors.push(`training.massBands: the last band ends at ${heaviest.maxMass}, below tow.maxWreckMass (${tow.maxWreckMass})`);
	}

	const curve = training.speedCurve;
	if (curve[0] && curve[0].pull !== 0) errors.push("training.speedCurve: the first point must be at pull 0");
	curve.forEach((point, i) => {
		const prev = curve[i - 1];
		if (prev && !(point.pull > prev.pull)) errors.push(`training.speedCurve.${i}: pull must rise from point to point`);
		if (prev && point.factorBp < prev.factorBp) errors.push(`training.speedCurve.${i}: factorBp must not fall`);
	});
	const fastest = maxTowSpeed(content);
	if (fastest > tow.maxWreckSpeedStudsPerSecond) {
		errors.push(
			`the fastest tow (${fastest} studs/s, top of the speed curve with the top Tow Speed level) is above tow.maxWreckSpeedStudsPerSecond (${tow.maxWreckSpeedStudsPerSecond}); every such tow would be reset as overspeed`,
		);
	}

	if (!(tow.overloadReleaseTension < tow.overloadTension)) {
		errors.push("tow.overloadReleaseTension must be below tow.overloadTension (hysteresis)");
	}
	if (!(tow.strainTension < tow.overloadTension)) errors.push("tow.strainTension must be below tow.overloadTension");
	if (tow.overloadSeconds > tow.overloadWindowSeconds) {
		errors.push("tow.overloadSeconds is above tow.overloadWindowSeconds; overload could never happen");
	}

	const cap = training.capacitor;
	if (!(cap.perfectWindowSeconds < cap.goodWindowSeconds)) {
		errors.push("training.capacitor.perfectWindowSeconds must be below goodWindowSeconds");
	}
	if (!(cap.targetHoldSeconds - cap.goodWindowSeconds > 0)) {
		errors.push("training.capacitor: targetHoldSeconds - goodWindowSeconds must be above 0");
	}
	if (!(cap.targetHoldSeconds + cap.goodWindowSeconds < cap.maxHoldSeconds)) {
		errors.push("training.capacitor: targetHoldSeconds + goodWindowSeconds must be below maxHoldSeconds");
	}
	if (cap.goodGain > cap.perfectGain) errors.push("training.capacitor.goodGain is above perfectGain");
	if (cap.perMinuteCap < cap.perfectGain) errors.push("training.capacitor.perMinuteCap is below perfectGain");
	return errors;
}

function upgradeChecks(content: Content): string[] {
	const errors: string[] = [];
	const { upgrades, dock, economy } = content;
	const ids = new Set<string>();
	let allCosts = 0;
	for (const upgrade of upgrades.upgrades) {
		const where = `upgrades.${upgrade.id}`;
		if (ids.has(upgrade.id)) errors.push(`${where}: duplicate id`);
		ids.add(upgrade.id);
		upgrade.levels.forEach((level, i) => {
			allCosts += level.cost;
			const prev = upgrade.levels[i - 1];
			if (prev && !(level.cost > prev.cost)) errors.push(`${where}.levels.${i}: cost must rise from level to level`);
			if (prev && !(level.value > prev.value)) errors.push(`${where}.levels.${i}: value must rise from level to level`);
		});
	}
	// Every cost, and the Scrap to buy everything, stays below 2^53.
	if (!(allCosts < SAFE_LIMIT)) errors.push(`upgrades: the costs add up to ${allCosts}, not below 2^53`);

	const pads = upgrades.upgrades.find((u) => u.id === "pad_slots");
	if (pads) {
		const first = pads.levels[0];
		if (first && !(first.value > dock.padCount)) {
			errors.push(`upgrades.pad_slots: level 1 (${first.value} pads) must be above dock.padCount (${dock.padCount})`);
		}
		const last = pads.levels[pads.levels.length - 1];
		if (last && last.value > economy.sim.maxPads) {
			errors.push(`upgrades.pad_slots: the top level (${last.value} pads) is above economy.sim.maxPads (${economy.sim.maxPads})`);
		}
		if (last && last.value > dock.storageCap) {
			errors.push(`upgrades.pad_slots: the top level (${last.value} pads) is above dock.storageCap`);
		}
	}
	return errors;
}

function fleetChecks(content: Content): string[] {
	const errors: string[] = [];
	const { bots, economy, dock } = content;

	const { rarities, sizes, variants } = content;
	const rarityIds = new Set<string>(rarities.rarities.map((r) => r.id));
	for (const id of Object.keys(economy.baseByRarity)) {
		if (!rarityIds.has(id)) errors.push(`economy.baseByRarity.${id}: no such rarity in rarities.json5`);
	}
	for (const r of rarities.rarities) {
		if (!(r.id in economy.baseByRarity)) errors.push(`rarities.rarities (${r.id}): no economy.baseByRarity entry`);
		// Rates are basis points of Scrap per second, so a small base never floors to 0/s; a zero
		// base would.
		else if (!(economy.baseByRarity[r.id] > 0)) errors.push(`economy.baseByRarity.${r.id}: a bot of this tier would earn 0/s`);
	}

	bots.models.forEach((model, i) => {
		const where = `bots.models.${i} (${model.id})`;
		if (model.legs % 2 !== 0) errors.push(`${where}: legs must be even (one pair per side)`);
	});
	const placeholderModel = bots.models.find((m) => m.id === bots.placeholder.model);
	if (placeholderModel === undefined) {
		errors.push(`bots.placeholder.model: ${bots.placeholder.model} is not in bots.models`);
	} else if (placeholderModel.rarity !== bots.placeholder.rarity) {
		errors.push(`bots.placeholder.rarity: ${bots.placeholder.rarity} is not the model's tier (${placeholderModel.rarity})`);
	}
	if (!sizes.sizes.some((sz) => sz.multiplierBp === bots.placeholder.sizeBp)) {
		errors.push(`bots.placeholder.sizeBp (${bots.placeholder.sizeBp}) is not the multiplier of any size in sizes.json5`);
	}
	if (!variants.variants.some((v) => v.id === bots.placeholder.variant)) {
		errors.push(`bots.placeholder.variant: ${bots.placeholder.variant} is not in variants.json5`);
	}
	// The economy simulation must cover the largest size and variant the tables can roll.
	const maxSize = Math.max(...sizes.sizes.map((sz) => sz.multiplierBp));
	if (maxSize > economy.sim.maxSizeBp) errors.push(`sizes: the largest multiplier (${maxSize}) is above economy.sim.maxSizeBp`);
	const maxVariant = Math.max(...variants.variants.map((v) => v.multiplierBp));
	if (maxVariant > economy.sim.maxVariantBp) {
		errors.push(`variants: the largest multiplier (${maxVariant}) is above economy.sim.maxVariantBp`);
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
