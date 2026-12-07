// Builds bot and prop Models. Templates come from the sources in BotTemplates.ts (the uploaded
// meshes from slice 1b's AssetLoader); when none has one ready, the primitive fallback is
// built from packages/primitive-bot-grammar. No CSG. Every part is anchored, non-colliding,
// non-queryable and casts no shadow (constraints 5); the dock deck is the floor.
import { BOT_MODELS, BotModelId, RARITIES, RarityId } from "shared/content/generated";
import { PART_REVEAL_ATTR, PART_SLOT_ATTR } from "shared/fleet/contract";
import {
	PartSpec,
	Slot,
	buildBotSpec,
	buildCapacitorRigSpec,
	buildPowerCellSpec,
	buildScrapClusterSpec,
} from "@haulbeam/primitive-bot-grammar";
import { TEMPLATE_SOURCES } from "./BotTemplates";
import { TemplateSource } from "./TemplateSource";

export const SCRAP_CLUSTER_ASSET = "pickup_scrap_cluster";
/** Slice 3 props: the Capacitor Rig set piece and the Beam Power cell. */
export const CAPACITOR_RIG_ASSET = "capacitor_rig";
export const POWER_CELL_ASSET = "pickup_power_cell";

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
	p.Color = Color3.fromHex(spec.colorHex);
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
	} else {
		for (const [, row] of pairs(BOT_MODELS)) {
			if (row.meshAsset === assetName) {
				// Eyes are recoloured per bot (rarity); the template uses Common.
				model = modelFromSpec(assetName, buildBotSpec(row, RARITIES.C.colorHex));
				break;
			}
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

/** Builds one bot of a model at a size, with its rarity's eye colour, pivoted at the origin. */
export function buildBot(
	modelId: BotModelId,
	rarity: RarityId,
	sizeBp: number,
	sources: ReadonlyArray<TemplateSource> = TEMPLATE_SOURCES,
): BuiltModel {
	const row = BOT_MODELS[modelId];
	const built = cloneTemplate(row.meshAsset, sources);
	const scale = math.clamp(sizeBp / 10000, 0.3, 3);
	if (scale !== 1) built.model.ScaleTo(scale);
	// A save from a later build (or a bad edit) may name a rarity this build does not know: show
	// it as common rather than throw while the player's dock is built.
	const rarityRow = (RARITIES as { readonly [id: string]: (typeof RARITIES)[RarityId] | undefined })[rarity] ?? RARITIES.C;
	setEyeColor(built.model, Color3.fromHex(rarityRow.colorHex));
	return built;
}

/** Number of BaseParts in a model (the 12-part budget counts these). */
export function partCount(root: Instance): number {
	let n = 0;
	for (const d of root.GetDescendants()) if (d.IsA("BasePart")) n += 1;
	return n;
}
