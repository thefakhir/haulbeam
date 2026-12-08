// TowLock and TowDrop. On lock the server checks range against the wreck's logical
// drift position, then creates the physical wreck there, unanchored, hands physics to the
// player and pulls it behind the character with an AlignPosition. While towed, the server
// samples it SERVER_TOW_RULES.sampleHz times a second for the dock claim, and drops it if it
// moves too fast. On any drop (the player's toggle, an overload, overspeed, a refused dock,
// death or leaving) the server takes physics back, removes the part, and the wreck hovers where
// it was dropped (shared/towserver/validation dropPosition: the last position the server
// trusts), towable by anyone, instead of going back to its old drift path.
// Slice 3: each wreck has a mass. At lock the player's Beam Power and upgrades against that
// mass fix the tow's speed (AlignPosition MaxVelocity and force), beam length and tension
// tolerance; the dock checks use the same numbers. Each sample also feeds the tension monitor,
// and an overload drops the wreck (tow_overload).
import { Players, RunService, Workspace } from "@rbxts/services";
import { TOW, TRAINING, TowConstants, WreckType } from "shared/content/generated";
import { TowDrop, TowLock } from "shared/net/remotes";
import { newProfile } from "shared/profile/schema";
import { ATTR_WRECK_ID, DOCK_FLIGHT_SECONDS, PHYSICAL_WRECKS_FOLDER, TOW_ATTR } from "shared/tow/contract";
import { ReelRope, tensionOf } from "shared/tow/tension";
import { Vec3, distance, length, vec } from "shared/tow/vec";
import { TowParams, towParamsFor, towRulesFor } from "shared/training/upgrades";
import { towMaxForce } from "shared/training/weight";
import { SERVER_TOW_RULES } from "shared/towserver/rules";
import { TensionMonitor } from "shared/towserver/tension";
import {
	OverspeedMonitor,
	TowTrack,
	dropPosition,
	isFiniteVec,
	validateTowLock,
} from "shared/towserver/validation";
import { RelayRejectReason } from "shared/zones/relay";
import { mayTowFrom } from "shared/zones/state";
import { serverClock } from "../serverClock";
import { logFunnel, logTowOverload, logTowReject } from "./Analytics";
import * as Profile from "./Profile";
import * as Tutorial from "./Tutorial";
import { fireTowEvent, onClientRemote } from "./RemoteGuard";
import { rehomeWreck, reservedFor, setTowedBy, typeOf, wrecks, zoneOfWreck } from "./Spawn";
import * as Zone from "./Zone";
import { WRECK_GROUP } from "./World";
import { LOOK_NAME, attachLook, isFallback } from "shared/art/attach";
import { pickLook } from "shared/art/fit";
import { WRECK_LOOKS } from "shared/generated/art";
import { isReady as artReady, template, waitReady as waitArtReady } from "./AssetLoader";

export interface ActiveTow {
	readonly wreckId: string;
	readonly part: Part;
	readonly track: TowTrack;
	/** What this tow runs on (speed, beam length, tolerance), fixed at lock. */
	readonly params: TowParams;
	/** The tow constants with this tow's speed and beam length, for the dock checks. */
	readonly rules: TowConstants;
	readonly tension: TensionMonitor;
	/** The rope reels in from the lock distance (shared/tow/tension). */
	readonly rope: ReelRope;
	readonly overspeed: OverspeedMonitor;
	/**
	 * Server time at which this tow overloads whatever the tension (the first-session guide's
	 * Rare towed below its Beam Power wall, Tutorial.overloadAfter). Undefined for every other tow.
	 */
	readonly forcedOverloadAt?: number;
}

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

/** The mass clamp: a wreck's mass is its content mass, held inside the content limits. */
export function clampedMass(wreckType: WreckType): number {
	return math.clamp(wreckType.mass, TOW.minWreckMass, TOW.maxWreckMass);
}

function setMass(p: Part, mass: number): void {
	const volume = p.Size.X * p.Size.Y * p.Size.Z;
	p.CustomPhysicalProperties = new PhysicalProperties(mass / volume, 0.3, 0.2);
	p.Massless = false;
}

/** The tow parameters for a player and a wreck mass. A player with no profile tows as new. */
export function paramsFor(player: Player, mass: number): TowParams {
	const data = Profile.sessionOf(player)?.data() ?? newProfile();
	return towParamsFor(data, mass, TOW, TRAINING);
}

/**
 * Builds the towed part and the tow point on the character. Returns undefined, with nothing left
 * behind, if any step throws.
 */
