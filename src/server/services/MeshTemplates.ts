// The TemplateSource over slice 1b's AssetLoader: BotBuilder gets the uploaded mesh for a bot or
// prop when it has loaded, and undefined otherwise (not loaded yet, no asset id, rejected, failed
// or timed out), so BotBuilder builds the primitive fallback instead of AssetLoader's one-box
// fallback.
//
// The mesh template is copied once per asset and prepared for BotBuilder and the client: each part
// gets a RevealOrder by slot and the copy gets a PrimaryPart whose PivotOffset keeps the pivot at
// the base centre (shared/art/botTemplate.ts). The shared template in ReplicatedStorage is never
// changed. get() never yields.
//
// Templates are found by name in ReplicatedStorage.HaulbeamArt rather than through AssetLoader's
// module state, so code that requires these modules separately (the smoke tests) sees them too.
import { PART_REVEAL_ATTR, PART_SLOT_ATTR } from "shared/fleet/contract";
import { primaryPartIndex, revealOrderForSlot } from "shared/art/botTemplate";
import { ART_MODELS, ArtModelKey } from "shared/generated/art";
import { ReplicatedStorage } from "@rbxts/services";
import { ART_FOLDER, ATTR_FALLBACK } from "./AssetLoader";
import { TemplateSource } from "./TemplateSource";

const prepared = new Map<string, Model>();

function isArtKey(name: string): name is ArtModelKey {
	return ART_MODELS[name as ArtModelKey] !== undefined;
}

/** AssetLoader's loaded mesh template for an art key, or undefined (loading, fallback, unknown). */
export function loadedArt(key: string): Model | undefined {
	const t = ReplicatedStorage.FindFirstChild(ART_FOLDER)?.FindFirstChild(key);
	return t !== undefined && t.IsA("Model") && t.GetAttribute(ATTR_FALLBACK) === false ? t : undefined;
}

function prepare(source: Model): Model {
	const copy = source.Clone();
	const parts = new Array<BasePart>();
	for (const d of copy.GetDescendants()) if (d.IsA("BasePart")) parts.push(d);
	const slots = parts.map((p) => {
		const s = p.GetAttribute(PART_SLOT_ATTR);
		return typeIs(s, "string") ? s : "secondary";
	});
	parts.forEach((p, i) => p.SetAttribute(PART_REVEAL_ATTR, revealOrderForSlot(slots[i])));
	const index = primaryPartIndex(slots);
	if (index !== undefined) {
		const primary = parts[index];
		copy.PrimaryPart = primary;
		// With a PrimaryPart the pivot is PrimaryPart.CFrame * PivotOffset; keep it at the origin.
		primary.PivotOffset = primary.CFrame.Inverse();
	}
	return copy;
}

/** The loaded mesh for an art key, prepared for BotBuilder, or undefined if it has none. */
export function meshTemplate(assetName: string): Model | undefined {
	const cached = prepared.get(assetName);
	if (cached) return cached;
	if (!isArtKey(assetName)) return undefined;
	const t = loadedArt(assetName);
	if (t === undefined) return undefined;
	const copy = prepare(t);
	prepared.set(assetName, copy);
	return copy;
}

export const assetLoaderTemplates: TemplateSource = {
	name: "asset-loader",
	get(assetName: string) {
		return meshTemplate(assetName);
	},
};
