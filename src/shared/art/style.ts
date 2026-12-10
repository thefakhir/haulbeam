// How each art part looks in Roblox: material, colour and transparency per bible slot (bible 3.1,
// plan 1.10), with the Lite form. Pure data in, data out: no Roblox services, so Lune specs run it.
//
// The Roblox importer drops the glTF materials (every MeshPart arrives as grey Plastic; see
// art/design/roblox-constraints.md, "First upload results"), so AssetLoader applies this to every
// part it loads, using the slot and colour that tools/artgen.ts read from the .glb.
import { ArtPart, SlotName } from "shared/generated/art";

/** Roblox Enum.Material names the slots use. */
export type SlotMaterial = "SmoothPlastic" | "Metal" | "Neon" | "Glass";

export interface PartStyle {
	readonly material: SlotMaterial;
	/** sRGB #RRGGBB for Color3.fromHex. */
	readonly colorHex: string;
	/** Roblox Transparency (0 is opaque). */
	readonly transparency: number;
	readonly castShadow: boolean;
}

const MATERIAL: { readonly [K in SlotName]: SlotMaterial } = {
	primary: "SmoothPlastic",
	secondary: "SmoothPlastic",
	trim: "Metal",
	glow: "Neon",
	glass: "Glass",
};

/** Bible 3.3: glass is always dark-tinted; Lite mode shows it as this flat colour. */
export const LITE_GLASS_HEX = "#0E0824";

/**
 * The brightest a painted colour (Primary, Secondary, Trim) may be, as HSV value (0..1). The
 * palette's near-white hull paint (#E6E2D6) clipped to pure white facing the key light once the
 * visibility pass lifted the light (crates, helmets, dock rims); capped here it keeps its tint and
 * shading. Scaling keeps the hue and saturation. 0.8 still clipped a helmet's top seen from above
 * under the Derelict room light; 0.72 holds it under 0.5% in that view.
 */
export const PAINT_CEILING = 0.72;

/**
 * Pale glow (low saturation) is capped at this value: a near-white Neon part renders as a white
 * blob under exposure and bloom (a Common bot's #B8C0CC eyes did). Saturated glow keeps its colour,
 * since it clips per channel and still reads as its hue.
 */
export const PALE_GLOW_CEILING = 0.62;
/** Glow at or under this saturation counts as pale. */
export const PALE_GLOW_SATURATION = 0.35;

function channels(hex: string): [number, number, number] {
	const v = (i: number) => tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
	return [v(0), v(1), v(2)];
}

function scaledHex(c: [number, number, number], f: number): string {
	const out = new Array<string>();
	for (const v of c) out.push(string.format("%02X", math.clamp(math.floor(v * f + 0.5), 0, 255)));
	return "#" + out.join("");
}

/** A painted colour with its HSV value capped at PAINT_CEILING (hue and saturation kept). */
export function paintSafeHex(hex: string): string {
	const c = channels(hex);
	const max = math.max(c[0], c[1], c[2]);
	const cap = PAINT_CEILING * 255;
	return max > cap ? scaledHex(c, cap / max) : hex.upper();
}

/** A glow colour with pale glow capped at PALE_GLOW_CEILING; saturated glow unchanged. */
export function glowSafeHex(hex: string): string {
	const c = channels(hex);
	const max = math.max(c[0], c[1], c[2]);
	const min = math.min(c[0], c[1], c[2]);
	const saturation = max > 0 ? (max - min) / max : 0;
	const cap = PALE_GLOW_CEILING * 255;
	return saturation <= PALE_GLOW_SATURATION && max > cap ? scaledHex(c, cap / max) : hex.upper();
}

/** The bible's glass opacity (55%) when the .glb does not carry one. */
const GLASS_ALPHA = 0.55;

export function styleForPart(part: ArtPart, lite: boolean): PartStyle {
	if (part.slot === "glass") {
		if (lite) return { material: "SmoothPlastic", colorHex: LITE_GLASS_HEX, transparency: 0, castShadow: false };
		const alpha = part.alpha < 1 ? part.alpha : GLASS_ALPHA;
		return { material: "Glass", colorHex: part.colorHex, transparency: 1 - alpha, castShadow: false };
	}
	// Glow parts never cast shadows: they are the light. Small trim and paint do (bible 5.1).
	if (part.slot === "glow") return { material: "Neon", colorHex: glowSafeHex(part.colorHex), transparency: 0, castShadow: false };
	return { material: MATERIAL[part.slot], colorHex: paintSafeHex(part.colorHex), transparency: 0, castShadow: true };
}

/** The part with this name in a model's part list, or undefined (a part the .glb did not have). */
export function findPart(parts: ReadonlyArray<ArtPart>, name: string): ArtPart | undefined {
	for (const p of parts) if (p.name === name) return p;
	return undefined;
}

/** Suffix the importer adds to a node's wrapper Model when the node and its mesh share a name. */
const NODE_SUFFIX = "_Node";

/**
 * The part a loaded MeshPart stands for. The importer names each MeshPart after the glTF *mesh*
 * and wraps it in a Model named after the glTF *node* (with "_Node" added when the two names are
 * the same). art.ts lists node names, so a robot's MeshPart "glow_eyes" (mesh named like its node)
 * matches by its own name, while a prop's "glow_ring_mesh" matches through its wrapper "glow_ring".
 * Undefined for a part the .glb did not have.
 */
export function findPartForMesh(
	parts: ReadonlyArray<ArtPart>,
	meshPartName: string,
	parentName: string | undefined,
): ArtPart | undefined {
	const own = findPart(parts, meshPartName);
	if (own !== undefined || parentName === undefined) return own;
	const node =
		parentName.size() > NODE_SUFFIX.size() && parentName.sub(-NODE_SUFFIX.size()) === NODE_SUFFIX
			? parentName.sub(1, parentName.size() - NODE_SUFFIX.size())
			: parentName;
	return findPart(parts, node);
}
