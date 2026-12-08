// Loads and validates content/registry.json5 (slice 7). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/registry.ts.
// Step 2: rules across fields and against families.json5 and bots.json5 (below):
//   - every page is a known family, at most once, and has at least one model;
//   - every family with models in bots.json5 has a page (a family left off the pages would be
//     recorded in saves but never shown or counted);
//   - the models-only denominator, counted from bots.json5, equals `denominator` (25 in v1);
//   - one beam colour per page family and exactly one banner; unique ids;
//   - every beam colour is clear of the default beam cyan, the strain amber and the overload red,
//     and of the other beam colours, so the tension colours still read;
//   - one stretch page per kind, and the thresholds leave every reward reachable (at least one
//     model needed, never more than the page has).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { type RegistryContent, registryFileSchema } from "../tools/schema/registry";
import { loadContent } from "./validate";

export const REGISTRY_FILE = "registry.json5";

/** Basis points in a whole. */
const BP = 10000;

/** The beam colours a cosmetic must stay clear of (bible 2.3): default main, strain, overload. */
export const RESERVED_BEAM_HEX = { main: "#3FF0FF", strain: "#FFB02E", overload: "#FF4A5C" } as const;
/** Smallest RGB distance (0-255 per channel) between a beam colour and a reserved or sibling one. */
export const MIN_BEAM_DISTANCE = 70;

export type RegistryValidationResult = { ok: true; registry: RegistryContent } | { ok: false; errors: string[] };

export function readRawRegistry(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, REGISTRY_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${REGISTRY_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Models needed for a reward: the smallest n with n * 10000 >= total * bp. */
export function neededFor(total: number, thresholdBp: number): number {
	return Math.ceil((total * thresholdBp) / BP);
}

function rgb(hex: string): [number, number, number] {
	const n = Number.parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Euclidean distance between two #RRGGBB colours in 0-255 RGB. */
export function colourDistance(a: string, b: string): number {
	const [ar, ag, ab] = rgb(a);
	const [br, bg, bb] = rgb(b);
	return Math.hypot(ar - br, ag - bg, ab - bb);
}

/** The models each page holds, from bots.json5, in content order. */
export function pageModels(registry: RegistryContent, content: Content): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const family of registry.pages) out.set(family, []);
	for (const model of content.bots.models) out.get(model.family)?.push(model.id);
	return out;
}

function crossChecks(registry: RegistryContent, content: Content): string[] {
	const errors: string[] = [];
	const families = new Set(content.families.families.map((f) => f.id));
	const pages = pageModels(registry, content);

	const seenPages = new Set<string>();
	registry.pages.forEach((family, i) => {
		const where = `registry.pages.${i} (${family})`;
		if (seenPages.has(family)) errors.push(`${where}: duplicate page`);
		seenPages.add(family);
		if (!families.has(family)) errors.push(`${where}: not a family in families.json5`);
		else if ((pages.get(family) ?? []).length === 0) errors.push(`${where}: the family has no models in bots.json5`);
	});

	// Every family that has models needs a page, so a new family cannot slip past the denominator.
	const unpaged = new Set<string>();
	for (const model of content.bots.models) {
		if (!pages.has(model.family)) unpaged.add(model.family);
	}
	for (const family of unpaged) {
		errors.push(`registry.pages: family ${family} has models in bots.json5 but no Registry page`);
	}

	// The models-only denominator: models on the pages, nothing else.
	let counted = 0;
	for (const models of pages.values()) counted += models.length;
	if (counted !== registry.denominator) {
		errors.push(`registry.denominator: ${registry.denominator}, but the pages hold ${counted} models`);
	}

	// Every reward is reachable and needs at least one model.
	for (const [family, models] of pages) {
		const need = neededFor(models.length, registry.familyThresholdBp);
		if (need < 1 || need > models.length) errors.push(`registry: page ${family} needs ${need} of ${models.length}`);
	}
	const overallNeed = neededFor(counted, registry.overallThresholdBp);
	if (overallNeed < 1 || overallNeed > counted) errors.push(`registry: the banner needs ${overallNeed} of ${counted}`);

	const ids = new Set<string>();
	const beamFamilies = new Map<string, number>();
	let banners = 0;
	const beamHexes: Array<{ id: string; hex: string }> = [];
	registry.cosmetics.forEach((c, i) => {
		const where = `registry.cosmetics.${i} (${c.id})`;
		if (ids.has(c.id)) errors.push(`${where}: duplicate id`);
		ids.add(c.id);
		if (c.slot === "banner") {
			banners += 1;
			return;
		}
		if (!seenPages.has(c.family)) errors.push(`${where}: family ${c.family} has no Registry page`);
		beamFamilies.set(c.family, (beamFamilies.get(c.family) ?? 0) + 1);
		for (const [role, reserved] of Object.entries(RESERVED_BEAM_HEX)) {
			for (const hex of [c.mainHex, c.glowHex]) {
				const d = colourDistance(hex, reserved);
				if (d < MIN_BEAM_DISTANCE) {
					errors.push(`${where}: ${hex} is too close to the beam's ${role} colour ${reserved} (${d.toFixed(0)} < ${MIN_BEAM_DISTANCE})`);
				}
			}
		}
		for (const other of beamHexes) {
			const d = colourDistance(c.mainHex, other.hex);
			if (d < MIN_BEAM_DISTANCE) errors.push(`${where}: main ${c.mainHex} is too close to ${other.id} (${d.toFixed(0)})`);
		}
		beamHexes.push({ id: c.id, hex: c.mainHex });
	});
	for (const family of registry.pages) {
		const n = beamFamilies.get(family) ?? 0;
		if (n !== 1) errors.push(`registry: page ${family} needs exactly one beam cosmetic, has ${n}`);
	}
	if (banners !== 1) errors.push(`registry: exactly one banner cosmetic is needed, found ${banners}`);

	const kinds = new Set<string>();
	for (const page of registry.stretchPages) {
		if (kinds.has(page.kind)) errors.push(`registry.stretchPages: duplicate ${page.kind} page`);
		kinds.add(page.kind);
	}
	return errors;
}

/** Validates parsed registry content against the rest of content/. Pure, so specs can pass objects. */
export function validateRegistry(raw: unknown, content: Content): RegistryValidationResult {
	const parsed = registryFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `registry.${issue.path.join(".")}` : "registry";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, content);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, registry: parsed.data };
}

/** Reads and validates content/registry.json5 against the rest of content/. */
export function loadRegistry(contentDir: string): { registry: RegistryContent; content: Content } {
	const content = loadContent(contentDir);
	const result = validateRegistry(readRawRegistry(contentDir), content);
	if (!result.ok) throw new Error(`${REGISTRY_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	return { registry: result.registry, content };
}
