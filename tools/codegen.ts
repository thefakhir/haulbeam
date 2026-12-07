// Turns validated content/ into typed constants for the game: src/shared/content/generated.ts.
// Node only. Usage (normally through scripts/content.sh):
//   tsx tools/codegen.ts           validate, then write the generated file
//   tsx tools/codegen.ts --check   validate, then fail if the committed file is stale
// The output is deterministic (fixed key order, no timestamps or paths), so --check can compare
// bytes. It has no imports and only plain data, so roblox-ts compiles it as is.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadContent } from "../content/validate";
import {
	type Content,
	FLAG_NAMES,
	MASS_BAND_IDS,
	RARITY_IDS,
	UPGRADE_IDS,
	dockSchema,
	towSchema,
	trainingSchema,
	wreckTypeSchema,
} from "./schema/content";
import { COLLECTION_GENERATED_PATH, renderCollection } from "./codegenCollection";

/** Where the generated file lives, relative to the repo root. */
export const GENERATED_PATH = "src/shared/content/generated.ts";

const TOW_KEYS = Object.keys(towSchema.shape) as Array<keyof Content["tow"]>;
const WRECK_KEYS = Object.keys(wreckTypeSchema.shape) as Array<keyof Content["wrecks"]["wrecks"][number]>;

const DOCK_KEYS = Object.keys(dockSchema.shape) as Array<keyof Content["dock"]>;
const CAPACITOR_KEYS = Object.keys(trainingSchema.shape.capacitor.shape) as Array<keyof Content["training"]["capacitor"]>;

type Value = number | string | boolean | ReadonlyArray<Value> | { readonly [key: string]: Value };

function key(name: string): string {
	return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : JSON.stringify(name);
}

function literal(value: Value): string {
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error(`cannot emit ${value}`);
		return String(value);
	}
	if (typeof value === "string") return JSON.stringify(value);
	if (typeof value === "boolean") return value ? "true" : "false";
	if (Array.isArray(value)) return `[${(value as ReadonlyArray<Value>).map(literal).join(", ")}]`;
	const fields = Object.entries(value).map(([name, field]) => `${key(name)}: ${literal(field)}`);
	return `{ ${fields.join(", ")} }`;
}

/** The fleet, economy, dock and flag sections (content/bots, economy, dock, flags .json5). */
function renderFleet(content: Content): string[] {
	const { bots, economy, dock, flags } = content;
	const rarityUnion = RARITY_IDS.map((id) => JSON.stringify(id)).join(" | ");
	const modelIds = bots.models.map((m) => JSON.stringify(m.id));
	const flagUnion = FLAG_NAMES.map((name) => JSON.stringify(name)).join(" | ");
	const out: string[] = [
		"",
		"/** Rarity tier ids (content/bots.json5). */",
		`export type RarityId = ${rarityUnion};`,
		"",
		"export interface Rarity {",
		"\treadonly id: RarityId;",
		"\treadonly name: string;",
		"\t/** #RRGGBB. */",
		"\treadonly colorHex: string;",
		"}",
		"",
		"/** Bot model ids (content/bots.json5). */",
		`export type BotModelId = ${modelIds.join(" | ")};`,
		"",
		"/** One bot model: its data row for the primitive grammar and the art pipeline. */",
		"export interface BotModel {",
		"\treadonly id: BotModelId;",
		"\treadonly displayName: string;",
		"\treadonly family: string;",
		"\treadonly heightStuds: number;",
		"\treadonly legs: number;",
		"\treadonly primaryHex: string;",
		"\treadonly secondaryHex: string;",
		"\treadonly trimHex: string;",
		"\treadonly meshAsset: string;",
		"}",
		"",
		"/** The fixed rolls every reboot gets until slice 4. */",
		"export interface PlaceholderRolls {",
		"\treadonly model: BotModelId;",
		"\treadonly rarity: RarityId;",
		"\treadonly sizeBp: number;",
		"\treadonly variant: \"standard\";",
		"}",
		"",
		"export const RARITY_IDS: ReadonlyArray<RarityId> = [" + bots.rarities.map((r) => JSON.stringify(r.id)).join(", ") + "];",
		"",
		"export const RARITIES: { readonly [K in RarityId]: Rarity } = {",
		...bots.rarities.map((r) => `\t${r.id}: ${literal(r)},`),
		"};",
		"",
		`export const BOT_MODEL_IDS: ReadonlyArray<BotModelId> = [${modelIds.join(", ")}];`,
		"",
		"export const BOT_MODELS: { readonly [K in BotModelId]: BotModel } = {",
		...bots.models.map((m) => `\t${m.id}: ${literal(m)},`),
		"};",
		"",
		`export const PLACEHOLDER_ROLLS: PlaceholderRolls = ${literal(bots.placeholder)};`,
		"",
		"/** Economy constants (content/economy.json5). Whole Scrap; multipliers in basis points. */",
		"export interface EconomyConstants {",
		"\treadonly baseByRarity: { readonly [K in RarityId]: number };",
		"\treadonly offlineRateBp: number;",
		"\treadonly offlineCapSeconds: number;",
		"}",
		"",
		"export const ECONOMY: EconomyConstants = {",
		`\tbaseByRarity: ${literal(economy.baseByRarity)},`,
		`\tofflineRateBp: ${literal(economy.offlineRateBp)},`,
		`\tofflineCapSeconds: ${literal(economy.offlineCapSeconds)},`,
		"};",
		"",
		"/** Dock constants (content/dock.json5). */",
		"export interface DockConstants {",
		...DOCK_KEYS.map((k) => `\treadonly ${k}: number;`),
		"}",
		"",
		"export const DOCK: DockConstants = {",
		...DOCK_KEYS.map((k) => `\t${k}: ${literal(dock[k])},`),
		"};",
		"",
		"/** Feature flag names (content/flags.json5). */",
		`export type FlagName = ${flagUnion};`,
		"",
		"export const FLAG_DEFAULTS: { readonly [K in FlagName]: boolean } = {",
		...FLAG_NAMES.map((name) => `\t${key(name)}: ${literal(flags.flags[name])},`),
		"};",
		"",
		"/** Universe ids where debug commands may run (TEST only). Empty: nowhere. */",
		`export const DEBUG_UNIVERSE_IDS: ReadonlyArray<number> = ${literal(flags.debugUniverseIds)};`,
		"",
		`export const DEBUG_GRANT_MAX = ${literal(flags.debugGrantMax)};`,
	];
	return out;
}

