// Dock plots: one per player, with the owner's pads (dock.padCount, up to 12 with the Dock Pads
// upgrade; each pad has a Glow ring) and the bots on those pads. A far dock keeps its real bots
// (the client only stops their idle motion and rarity extras); the plot model streams as one
// piece. Plots are built on demand and work without a Player, so the smoke test can fill all
// eight headlessly.
//
// A pad is the uploaded pad_dock mesh (4 parts, its deck plate collides) once AssetLoader has it,
// otherwise a primitive disc with a Neon ring (2 parts). Both are the same height, so a bot stands
// at the same place on either, and plots built before the art loaded are re-dressed by
// refreshPads(). Either way the pad is named Pad<n> and its glow part PadRing<n>.
//
// A dock theme (slice 11a, a shop cosmetic) recolours the plot's deck plate, the home's deck
// tread and deck lines, and every pad's glow ring. It adds no parts. The colours are kept as plot
// attributes, so pads built later (the Dock Pads upgrade, the mesh swap in refreshPads) and the
// home mesh swapped in late come out in the theme too.
import { Workspace } from "@rbxts/services";
import { isModelId } from "shared/collection/catalog";
import { DOCK, ECONOMY } from "shared/content/generated";
import { botRateBp } from "shared/economy/income";
import {
	BOT_ATTR,
	DOCKS_FOLDER,
	PLOT_ATTR,
	PLOT_BOTS_FOLDER,
	PLOT_DECK,
	plotName,
} from "shared/fleet/contract";
import { BOT_MUTATIONS_ATTR } from "shared/weather/contract";
import { DockedBot } from "shared/fleet/fleet";
import { padOffset, plotOrigin, plotSize } from "shared/fleet/layout";
import { ART_MODELS } from "shared/generated/art";
import { maxPadCount } from "shared/training/upgrades";
import { plotBay } from "shared/tow/bay";
import { buildBot, hasSourceTemplate, partCount } from "./BotBuilder";
import { ATTR_THEME_DECK, ATTR_THEME_RING, dressHome, tintHome } from "./DockHome";
import { loadedArt } from "./MeshTemplates";
import { bayMarker } from "./World";

const DECK_COLOR = Color3.fromHex("#343A4E");
const PAD_COLOR = Color3.fromHex("#5C6680");
const RING_COLOR = Color3.fromHex("#3FF0FF");
/** Plot attribute: how many pads are built. */
export const ATTR_PAD_COUNT = "PadCount";
/** Plot attributes: the worn dock theme's ring and deck colours as #RRGGBB, or "" for the default. */
export { ATTR_THEME_DECK, ATTR_THEME_RING };
/** The pad grid is laid out for the most pads anyone can unlock. */
const MAX_PADS = maxPadCount(DOCK);
/** Plot deck thickness; its top is this far above the plot origin. */
const DECK_THICKNESS = 0.4;
const PAD_ART = ART_MODELS.pad_dock;
/** The pad mesh is scaled so its width is dock.padDiameterStuds. */
const PAD_ART_SCALE = DOCK.padDiameterStuds / math.max(PAD_ART.boundsMax.x - PAD_ART.boundsMin.x, 0.1);
/** Pad height above the deck top (the pad_dock mesh's height); bots stand on top of it. */
const PAD_HEIGHT = PAD_ART.boundsMax.y * PAD_ART_SCALE;

function folder(): Folder {
	const existing = Workspace.FindFirstChild(DOCKS_FOLDER);
	if (existing && existing.IsA("Folder")) return existing;
	const f = new Instance("Folder");
	f.Name = DOCKS_FOLDER;
	f.Parent = Workspace;
	return f;
}

function staticPart(name: string, size: Vector3, cf: CFrame, color: Color3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.CFrame = cf;
	p.Color = color;
	p.CastShadow = false;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Parent = parent;
	return p;
}

