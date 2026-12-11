// Names the server and client agree on for wrecks, remotes and the Ready signal, plus helpers
// to write and read a wreck's drift spec. The server owns the logic; this file only fixes the
// names so both sides use the same ones.
//
// Logical wrecks (drifting, not yet towed) are NOT physical parts. The server publishes each
// one as a Configuration in ReplicatedStorage.WreckFeed, named by wreck id, with the drift spec
// as attributes. Every client animates its own local copy from that spec. When a player locks a
// wreck, the server creates the physical, unanchored wreck in Workspace.Wrecks with a WreckId
// attribute; clients then hide their local copy of that id.

import { DriftSpec } from "./drift";
import { Vec3 } from "./vec";
import { dockFlightSeconds } from "shared/fleet/rebootLook";

/** ReplicatedStorage folder of logical wreck entries (one Configuration per wreck). */
export const WRECK_FEED_FOLDER = "WreckFeed";
/** Workspace folder holding physical (locked, towed) wrecks. */
export const PHYSICAL_WRECKS_FOLDER = "Wrecks";
/** Attribute on a physical wreck model or part: the logical wreck id it belongs to. */
export const ATTR_WRECK_ID = "WreckId";

/** Attributes on a WreckFeed entry. */
export const WRECK_ATTR = {
	seed: "Seed",
	spawnTime: "SpawnTime",
	from: "From",
	to: "To",
	travelSeconds: "TravelSeconds",
	amplitude: "Amplitude",
	period: "Period",
	/** Vector3 size of the placeholder block. */
	size: "Size",
	/** #RRGGBB colour of the placeholder block. */
	colorHex: "ColorHex",
	/** UserId of the player towing it, or 0 when it is free. */
	towedBy: "TowedBy",
	/** Wreck type id (content/wrecks.json5). Slice 3. */
	type: "WreckType",
	/**
	 * UserId of the only player who may tow it (the first-session guide's scripted wrecks), or
	 * absent for a wreck anyone may tow. Other players' clients neither draw nor target it.
	 */
	reservedFor: "ReservedFor",
} as const;

/**
 * Attributes on a physical (towed) wreck, set by the server at lock (slice 3), so the client
 * computes the same tension as the server (shared/tow/tension).
 */
export const TOW_ATTR = {
	/** Rope length in studs. */
	rope: "TowRope",
	/** Tension tolerance in studs, with the Tension Tolerance upgrade. */
	tolerance: "TowTolerance",
	/** This tow's speed in studs per second. */
	speed: "TowSpeed",
	/** Mass band id (light, medium, heavy). */
	band: "MassBand",
	/**
	 * CFrame the wreck flies to once it has docked (the pad its bot reboots on). Set by the server
	 * when the dock lands; the part is anchored by then and removed a moment later, and each
	 * client moves its own view of it there (client DockFlight).
	 */
	dockTarget: "DockTarget",
} as const;

/**
 * Seconds a docked wreck stays on screen on the client: it flies over its pad, settles onto it and
 * fades as the bot assembles (shared/fleet/rebootLook).
 */
export const DOCK_FLIGHT_SECONDS = dockFlightSeconds();
/** Studs above the pad top the server's dock target sits (about a bot's middle). */
export const DOCK_FLIGHT_LIFT = 1.5;

/** ReplicatedStorage folder holding the tow remotes. */
export const REMOTES_FOLDER = "Remotes";

/** RemoteEvent names used by towing. */
export const TOW_REMOTES = {
	/** Client -> server: (wreckId: string). Ask to lock a drifting wreck. */
	towLock: "TowLock",
	/** Client -> server: (wreckId: string). Let go of the wreck. */
	towDrop: "TowDrop",
	/** Client -> server: (wreckId: string). The towed wreck is in the dock bay; claim it. */
	dockClaim: "DockClaim",
	/** Server -> client: (kind: TowEventKind, wreckId: string). Results for this player. */
	towEvent: "TowEvent",
} as const;

