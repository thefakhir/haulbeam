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

/** The bible's glass opacity (55%) when the .glb does not carry one. */
const GLASS_ALPHA = 0.55;

export function styleForPart(part: ArtPart, lite: boolean): PartStyle {
	if (part.slot === "glass") {
		if (lite) return { material: "SmoothPlastic", colorHex: LITE_GLASS_HEX, transparency: 0, castShadow: false };
		const alpha = part.alpha < 1 ? part.alpha : GLASS_ALPHA;
		return { material: "Glass", colorHex: part.colorHex, transparency: 1 - alpha, castShadow: false };
	}
	// Glow parts never cast shadows: they are the light. Small trim and paint do (bible 5.1).
	return { material: MATERIAL[part.slot], colorHex: part.colorHex, transparency: 0, castShadow: part.slot !== "glow" };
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
