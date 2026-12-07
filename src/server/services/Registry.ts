// The Registry on the server (slice 7). The rules are in shared/registry (pure); this file wires
// them to profiles, players, remotes and the dock plots.
// - attach (Boot, after the plot is attached and before the character loads): repairs the saved
//   values, records every bot the save already holds (saves from before the Registry), grants the
//   rewards owed, and publishes the player attributes the client reads.
// - onBotDocked (Fleet): records the new bot, says whether it is the first of its model (the
//   reveal card's NEW), grants rewards and tells the client about each new one.
// - EquipCosmetic(slot, id | ""): wear an owned cosmetic or take a slot off. RegistryOpened():
//   funnel step 8. Neither moves value, so neither takes the economy mutex.
// - The dock banner: built on the player's plot while they wear it, removed otherwise.
import { CollectionService, Players } from "@rbxts/services";
import { DOCK } from "shared/content/generated";
import { CosmeticId } from "shared/content/generatedRegistry";
import { imageUri } from "shared/art/loadPlan";
import { ART_IMAGES } from "shared/generated/art";
import { EquipCosmetic, RegistryOpened } from "shared/net/remotes";
import { ProfileV1 } from "shared/profile/schema";
import { bannerPlacement, bannerText } from "shared/registry/banner";
import {
	RecordResult,
	SeenBot,
	backfill,
	cosmeticOf,
	encodeBook,
	encodeOwned,
	equip,
	equippedIn,
	normalizeCosmetics,
	progressOf,
	recordSeen,
	syncRewards,
} from "shared/registry/book";
import {
	BANNER_SCROLL_SPEED,
	DOCK_BANNER,
	DOCK_BANNER_TAG,
	REGISTRY_ATTR,
	REGISTRY_REMOTES,
} from "shared/registry/contract";
import { maxPadCount } from "shared/training/upgrades";
import { logFunnel } from "./Analytics";
import * as Docks from "./Docks";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** userId -> the plot index the player's banner goes on (set by attach). */
const plots = new Map<number, number>();

const PANEL_COLOR = Color3.fromHex("#151027");
const TEXT_COLOR = Color3.fromHex("#F3F0FF");

/** Makes the saved Registry values safe to use: a table of entries and a clean cosmetics value. */
function repair(data: ProfileV1): void {
	if (!typeIs(data.registry, "table")) data.registry = {};
	data.cosmetics = normalizeCosmetics(data.cosmetics);
}

/** Copies the Registry state into the player's attributes (the client reads only these). */
function publish(player: Player, data: ProfileV1): void {
	player.SetAttribute(REGISTRY_ATTR.book, encodeBook(data.registry));
	player.SetAttribute(REGISTRY_ATTR.owned, encodeOwned(data.cosmetics));
	player.SetAttribute(REGISTRY_ATTR.beam, equippedIn(data.cosmetics, "beam")?.id ?? "");
	player.SetAttribute(REGISTRY_ATTR.banner, equippedIn(data.cosmetics, "banner")?.id ?? "");
}

function removeBanner(index: number): void {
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

/** Shows or removes the player's banner to match what they wear. */
function refreshBanner(player: Player, data: ProfileV1): void {
	const index = plots.get(player.UserId);
	if (index === undefined) return;
	const p = progressOf(data.registry);
	renderBanner(index, equippedIn(data.cosmetics, "banner")?.id, p.seen, p.total);
}

function tellRewards(player: Player, granted: ReadonlyArray<CosmeticId>): void {
	const ev = remoteEvent(REGISTRY_REMOTES.reward);
	for (const id of granted) ev?.FireClient(player, id);
}

/**
 * After the profile loads and the plot is attached, before the character: repair, backfill from
 * the bots the save holds, grant what is owed (no popup: the player earned it earlier), publish.
 */
export function attach(player: Player, plotIndex: number | undefined): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	if (plotIndex !== undefined) plots.set(player.UserId, plotIndex);
	const data = session.data();
	// A Registry fault must never fail the join: the player keeps playing without it.
	const [ok, err] = pcall(() => {
		repair(data);
		backfill(data.registry, data.bots);
		syncRewards(data.cosmetics, data.registry);
		publish(player, data);
		refreshBanner(player, data);
	});
	if (!ok) warn(`[Haulbeam] registry attach failed for ${player.UserId}: ${tostring(err)}`);
}

/**
 * A bot was added to the player's fleet by a dock. Records it and returns whether it is the first
 * of its model (undefined for a model this build does not know). New rewards are granted, worn if
 * their slot is empty, and announced to the client.
 */
export function onBotDocked(player: Player, data: ProfileV1, bot: SeenBot): RecordResult | undefined {
	// The bot is already minted and placed; a Registry fault must not stop its reveal.
	const [ok, outcome] = pcall(() => {
		repair(data);
		const result = recordSeen(data.registry, bot);
		const granted = syncRewards(data.cosmetics, data.registry);
		publish(player, data);
		if (result?.firstOfModel === true || granted.size() > 0) refreshBanner(player, data);
		tellRewards(player, granted);
		return result;
	});
	if (ok) return outcome;
	warn(`[Haulbeam] registry record failed for ${player.UserId}: ${tostring(outcome)}`);
	return undefined;
}

function handleEquip(player: Player, slot: "beam" | "banner", id: CosmeticId | ""): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	repair(data);
	const result = equip(data.cosmetics, slot, id);
	if (!result.ok || !result.changed) return;
	publish(player, data);
	if (slot === "banner") refreshBanner(player, data);
}

function detach(player: Player): void {
	const index = plots.get(player.UserId);
	plots.delete(player.UserId);
	if (index !== undefined) removeBanner(index);
}

export function start(): void {
	onClientRemote(EquipCosmetic, (player, [slot, id]) => handleEquip(player, slot, id));
	onClientRemote(RegistryOpened, (player) => logFunnel(player, "registry_open"));
	// A ledger freeze may have put back an older copy: grant again from it and redraw.
	Profile.onFreeze((player) => {
		const session = Profile.sessionOf(player);
		if (!session) return;
		const data = session.data();
		repair(data);
		syncRewards(data.cosmetics, data.registry);
		publish(player, data);
		refreshBanner(player, data);
	});
	Players.PlayerRemoving.Connect(detach);
}
