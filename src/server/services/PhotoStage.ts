// PhotoStage (slice 11b, TEST only, flag photoStage): the fixed scene for the in-game store
// thumbnail. When the experience's owner joins the TEST experience with launch data
// {"photo": 1}, the server builds the hero frame's scene for that player alone, far from every
// zone (shared/photo/stage.ts), and stands their avatar on its mark. The client
// (client/controllers/PhotoStage.ts) then holds the fixed camera, shows the beam and hides the HUD.
//
// It never runs anywhere else: start() does nothing outside the TEST universe, and each join is
// checked by photoStageAllowed (flag, TEST universe, owner, launch data). It starts only after the
// player is Ready (profile loaded, character spawned), so the boot order holds. Nothing here
// touches Scrap, bots in the fleet, rolls or the ledger; the staged bots are props.
import { HttpService, Players, RunService, Workspace } from "@rbxts/services";
import { DEBUG_UNIVERSE_IDS } from "shared/content/generated";
import { isModelId } from "shared/collection/catalog";
import { BOT_ATTR } from "shared/fleet/contract";
import { ArtModelKey } from "shared/generated/art";
import {
	PHOTO_ATTR,
	PHOTO_GRIP,
	PHOTO_LAYOUT,
	PHOTO_STAGE_PREFIX,
	STAGE_ORIGIN,
	StagePiece,
	avatarYaw,
	gripPoint,
	onMark,
	photoStageAllowed,
	rootHeightAboveFeet,
	stageToWorld,
} from "shared/photo/stage";
import { Vec3 } from "shared/tow/vec";
import { ATTR_READY } from "shared/tow/contract";
import { spawnArt, waitReady } from "./AssetLoader";
import { botGlowHex, cloneTemplate, setEyeColor } from "./BotBuilder";
import { flag } from "./Flags";

const GOLD = Color3.fromHex("#FFC23D");
const CYAN = Color3.fromHex("#3FF0FF");
const DECK_FALLBACK = Color3.fromHex("#343A4E");

/** How long the pose waits for the rig to be built and placed in Workspace. */
const POSE_WAIT_SECONDS = 10;
/** How long the root must stay on its mark before the client is told to start. */
const POSE_HOLD_SECONDS = 2;

const stages = new Map<Player, Model>();
/** Players already being watched, so a double PlayerAdded never builds a second stage. */
const claimed = new Set<Player>();
/** The character each player's pose loop is working on, so it runs once per character. */
const posing = new Map<Player, Model>();

function v3(p: Vec3): Vector3 {
	return new Vector3(p.x, p.y, p.z);
}

function world(p: Vec3): Vector3 {
	return v3(p).add(v3(STAGE_ORIGIN));
}

/** CFrame of a piece: base centre at its position, its Euler angles, then the half turn that
 *  makes a -Z-facing template face +Z (toward the camera), like the hero frame. */
function pieceFrame(piece: StagePiece): CFrame {
	return new CFrame(world(piece.position))
		.mul(CFrame.Angles(piece.rotation.x, piece.rotation.y, piece.rotation.z))
		.mul(CFrame.Angles(0, math.pi, 0));
}

/** Anchors every part. Only the floor (`solid`) keeps collisions, so the posed avatar stands
 *  on it instead of hanging in Freefall (which would fight the client's arm pose). */
function anchorAll(model: Instance, solid = false): void {
	for (const d of model.GetDescendants()) {
		if (!d.IsA("BasePart")) continue;
		d.Anchored = true;
		d.CanCollide = solid;
		d.CanQuery = solid;
		d.CanTouch = false;
	}
}

function fitHeight(model: Model, height: number): void {
	const [, size] = model.GetBoundingBox();
	if (size.Y > 0) model.ScaleTo((model.GetScale() * height) / size.Y);
}

function placeBot(piece: StagePiece, parent: Instance): Model | undefined {
	if (!isModelId(piece.asset)) return undefined;
	const [ok, built] = pcall(() => cloneTemplate(piece.asset));
	if (!ok) {
		warn(`[Haulbeam] photo stage: no template for ${piece.asset}`);
		return undefined;
	}
	const model = built.model;
	model.Name = piece.asset;
	const rarity = piece.rarity ?? "C";
	setEyeColor(model, Color3.fromHex(botGlowHex(rarity)));
	model.SetAttribute(BOT_ATTR.model, piece.asset);
	model.SetAttribute(BOT_ATTR.rarity, rarity);
	model.SetAttribute(BOT_ATTR.source, built.source);
	fitHeight(model, piece.height);
	model.PivotTo(pieceFrame(piece));
	anchorAll(model);
	model.Parent = parent;
	return model;
}