function createPhysicalWreck(
	player: Player,
	wreckId: string,
	wreckType: WreckType,
	params: TowParams,
	at: Vec3,
	root: BasePart,
): Part | undefined {
	const p = new Instance("Part");
	const [ok, err] = pcall(() => buildPhysicalWreck(p, player, wreckId, wreckType, params, at, root));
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
function dressWreck(p: Part, wreckId: string, wreckType: WreckType): void {
	if (!artReady()) {
		task.spawn(() => {
			if (!waitArtReady() || p.Parent === undefined || p.FindFirstChild(LOOK_NAME) !== undefined) return;
			dressWreckNow(p, wreckId, wreckType);
		});
		return;
	}
	dressWreckNow(p, wreckId, wreckType);
}

function dressWreckNow(p: Part, wreckId: string, wreckType: WreckType): void {
	const [ok, err] = pcall(() => {
		const key = pickLook(wreckId, WRECK_LOOKS[wreckType.id] ?? []);
		if (key === undefined) return;
		const t = template(key);
		if (t === undefined || isFallback(t)) return;
		// Hide the hitbox only when the look has parts, so a wreck is never invisible.
		if (attachLook(p, key, t).size() > 0) p.Transparency = 1;
	});
	if (!ok) warn(`[Haulbeam] wreck look for ${wreckId} failed: ${tostring(err)}`);
}

function buildPhysicalWreck(
	p: Part,
	player: Player,
	wreckId: string,
	wreckType: WreckType,
	params: TowParams,
	at: Vec3,
	root: BasePart,
): void {
	const s = wreckType.sizeStuds;
	p.Name = wreckId;
	p.Size = new Vector3(s.x, s.y, s.z);
	p.Position = new Vector3(at.x, at.y, at.z);
	p.Color = Color3.fromHex(wreckType.colorHex);
	p.CollisionGroup = WRECK_GROUP;
	p.Anchored = false;
	p.SetAttribute(ATTR_WRECK_ID, wreckId);
	// The client computes the same tension from these (shared/tow/tension).
	p.SetAttribute(TOW_ATTR.rope, params.ropeLength);
	p.SetAttribute(TOW_ATTR.tolerance, params.tolerance);
	p.SetAttribute(TOW_ATTR.speed, params.speed);
	p.SetAttribute(TOW_ATTR.band, params.band);
	setMass(p, params.mass);
	dressWreck(p, wreckId, wreckType);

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
	// Mass against Beam Power sets both limits: the tow speed, and the force to hold the clamped
	// mass up and accelerate it to that speed; never more.
	align.MaxVelocity = params.speed;
	align.ForceLimitMode = Enum.ForceLimitMode.Magnitude;
	align.MaxForce = towMaxForce(p.GetMass(), params.speed, Workspace.Gravity);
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
 * Ends a tow without a dock: the wreck stays where it was dropped (rehomeWreck) and the client
 * is told "dropped" ("overloaded" for an overload). With a reason (the server ended it),
 * tow_reject is logged too.
 */
export function dropTow(player: Player, reason?: RelayRejectReason): void {
	const tow = active.get(player.UserId);
	if (!tow) return;
	// Where it stays: read before the part goes, written while the wreck is still marked towed.
	const current = tow.part.IsDescendantOf(Workspace) ? toVec(tow.part.Position) : undefined;
	const at = dropPosition(tow.track, current, serverClock.now(), reason);
	rehomeWreck(tow.wreckId, at);
	release(player);
	setTowedBy(tow.wreckId, undefined);
	print(
		`[Haulbeam] dropped ${tow.wreckId} for ${player.UserId} (${reason ?? "player"}) at ${string.format("%.1f, %.1f, %.1f", at.x, at.y, at.z)}`,
	);
	if (reason !== undefined) logTowReject(player, reason);
	// The zone the wreck drifts in (it may have been towed out of it).
	if (reason === "overload") logTowOverload(player, zoneOfWreck(tow.wreckId) ?? "dock_ring", tow.params.band);
	if (player.Parent === Players) {
		fireTowEvent(player, reason === "overload" ? "overloaded" : "dropped", tow.wreckId);
		Tutorial.advance(player, reason === "overload" ? "overloaded" : "dropped", tow.wreckId);
	}
}

/** Extra time the docked wreck stays after its flight, so every client sees the flight end. */
const DOCK_FLIGHT_LINGER_SECONDS = 0.25;

/**
 * Ends a tow because the wreck docked. The caller removes the wreck from the table. With a
 * target (the pad its bot reboots on) the wreck stops being physics at once (the server takes it
 * back, anchors it, and nothing collides with it), carries the target in its DockTarget
 * attribute so each client flies it there (client DockFlight), and is removed once the flight is
 * over. Without one it is removed at once.
 */
export function finishTow(player: Player, target?: CFrame): void {
	const tow = active.get(player.UserId);
	if (!tow) return;
	if (target === undefined) {
		release(player);
	} else {
		active.delete(player.UserId);
		const part = tow.part;
		pcall(() => part.SetNetworkOwner(undefined));
		player.Character?.FindFirstChild("HumanoidRootPart")?.FindFirstChild(TOW_POINT)?.Destroy();
		for (const d of part.GetChildren()) if (d.IsA("AlignPosition")) d.Destroy();
		part.Anchored = true;
		part.CanCollide = false;
		part.CanQuery = false;
		part.CanTouch = false;
		part.SetAttribute(TOW_ATTR.dockTarget, target);
		task.delay(DOCK_FLIGHT_SECONDS + DOCK_FLIGHT_LINGER_SECONDS, () => part.Destroy());
	}
	fireTowEvent(player, "docked", tow.wreckId);
}

function handleLock(player: Player, wreckId: string): void {
	const entry = wrecks().get(wreckId);
	const at = entry ? wrecks().positionOf(entry) : undefined;
	const root = rootPart(player);
	const wreckType = entry ? typeOf(entry) : undefined;
	const params = paramsFor(player, wreckType ? clampedMass(wreckType) : TOW.minWreckMass);
	const rules = towRulesFor(params, TOW);
	const holder = reservedFor(wreckId);
	const verdict = validateTowLock(
		{
			wreckPosition: at,
			wreckClaimed: entry?.towedBy !== undefined,
			playerAlreadyTowing: active.has(player.UserId),
			characterPosition: root ? toVec(root.Position) : undefined,
			reservedForOther: holder !== undefined && holder !== player.UserId,
		},
		rules,
	);
	if (!verdict.ok || !at || !root || !wreckType) {
		logTowReject(player, verdict.ok ? "no_character" : verdict.reason);
		fireTowEvent(player, "rejected", wreckId);
		return;
	}
	// A wreck of a zone the player has not unlocked is refused wherever the character stands.
	if (!mayTowFrom(Zone.stateOf(player), zoneOfWreck(wreckId))) {
		logTowReject(player, "zone_locked");
		fireTowEvent(player, "rejected", wreckId);
		return;
	}
	// Build the part before claiming the wreck, so a failure cannot leave it claimed with no
	// active tow to release it.
	const part = createPhysicalWreck(player, wreckId, wreckType, params, at, root);
	if (!part) {
		fireTowEvent(player, "rejected", wreckId);
		return;
	}
	setTowedBy(wreckId, player.UserId);
	const forcedAfter = Tutorial.overloadAfter(player, wreckId);
	active.set(player.UserId, {
		wreckId,
		part,
		track: new TowTrack(serverClock.now(), at, rules, SERVER_TOW_RULES),
		params,
		rules,
		tension: new TensionMonitor(TOW),
		rope: new ReelRope(params.ropeLength),
		overspeed: new OverspeedMonitor(TOW.maxWreckSpeedStudsPerSecond),
		forcedOverloadAt: forcedAfter !== undefined ? serverClock.now() + forcedAfter : undefined,
	});
	fireTowEvent(player, "locked", wreckId);
	logFunnel(player, "first_lock");
	Tutorial.advance(player, "locked", wreckId);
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
		// The velocity clamp, relative to the character (shared/towserver/validation
		// OverspeedMonitor): a wreck that stays past the content's max wreck speed was pushed by
		// its owner's client. Drop it at the last trusted position.
		const rootVelocity = rootPart(player)?.AssemblyLinearVelocity ?? Vector3.zero;
		const relative = length(toVec(tow.part.AssemblyLinearVelocity.sub(rootVelocity)));
		if (!isFiniteVec(position) || tow.overspeed.add(relative, now)) {
			dropTow(player, "overspeed");
			continue;
		}
		tow.track.add(position, now);
		const root = rootPosition(player);
		if (root === undefined) continue;
		const d = distance(root, position);
		const raw = tensionOf(d, tow.rope.update(d), tow.params.tolerance);
		const forced = tow.forcedOverloadAt !== undefined && now >= tow.forcedOverloadAt;
		if (tow.tension.add(raw, now) || forced) dropTow(player, "overload");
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