/** The plot model, built on first use. */
export function plot(index: number): Model {
	const existing = folder().FindFirstChild(plotName(index));
	if (existing && existing.IsA("Model")) return existing;

	const model = new Instance("Model");
	model.Name = plotName(index);
	model.SetAttribute(PLOT_ATTR.owner, 0);
	// No LevelOfDetail here: game scripts may not write it (it needs the PluginOrOpenCloud
	// capability, so it passed in Luau Execution smoke runs and failed for real players).
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic;
	const o = plotOrigin(index);
	const size = plotSize(MAX_PADS, DOCK.padSpacingStuds);

	const deck = staticPart(PLOT_DECK, new Vector3(size.x, 0.4, size.z), new CFrame(o.x, o.y + 0.2, o.z), DECK_COLOR, model);
	deck.Material = Enum.Material.Metal;
	model.PrimaryPart = deck;

	const bots = new Instance("Folder");
	bots.Name = PLOT_BOTS_FOLDER;
	bots.Parent = model;

	buildPads(model, index, DOCK.padCount);
	// The plot's own dock bay (shared/tow/bay): a towed wreck brought here docks for the owner.
	bayMarker(plotBay(index), model);
	// The home dock look (DockHome): the gate, rim and deck lines, and the owner's name sign.
	dressHome(model, index);
	model.Parent = folder();
	return model;
}

/** Centre of a pad's footprint on the plot deck top. */
function padBase(index: number, pad: number): CFrame {
	const o = plotOrigin(index);
	const off = padOffset(pad, MAX_PADS, DOCK.padSpacingStuds);
	return new CFrame(o.x + off.x, o.y + DECK_THICKNESS, o.z + off.z);
}

/** The loaded pad_dock mesh template, or undefined while it is loading or on its fallback. */
function padMesh(): Model | undefined {
	return loadedArt("pad_dock");
}

/** The primitive pad: a Metal disc as tall as the mesh, with a Neon Glow ring on top. */
function primitivePad(plotModel: Model, base: CFrame, pad: number): void {
	const d = DOCK.padDiameterStuds;
	// A cylinder's axis is X; turn it upright so it stands as a disc.
	const flat = CFrame.Angles(0, 0, math.rad(90));
	const disc = staticPart(
		`Pad${pad + 1}`,
		new Vector3(PAD_HEIGHT, d, d),
		base.mul(new CFrame(0, PAD_HEIGHT / 2, 0)).mul(flat),
		PAD_COLOR,
		plotModel,
	);
	disc.Shape = Enum.PartType.Cylinder;
	disc.Material = Enum.Material.Metal;
	const ring = staticPart(
		`PadRing${pad + 1}`,
		new Vector3(0.1, d * 0.75, d * 0.75),
		base.mul(new CFrame(0, PAD_HEIGHT, 0)).mul(flat),
		RING_COLOR,
		plotModel,
	);
	ring.Shape = Enum.PartType.Cylinder;
	ring.Material = Enum.Material.Neon;
	ring.CanCollide = false;
	ring.CanQuery = false;
	ring.CanTouch = false;
}

/** The mesh pad: a clone of pad_dock whose deck plate collides and whose glow part is the ring. */
function meshPad(plotModel: Model, base: CFrame, pad: number, mesh: Model): void {
	const m = mesh.Clone();
	m.Name = `Pad${pad + 1}`;
	if (PAD_ART_SCALE !== 1) m.ScaleTo(PAD_ART_SCALE);
	m.PivotTo(base);
	for (const d of m.GetDescendants()) {
		if (!d.IsA("BasePart")) continue;
		d.CastShadow = false;
		const slot = d.GetAttribute("Slot");
		if (slot === "glow") d.Name = `PadRing${pad + 1}`;
		if (slot === "secondary") {
			// The deck plate is what players and bots stand on.
			d.CanCollide = true;
			d.CanQuery = true;
		}
	}
	m.Parent = plotModel;
}

/** A colour attribute of a plot, or the fallback when it is unset or "". */
function themeColour(plotModel: Model, attr: string, fallback: Color3): Color3 {
	const hex = plotModel.GetAttribute(attr);
	return typeIs(hex, "string") && hex !== "" ? Color3.fromHex(hex) : fallback;
}

