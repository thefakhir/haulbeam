// Builds bot and prop Models. Templates come from the sources in BotTemplates.ts (the uploaded
// meshes from slice 1b's AssetLoader); when none has one ready, the primitive fallback is
// built from packages/primitive-bot-grammar. No CSG. Every part is anchored, non-colliding,
// non-queryable and casts no shadow (constraints 5); the dock deck is the floor.
import { isModelId, isRarityId, isVariantId, modelOf, variantOf } from "shared/collection/catalog";
import { rarityLookPlan } from "shared/collection/looks";
import { glowSafeHex, paintSafeHex } from "shared/art/style";
import { botDisplayScale } from "shared/collection/padFit";
import { resolvePaint } from "shared/collection/reveal";
import type { ModelId } from "shared/content/generatedCollection";
import { PART_REVEAL_ATTR, PART_SLOT_ATTR } from "shared/fleet/contract";
import {
	PartSpec,
	Slot,
	buildBotSpec,
	buildBeaconMastSpec,
	buildCapacitorRigSpec,
	buildExchangeStallSpec,
	buildKz4Spec,
	buildPowerCellSpec,
	buildScrapClusterSpec,
	DIM_EYE_HEX,
} from "@haulbeam/primitive-bot-grammar";
import { TEMPLATE_SOURCES } from "./BotTemplates";
import { BEACON_ASSET } from "shared/drive/contract";
import { TemplateSource } from "./TemplateSource";

export const SCRAP_CLUSTER_ASSET = "pickup_scrap_cluster";
/** Slice 3 props: the Capacitor Rig set piece and the Beam Power cell. */
export const CAPACITOR_RIG_ASSET = "capacitor_rig";
export const POWER_CELL_ASSET = "pickup_power_cell";
/** Slice 10: Broker Unit KZ-4 and its exchange stall. */
export const KZ4_ASSET = "kz4";
export const EXCHANGE_STALL_ASSET = "kz4_exchange_stall";

const SLOT_MATERIAL: { readonly [K in Slot]: Enum.Material } = {
	primary: Enum.Material.SmoothPlastic,
	secondary: Enum.Material.SmoothPlastic,
	trim: Enum.Material.Metal,
	glow: Enum.Material.Neon,
	glass: Enum.Material.Glass,
};

function partFor(spec: PartSpec): BasePart {
	let p: BasePart;
	if (spec.shape === "wedge") {
		p = new Instance("WedgePart");
	} else {
		const part = new Instance("Part");
		part.Shape =
			spec.shape === "ball"
				? Enum.PartType.Ball
				: spec.shape === "cylinder"
					? Enum.PartType.Cylinder
					: Enum.PartType.Block;
		p = part;
	}
	p.Name = spec.name;
	p.Size = new Vector3(spec.size.x, spec.size.y, spec.size.z);
	p.CFrame = new CFrame(spec.offset.x, spec.offset.y, spec.offset.z).mul(
		CFrame.Angles(math.rad(spec.rotationDeg.x), math.rad(spec.rotationDeg.y), math.rad(spec.rotationDeg.z)),
	);
	p.Color = Color3.fromHex(spec.slot === "glow" ? glowSafeHex(spec.colorHex) : spec.slot === "glass" ? spec.colorHex : paintSafeHex(spec.colorHex));
	p.Material = SLOT_MATERIAL[spec.slot];
	if (spec.slot === "glass") p.Transparency = 0.45;
	p.Anchored = true;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.CastShadow = false;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.SetAttribute(PART_SLOT_ATTR, spec.slot);
	p.SetAttribute(PART_REVEAL_ATTR, spec.revealOrder);
	return p;
}

/** A Model from part specs, pivoted at the base centre (the origin). */
export function modelFromSpec(name: string, spec: ReadonlyArray<PartSpec>): Model {
	const model = new Instance("Model");
	model.Name = name;
	let primary: BasePart | undefined;
	for (const s of spec) {
		const p = partFor(s);
		p.Parent = model;
		if (s.slot === "primary" && primary === undefined) primary = p;
	}
	model.PrimaryPart = primary;
	// With a PrimaryPart, the model's pivot is PrimaryPart.CFrame * PivotOffset (WorldPivot is
	// ignored), so move the pivot to the base centre: PivotTo then stands the bot on its base.
	if (primary) primary.PivotOffset = primary.CFrame.Inverse();
	else model.WorldPivot = new CFrame();
	return model;
}

/** The primitive fallback templates, built once per asset name. */
const primitiveCache = new Map<string, Model>();

function primitiveTemplate(assetName: string): Model | undefined {
	const cached = primitiveCache.get(assetName);
	if (cached) return cached;
	let model: Model | undefined;
	if (assetName === SCRAP_CLUSTER_ASSET) {
		model = modelFromSpec(assetName, buildScrapClusterSpec());
	} else if (assetName === CAPACITOR_RIG_ASSET) {
		model = modelFromSpec(assetName, buildCapacitorRigSpec());
	} else if (assetName === POWER_CELL_ASSET) {
		model = modelFromSpec(assetName, buildPowerCellSpec());
	} else if (assetName === KZ4_ASSET) {
		model = modelFromSpec(assetName, buildKz4Spec());
	} else if (assetName === EXCHANGE_STALL_ASSET) {
		model = modelFromSpec(assetName, buildExchangeStallSpec());
	} else if (assetName === BEACON_ASSET) {
		model = modelFromSpec(assetName, buildBeaconMastSpec());
	} else {
		if (isModelId(assetName)) {
			// Eyes are recoloured per bot (rarity glow); the template uses the dim wreck colour.
			model = modelFromSpec(assetName, buildBotSpec(modelOf(assetName), DIM_EYE_HEX));
		}
	}
	if (model) primitiveCache.set(assetName, model);
	return model;
}