/** The weight, training and upgrade sections (content/training, upgrades .json5). */
function renderTraining(content: Content): string[] {
	const { training, upgrades } = content;
	const bandUnion = MASS_BAND_IDS.map((id) => JSON.stringify(id)).join(" | ");
	const upgradeUnion = UPGRADE_IDS.map((id) => JSON.stringify(id)).join(" | ");
	const byId = new Map(upgrades.upgrades.map((u) => [u.id, u]));
	return [
		"",
		"/** Mass band ids (content/training.json5). */",
		`export type MassBandId = ${bandUnion};`,
		"",
		"/** A mass band: wrecks up to maxMass, and the Beam Power a tow of one earns. */",
		"export interface MassBand {",
		"\treadonly id: MassBandId;",
		"\treadonly maxMass: number;",
		"\treadonly beamPowerGain: number;",
		"}",
		"",
		"/** One point of the tow speed curve: the speed factor (basis points) at a pull. */",
		"export interface SpeedPoint {",
		"\treadonly pull: number;",
		"\treadonly factorBp: number;",
		"}",
		"",
		"/** Weight constants (content/training.json5). */",
		"export interface TrainingConstants {",
		"\t/** Mass bands, lightest first. */",
		"\treadonly massBands: ReadonlyArray<MassBand>;",
		"\treadonly basePower: number;",
		"\treadonly speedCurve: ReadonlyArray<SpeedPoint>;",
		"}",
		"",
		"export const TRAINING: TrainingConstants = {",
		`\tmassBands: ${literal(training.massBands)},`,
		`\tbasePower: ${literal(training.basePower)},`,
		`\tspeedCurve: ${literal(training.speedCurve)},`,
		"};",
		"",
		"/** Capacitor Rig constants (content/training.json5). Times in seconds. */",
		"export interface CapacitorConstants {",
		...CAPACITOR_KEYS.map((k) => `\treadonly ${k}: number;`),
		"}",
		"",
		"export const CAPACITOR: CapacitorConstants = {",
		...CAPACITOR_KEYS.map((k) => `\t${k}: ${literal(training.capacitor[k])},`),
		"};",
		"",
		"/** Upgrade ids (content/upgrades.json5). */",
		`export type UpgradeId = ${upgradeUnion};`,
		"",
		"/** One upgrade level: its cost in Scrap and the upgrade's total effect at that level. */",
		"export interface UpgradeLevel {",
		"\treadonly cost: number;",
		"\treadonly value: number;",
		"}",
		"",
		"export interface Upgrade {",
		"\treadonly id: UpgradeId;",
		"\treadonly displayName: string;",
		"\t/** Level 1 first. Level 0 (the start) is not listed. */",
		"\treadonly levels: ReadonlyArray<UpgradeLevel>;",
		"}",
		"",
		`export const UPGRADE_IDS: ReadonlyArray<UpgradeId> = [${upgrades.upgrades.map((u) => JSON.stringify(u.id)).join(", ")}];`,
		"",
		"export const UPGRADES: { readonly [K in UpgradeId]: Upgrade } = {",
		...UPGRADE_IDS.map((id) => {
			const u = byId.get(id);
			if (!u) throw new Error(`upgrades.json5 has no ${id}`);
			return `\t${id}: ${literal(u)},`;
		}),
		"};",
	];
}