/** Paints pad `pad`'s glow ring (the primitive ring part, or the mesh's glow parts) in the plot's ring colour. */
function paintRing(plotModel: Model, pad: number): void {
	const colour = themeColour(plotModel, ATTR_THEME_RING, RING_COLOR);
	const ring = plotModel.FindFirstChild(`PadRing${pad + 1}`);
	if (ring !== undefined && ring.IsA("BasePart")) ring.Color = colour;
	const padModel = plotModel.FindFirstChild(`Pad${pad + 1}`);
	if (padModel === undefined || !padModel.IsA("Model")) return;
	for (const d of padModel.GetDescendants()) {
		if (d.IsA("BasePart") && d.GetAttribute("Slot") === "glow") d.Color = colour;
	}
}

/** Builds pad `pad` of a plot as the mesh when it is loaded, else the primitive. True if mesh. */
function buildPad(plotModel: Model, index: number, pad: number): boolean {
	const base = padBase(index, pad);
	const mesh = padMesh();
	if (mesh) meshPad(plotModel, base, pad, mesh);
	else primitivePad(plotModel, base, pad);
	paintRing(plotModel, pad);
	return mesh !== undefined;
}

/**
 * Wears a dock theme on a plot: the pad rings in ringHex and the deck plate in deckHex, or the
 * default look when both are undefined. Adds no parts. Works without a Player (smoke test).
 */
export function setDockTheme(index: number, ringHex: string | undefined, deckHex: string | undefined): void {
	const model = plot(index);
	model.SetAttribute(ATTR_THEME_RING, ringHex ?? "");
	model.SetAttribute(ATTR_THEME_DECK, deckHex ?? "");
	const deck = model.FindFirstChild(PLOT_DECK);
	if (deck !== undefined && deck.IsA("BasePart")) deck.Color = themeColour(model, ATTR_THEME_DECK, DECK_COLOR);
	// The home's tread texture covers most of the deck and its deck lines glow like the rings, so
	// both take the theme too.
	tintHome(model);
	for (let i = 0; i < MAX_PADS; i++) paintRing(model, i);
}

/** Builds pads (with their Glow rings) up to `count` and removes any past it. */
function buildPads(model: Model, index: number, count: number): void {
	for (let i = 0; i < MAX_PADS; i++) {
		const name = `Pad${i + 1}`;
		if (i >= count) {
			model.FindFirstChild(name)?.Destroy();
			model.FindFirstChild(`PadRing${i + 1}`)?.Destroy();
			continue;
		}
		if (model.FindFirstChild(name)) continue;
		buildPad(model, index, i);
	}
	model.SetAttribute(ATTR_PAD_COUNT, count);
}

/** Shows `count` pads on a plot (the owner's pad count, from the Dock Pads upgrade). */
export function setPadCount(index: number, count: number): void {
	const model = plot(index);
	const n = math.clamp(math.floor(count), 0, MAX_PADS);
	if (model.GetAttribute(ATTR_PAD_COUNT) !== n) buildPads(model, index, n);
}

function botsFolder(index: number): Folder {
	const f = plot(index).FindFirstChild(PLOT_BOTS_FOLDER);
	if (f && f.IsA("Folder")) return f;
	error(`${plotName(index)} has no ${PLOT_BOTS_FOLDER} folder`);
}

/** World pivot for a bot on a pad: on the pad top, facing the deck centre line. */
export function padPivot(index: number, pad: number): CFrame {
	const o = plotOrigin(index);
	const facing = o.x < 0 ? math.rad(-90) : math.rad(90);
	return padBase(index, pad).mul(new CFrame(0, PAD_HEIGHT, 0)).mul(CFrame.Angles(0, facing, 0));
}

/**
 * Makes the plot show exactly these bots. Models already on the right pad are kept; new ones are
 * built. rebootUid marks a bot that just rebooted, so clients play the reveal; rebootAt is the
 * server time of the reboot.
 */
