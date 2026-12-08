// The home dock look on each plot (the hangar gate, shared/fleet/home): the dock_home mesh (a bone
// rim with hazard stripes on the bay side, a chunky arch over the back edge, cyan deck lines
// between the pad rows and four bollards) or its four-part stand-in until the mesh loads, the
// owner's name sign hung in the arch, and the tread texture on the plot deck.
//
// Look only: nothing here collides, is queried or touched, and the deck, pads, bay and bots are
// left as Docks.ts builds them. The sign follows the plot's Owner attribute, so neither Docks nor
// Fleet has to call it. Every piece is in the plot Model, so the dock part budget counts it
// (HOME_PARTS_PER_PLOT).
import { CollectionService, Players, Workspace } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { DOCK } from "shared/content/generated";
import { DOCKS_FOLDER, PLOT_ATTR, PLOT_DECK, plotName } from "shared/fleet/contract";
import {
	HOME_ART_KEY,
	HOME_FALLBACK,
	HOME_LIGHT_TAG,
	HOME_MODEL,
	HOME_SIGN,
	HOME_SIGN_BOX,
	homeFacing,
	signDock,
	signName,
} from "shared/fleet/home";
import { plotOrigin } from "shared/fleet/layout";
import { ART_IMAGES } from "shared/generated/art";
import { loadedArt } from "./MeshTemplates";

const BONE = Color3.fromHex("#E6E2D6");
const HAZARD = Color3.fromHex("#FFB02E");
const SIGN_PANEL = Color3.fromHex("#151027");
const SIGN_TEXT = Color3.fromHex("#F3F0FF");
const SIGN_STROKE = Color3.fromHex("#3A2F6B");
const DECK_TREAD_TINT = Color3.fromHex("#5C6680");
const FLOOD_COLOR = Color3.fromHex("#C9B8FF");
/**
 * Plot attribute: the worn dock theme's deck colour as #RRGGBB, or "" for the default (slice 11a,
 * set by Docks.setDockTheme). The tread follows it, because the tread covers most of the deck.
 */
export const ATTR_THEME_DECK = "ThemeDeck";
/**
 * Plot attribute: the worn dock theme's ring colour as #RRGGBB, or "" for the default (slice 11a,
 * set by Docks.setDockTheme). The pad rings and the home's deck lines follow it.
 */
export const ATTR_THEME_RING = "ThemeRing";
/** The home mesh's deck lines (its glow slot) without a theme: the same cyan as the pad rings. */
const DECK_LINES_COLOR = Color3.fromHex("#3FF0FF");
/** A themed tread is the theme's deck colour lifted toward white, as the default tint is to the default deck. */
const THEME_TREAD_LIFT = 0.2;
/** Home model attribute: "mesh" or "primitive" (the stand-in, swapped once the mesh loads). */
const ATTR_SOURCE = "HomeSource";

/** The home's pivot: the plot centre at the deck top, front toward the deck centre line. */
function homeFrame(index: number): CFrame {
	const o = plotOrigin(index);
	const f = homeFacing(index);
	const at = new Vector3(o.x, o.y, o.z);
	return CFrame.lookAt(at, at.add(new Vector3(f.x, f.y, f.z)));
}

function lookOnly(p: BasePart): void {
	p.Anchored = true;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.Massless = true;
}

/** The four-part stand-in: a square gate on the back rim and a hazard strip on the front edge. */
function standIn(frame: CFrame): Model {
	const m = new Instance("Model");
	for (const b of HOME_FALLBACK) {
		const p = new Instance("Part");
		p.Name = b.name;
		p.Size = new Vector3(b.size.x, b.size.y, b.size.z);
		p.CFrame = frame.mul(new CFrame(b.centre.x, b.centre.y, b.centre.z));
		p.Color = b.paint === "hazard" ? HAZARD : BONE;
		p.Material = Enum.Material.SmoothPlastic;
		p.TopSurface = Enum.SurfaceType.Smooth;
		p.BottomSurface = Enum.SurfaceType.Smooth;
		p.CastShadow = b.paint !== "hazard";
		lookOnly(p);
		p.Parent = m;
	}
	m.SetAttribute(ATTR_SOURCE, "primitive");
	return m;
}

