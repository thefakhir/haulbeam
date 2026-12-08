// Where the first session happens: the spawn point beside each player's own dock, the first
// wreck in front of it, and the Rare's drift path in front of the character. Pure: no Roblox
// APIs, so Lune specs and the smoke test can check the numbers.
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { DOCK } from "shared/content/generated";
import { plotOrigin, plotSize } from "shared/fleet/layout";
import { CENTRAL_BAY, plotBay } from "shared/tow/bay";
import { maxPadCount } from "shared/training/upgrades";
import { BayVolume } from "shared/towserver/rules";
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

/**
 * The first wreck's sway amplitude, in studs. A drift moves up to twice its amplitude from its
 * rest point on each axis, and the first wreck rests only about 2 studs outside the player's own
 * bay, so its wreck type's own sway (3 for a hull fragment) would carry it into the bay, where
 * the first press would dock it at once and skip the "bring it to your dock" beat.
 */
export const FIRST_WRECK_SWAY_STUDS = 0.4;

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

/**
 * Studs the guide's Rare keeps from every dock bay, at rest and along its drift, so a lock never
 * finds it already inside a bay (a claim there would dock it before the Beam Power wall).
 */
export const RARE_BAY_CLEARANCE = 2;
/** The slice-1 deck's walkable span, less a small rim: the Rare rests and drifts over it. */
const DECK_MIN_X = -76;
const DECK_MAX_X = 76;
const DECK_MIN_Z = -76;
const DECK_MAX_Z = 176;
/** Points checked along a drift, ends included. */
const DRIFT_SAMPLES = 16;
/** Directions tried around the character, starting straight ahead. */
const DIRECTIONS = 16;

/** Every bay a wreck can dock in: each plot's bay and the shared central one. */
export function allBays(): ReadonlyArray<BayVolume> {
	const bays = new Array<BayVolume>();
	for (let i = 0; i < DOCK.plotCount; i++) bays.push(plotBay(i));
	bays.push(CENTRAL_BAY);
	return bays;
}

/**
 * Every dock plot's deck area as a box (the height does not matter: only X and Z are checked).
 * The Rare prefers to stay off them, so it hovers over the walkway, not over someone's bots.
 */
export function plotAreas(): ReadonlyArray<BayVolume> {
	const size = plotSize(maxPadCount(DOCK), DOCK.padSpacingStuds);
	const areas = new Array<BayVolume>();
	for (let i = 0; i < DOCK.plotCount; i++) areas.push({ centre: plotOrigin(i), halfSize: vec(size.x / 2, 1, size.z / 2) });
	return areas;
}

/** True when `p` is at least `margin` studs outside every bay on X or Z (bays are tall boxes). */
export function clearOfBays(p: Vec3, bays: ReadonlyArray<BayVolume>, margin: number): boolean {
	for (const bay of bays) {
		const inX = math.abs(p.x - bay.centre.x) <= bay.halfSize.x + margin;
		const inZ = math.abs(p.z - bay.centre.z) <= bay.halfSize.z + margin;
		if (inX && inZ) return false;
	}
	return true;
}

function onDeck(p: Vec3): boolean {
	return p.x >= DECK_MIN_X && p.x <= DECK_MAX_X && p.z >= DECK_MIN_Z && p.z <= DECK_MAX_Z;
}

/** True when the whole drift (both ends and the line between) stays on the deck and clear of the bays. */
export function driftClear(path: DriftPath, bays: ReadonlyArray<BayVolume>, margin: number): boolean {
	for (let i = 0; i <= DRIFT_SAMPLES; i++) {
		const t = i / DRIFT_SAMPLES;
		const p = vec(
			path.from.x + (path.to.x - path.from.x) * t,
			path.from.y + (path.to.y - path.from.y) * t,
			path.from.z + (path.to.z - path.from.z) * t,
		);
		if (!onDeck(p) || !clearOfBays(p, bays, margin)) return false;
	}
	return true;
}

/** The first drift round the character that is clear of `boxes`, or undefined. */
function searchDrift(pose: Pose, boxes: ReadonlyArray<BayVolume>): DriftPath | undefined {
	const r = ONBOARDING.rare;
	const f = flatFacing(pose.facing);
	const step = (2 * math.pi) / DIRECTIONS;
	for (const sideStuds of [r.sideStuds, r.sideStuds * (2 / 3), r.sideStuds / 3, 0]) {
		for (const aheadStuds of [r.aheadStuds, r.aheadStuds + 4, r.aheadStuds - 4, r.aheadStuds + 8]) {
			for (let k = 0; k < DIRECTIONS; k++) {
				// 0, +1, -1, +2, -2, ... steps; positive turns to the right.
				const turns = k % 2 === 1 ? (k + 1) / 2 : -(k / 2);
				const a = turns * step;
				const c = math.cos(a);
				const s = math.sin(a);
				// Rotate the facing toward its right, (-z, x), by angle a.
				const g = vec(f.x * c - f.z * s, 0, f.z * c + f.x * s);
				const right = vec(-g.z, 0, g.x);
				const rest = vec(pose.position.x + g.x * aheadStuds, DECK_TOP + r.heightStuds, pose.position.z + g.z * aheadStuds);
				for (const side of [1, -1]) {
					const from = add(rest, vec(right.x * sideStuds * side, 0, right.z * sideStuds * side));
					const path = { from, to: rest, travelSeconds: r.travelSeconds };
					if (driftClear(path, boxes, RARE_BAY_CLEARANCE)) return path;
				}
			}
		}
	}
	return undefined;
}

/**
 * The Rare's drift for a pose, kept out of every bay: straight ahead when that is clear (the
 * rareDrift shape), otherwise the nearest direction round the character, alternating right and
 * left, whose rest point and drift are clear, entering from the right or else the left. Where the
 * deck is crowded (between the central bay and the first rows) it tries a few rest distances,
 * then shorter drifts. It first keeps off the dock plots as well, then only off the bays. The
 * player usually stands at or facing their own bay here (the spawn point faces it, and the reveal
 * ends just after a dock), so straight ahead is often inside it. Falls back to rareDrift when
 * nothing is clear; the server also never docks the Rare below its wall (wallHoldsClaim).
 */
export function rareDriftClear(
	pose: Pose,
	bays: ReadonlyArray<BayVolume> = allBays(),
	plots: ReadonlyArray<BayVolume> = plotAreas(),
): DriftPath {
	const both = [...bays, ...plots];
	return searchDrift(pose, both) ?? searchDrift(pose, bays) ?? rareDrift(pose);
}
