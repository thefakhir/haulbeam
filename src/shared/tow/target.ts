// Auto-target for the beam. Pure: no Roblox APIs, so it runs in Lune specs.
//
// When the player presses BEAM, the client locks the nearest wreck within `range` studs of the
// character (straight-line distance, in every direction: the camera does not matter). The
// facing only breaks near-ties: the score is the distance plus up to `facingBiasStuds` for a
// wreck straight behind (none for a wreck straight ahead), so of two wrecks a stud or two apart
// the one in front wins, and a clearly nearer wreck always wins. Height is ignored for the facing
// angle. Equal scores go to the lower id, so the choice is deterministic.

import { TOW } from "shared/content/generated";
import { distance, Vec3 } from "./vec";

/** Beam auto-target range in studs: the beam length from content (content/tow.json5). */
export const TOW_TARGET_RANGE = TOW.beamLengthStuds;
/**
 * Studs added to the score of a wreck straight behind the player (scaled by the facing angle).
 * Small on purpose: it only breaks near-ties toward the facing direction.
 */
export const TOW_TARGET_FACING_BIAS_STUDS = 3;

export interface TargetCandidate {
	readonly id: string;
	readonly position: Vec3;
}

export interface TargetOptions {
	readonly range: number;
	readonly facingBiasStuds: number;
}

export const DEFAULT_TARGETING: TargetOptions = {
	range: TOW_TARGET_RANGE,
	facingBiasStuds: TOW_TARGET_FACING_BIAS_STUDS,
};

/** Horizontal angle in degrees between `forward` and the direction to `point`, or undefined if either has no horizontal length. */
export function horizontalAngleDeg(origin: Vec3, forward: Vec3, point: Vec3): number | undefined {
	const dx = point.x - origin.x;
	const dz = point.z - origin.z;
	const toLen = math.sqrt(dx * dx + dz * dz);
	const fLen = math.sqrt(forward.x * forward.x + forward.z * forward.z);
	if (toLen < 1e-6 || fLen < 1e-6) return undefined;
	const cos = math.clamp((dx * forward.x + dz * forward.z) / (toLen * fLen), -1, 1);
	return math.deg(math.acos(cos));
}

/**
 * Score for a candidate, lower is better, or undefined when it is out of range: the distance
 * plus the facing bias scaled by angle / 180. A point straight above or below the player, or a
 * facing with no horizontal length, adds no bias.
 */
export function targetScore(origin: Vec3, forward: Vec3, point: Vec3, opts: TargetOptions = DEFAULT_TARGETING): number | undefined {
	const d = distance(origin, point);
	if (!(d <= opts.range)) return undefined;
	const angle = horizontalAngleDeg(origin, forward, point) ?? 0;
	return d + opts.facingBiasStuds * (angle / 180);
}

/** The id of the wreck to lock: the nearest in range (facing breaks near-ties), or undefined. */
export function pickTarget(
	origin: Vec3,
	forward: Vec3,
	candidates: ReadonlyArray<TargetCandidate>,
	opts: TargetOptions = DEFAULT_TARGETING,
): string | undefined {
	let bestId: string | undefined;
	let bestScore = math.huge;
	for (const c of candidates) {
		const score = targetScore(origin, forward, c.position, opts);
		if (score === undefined) continue;
		if (score < bestScore || (score === bestScore && bestId !== undefined && c.id < bestId)) {
			bestId = c.id;
			bestScore = score;
		}
	}
	return bestId;
}
