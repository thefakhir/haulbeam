// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// Server-side checks for the tow verb, free of Roblox so Lune specs can run them.
// The client sends only a wreck id; every position and time here is the server's own.

import { TowConstants } from "shared/content/generated";
import { Vec3, distance } from "shared/tow/vec";
import { BayVolume, SERVER_TOW_RULES, ServerTowRules } from "./rules";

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
	| "overspeed"
	// Slice 2: the claim was good but the fleet has no room (dock.storageCap bots).
	| "storage_full"
	// Slice 3: the beam overloaded (also logged as tow_overload).
	| "overload";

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
	/** True when the wreck is held for another player (the first-session guide's scripted wrecks). */
	readonly reservedForOther?: boolean;
}

/** Beam length + lock slack (4 studs) + drift tolerance. */
export function maxLockDistance(tow: TowConstants): number {
	return tow.beamLengthStuds + tow.lockSlackStuds + tow.lockDriftToleranceStuds;
}

export function validateTowLock(input: TowLockInput, tow: TowConstants): Verdict {
	if (input.wreckPosition === undefined) return reject("no_wreck");
	if (input.wreckClaimed || input.reservedForOther === true) return reject("claimed");
	if (input.playerAlreadyTowing) return reject("already_towing");
	if (input.characterPosition === undefined || !isFiniteVec(input.characterPosition)) return reject("no_character");
	if (!(distance(input.characterPosition, input.wreckPosition) <= maxLockDistance(tow))) return reject("out_of_range");
	return OK;
}

/** One server sample, with the path length up to it. */
interface TrackSample {
	readonly time: number;
	readonly pathLength: number;
}

/**
 * Running record of where the server saw a towed wreck: the path length, and whether the wreck
 * ever moved too far in a short window.
 *
 * The speed check is a sliding window. On every sample the server takes the path covered since
 * the last sample at least `rules.speedWindowSeconds` old, and allows tow speed x
 * maxPathStepFactor x the time that path actually took, plus a fixed `rules.speedWindowSlack`.
 * Because the window is short, idle time early in a tow cannot be spent later on a sprint, and
 * a sample that arrives late (a stall, then a catch-up step) is judged together with the
 * samples around it instead of on its own. A violation is remembered for the rest of the tow,
 * so a sprint followed by a wait still fails the dock claim.
 *
 * Memory stays small: only samples inside the window (plus one before it) are kept.
 */
export class TowTrack {
	private lastPosition: Vec3;
	/** The newest sample recorded while the track was still clean (no jump yet). */
	private trusted: Vec3;
	private lastTime: number;
	private length = 0;
	private jumped = false;
	/** Oldest first. The first entry is the newest sample at least one window old, or the lock. */
	private readonly window: TrackSample[] = [];

	constructor(
		readonly lockTime: number,
		lockPosition: Vec3,
		private readonly tow: TowConstants,
		private readonly rules: ServerTowRules,
	) {
		this.lastPosition = lockPosition;
		this.trusted = lockPosition;
		this.lastTime = lockTime;
		this.window.push({ time: lockTime, pathLength: 0 });
	}

	/** Records a sample. Samples at or before the last one in time are ignored. */
	add(position: Vec3, time: number): void {
		if (!(time > this.lastTime)) return;
		if (!isFiniteVec(position)) {
			this.jumped = true;
			return;
		}
		this.length += distance(this.lastPosition, position);
		this.lastPosition = position;
		this.lastTime = time;
		this.window.push({ time, pathLength: this.length });

		// Drop samples older than needed: keep the newest one that is at least a window old.
		const cutoff = time - this.rules.speedWindowSeconds;
		while (this.window.size() >= 2 && this.window[1].time <= cutoff) this.window.shift();

		const anchor = this.window[0];
		const covered = this.length - anchor.pathLength;
		const allowed =
			effectiveTowSpeed(this.tow, this.rules) * this.tow.maxPathStepFactor * (time - anchor.time) +
			this.rules.speedWindowSlack;
		if (!(covered <= allowed)) this.jumped = true;
		if (!this.jumped) this.trusted = position;
	}

	/**
	 * Where the server last saw the wreck on a clean path: the newest sample before any jump, or
	 * the lock position. A dropped wreck is left here, so a jump or teleport never moves it.
	 */
	lastTrusted(): Vec3 {
		return this.trusted;
	}

	pathLength(): number {
		return this.length;
	}

	hasJump(): boolean {
		return this.jumped;
	}
}

/** Seconds a towed wreck may stay over the speed limit before the server drops it. */
export const OVERSPEED_GRACE_SECONDS = 0.35;

/**
 * The overspeed clamp, judged on the wreck's speed relative to the towing character.
 * AlignPosition limits the wreck's speed toward its tow point, and the tow point moves with
 * the character, so an honest wreck's world speed is the character's speed plus the tow speed;
 * in sharp turns and jumps it swings past the limit for a moment (a v28 play test saw 35-48
 * studs/s at walk speed 16). Relative to the character it stays near the tow speed. A wreck
 * counts as pushed only when its relative speed stays over the limit for OVERSPEED_GRACE_SECONDS;
 * a sustained push along a path is also caught by the TowTrack speed window.
 */
