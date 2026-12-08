// Loads and validates content/shop.json5 (slice 11a). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/shop.ts.
// Step 2: rules across fields and against registry.json5 (below):
//   - pass keys are unique, and no two passes share a non-zero pass id;
//   - every cosmetic names a known pass, and every pass unlocks at least one cosmetic;
//   - cosmetic ids are unique, also against the Registry's cosmetics (one owned list holds both);
//   - every beam colour (main and glow) is clear of the default cyan, the strain amber and the
//     overload red, and its main colour is clear of every Registry beam colour and of the other
//     shop beam colours, so a pack colour never looks like one the Registry gives;
//   - every dock theme's ring is clear of the default deck-glow cyan, its deck is dark and the
//     ring reads on the deck; the deck is no darker than the bible's shadow metal.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { RegistryContent } from "../tools/schema/registry";
import { type ShopContent, shopFileSchema } from "../tools/schema/shop";
import { MIN_BEAM_DISTANCE, RESERVED_BEAM_HEX, colourDistance, loadRegistry } from "./registry";

export const SHOP_FILE = "shop.json5";

/** The pad rings' default colour (bible 2.2, deck glow). A theme ring must look different. */
export const DEFAULT_RING_HEX = "#3FF0FF";
/** A theme deck is at most this bright (relative luminance), like the bible's hull metals. */
export const MAX_DECK_LUMINANCE = 0.05;
/** The bible's darkest allowed surface (2.2, shadow metal); a theme deck is no darker. */
export const DARKEST_SURFACE_HEX = "#1B1E2B";
/** A theme ring has at least this contrast against its deck. */
export const MIN_RING_CONTRAST = 3;

export type ShopValidationResult = { ok: true; shop: ShopContent } | { ok: false; errors: string[] };

export function readRawShop(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, SHOP_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${SHOP_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** WCAG relative luminance of a #RRGGBB colour. */
export function relativeLuminance(hex: string): number {
	const n = Number.parseInt(hex.slice(1), 16);
	const channel = (v: number) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio of two #RRGGBB colours. */
export function contrastRatio(a: string, b: string): number {
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function crossChecks(shop: ShopContent, registry: RegistryContent): string[] {
	const errors: string[] = [];

	const keys = new Set<string>();
	const passIds = new Map<number, string>();
	shop.passes.forEach((p, i) => {
		const where = `shop.passes.${i} (${p.key})`;
		if (keys.has(p.key)) errors.push(`${where}: duplicate key`);
		keys.add(p.key);
		if (p.passId !== 0) {
			const other = passIds.get(p.passId);
			if (other !== undefined) errors.push(`${where}: pass id ${p.passId} is also used by ${other}`);
			passIds.set(p.passId, p.key);
		}
	});

	const ids = new Set<string>(registry.cosmetics.map((c) => c.id));
	const registryIds = new Set(ids);
	const unlocks = new Map<string, number>();
	const registryBeams = registry.cosmetics.flatMap((c) => (c.slot === "beam" ? [{ id: c.id, hex: c.mainHex }] : []));
	const shopBeams: Array<{ id: string; hex: string }> = [];
	shop.cosmetics.forEach((c, i) => {
		const where = `shop.cosmetics.${i} (${c.id})`;
		if (registryIds.has(c.id)) errors.push(`${where}: id is already a Registry cosmetic`);
		else if (ids.has(c.id)) errors.push(`${where}: duplicate id`);
		ids.add(c.id);
		if (!keys.has(c.pass)) errors.push(`${where}: pass ${c.pass} is not in shop.passes`);
		unlocks.set(c.pass, (unlocks.get(c.pass) ?? 0) + 1);

		if (c.slot === "beam") {
			for (const [role, reserved] of Object.entries(RESERVED_BEAM_HEX)) {
				for (const hex of [c.mainHex, c.glowHex]) {
					const d = colourDistance(hex, reserved);
					if (d < MIN_BEAM_DISTANCE) {
						errors.push(`${where}: ${hex} is too close to the beam's ${role} colour ${reserved} (${d.toFixed(0)} < ${MIN_BEAM_DISTANCE})`);
					}
				}
			}
			for (const other of [...registryBeams, ...shopBeams]) {
				const d = colourDistance(c.mainHex, other.hex);
				if (d < MIN_BEAM_DISTANCE) errors.push(`${where}: main ${c.mainHex} is too close to ${other.id} (${d.toFixed(0)})`);
			}
			shopBeams.push({ id: c.id, hex: c.mainHex });
			return;
		}

		const d = colourDistance(c.ringHex, DEFAULT_RING_HEX);
		if (d < MIN_BEAM_DISTANCE) errors.push(`${where}: ring ${c.ringHex} is too close to the default ring ${DEFAULT_RING_HEX} (${d.toFixed(0)})`);
		const lum = relativeLuminance(c.deckHex);
		if (lum > MAX_DECK_LUMINANCE) errors.push(`${where}: deck ${c.deckHex} is too bright (luminance ${lum.toFixed(3)} > ${MAX_DECK_LUMINANCE})`);
		const floor = relativeLuminance(DARKEST_SURFACE_HEX);
		if (lum < floor) {
			errors.push(`${where}: deck ${c.deckHex} is darker than the darkest allowed surface ${DARKEST_SURFACE_HEX} (luminance ${lum.toFixed(4)} < ${floor.toFixed(4)})`);
		}
		const contrast = contrastRatio(c.ringHex, c.deckHex);
		if (contrast < MIN_RING_CONTRAST) errors.push(`${where}: ring on deck contrast ${contrast.toFixed(2)} < ${MIN_RING_CONTRAST}`);
	});

	for (const key of keys) {
		if ((unlocks.get(key) ?? 0) === 0) errors.push(`shop.passes (${key}): the pass unlocks no cosmetic`);
	}
	return errors;
}

/** Validates parsed shop content against the Registry's. Pure, so specs can pass objects. */
export function validateShop(raw: unknown, registry: RegistryContent): ShopValidationResult {
	const parsed = shopFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `shop.${issue.path.join(".")}` : "shop";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data, registry);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, shop: parsed.data };
}

/** Reads and validates content/shop.json5 against the rest of content/. */
export function loadShop(contentDir: string): { shop: ShopContent; registry: RegistryContent } {
	const { registry } = loadRegistry(contentDir);
	const result = validateShop(readRawShop(contentDir), registry);
	if (!result.ok) throw new Error(`${SHOP_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	return { shop: result.shop, registry };
}