/** The dock_home mesh, or the stand-in while it has not loaded (or never will). */
function buildFrame(index: number): Model {
	const frame = homeFrame(index);
	const mesh = loadedArt(HOME_ART_KEY);
	let m: Model;
	if (mesh !== undefined) {
		m = mesh.Clone();
		m.PivotTo(frame);
		for (const d of m.GetDescendants()) if (d.IsA("BasePart")) lookOnly(d);
		m.SetAttribute(ATTR_SOURCE, "mesh");
	} else {
		m = standIn(frame);
	}
	m.Name = HOME_MODEL;
	return m;
}

function label(name: string, text: string, color: Color3, top: number, height: number, weight: Enum.FontWeight): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.Position = UDim2.fromScale(0.05, top);
	l.Size = UDim2.fromScale(0.9, height);
	l.Text = text;
	l.TextColor3 = color;
	l.TextScaled = true;
	l.FontFace = new Font("rbxasset://fonts/families/TitilliumWeb.json", weight);
	return l;
}

/**
 * The sign: one dark panel Part in the arch with the owner's name and the dock number on a
 * SurfaceGui (text is never modelled, bible 1), and a soft flood light the client turns off in
 * Lite mode.
 */
function buildSign(index: number): Part {
	const s = HOME_SIGN_BOX;
	const p = new Instance("Part");
	p.Name = HOME_SIGN;
	p.Size = new Vector3(s.size.x, s.size.y, s.size.z);
	p.CFrame = homeFrame(index).mul(new CFrame(s.centre.x, s.centre.y, s.centre.z));
	p.Color = SIGN_PANEL;
	p.Material = Enum.Material.SmoothPlastic;
	p.CastShadow = false;
	lookOnly(p);

	const gui = new Instance("SurfaceGui");
	gui.Name = "Face";
	gui.Face = Enum.NormalId.Front;
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud;
	gui.PixelsPerStud = 40;
	gui.LightInfluence = 0;
	gui.Parent = p;
	const frame = new Instance("Frame");
	frame.Name = "Card";
	frame.Size = UDim2.fromScale(1, 1);
	frame.BackgroundTransparency = 1;
	frame.Parent = gui;
	const stroke = new Instance("UIStroke");
	stroke.Color = SIGN_STROKE;
	stroke.Thickness = 6;
	stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	stroke.Parent = frame;
	label("Name", signName(0, undefined), SIGN_TEXT, 0.08, 0.56, Enum.FontWeight.Bold).Parent = frame;
	label("Dock", signDock(index), HAZARD, 0.66, 0.26, Enum.FontWeight.Heavy).Parent = frame;

	const light = new Instance("SurfaceLight");
	light.Name = "Flood";
	light.Face = Enum.NormalId.Front;
	light.Angle = 70;
	light.Range = 30;
	light.Brightness = 1.2;
	light.Color = FLOOD_COLOR;
	light.Shadows = false;
	light.Parent = p;
	CollectionService.AddTag(light, HOME_LIGHT_TAG);
	return p;
}

/** Shows the plot owner's display name on the sign. */
function updateSign(plotModel: Model): void {
	const sign = plotModel.FindFirstChild(HOME_SIGN);
	const nameLabel = sign?.FindFirstChild("Name", true);
	if (nameLabel === undefined || !nameLabel.IsA("TextLabel")) return;
	const owner = plotModel.GetAttribute(PLOT_ATTR.owner);
	const id = typeIs(owner, "number") ? owner : 0;
	// Display names are already filtered by Roblox for every audience; signName only trims them.
	const player = id !== 0 ? Players.GetPlayerByUserId(id) : undefined;
	nameLabel.Text = signName(id, player?.DisplayName);
}