export class OverspeedMonitor {
	private overSince: number | undefined;

	constructor(
		private readonly limit: number,
		private readonly graceSeconds: number = OVERSPEED_GRACE_SECONDS,
	) {}

	/** Records one sample; true when the wreck has been too fast for the whole grace. */
	add(relativeSpeed: number, now: number): boolean {
		if (relativeSpeed <= this.limit) {
			this.overSince = undefined;
			return false;
		}
		// Not finite (NaN) counts as over, and at once.
		if (!(relativeSpeed === relativeSpeed)) return true;
		if (this.overSince === undefined) this.overSince = now;
		return now - this.overSince >= this.graceSeconds;
	}
}

/** Drop reasons where the wreck's current position is not believed (it was pushed). */
const UNTRUSTED_DROPS: ReadonlySet<string> = new Set(["overspeed", "path_jump"]);

/**
 * Where a dropped wreck stays: its current server position when that is believable, else the
 * last trusted sample. The current position is recorded on the track first, so a last-moment
 * jump is caught; it is skipped when the drop reason itself says the wreck was pushed, or when
 * it is missing (the part is gone) or not finite.
 */
export function dropPosition(track: TowTrack, current: Vec3 | undefined, now: number, reason?: string): Vec3 {
	if (current !== undefined && isFiniteVec(current) && (reason === undefined || !UNTRUSTED_DROPS.has(reason))) {
		track.add(current, now);
	}
	return track.lastTrusted();
}

export function insideBay(position: Vec3, bay: BayVolume): boolean {
	return (
		math.abs(position.x - bay.centre.x) <= bay.halfSize.x &&
		math.abs(position.y - bay.centre.y) <= bay.halfSize.y &&
		math.abs(position.z - bay.centre.z) <= bay.halfSize.z
	);
}

/**
 * The speed the path checks allow for a tow: its own speed plus the character's walk speed.
 * The tow point moves with the character and AlignPosition limits the wreck's speed toward that
 * point, not its world speed, so an honest wreck moves at up to the character's speed plus the
 * tow speed (ServerTowRules.characterSpeed). With only the tow speed, a medium or heavy wreck
 * walked to the bay failed with path_jump (TEST v30 play test), and with max(tow, walk) a light
 * wreck swung through sharp turns and jumps still did (v32).
 */
export function effectiveTowSpeed(tow: TowConstants, rules: ServerTowRules = SERVER_TOW_RULES): number {
	return tow.towSpeedStudsPerSecond + rules.characterSpeed;
}

/** Minimum tow time for a path: pathLength / effective tow speed x minElapsedTimeFactor. */
export function minTowTime(pathLength: number, tow: TowConstants): number {
	return (pathLength / effectiveTowSpeed(tow)) * tow.minElapsedTimeFactor;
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
 * Checks a dock claim. A claim lands in either of two ways:
 * - the character is inside the bay and the wreck is within dockMaxCharacterDistanceStuds of the
 *   character (the player walked into their bay towing it; the wreck trailing behind need not be
 *   in yet), or
 * - the wreck is inside the bay and the character within dockMaxCharacterDistanceStuds of the
 *   bay centre (slice 1's rule).
 * Either way the tow must be the player's own (track), with a smooth path and enough tow time.
 * `not_in_bay` and `too_far_from_bay` can come from replication lag (the client sees itself in
 * the bay a moment before the server does), and `too_fast` is cured by waiting (the tow time only
 * grows while the path is checked separately), so the caller keeps the tow and checks again; see
 * isSoftReject.
 */
export function validateDockClaim(input: DockClaimInput, tow: TowConstants): Verdict {
	const track = input.track;
	if (track === undefined) return reject("not_towing");
	// Record the claim-time position too, so a last-moment teleport counts as a jump.
	track.add(input.wreckPosition, input.now);
	if (track.hasJump()) return reject("path_jump");
	if (!isFiniteVec(input.wreckPosition)) return reject("not_in_bay");
	const character = input.characterPosition;
	const characterKnown = character !== undefined && isFiniteVec(character);
	const characterIn = characterKnown && insideBay(character, input.bay);
	const wreckIn = insideBay(input.wreckPosition, input.bay);
	if (!characterIn && !wreckIn) return reject("not_in_bay");
	if (!characterKnown) return reject("no_character");
	const reach = tow.dockMaxCharacterDistanceStuds;
	if (characterIn) {
		// The wreck must really be on the beam behind the character, not left somewhere else.
		if (!(distance(character, input.wreckPosition) <= reach)) return reject("too_far_from_bay");
	} else if (!(distance(character, input.bay.centre) <= reach)) {
		return reject("too_far_from_bay");
	}
	if (!(input.now - track.lockTime >= minTowTime(track.pathLength(), tow))) return reject("too_fast");
	return OK;
}

/** Rejections that keep the tow going (the client may claim again); the rest drop the tow. */
export function isSoftReject(reason: TowRejectReason): boolean {
	return reason === "not_in_bay" || reason === "too_far_from_bay" || reason === "too_fast";
}
