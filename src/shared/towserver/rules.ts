// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// Server-only tow numbers: where wrecks enter and rest, where the dock bay is, and how the
// server follows a tow. Tuned tow constants (beam length, speeds, dock factors, mass limits)
// come from content (shared/content/generated); the drift maths is shared with the client
// (shared/tow/drift). Pure: no Roblox services, so Lune specs can use it.

import { Vec3, vec } from "shared/tow/vec";

/** An axis-aligned box. */
export interface BayVolume {
	readonly centre: Vec3;
	readonly halfSize: Vec3;
}

export interface ServerTowRules {
	/** Where the wreck trails the character: studs behind and above the root part. */
	readonly followBehind: number;
	readonly followAbove: number;
	/** The server samples a towed wreck this many times per second. */
	readonly sampleHz: number;
	/**
	 * Length of the sliding window for the tow speed check, in seconds. Over any window the wreck
	 * may cover at most tow speed x maxPathStepFactor x the time taken, plus speedWindowSlack.
	 */
	readonly speedWindowSeconds: number;
	/** Studs added once to each window's allowance, for physics jitter. */
	readonly speedWindowSlack: number;
	/**
	 * The speed (studs per second) an honest towed wreck can always move at: the character's
	 * walk speed. The tow point moves with the character and AlignPosition's MaxVelocity limits
	 * the wreck's speed toward that point, not its world speed, so a slow (heavy) tow still keeps
	 * up with a walking character. The path checks use max(tow speed, this).
	 */
	readonly characterSpeed: number;
}

export interface SpawnRules {
	/** Wrecks enter around this point... */
	readonly entryCentre: Vec3;
	/** ...within this many studs of it on X and Z... */
	readonly entrySpread: number;
	/** ...glide to a rest point around this one... */
	readonly restCentre: Vec3;
	readonly restSpread: number;
	/** ...in this many seconds... */
	readonly minTravelSeconds: number;
	readonly maxTravelSeconds: number;
	/** ...and are removed if nobody tows them within this many seconds of spawning. */
	readonly lifetime: number;
}

export const SERVER_TOW_RULES: ServerTowRules = {
	followBehind: 8,
	followAbove: 3,
	sampleHz: 10,
	speedWindowSeconds: 1,
	speedWindowSlack: 2,
	// Roblox's default WalkSpeed; the game never changes it.
	characterSpeed: 16,
};

export const DOCK_RING_SPAWN: SpawnRules = {
	entryCentre: vec(0, 8, 140),
	entrySpread: 40,
	restCentre: vec(0, 6, 40),
	restSpread: 30,
	minTravelSeconds: 25,
	maxTravelSeconds: 45,
	lifetime: 150,
};

/** Centre of the single dock bay of slice 1. Its size comes from content (dockBayRadiusStuds). */
export const DOCK_BAY_CENTRE: Vec3 = vec(0, 6, -40);

/** The bay as a box: a cube with the content's bay radius as its half size. */
export function dockBay(radius: number): BayVolume {
	return { centre: DOCK_BAY_CENTRE, halfSize: vec(radius, radius, radius) };
}

/**
 * Base centre of the Capacitor Rig (slice 3): beside the spawn, clear of the wreck rest area, the
 * dock bay and the plots. The client finds the rig by name and reads its pivot.
 */
export const CAPACITOR_RIG_POSITION: Vec3 = vec(18, 0, -16);
