// TowLock and TowDrop. On lock the server checks range against the wreck's logical
// drift position, then creates the physical wreck there, unanchored, hands physics to the
// player and pulls it behind the character with an AlignPosition. While towed, the server
// samples it SERVER_TOW_RULES.sampleHz times a second for the dock claim, and resets it if it
// moves too fast. On drop the server takes physics back, removes the part and the wreck
// drifts on along its path.
import { Players, RunService, Workspace } from "@rbxts/services";
import { TOW, WRECK_TYPES } from "shared/content/generated";
import { TowDrop, TowLock } from "shared/net/remotes";
import { ATTR_WRECK_ID, PHYSICAL_WRECKS_FOLDER } from "shared/tow/contract";
import { Vec3, length, vec } from "shared/tow/vec";
import { SERVER_TOW_RULES } from "shared/towserver/rules";
import { TowRejectReason, TowTrack, isFiniteVec, validateTowLock } from "shared/towserver/validation";
import { serverClock } from "../serverClock";
import { logFunnel, logTowReject } from "./Analytics";
import { fireTowEvent, onClientRemote } from "./RemoteGuard";
import { setTowedBy, wrecks } from "./Spawn";
import { WRECK_GROUP } from "./World";
import { LOOK_NAME, attachLook, isFallback } from "shared/art/attach";
import { pickLook } from "shared/art/fit";
import { WRECK_LOOKS } from "shared/generated/art";
import { isReady as artReady, template, waitReady as waitArtReady } from "./AssetLoader";

export interface ActiveTow {
	readonly wreckId: string;
	readonly part: Part;
	readonly track: TowTrack;
}

const WRECK_TYPE = WRECK_TYPES.hull_fragment;
const TOW_POINT = "HaulbeamTowPoint";
/** userId -> current tow. */
const active = new Map<number, ActiveTow>();

export function toVec(v: Vector3): Vec3 {
	return vec(v.X, v.Y, v.Z);
}

function rootPart(player: Player): BasePart | undefined {
	const character = player.Character;
	const humanoid = character?.FindFirstChildOfClass("Humanoid");
	const root = character?.FindFirstChild("HumanoidRootPart");
	if (!humanoid || humanoid.Health <= 0 || !root || !root.IsA("BasePart")) return undefined;
	return root;
}

export function rootPosition(player: Player): Vec3 | undefined {
	const root = rootPart(player);
	return root ? toVec(root.Position) : undefined;
}

export function activeTow(player: Player): ActiveTow | undefined {
	return active.get(player.UserId);
}

/** The mass clamp: the wreck's mass is its content mass, held inside the content limits. */
function clampMass(p: Part): void {
	const mass = math.clamp(WRECK_TYPE.mass, TOW.minWreckMass, TOW.maxWreckMass);
	const volume = p.Size.X * p.Size.Y * p.Size.Z;
	p.CustomPhysicalProperties = new PhysicalProperties(mass / volume, 0.3, 0.2);
	p.Massless = false;
}

/**
 * Builds the towed part and the tow point on the character. Returns undefined, with nothing left
 * behind, if any step throws.
 */
function createPhysicalWreck(player: Player, wreckId: string, at: Vec3, root: BasePart): Part | undefined {
	const p = new Instance("Part");
	const [ok, err] = pcall(() => buildPhysicalWreck(p, player, wreckId, at, root));
	if (ok) return p;
	warn(`[Haulbeam] could not create the towed wreck ${wreckId}: ${tostring(err)}`);
	p.Destroy();
	root.FindFirstChild(TOW_POINT)?.Destroy();
	return undefined;
}

/**
 * Welds the wreck's mesh look onto the towed part (slice 1b): the same look the client drew while
 * it drifted, picked from the wreck id. The part stays the hitbox and keeps its mass; the look is
 * massless and non-colliding. Without a loaded mesh the part itself is the look (fallback).
 * While the art is still loading it never yields here (this runs in the lock path): a separate
 * thread waits for the art and dresses the part then, if it still exists and has no look yet.
 */
function dressWreck(p: Part, wreckId: string): void {
	if (!artReady()) {
		task.spawn(() => {
			if (!waitArtReady() || p.Parent === undefined || p.FindFirstChild(LOOK_NAME) !== undefined) return;
			dressWreckNow(p, wreckId);
		});
		return;
	}
	dressWreckNow(p, wreckId);
}

function dressWreckNow(p: Part, wreckId: string): void {
	const [ok, err] = pcall(() => {
		const key = pickLook(wreckId, WRECK_LOOKS[WRECK_TYPE.id] ?? []);
		if (key === undefined) return;
		const t = template(key);
		if (t === undefined || isFallback(t)) return;
		// Hide the hitbox only when the look has parts, so a wreck is never invisible.
		if (attachLook(p, key, t).size() > 0) p.Transparency = 1;
	});
	if (!ok) warn(`[Haulbeam] wreck look for ${wreckId} failed: ${tostring(err)}`);
}