/** Renders the generated module for validated content. Same input, same bytes. */
export function renderGenerated(content: Content): string {
	const wrecks = content.wrecks.wrecks;
	const ids = wrecks.map((w) => JSON.stringify(w.id));
	const out: string[] = [];
	out.push(
		"// Generated by tools/codegen.ts from content/*.json5. Do not edit by hand:",
		"// change the content files and run scripts/content.sh.",
		"",
		"/** Tow constants (content/tow.json5). Distances in studs, speeds in studs per second. */",
		"export interface TowConstants {",
		...TOW_KEYS.map((key) => `\treadonly ${key}: number;`),
		"}",
		"",
		"/** Wreck type ids (content/wrecks.json5). */",
		`export type WreckTypeId = ${ids.join(" | ")};`,
		"",
		"/** One wreck type (content/wrecks.json5). */",
		"export interface WreckType {",
		"\treadonly id: WreckTypeId;",
		"\treadonly displayName: string;",
		"\treadonly sizeStuds: { readonly x: number; readonly y: number; readonly z: number };",
		"\treadonly mass: number;",
		"\treadonly driftAmplitudeStuds: number;",
		"\treadonly driftPeriodSeconds: number;",
		"\t/** #RRGGBB, for Color3.fromHex. */",
		"\treadonly colorHex: string;",
		"\t/** Spawn weight in basis points (all wreck types sum to 10000). */",
		"\treadonly spawnWeightBp: number;",
		"}",
		"",
		"export const TOW: TowConstants = {",
		...TOW_KEYS.map((key) => `\t${key}: ${literal(content.tow[key])},`),
		"};",
		"",
		"/** Wreck type ids in content order. */",
		`export const WRECK_TYPE_IDS: ReadonlyArray<WreckTypeId> = [${ids.join(", ")}];`,
		"",
		"export const WRECK_TYPES: { readonly [K in WreckTypeId]: WreckType } = {",
	);
	for (const wreck of wrecks) {
		out.push(`\t${wreck.id}: {`);
		for (const key of WRECK_KEYS) out.push(`\t\t${key}: ${literal(wreck[key])},`);
		out.push("\t},");
	}
	out.push("};");
	out.push(...renderFleet(content));
	out.push(...renderTraining(content));
	out.push("");
	return out.join("\n");
}

/** Compares the committed generated file with what the content would generate now. */
export function isGeneratedUpToDate(committed: string, content: Content): boolean {
	return committed === renderGenerated(content);
}

function main(args: string[]): number {
	const root = resolve(__dirname, "..");
	const check = args.includes("--check");
	const unknown = args.filter((a) => a !== "--check");
	if (unknown.length > 0) {
		console.error(`error: unknown argument: ${unknown.join(" ")}`);
		return 2;
	}
	let content: Content;
	try {
		content = loadContent(join(root, "content"));
	} catch (err) {
		console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
		return 1;
	}
	// Every generated module, with its renderer. Slice 4 added the collection module.
	const outputs: Array<[string, (c: Content) => string]> = [
		[GENERATED_PATH, renderGenerated],
		[COLLECTION_GENERATED_PATH, renderCollection],
	];
	if (check) {
		let stale = false;
		for (const [path, render] of outputs) {
			let committed = "";
			try {
				committed = readFileSync(join(root, path), "utf8");
			} catch {
				// A missing file is stale.
			}
			if (committed !== render(content)) {
				console.error(`error: ${path} is stale. Run scripts/content.sh and commit the result.`);
				stale = true;
			}
		}
		if (stale) return 1;
		console.error(`content valid; ${outputs.map(([path]) => path).join(", ")} up to date`);
		return 0;
	}
	for (const [path, render] of outputs) {
		writeFileSync(join(root, path), render(content));
		console.error(`content valid; wrote ${path}`);
	}
	return 0;
}

if (require.main === module) {
	process.exitCode = main(process.argv.slice(2));
}
