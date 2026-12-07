// Dock plots: one per player, with dock.padCount pads (each with a Glow ring), the bots on those
// pads and a one-part impostor the client shows instead of the bots when the dock is far away
// (performance foundation, PLAN 1.10). Plots are built on demand and work without a Player, so
// the smoke test can fill all eight headlessly.
import { Workspace } from "@rbxts/services";
import { BOT_MODELS, BotModelId, DOCK } from "shared/content/generated";
import {
	BOT_ATTR,
	DOCKS_FOLDER,
	PLOT_ATTR,
	PLOT_BOTS_FOLDER,
	PLOT_DECK,
	PLOT_IMPOSTOR,
	plotName,
} from "shared/fleet/contract";
import { DockedBot } from "shared/fleet/fleet";
import { padOffset, plotOrigin, plotSize } from "shared/fleet/layout";
import { buildBot, partCount } from "./BotBuilder";

const DECK_COLOR = Color3.fromHex("#343A4E");
const PAD_COLOR = Color3.fromHex("#5C6680");
const RING_COLOR = Color3.fromHex("#3FF0FF");
const IMPOSTOR_COLOR = Color3.fromHex("#C8612E");
/** Pads sit this far above the deck top; bots stand on the pad. */
const PAD_TOP = 0.5;

function isBotModelId(id: string): id is BotModelId {
	return BOT_MODELS[id as BotModelId] !== undefined;
}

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
	// Far docks become engine LOD meshes when streamed (StreamingEnabled is on).
	model.LevelOfDetail = Enum.ModelLevelOfDetail.StreamingMesh;
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic;
	const o = plotOrigin(index);
	const size = plotSize(DOCK.padCount, DOCK.padSpacingStuds);

	const deck = staticPart(PLOT_DECK, new Vector3(size.x, 0.4, size.z), new CFrame(o.x, o.y + 0.2, o.z), DECK_COLOR, model);
	deck.Material = Enum.Material.Metal;
	model.PrimaryPart = deck;

	const d = DOCK.padDiameterStuds;
	for (let i = 0; i < DOCK.padCount; i++) {
		const off = padOffset(i, DOCK.padCount, DOCK.padSpacingStuds);
		// A cylinder's axis is X; turn it upright so it lies flat as a disc.
		const flat = CFrame.Angles(0, 0, math.rad(90));
		const ring = staticPart(
			`PadRing${i + 1}`,
			new Vector3(0.3, d + 0.6, d + 0.6),
			new CFrame(o.x + off.x, o.y + 0.45, o.z + off.z).mul(flat),
			RING_COLOR,
			model,
		);
		ring.Shape = Enum.PartType.Cylinder;
		ring.Material = Enum.Material.Neon;
		ring.CanCollide = false;
		ring.CanQuery = false;
		const pad = staticPart(
			`Pad${i + 1}`,
			new Vector3(0.4, d, d),
			new CFrame(o.x + off.x, o.y + 0.5, o.z + off.z).mul(flat),
			PAD_COLOR,
			model,
		);
		pad.Shape = Enum.PartType.Cylinder;
		pad.Material = Enum.Material.Metal;
	}

	const impostor = staticPart(
		PLOT_IMPOSTOR,
		new Vector3(size.x - 4, 2.5, size.z - 4),
		new CFrame(o.x, o.y + 1.65, o.z),
		IMPOSTOR_COLOR,
		model,
	);
	impostor.CanCollide = false;
	impostor.CanQuery = false;
	impostor.CanTouch = false;
	// Hidden by default; the client shows it locally when the dock is far away.
	impostor.Transparency = 1;

	const bots = new Instance("Folder");
	bots.Name = PLOT_BOTS_FOLDER;
	bots.Parent = model;

	model.Parent = folder();
	return model;
}

function botsFolder(index: number): Folder {
	const f = plot(index).FindFirstChild(PLOT_BOTS_FOLDER);
	if (f && f.IsA("Folder")) return f;
	error(`${plotName(index)} has no ${PLOT_BOTS_FOLDER} folder`);
}

/** World pivot for a bot on a pad: on the pad top, facing -Z (toward the deck centre line). */
export function padPivot(index: number, pad: number): CFrame {
	const o = plotOrigin(index);
	const off = padOffset(pad, DOCK.padCount, DOCK.padSpacingStuds);
	const facing = o.x < 0 ? math.rad(-90) : math.rad(90);
	return new CFrame(o.x + off.x, o.y + 0.5 + PAD_TOP / 2, o.z + off.z).mul(CFrame.Angles(0, facing, 0));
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
		if (want === undefined || child.GetAttribute(BOT_ATTR.pad) !== want.pad) {
			child.Destroy();
		} else {
			wanted.delete(want.uid);
		}
	}
	for (const [, d] of wanted) {
		if (!isBotModelId(d.bot.model)) {
			warn(`[Haulbeam] bot ${d.uid} has unknown model ${d.bot.model}; not shown`);
			continue;
		}
		const built = buildBot(d.bot.model, d.bot.rarity, d.bot.size);
		const m = built.model;
		m.Name = d.uid;
		m.SetAttribute(BOT_ATTR.uid, d.uid);
		m.SetAttribute(BOT_ATTR.model, d.bot.model);
		m.SetAttribute(BOT_ATTR.rarity, d.bot.rarity);
		m.SetAttribute(BOT_ATTR.pad, d.pad);
		m.SetAttribute(BOT_ATTR.rebootAt, d.uid === rebootUid && rebootAt !== undefined ? rebootAt : 0);
		m.PivotTo(padPivot(index, d.pad));
		m.Parent = parent;
	}
}

export function setOwner(index: number, userId: number): void {
	plot(index).SetAttribute(PLOT_ATTR.owner, userId);
}

/** Empties a plot when its owner leaves. */
export function clearPlot(index: number): void {
	renderBots(index, []);
	setOwner(index, 0);
}

/** BaseParts in all dock plots (the server part budget counts these). */
export function dockPartCount(): number {
	return partCount(folder());
}

export function docksRoot(): Folder {
	return folder();
}