function buildPhysicalWreck(p: Part, player: Player, wreckId: string, at: Vec3, root: BasePart): void {
	const s = WRECK_TYPE.sizeStuds;
	p.Name = wreckId;
	p.Size = new Vector3(s.x, s.y, s.z);
	p.Position = new Vector3(at.x, at.y, at.z);
	p.Color = Color3.fromHex(WRECK_TYPE.colorHex);
	p.CollisionGroup = WRECK_GROUP;
	p.Anchored = false;
	p.SetAttribute(ATTR_WRECK_ID, wreckId);
	clampMass(p);
	dressWreck(p, wreckId);

	const a0 = new Instance("Attachment");
	a0.Parent = p;
	root.FindFirstChild(TOW_POINT)?.Destroy();
	const a1 = new Instance("Attachment");
	a1.Name = TOW_POINT;
	a1.Position = new Vector3(0, SERVER_TOW_RULES.followAbove, SERVER_TOW_RULES.followBehind);
	a1.Parent = root;

	const align = new Instance("AlignPosition");
	align.Mode = Enum.PositionAlignmentMode.TwoAttachment;
	align.Attachment0 = a0;
	align.Attachment1 = a1;
	align.MaxVelocity = TOW.towSpeedStudsPerSecond;
	align.ForceLimitMode = Enum.ForceLimitMode.Magnitude;
	// Enough to hold the clamped mass up against gravity and accelerate it; never more.
	align.MaxForce = p.GetMass() * (Workspace.Gravity + 2 * TOW.towSpeedStudsPerSecond);
	align.Responsiveness = 25;
	align.Parent = p;

	p.Parent = Workspace.FindFirstChild(PHYSICAL_WRECKS_FOLDER) ?? Workspace;
	// Physics goes to the towing player only once the part is unanchored and in the world.
	const [ok, err] = pcall(() => p.SetNetworkOwner(player));
	if (!ok) warn(`[Haulbeam] SetNetworkOwner failed: ${tostring(err)}`);
}

/** Removes the physical wreck and tow point and gives physics back to the server. */
function release(player: Player): ActiveTow | undefined {
	const tow = active.get(player.UserId);
	if (!tow) return undefined;
	active.delete(player.UserId);
	pcall(() => tow.part.SetNetworkOwner(undefined));
	tow.part.Destroy();
	player.Character?.FindFirstChild("HumanoidRootPart")?.FindFirstChild(TOW_POINT)?.Destroy();
	return tow;
}

/**
 * Ends a tow without a dock: the wreck goes back on its drift path and the client is told
 * "dropped". With a reason (the server ended it), tow_reject is logged too.
 */
export function dropTow(player: Player, reason?: TowRejectReason): void {
	const tow = release(player);
	if (!tow) return;
	setTowedBy(tow.wreckId, undefined);
	if (reason !== undefined) logTowReject(player, reason);
	if (player.Parent === Players) fireTowEvent(player, "dropped", tow.wreckId);
}

/** Ends a tow because the wreck docked. The caller removes the wreck from the table. */
export function finishTow(player: Player): void {
	const tow = release(player);
	if (tow) fireTowEvent(player, "docked", tow.wreckId);
}

function handleLock(player: Player, wreckId: string): void {
	const entry = wrecks().get(wreckId);
	const at = entry ? wrecks().positionOf(entry) : undefined;
	const root = rootPart(player);
	const verdict = validateTowLock(
		{
			wreckPosition: at,
			wreckClaimed: entry?.towedBy !== undefined,
			playerAlreadyTowing: active.has(player.UserId),
			characterPosition: root ? toVec(root.Position) : undefined,
		},
		TOW,
	);
	if (!verdict.ok || !at || !root) {
		logTowReject(player, verdict.ok ? "no_character" : verdict.reason);
		fireTowEvent(player, "rejected", wreckId);
		return;
	}
	// Build the part before claiming the wreck, so a failure cannot leave it claimed with no
	// active tow to release it.
	const part = createPhysicalWreck(player, wreckId, at, root);
	if (!part) {
		fireTowEvent(player, "rejected", wreckId);
		return;
	}
	setTowedBy(wreckId, player.UserId);
	active.set(player.UserId, {
		wreckId,
		part,
		track: new TowTrack(serverClock.now(), at, TOW, SERVER_TOW_RULES),
	});
	fireTowEvent(player, "locked", wreckId);
	logFunnel(player, "first_lock");
}

function handleDrop(player: Player, wreckId: string): void {
	const tow = active.get(player.UserId);
	if (!tow || tow.wreckId !== wreckId) return;
	dropTow(player);
}

function sampleAll(): void {
	const now = serverClock.now();
	for (const player of Players.GetPlayers()) {
		const tow = active.get(player.UserId);
		if (!tow) continue;
		if (rootPart(player) === undefined || !tow.part.IsDescendantOf(Workspace)) {
			dropTow(player);
			continue;
		}
		const position = toVec(tow.part.Position);
		// The velocity clamp. AlignPosition caps speed at the tow speed, so a wreck past the
		// content's max wreck speed was pushed by its owner's client: take it back and reset it.
		if (!isFiniteVec(position) || !(length(toVec(tow.part.AssemblyLinearVelocity)) <= TOW.maxWreckSpeedStudsPerSecond)) {
			dropTow(player, "overspeed");
			continue;
		}
		tow.track.add(position, now);
	}
}

export function start(): void {
	onClientRemote(TowLock, (player, [wreckId]) => handleLock(player, wreckId));
	onClientRemote(TowDrop, (player, [wreckId]) => handleDrop(player, wreckId));
	Players.PlayerRemoving.Connect((player) => dropTow(player));

	let last = 0;
	RunService.Heartbeat.Connect(() => {
		const now = serverClock.now();
		if (now - last < 1 / SERVER_TOW_RULES.sampleHz) return;
		last = now;
		sampleAll();
	});
}