/**
 * Kinds the server sends on the TowEvent remote. "overloaded" (slice 3) is a drop because the
 * beam overloaded; the client plays the bzzt.
 */
export type TowEventKind = "locked" | "rejected" | "dropped" | "docked" | "overloaded";

export function isTowEventKind(value: unknown): value is TowEventKind {
	return (
		value === "locked" || value === "rejected" || value === "dropped" || value === "docked" || value === "overloaded"
	);
}

/** Player attribute the server sets to true once the world and profile are ready. */
export const ATTR_READY = "Ready";

/**
 * Name of the see-through parts that show the dock bays: the central one in Workspace, and one
 * in each dock plot. The boxes themselves come from shared/tow/bay, not from the parts.
 */
export const DOCK_BAY_PART = "DockBay";

function toVector3(v: Vec3): Vector3 {
	return new Vector3(v.x, v.y, v.z);
}

function fromVector3(v: Vector3): Vec3 {
	return { x: v.X, y: v.Y, z: v.Z };
}

/** Server side: write a logical wreck's drift spec onto its WreckFeed entry. */
export function writeWreckSpec(
	entry: Instance,
	spec: DriftSpec,
	size: Vector3,
	colorHex: string,
	typeId?: string,
): void {
	writeDriftSpec(entry, spec);
	entry.SetAttribute(WRECK_ATTR.size, size);
	entry.SetAttribute(WRECK_ATTR.colorHex, colorHex);
	entry.SetAttribute(WRECK_ATTR.towedBy, 0);
	if (typeId !== undefined) entry.SetAttribute(WRECK_ATTR.type, typeId);
}

/**
 * Server side: write only the drift path (a dropped wreck's new hover spec). TowedBy, size,
 * colour and type are left as they are. SpawnTime is written last: clients re-read the whole
 * spec on every attribute change, and the new spawn time is what moves the wreck.
 */
export function writeDriftSpec(entry: Instance, spec: DriftSpec): void {
	entry.SetAttribute(WRECK_ATTR.seed, spec.seed);
	entry.SetAttribute(WRECK_ATTR.from, toVector3(spec.from));
	entry.SetAttribute(WRECK_ATTR.to, toVector3(spec.to));
	entry.SetAttribute(WRECK_ATTR.travelSeconds, spec.travelSeconds);
	if (spec.amplitude !== undefined) entry.SetAttribute(WRECK_ATTR.amplitude, spec.amplitude);
	if (spec.period !== undefined) entry.SetAttribute(WRECK_ATTR.period, spec.period);
	entry.SetAttribute(WRECK_ATTR.spawnTime, spec.spawnTime);
}

/** Client side: read a WreckFeed entry's drift spec, or undefined if it is incomplete. */
export function readWreckSpec(entry: Instance): DriftSpec | undefined {
	const seed = entry.GetAttribute(WRECK_ATTR.seed);
	const spawnTime = entry.GetAttribute(WRECK_ATTR.spawnTime);
	const from = entry.GetAttribute(WRECK_ATTR.from);
	const to = entry.GetAttribute(WRECK_ATTR.to);
	const travelSeconds = entry.GetAttribute(WRECK_ATTR.travelSeconds);
	const amplitude = entry.GetAttribute(WRECK_ATTR.amplitude);
	const period = entry.GetAttribute(WRECK_ATTR.period);
	if (!typeIs(seed, "number") || !typeIs(spawnTime, "number") || !typeIs(travelSeconds, "number")) return undefined;
	if (!typeIs(from, "Vector3") || !typeIs(to, "Vector3")) return undefined;
	return {
		seed,
		spawnTime,
		from: fromVector3(from),
		to: fromVector3(to),
		travelSeconds,
		amplitude: typeIs(amplitude, "number") ? amplitude : undefined,
		period: typeIs(period, "number") ? period : undefined,
	};
}
