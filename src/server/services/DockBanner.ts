// The Registry dock banner (slice 7): built on a player's plot while they wear it. Its own module,
// importing only Docks and shared code, so the smoke test can dress every plot without loading the
// profile service.
import { CollectionService } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { DOCK } from "shared/content/generated";
import { CosmeticId } from "shared/content/generatedRegistry";
import { ART_IMAGES } from "shared/generated/art";
import { bannerPlacement, bannerText } from "shared/registry/banner";
import { cosmeticOf } from "shared/registry/book";
import { BANNER_SCROLL_SPEED, DOCK_BANNER, DOCK_BANNER_TAG } from "shared/registry/contract";
import { maxPadCount } from "shared/training/upgrades";
import * as Docks from "./Docks";

const PANEL_COLOR = Color3.fromHex("#151027");
const TEXT_COLOR = Color3.fromHex("#F3F0FF");

/** Removes a plot's banner, if it has one. */
export function removeBanner(index: number): void {
	Docks.plot(index).FindFirstChild(DOCK_BANNER)?.Destroy();
}

/**
 * The banner: one panel part (the only server part it adds to a plot) with the count on a
 * SurfaceGui and a chevron strip (a Beam, which the engine scrolls; no script runs for it). The
 * client stops the scroll in Lite mode.
 */
function buildBanner(index: number, text: string, mainHex: string, glowHex: string): void {
	const plotModel = Docks.plot(index);
	const existing = plotModel.FindFirstChild(DOCK_BANNER);
	if (existing !== undefined && existing.GetAttribute("Look") === `${mainHex}|${glowHex}`) {
		const label = existing.FindFirstChild("Text", true);
		if (label !== undefined && label.IsA("TextLabel")) label.Text = text;
		return;
	}
	existing?.Destroy();
	const place = bannerPlacement(index, maxPadCount(DOCK), DOCK.padSpacingStuds);
	const c = place.centre;
	const f = place.facing;
	const at = CFrame.lookAt(new Vector3(c.x, c.y, c.z), new Vector3(c.x + f.x, c.y + f.y, c.z + f.z));

	const model = new Instance("Model");
	model.Name = DOCK_BANNER;
	model.SetAttribute("Look", `${mainHex}|${glowHex}`);

	const panel = new Instance("Part");
	panel.Name = "Panel";
	panel.Anchored = true;
	panel.CanCollide = false;
	panel.CanQuery = false;
	panel.CanTouch = false;
	panel.CastShadow = false;
	panel.Material = Enum.Material.SmoothPlastic;
	panel.Color = PANEL_COLOR;
	panel.Size = new Vector3(place.width, place.height, place.thickness);
	panel.CFrame = at;
	panel.Parent = model;

	const gui = new Instance("SurfaceGui");
	gui.Name = "Face";
	gui.Face = Enum.NormalId.Front;
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud;
	gui.PixelsPerStud = 40;
	gui.LightInfluence = 0;
	gui.Parent = panel;
	const stroke = new Instance("Frame");
	stroke.Name = "Edge";
	stroke.BackgroundTransparency = 1;
	stroke.Size = UDim2.fromScale(1, 1);
	stroke.Parent = gui;
	const border = new Instance("UIStroke");
	border.Color = Color3.fromHex(glowHex);
	border.Thickness = 4;
	border.Parent = stroke;
	const label = new Instance("TextLabel");
	label.Name = "Text";
	label.BackgroundTransparency = 1;
	label.Size = new UDim2(1, 0, 0.55, 0);
	label.Position = UDim2.fromScale(0, 0.4);
	label.Text = text;
	label.TextScaled = true;
	label.TextColor3 = TEXT_COLOR;
	label.FontFace = Font.fromEnum(Enum.Font.Michroma);
	label.Parent = gui;

	// The chevron strip along the top of the panel, just in front of its face.
	const left = new Instance("Attachment");
	left.Name = "StripA";
	left.Position = new Vector3(-place.width / 2 + 0.3, place.height / 2 - 0.55, -place.thickness / 2 - 0.05);
	left.Parent = panel;
	const right = new Instance("Attachment");
	right.Name = "StripB";
	right.Position = new Vector3(place.width / 2 - 0.3, place.height / 2 - 0.55, -place.thickness / 2 - 0.05);
	right.Parent = panel;
	const strip = new Instance("Beam");
	strip.Name = "Strip";
	strip.Attachment0 = left;
	strip.Attachment1 = right;
	strip.FaceCamera = true;
	strip.LightEmission = 1;
	strip.LightInfluence = 0;
	strip.Width0 = 0.6;
	strip.Width1 = 0.6;
	strip.Segments = 1;
	strip.Color = new ColorSequence(Color3.fromHex(mainHex));
	strip.Texture = imageUri(ART_IMAGES.beam_chevron.assetId);
	strip.TextureMode = Enum.TextureMode.Wrap;
	strip.TextureLength = 2;
	strip.TextureSpeed = BANNER_SCROLL_SPEED;
	strip.Parent = panel;

	model.PrimaryPart = panel;
	CollectionService.AddTag(model, DOCK_BANNER_TAG);
	model.Parent = plotModel;
}

/**
 * Shows a banner cosmetic on a plot with a count, or removes the plot's banner (undefined).
 * Works without a Player, so the smoke test can dress every plot.
 */
export function renderBanner(index: number, banner: CosmeticId | undefined, seen: number, total: number): void {
	const look = banner !== undefined ? cosmeticOf(banner) : undefined;
	if (look === undefined || look.slot !== "banner") {
		removeBanner(index);
		return;
	}
	buildBanner(index, bannerText(seen, total), look.mainHex, look.glowHex);
}