function placeArt(key: ArtModelKey, at: CFrame, height: number, parent: Instance, solid = false): Model | undefined {
	const m = spawnArt(key, at, parent);
	if (m === undefined) return undefined;
	fitHeight(m, height);
	m.PivotTo(at);
	anchorAll(m, solid);
	return m;
}

function lightAt(name: string, p: Vec3, color: Color3, brightness: number, range: number, parent: Instance): void {
	const holder = new Instance("Part");
	holder.Name = name;
	holder.Anchored = true;
	holder.CanCollide = false;
	holder.CanQuery = false;
	holder.CanTouch = false;
	holder.Transparency = 1;
	holder.Size = new Vector3(0.2, 0.2, 0.2);
	holder.Position = world(p);
	const light = new Instance("PointLight");
	light.Color = color;
	light.Brightness = brightness;
	light.Range = range;
	light.Shadows = false;
	light.Parent = holder;
	holder.Parent = parent;
}

/** Builds the stage for one player. Exported for the smoke test, which has no real Player. */
export function buildStage(name: string): Model {
	const stage = new Instance("Model");
	stage.Name = name;
	const L = PHOTO_LAYOUT;

	// the dock strip: dock_platform tiles with their top at y = 0
	for (const c of L.deckTiles) {
		const at = new CFrame(world({ x: c.x, y: -L.deckTileSize.y, z: c.z }));
		if (placeArt("dock_platform", at, L.deckTileSize.y, stage, true) === undefined) {
			const slab = new Instance("Part");
			slab.Name = "DeckFallback";
			slab.Size = v3(L.deckTileSize);
			slab.Position = world(c);
			slab.Color = DECK_FALLBACK;
			slab.Parent = stage;
		}
	}
	// An invisible floor under the avatar's mark, whatever the deck mesh's collision shape is.
	const floor = new Instance("Part");
	floor.Name = "AvatarFloor";
	floor.Transparency = 1;
	floor.Size = new Vector3(8, 1, 8);
	floor.Position = world({ x: L.avatarFeet.x, y: L.avatarFeet.y - 0.5, z: L.avatarFeet.z });
	floor.Parent = stage;
	for (const pad of L.pads) placeArt("pad_dock", pieceFrame(pad), pad.height, stage);
	for (const piece of L.docked) placeBot(piece, stage);
	for (const piece of L.background) placeBot(piece, stage);

	const strider = placeBot(L.strider, stage);
	const grip = new Instance("Attachment");
	grip.Name = PHOTO_GRIP;
	const host = strider?.PrimaryPart ?? strider?.FindFirstChildWhichIsA("BasePart", true);
	if (host !== undefined) {
		grip.Parent = host;
		grip.WorldPosition = world(gripPoint());
	}

	lightAt("GoldBounce", L.goldLight, GOLD, 2, 22, stage);
	lightAt("BeamRim", L.rimLight, CYAN, 1.5, 11, stage);
	for (const d of stage.GetDescendants()) if (d.IsA("BasePart")) d.Anchored = true;
	for (const f of [floor, ...stage.GetChildren().filter((c) => c.Name === "DeckFallback")]) {
		if (f.IsA("BasePart")) {
			f.CanCollide = true;
			f.CanTouch = false;
		}
	}
	// Stream the stage to this player whatever their distance; other players never get it.
	stage.ModelStreamingMode = Enum.ModelStreamingMode.PersistentPerPlayer;
	stage.Parent = Workspace;
	return stage;
}

/** Stands the character on the avatar mark, facing three-quarter back, and anchors it there. */
export function poseCharacter(character: Model): boolean {
	const root = character.FindFirstChild("HumanoidRootPart");
	const humanoid = character.FindFirstChildOfClass("Humanoid");
	if (root === undefined || !root.IsA("BasePart") || humanoid === undefined) return false;
	const up = rootHeightAboveFeet(humanoid.RigType === Enum.HumanoidRigType.R15, humanoid.HipHeight, root.Size.Y);
	const feet = world(PHOTO_LAYOUT.avatarFeet);
	root.Anchored = true;
	character.PivotTo(new CFrame(feet.add(new Vector3(0, up, 0))).mul(CFrame.Angles(0, avatarYaw(), 0)));
	return true;
}