/** The tread tint for a plot: the default, or the worn dock theme's deck colour lifted a little. */
function treadTint(plotModel: Model): Color3 {
	const hex = plotModel.GetAttribute(ATTR_THEME_DECK);
	if (!typeIs(hex, "string") || hex === "") return DECK_TREAD_TINT;
	return Color3.fromHex(hex).Lerp(new Color3(1, 1, 1), THEME_TREAD_LIFT);
}

/** The home's deck lines colour for a plot: the worn dock theme's ring colour, or the default cyan. */
function linesColour(plotModel: Model): Color3 {
	const hex = plotModel.GetAttribute(ATTR_THEME_RING);
	return typeIs(hex, "string") && hex !== "" ? Color3.fromHex(hex) : DECK_LINES_COLOR;
}

/** Paints the home mesh's deck lines (its glow-slot parts) for the plot's dock theme. The stand-in has none. */
function paintLines(plotModel: Model): void {
	const home = plotModel.FindFirstChild(HOME_MODEL);
	if (home === undefined) return;
	const colour = linesColour(plotModel);
	for (const d of home.GetDescendants()) {
		if (d.IsA("BasePart") && d.GetAttribute("Slot") === "glow") d.Color = colour;
	}
}

/**
 * Follows the plot's dock theme on the home: the deck tread takes the deck colour and the deck
 * lines the ring colour (each a no-op when missing). Adds no parts.
 */
export function tintHome(plotModel: Model): void {
	const tread = plotModel.FindFirstChild(PLOT_DECK)?.FindFirstChild("HomeTread");
	if (tread !== undefined && tread.IsA("Texture")) tread.Color3 = treadTint(plotModel);
	paintLines(plotModel);
}

/** The tread colour map on the plot deck, darker than the main deck's, so the plot reads as a pad field. */
function dressDeck(plotModel: Model): void {
	const deck = plotModel.FindFirstChild(PLOT_DECK);
	if (deck === undefined || !deck.IsA("BasePart") || deck.FindFirstChild("HomeTread")) return;
	const uri = imageUri(ART_IMAGES.deck_tread_color.assetId);
	if (uri === "") return;
	const t = new Instance("Texture");
	t.Name = "HomeTread";
	t.Face = Enum.NormalId.Top;
	t.Texture = uri;
	t.StudsPerTileU = 8;
	t.StudsPerTileV = 8;
	t.Color3 = treadTint(plotModel);
	t.Transparency = 0.25;
	t.Parent = deck;
}

/** Dresses a plot with its home (Docks.plot calls this once per plot). Safe to call again. */
export function dressHome(plotModel: Model, index: number): void {
	if (plotModel.FindFirstChild(HOME_MODEL) === undefined) {
		buildFrame(index).Parent = plotModel;
		paintLines(plotModel);
	}
	if (plotModel.FindFirstChild(HOME_SIGN) === undefined) {
		buildSign(index).Parent = plotModel;
		plotModel.GetAttributeChangedSignal(PLOT_ATTR.owner).Connect(() => updateSign(plotModel));
	}
	updateSign(plotModel);
	dressDeck(plotModel);
}

/** Swaps the stand-in for the mesh on plots built before the art loaded. Call after AssetLoader.loadAll. */
export function refreshHomes(): void {
	if (loadedArt(HOME_ART_KEY) === undefined) return;
	const docks = Workspace.FindFirstChild(DOCKS_FOLDER);
	if (docks === undefined) return;
	for (let i = 0; i < DOCK.plotCount; i++) {
		const plotModel = docks.FindFirstChild(plotName(i));
		if (plotModel === undefined || !plotModel.IsA("Model")) continue;
		const home = plotModel.FindFirstChild(HOME_MODEL);
		if (home !== undefined && home.GetAttribute(ATTR_SOURCE) === "mesh") continue;
		home?.Destroy();
		buildFrame(i).Parent = plotModel;
		// A theme worn before the art loaded still shows on the mesh's deck lines.
		paintLines(plotModel);
	}
}
