// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// Server-side checks for the tow verb (plan 2.3), free of Roblox so Lune specs can run them.
// The client sends only a wreck id; every position and time here is the server's own.

import { TowConstants } from "shared/content/generated";
import { Vec3, distance } from "shared/tow/vec";
import { BayVolume, ServerTowRules } from "./rules";

/** Every reason a tow is refused or ended. Logged as tow_reject{reason}; keep it short. */
export type TowRejectReason =
	| "no_wreck"
	| "claimed"
	| "already_towing"
	| "no_character"
	| "out_of_range"
	| "not_towing"
	| "not_in_bay"
	| "too_far_from_bay"
	| "too_fast"
	| "path_jump"
	| "overspeed";

export type Verdict = { readonly ok: true } | { readonly ok: false; readonly reason: TowRejectReason };

const OK: Verdict = { ok: true };
const reject = (reason: TowRejectReason): Verdict => ({ ok: false, reason });

/** True for a real, finite number (rejects NaN and both infinities). */
export function isFiniteNumber(n: number): boolean {
	return n === n && n > -math.huge && n < math.huge;
}

export function isFiniteVec(a: Vec3): boolean {
	return isFiniteNumber(a.x) && isFiniteNumber(a.y) && isFiniteNumber(a.z);
}

export interface TowLockInput {
	/** Logical (drift) position of the wreck now, or undefined if no such wreck. */
	readonly wreckPosition: Vec3 | undefined;
	readonly wreckClaimed: boolean;
	readonly playerAlreadyTowing: boolean;
	/** Character root position, or undefined if the character is missing or dead. */
	readonly characterPosition: Vec3 | undefined;
}

/** Beam length + lock slack (the plan's "+ 4") + drift tolerance. */
export function maxLockDistance(tow: TowConstants): number {
	return tow.beamLengthStuds + tow.lockSlackStuds + tow.lockDriftToleranceStuds;
}

export function validateTowLock(input: TowLockInput, tow: TowConstants): Verdict {
	if (input.wreckPosition === undefined) return reject("no_wreck");
	if (input.wreckClaimed) return reject("claimed");
	if (input.playerAlreadyTowing) return reject("already_towing");
	if (input.characterPosition === undefined || !isFiniteVec(input.characterPosition)) return reject("no_character");
	if (!(distance(input.characterPosition, input.wreckPosition) <= maxLockDistance(tow))) return reject("out_of_range");
	return OK;
}

/**
 * Running record of where the server saw a towed wreck. Keeps the path length and whether any
 * step jumped too far, so memory stays constant however long the tow lasts.
 */
export class TowTrack {
	private lastPosition: Vec3;
	private lastTime: number;
	private length = 0;
	private jumped = false;

	constructor(
		readonly lockTime: number,
		lockPosition: Vec3,
		private readonly tow: TowConstants,
		private readonly rules: ServerTowRules,
	) {
		this.lastPosition = lockPosition;
		this.lastTime = lockTime;
	}

	/** Records a sample. Samples at or before the last one in time are ignored. */
	add(position: Vec3, time: number): void {
		if (!(time > this.lastTime)) return;
		if (!isFiniteVec(position)) {
			this.jumped = true;
			return;
		}
		const step = distance(this.lastPosition, position);
		const allowed =
			this.tow.towSpeedStudsPerSecond * (time - this.lastTime) * this.tow.maxPathStepFactor + this.rules.jumpSlack;
		if (!(step <= allowed)) this.jumped = true;
		this.length += step;
		this.lastPosition = position;
		this.lastTime = time;
	}

	pathLength(): number {
		return this.length;
	}

	hasJump(): boolean {
		return this.jumped;
	}
}

export function insideBay(position: Vec3, bay: BayVolume): boolean {
	return (
		math.abs(position.x - bay.centre.x) <= bay.halfSize.x &&
		math.abs(position.y - bay.centre.y) <= bay.halfSize.y &&
		math.abs(position.z - bay.centre.z) <= bay.halfSize.z
	);
}

/** Minimum tow time for a path: pathLength / tow speed x minElapsedTimeFactor. */
export function minTowTime(pathLength: number, tow: TowConstants): number {
	return (pathLength / tow.towSpeedStudsPerSecond) * tow.minElapsedTimeFactor;
}

export interface DockClaimInput {
	/** The track of the player's current tow, or undefined if they are not towing. */
	readonly track: TowTrack | undefined;
	/** Wreck position the server sees now. */
	readonly wreckPosition: Vec3;
	/** Character root position, or undefined if the character is missing or dead. */
	readonly characterPosition: Vec3 | undefined;
	readonly bay: BayVolume;
	readonly now: number;
}

/**
 * Checks a dock claim. `not_in_bay` and `too_far_from_bay` can come from replication lag (the
 * client sees its wreck in the bay a moment before the server does), so the caller keeps the
 * tow and lets the client claim again; see isSoftReject.
 */
export function validateDockClaim(input: DockClaimInput, tow: TowConstants): Verdict {
	const track = input.track;
	if (track === undefined) return reject("not_towing");
	// Record the claim-time position too, so a last-moment teleport counts as a jump.
	track.add(input.wreckPosition, input.now);
	if (track.hasJump()) return reject("path_jump");
	if (!isFiniteVec(input.wreckPosition) || !insideBay(input.wreckPosition, input.bay)) return reject("not_in_bay");
	if (input.characterPosition === undefined || !isFiniteVec(input.characterPosition)) return reject("no_character");
	if (!(distance(input.characterPosition, input.bay.centre) <= tow.dockMaxCharacterDistanceStuds)) {
		return reject("too_far_from_bay");
	}
	if (!(input.now - track.lockTime >= minTowTime(track.pathLength(), tow))) return reject("too_fast");
	return OK;
}

/** Rejections that keep the tow going (the client may claim again); the rest reset the wreck. */
export function isSoftReject(reason: TowRejectReason): boolean {
	return reason === "not_in_bay" || reason === "too_far_from_bay";
}