/** The fallback source: always last, always answers for a known asset. */
export const primitiveTemplates: TemplateSource = {
	name: "primitive",
	get(assetName: string) {
		return primitiveTemplate(assetName);
	},
};

/** Where a template came from, for logs and the smoke test. */
export interface BuiltModel {
	readonly model: Model;
	readonly source: string;
}

/** Clones the first available template for an asset name: the sources in order, then the fallback. */
export function cloneTemplate(assetName: string, sources: ReadonlyArray<TemplateSource> = TEMPLATE_SOURCES): BuiltModel {
	for (const source of sources) {
		const [ok, template] = pcall(() => source.get(assetName));
		if (ok && template !== undefined) return { model: template.Clone(), source: source.name };
	}
	const fallback = primitiveTemplate(assetName);
	if (!fallback) error(`no template or primitive grammar for ${assetName}`);
	return { model: fallback.Clone(), source: primitiveTemplates.name };
}

/** True when a source before the primitive fallback has a template ready for this asset. */
export function hasSourceTemplate(assetName: string, sources: ReadonlyArray<TemplateSource> = TEMPLATE_SOURCES): boolean {
	for (const source of sources) {
		const [ok, template] = pcall(() => source.get(assetName));
		if (ok && template !== undefined) return true;
	}
	return false;
}

/** Sets the colour of every glow-slot part (the eyes) on a built bot. */
export function setEyeColor(model: Model, color: Color3): void {
	for (const d of model.GetDescendants()) {
		if (d.IsA("BasePart") && d.GetAttribute(PART_SLOT_ATTR) === "glow") d.Color = color;
	}
}

/** Sets the colour of every part of one slot on a built bot. */
function paintSlot(model: Model, slot: Slot, color: Color3, material?: Enum.Material): void {
	for (const d of model.GetDescendants()) {
		if (d.IsA("BasePart") && d.GetAttribute(PART_SLOT_ATTR) === slot) {
			// Painted slots keep under the paint ceiling (shared/art/style), so near-white paint
			// does not clip to white under the lifted light.
			d.Color = Color3.fromHex(paintSafeHex("#" + color.ToHex()));
			if (material !== undefined) d.Material = material;
		}
	}
}

/**
 * Paints a built bot for its variant (bible 2.7: variants change slot colours only). Standard
 * paints the model's own pair, which is also what the mesh carries. Chrome makes the Primary slot
 * Metal; Prototype paints the Trim slot in its hazard colour and returns its glow colour.
 * Decision: the bible asks for Prototype hazard stripes, but each mesh has one Trim object (the
 * frame and legs together) and variants add no textures, so the whole Trim slot turns hazard
 * orange. Real stripes need a split Trim object or a decal, left for a later art pass.
 */
export function paintVariant(model: Model, modelId: ModelId, variant: string): string | undefined {
	const v = variantOf(isVariantId(variant) ? variant : "standard");
	paintSlot(
		model,
		"primary",
		Color3.fromHex(resolvePaint(v.paint.primary, modelId)),
		v.paint.metallic === true ? Enum.Material.Metal : undefined,
	);
	paintSlot(model, "secondary", Color3.fromHex(resolvePaint(v.paint.secondary, modelId)));
	if (v.paint.stripeHex !== undefined) paintSlot(model, "trim", Color3.fromHex(v.paint.stripeHex));
	return v.paint.glowHex;
}

/** The Glow colour of a docked bot: its tier's glow (bible 2.7), or the variant's own glow. */
export function botGlowHex(rarity: string, variantGlowHex?: string): string {
	if (variantGlowHex !== undefined) return variantGlowHex;
	// A save from a later build (or a bad edit) may name a rarity this build does not know: show
	// it as Common rather than throw while the player's dock is built. Pale tier glow (Common) is
	// capped (shared/art/style glowSafeHex) so the eyes keep their tint instead of a white blob.
	return glowSafeHex(rarityLookPlan(isRarityId(rarity) ? rarity : "C", false).glowHex);
}

/**
 * Builds one bot of a model at a size, painted for its variant, with its rarity's eye glow,
 * pivoted at the origin. The Epic shell, Legendary pulse and PointLight are added by each client
 * (they depend on its Lite mode; see client/controllers/RarityLook.ts).
 * The drawn scale comes from shared/collection/padFit: it follows the size, squeezed per model so
 * the bot never spills onto the next pad. Income always uses the size's full multiplier.
 */
export function buildBot(
	modelId: ModelId,
	rarity: string,
	sizeBp: number,
	variant = "standard",
	sources: ReadonlyArray<TemplateSource> = TEMPLATE_SOURCES,
): BuiltModel {
	const built = cloneTemplate(modelId, sources);
	// The box in the pivot's frame: templates keep the pivot at the base centre with no rotation
	// (MeshTemplates.ts, modelFromSpec), so X and Z are the footprint on the pad whatever the
	// PrimaryPart's own rotation is.
	const [, extents] = built.model.GetBoundingBox();
	const scale = botDisplayScale(sizeBp, math.max(extents.X, extents.Z));
	if (scale !== 1) built.model.ScaleTo(scale);
	const variantGlow = paintVariant(built.model, modelId, variant);
	setEyeColor(built.model, Color3.fromHex(botGlowHex(rarity, variantGlow)));
	return built;
}

/** Number of BaseParts in a model (the 12-part budget counts these). */
export function partCount(root: Instance): number {
	let n = 0;
	for (const d of root.GetDescendants()) if (d.IsA("BasePart")) n += 1;
	return n;
}