function rootOnMark(character: Model): boolean {
	const root = character.FindFirstChild("HumanoidRootPart");
	if (root === undefined || !root.IsA("BasePart")) return false;
	const p = root.Position;
	return onMark({ x: p.X, y: p.Y, z: p.Z }, stageToWorld(PHOTO_LAYOUT.avatarFeet));
}

/**
 * Poses one character and keeps it on the mark. CharacterAdded fires before the engine has built
 * the rig and moved it to a SpawnLocation, so a single pivot can be undone (or find no root yet).
 * This waits until the character is in Workspace with its root part, pivots it, then watches for
 * a short while and pivots it back whenever it has been moved. The player attribute that starts
 * the client is set only once the root has held still on the mark.
 */
function holdPose(player: Player, character: Model): void {
	const current = () => player.Parent === Players && player.Character === character;
	const deadline = os.clock() + POSE_WAIT_SECONDS;
	while (!(character.IsDescendantOf(Workspace) && poseCharacter(character))) {
		if (!current()) return;
		if (os.clock() >= deadline) {
			warn(`[Haulbeam] photo stage: could not pose ${player.UserId} (no root part in Workspace)`);
			return;
		}
		task.wait(0.1);
	}
	const giveUp = os.clock() + POSE_WAIT_SECONDS;
	let holdUntil = os.clock() + POSE_HOLD_SECONDS;
	while (os.clock() < holdUntil) {
		RunService.Heartbeat.Wait();
		if (!current()) return;
		if (rootOnMark(character)) continue;
		if (os.clock() >= giveUp) break;
		poseCharacter(character);
		holdUntil = os.clock() + POSE_HOLD_SECONDS;
	}
	if (!rootOnMark(character)) {
		warn(`[Haulbeam] photo stage: ${player.UserId} keeps leaving the mark; not starting the camera`);
		return;
	}
	player.SetAttribute(PHOTO_ATTR, true);
}

function launchDataOf(player: Player): unknown {
	const [ok, data] = pcall(() => player.GetJoinData().LaunchData);
	if (!ok || !typeIs(data, "string") || data.size() === 0 || data.size() > 200) return undefined;
	const [decoded, value] = pcall(() => HttpService.JSONDecode(data));
	return decoded ? value : undefined;
}

function allowed(player: Player): boolean {
	return photoStageAllowed({
		flagOn: flag("photoStage"),
		universeId: game.GameId,
		testUniverseIds: DEBUG_UNIVERSE_IDS,
		creatorIsUser: game.CreatorType === Enum.CreatorType.User,
		creatorId: game.CreatorId,
		userId: player.UserId,
		launchData: launchDataOf(player),
	});
}

function stageFor(player: Player): void {
	if (stages.has(player) || !allowed(player)) return;
	// Use the meshes when they load; every piece has a fallback if they do not.
	waitReady();
	if (player.Parent !== Players) return;
	const stage = buildStage(`${PHOTO_STAGE_PREFIX}${player.UserId}`);
	stage.AddPersistentPlayer(player);
	stages.set(player, stage);
	const pose = (character: Model) => {
		if (posing.get(player) === character) return;
		posing.set(player, character);
		task.spawn(holdPose, player, character);
	};
	player.CharacterAdded.Connect(pose);
	if (player.Character) pose(player.Character);
	print(`[Haulbeam] photo stage built for ${player.UserId}`);
}

function watch(player: Player): void {
	// With deferred signals PlayerAdded can still fire for a player the GetPlayers() loop already
	// handled; stageFor yields before it records the stage, so guard here.
	if (claimed.has(player)) return;
	claimed.add(player);
	if (player.GetAttribute(ATTR_READY) === true) {
		task.spawn(stageFor, player);
		return;
	}
	const conn = player.GetAttributeChangedSignal(ATTR_READY).Connect(() => {
		if (player.GetAttribute(ATTR_READY) !== true) return;
		conn.Disconnect();
		task.spawn(stageFor, player);
	});
}

export function start(): void {
	// Not even listening outside the TEST universe (saves the work in PROD).
	if (!DEBUG_UNIVERSE_IDS.includes(game.GameId)) return;
	Players.PlayerAdded.Connect(watch);
	for (const player of Players.GetPlayers()) watch(player);
	Players.PlayerRemoving.Connect((player) => {
		stages.get(player)?.Destroy();
		stages.delete(player);
		claimed.delete(player);
		posing.delete(player);
	});
}