export function renderBots(index: number, bots: ReadonlyArray<DockedBot>, rebootUid?: string, rebootAt?: number): void {
	const parent = botsFolder(index);
	const wanted = new Map<string, DockedBot>();
	for (const d of bots) wanted.set(d.uid, d);
	for (const child of parent.GetChildren()) {
		const uid = child.GetAttribute(BOT_ATTR.uid);
		const want = typeIs(uid, "string") ? wanted.get(uid) : undefined;
		// A primitive bot is rebuilt once its mesh has loaded.
		const upgrade =
			want !== undefined &&
			child.GetAttribute(BOT_ATTR.source) === "primitive" &&
			isModelId(want.bot.model) &&
			hasSourceTemplate(want.bot.model);
		if (want === undefined || upgrade || child.GetAttribute(BOT_ATTR.pad) !== want.pad) {
			child.Destroy();
		} else {
			wanted.delete(want.uid);
		}
	}
	for (const [, d] of wanted) {
		if (!isModelId(d.bot.model)) {
			warn(`[Haulbeam] bot ${d.uid} has unknown model ${d.bot.model}; not shown`);
			continue;
		}
		const built = buildBot(d.bot.model, d.bot.rarity, d.bot.size, d.bot.variant);
		const m = built.model;
		m.Name = d.uid;
		m.SetAttribute(BOT_ATTR.uid, d.uid);
		m.SetAttribute(BOT_ATTR.model, d.bot.model);
		m.SetAttribute(BOT_ATTR.rarity, d.bot.rarity);
		m.SetAttribute(BOT_ATTR.variant, d.bot.variant);
		m.SetAttribute(BOT_MUTATIONS_ATTR, typeIs(d.bot.muts, "table") ? d.bot.muts.join(",") : "");
		m.SetAttribute(BOT_ATTR.pad, d.pad);
		m.SetAttribute(BOT_ATTR.source, built.source);
		m.SetAttribute(BOT_ATTR.rateBp, botRateBp(d.bot, ECONOMY));
		m.SetAttribute(BOT_ATTR.bound, d.bot.bound === true);
		m.SetAttribute(BOT_ATTR.rebootAt, d.uid === rebootUid && rebootAt !== undefined ? rebootAt : 0);
		// Stream the bot as one piece, and say how many parts it has, so the client never builds
		// its looks (mutation tints, rarity shell, reveal, idle bob) from half a bot.
		m.ModelStreamingMode = Enum.ModelStreamingMode.Atomic;
		m.SetAttribute(BOT_ATTR.partCount, partCount(m));
		m.PivotTo(padPivot(index, d.pad));
		m.Parent = parent;
	}
}

export function setOwner(index: number, userId: number): void {
	plot(index).SetAttribute(PLOT_ATTR.owner, userId);
}

/**
 * Swaps the primitive pads of plots built before the art loaded for the pad mesh. Call after
 * AssetLoader.loadAll; the bots are rebuilt separately (Fleet.refreshAll -> renderBots).
 */
export function refreshPads(): void {
	if (padMesh() === undefined) return;
	for (const child of folder().GetChildren()) {
		if (!child.IsA("Model")) continue;
		const index = plotIndexOf(child);
		if (index === undefined) continue;
		const count = child.GetAttribute(ATTR_PAD_COUNT);
		const n = typeIs(count, "number") ? count : DOCK.padCount;
		for (let i = 0; i < n; i++) {
			const pad = child.FindFirstChild(`Pad${i + 1}`);
			if (pad === undefined || pad.IsA("Model")) continue;
			pad.Destroy();
			child.FindFirstChild(`PadRing${i + 1}`)?.Destroy();
			buildPad(child, index, i);
		}
	}
}

function plotIndexOf(plotModel: Model): number | undefined {
	for (let i = 0; i < DOCK.plotCount; i++) if (plotModel.Name === plotName(i)) return i;
	return undefined;
}

/** Empties a plot when its owner leaves. */
export function clearPlot(index: number): void {
	renderBots(index, []);
	setOwner(index, 0);
	setPadCount(index, DOCK.padCount);
	setDockTheme(index, undefined, undefined);
}

/** BaseParts in all dock plots (the server part budget counts these). */
export function dockPartCount(): number {
	return partCount(folder());
}

export function docksRoot(): Folder {
	return folder();
}

// The docks folder exists from server start (this module loads with Boot), before any plot is
// built, so a client's WaitForChild for it never waits long enough to warn of an infinite yield.
folder();
