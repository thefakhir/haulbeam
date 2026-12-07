// Where the first session happens: the spawn point beside each player's own dock, the first
// wreck in front of it, and the Rare's drift path in front of the character. Pure: no Roblox
// APIs, so Lune specs and the smoke test can check the numbers.
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { plotBay } from "shared/tow/bay";
import { Vec3, add, vec } from "shared/tow/vec";

/** Deck top height (the slice-1 deck's top face). */
const DECK_TOP = 0;
/** Character root height above the deck when standing. */
const ROOT_HEIGHT = 3;

export interface Pose {
	/** Where the character's root stands. */
	readonly position: Vec3;
	/** Horizontal unit vector the character faces. */
	readonly facing: Vec3;
}

/**
 * The spawn point of plot `index`: spawnFromBayStuds along +Z from the plot's dock bay centre,
 * facing -Z, toward the bay. Plots sit in rows 30 studs apart along Z, so the point lies between
 * this row's bay and the next one's.
 */
export function spawnPose(plotIndex: number): Pose {
	const bay = plotBay(plotIndex);
	return {
		position: vec(bay.centre.x, DECK_TOP + ROOT_HEIGHT, bay.centre.z + ONBOARDING.spawnFromBayStuds),
		facing: vec(0, 0, -1),
	};
}

/** A horizontal unit vector from any facing; straight ahead (-Z) when it has no horizontal length. */
export function flatFacing(facing: Vec3): Vec3 {
	const len = math.sqrt(facing.x * facing.x + facing.z * facing.z);
	if (!(len > 1e-6)) return vec(0, 0, -1);
	return vec(facing.x / len, 0, facing.z / len);
}

/** Where the first wreck hovers for a pose: aheadStuds in front, heightStuds above the deck. */
export function firstWreckPosition(pose: Pose): Vec3 {
	const f = flatFacing(pose.facing);
	const ahead = ONBOARDING.firstWreck.aheadStuds;
	return vec(pose.position.x + f.x * ahead, DECK_TOP + ONBOARDING.firstWreck.heightStuds, pose.position.z + f.z * ahead);
}

export interface DriftPath {
	readonly from: Vec3;
	readonly to: Vec3;
	readonly travelSeconds: number;
}

/**
 * The Rare's drift for a pose: it enters sideStuds to the character's right, aheadStuds in front,
 * and glides across to rest aheadStuds straight in front, where it hovers.
 */
export function rareDrift(pose: Pose): DriftPath {
	const r = ONBOARDING.rare;
	const f = flatFacing(pose.facing);
	// Right of a facing (x, z) on the deck plane, for a Y-up world: (-z, x).
	const right = vec(-f.z, 0, f.x);
	const rest = vec(pose.position.x + f.x * r.aheadStuds, DECK_TOP + r.heightStuds, pose.position.z + f.z * r.aheadStuds);
	return { from: add(rest, vec(right.x * r.sideStuds, 0, right.z * r.sideStuds)), to: rest, travelSeconds: r.travelSeconds };
}
