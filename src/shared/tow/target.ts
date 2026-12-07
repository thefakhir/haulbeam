// Auto-target cone for the beam. Pure: no Roblox APIs, so it runs in Lune specs.
//
// When the player presses BEAM, the client picks the wreck to lock from the wrecks in front of
// it. A wreck qualifies when it is within `range` studs (straight-line distance) and its
// direction, seen from above, is within `halfAngleDeg` of the player's facing. Height is
// ignored for the angle so a wreck floating above or below the player can still be picked.
// Among qualifying wrecks the one with the lowest score wins, where the score adds the angle
// (as a share of the half angle) and the distance (as a share of the range). Ties go to the
// lower id, so the choice is deterministic.

import { TOW } from "shared/content/generated";
import { distance, Vec3 } from "./vec";

/** Beam auto-target range in studs: the beam length from content (content/tow.json5). */
export const TOW_TARGET_RANGE = TOW.beamLengthStuds;
/**
 * Half angle of the auto-target cone in degrees. Assumed value: the design gives the range
 * but not the angle. Tune it with the other tow constants.
 */
export const TOW_TARGET_HALF_ANGLE_DEG = 35;

export interface TargetCandidate {
	readonly id: string;
	readonly position: Vec3;
}

export interface ConeOptions {
	readonly range: number;
	readonly halfAngleDeg: number;
}

export const DEFAULT_CONE: ConeOptions = {
	range: TOW_TARGET_RANGE,
	halfAngleDeg: TOW_TARGET_HALF_ANGLE_DEG,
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
 * Score for a candidate, lower is better, or undefined when it is outside the cone.
 * A point straight above or below the player (no horizontal offset) counts as angle 0.
 * A facing with no horizontal length (looking straight up or down) disables the angle test.
 */
export function coneScore(origin: Vec3, forward: Vec3, point: Vec3, opts: ConeOptions = DEFAULT_CONE): number | undefined {
	const d = distance(origin, point);
	if (d > opts.range) return undefined;
	const fLen = math.sqrt(forward.x * forward.x + forward.z * forward.z);
	let angle = 0;
	if (fLen >= 1e-6) {
		angle = horizontalAngleDeg(origin, forward, point) ?? 0;
		if (angle > opts.halfAngleDeg) return undefined;
	}
	const angleShare = opts.halfAngleDeg > 0 ? angle / opts.halfAngleDeg : 0;
	const distShare = opts.range > 0 ? d / opts.range : 0;
	return angleShare + distShare;
}

/** The id of the best wreck in the cone, or undefined when none qualifies. */
export function pickTarget(
	origin: Vec3,
	forward: Vec3,
	candidates: ReadonlyArray<TargetCandidate>,
	opts: ConeOptions = DEFAULT_CONE,
): string | undefined {
	let bestId: string | undefined;
	let bestScore = math.huge;
	for (const c of candidates) {
		const score = coneScore(origin, forward, c.position, opts);
		if (score === undefined) continue;
		if (score < bestScore || (score === bestScore && bestId !== undefined && c.id < bestId)) {
			bestId = c.id;
			bestScore = score;
		}
	}
	return bestId;
}
