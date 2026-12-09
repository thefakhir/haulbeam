// Daily Derelict anti-cheat checks. The character is client-authoritative, so nothing here trusts
// JumpHeight or WalkSpeed: the server samples each runner's position at 10 Hz and checks it
// against that runner's logical state. Pure: no Roblox services; positions come in as numbers.
//
// - Samples: the root must stand in a cell the runner may stand in for their own gates and
//   bridges (shared/daily/run standable), at most heightStuds above the floor. A cell only counts
//   against a sample that is edgeTenths / 10 studs inside it, and only graceSamples bad samples in
//   a row put the runner back at the checkpoint (daily_reject), so lag at a gate is not punished.
// - Speed: the average horizontal speed over the last speedWindowTenths (the path summed sample to
//   sample) above speedFlagStuds is flagged (logged only), and above speedRejectStuds puts the
//   runner back at the checkpoint (daily_reject "speed"). Single sample pairs are not judged:
//   replication and sample timing jitter make an honest walk at 16 read as 25 studs/s or more
//   between two samples, while the window average stays at 16.
//   This stops a raised WalkSpeed well above 16; a small raise (under speedRejectStuds) is only
//   flagged, and the room floors below cannot see it either. A step longer than gapStuds (a
//   client catching up after a stall) counts as gapStuds; the server's own teleport counts
//   nothing, and a short one (under gapStuds, in the settle time after a put back) counts at
//   speedRejectStuds at most. The window is never emptied, so put backs and hops cannot keep it
//   short.
// - For settleTenths after a server teleport no wall or high sample is judged, so a client still
//   reporting its old position is not refused.
// - Rooms: a room cleared faster than floorRejectBp of its stored geodesic floor is refused (the
//   runner goes back to its checkpoint); below floorSuspiciousBp it logs time_suspicious.
// Thresholds: content/bolt9.json5 defaults, each overridable from Config_v1 ("antiCheat").
import { ANTI_CHEAT_LIVE_RANGES, AntiCheatThresholds, BOLT9 } from "shared/content/generatedBolt9";

export type { AntiCheatThresholds };

/** The keys Config_v1 may override, with the range a value must be in to be used. */
export const ANTI_CHEAT_LIVE_KEYS = ANTI_CHEAT_LIVE_RANGES;

export type AntiCheatLiveKey = keyof typeof ANTI_CHEAT_LIVE_KEYS;

export function isAntiCheatLiveKey(key: unknown): key is AntiCheatLiveKey {
	return typeIs(key, "string") && (ANTI_CHEAT_LIVE_KEYS as Record<string, unknown>)[key] !== undefined;
}

/** True when a value may be used for a key: a whole number in its range. */
export function antiCheatValueOk(key: AntiCheatLiveKey, value: unknown): value is number {
	const r = ANTI_CHEAT_LIVE_KEYS[key];
	return typeIs(value, "number") && value === value && value % 1 === 0 && value >= r.min && value <= r.max;
}

/** The thresholds in force: content defaults with the valid overrides on top. */
export function resolveThresholds(overrides: Partial<Record<AntiCheatLiveKey, number>> | undefined): AntiCheatThresholds {
	const d = BOLT9.antiCheat;
	const pick = (k: AntiCheatLiveKey): number => {
		const v = overrides?.[k];
		return v !== undefined && antiCheatValueOk(k, v) ? v : d[k];
	};
	const floorRejectBp = pick("floorRejectBp");
	// Suspicious is never below reject, whatever the override says.
	const floorSuspiciousBp = math.max(pick("floorSuspiciousBp"), floorRejectBp);
	return {
		floorRejectBp,
		floorSuspiciousBp,
		speedFlagStuds: pick("speedFlagStuds"),
		speedRejectStuds: pick("speedRejectStuds"),
		speedWindowTenths: d.speedWindowTenths,
		gapStuds: d.gapStuds,
		settleTenths: d.settleTenths,
		heightStuds: pick("heightStuds"),
		graceSamples: pick("graceSamples"),
		edgeTenths: d.edgeTenths,
	};
}

export type SegmentVerdict = "ok" | "suspicious" | "reject";

/** A room's time against its stored floor (in seconds). A floor of 0 checks nothing. */
export function segmentVerdict(elapsedSeconds: number, floorSeconds: number, th: AntiCheatThresholds): SegmentVerdict {
	if (!(floorSeconds > 0)) return "ok";
	if (elapsedSeconds * 10000 < floorSeconds * th.floorRejectBp) return "reject";
	if (elapsedSeconds * 10000 < floorSeconds * th.floorSuspiciousBp) return "suspicious";
	return "ok";
}

/**
 * The cells a sample counts against: the cell of a fractional course position (cell units,
 * cell (x, y) spans x..x+1), and whether the position is far enough inside it to count.
 */
export function sampleCell(fx: number, fy: number, th: AntiCheatThresholds): { x: number; y: number; deep: boolean } {
	const x = math.floor(fx);
	const y = math.floor(fy);
	const edge = th.edgeTenths / 10 / 4; // studs -> cells
	const deep = fx - x >= edge && x + 1 - fx >= edge && fy - y >= edge && y + 1 - fy >= edge;
	return { x, y, deep };
}

export type SampleVerdict = "ok" | "wall" | "high";

/** One sample: `standable` says whether the runner may stand in a course cell. */
export function sampleVerdict(
	fx: number,
	fy: number,
	heightAboveFloor: number,
	standable: (x: number, y: number) => boolean,
	th: AntiCheatThresholds,
): SampleVerdict {
	if (heightAboveFloor > th.heightStuds) return "high";
	const c = sampleCell(fx, fy, th);
	if (!c.deep || standable(c.x, c.y)) return "ok";
	return "wall";
}

/** Horizontal studs per second between two samples; 0 when no time passed. */
export function sampleSpeed(ax: number, az: number, at: number, bx: number, bz: number, bt: number): number {
	const dt = bt - at;
	if (!(dt > 0)) return 0;
	const dx = bx - ax;
	const dz = bz - az;
	return math.sqrt(dx * dx + dz * dz) / dt;
}

/** Why a sample run puts the runner back: off their cells, too high, or too fast. */
export type SampleReject = "wall" | "high" | "speed";

interface Point {
	readonly x: number;
	readonly z: number;
	readonly t: number;
	/** Studs counted for the step from the previous point. */
	readonly d: number;
}

/**
 * One runner's sample state: consecutive bad samples, the recent path for the speed checks, and
 * the settle time after a server teleport. `observe` returns what to do with this sample.
 *
 * The speed window is never emptied, so neither a refused move (a put back) nor a hop can keep it
 * short: a step longer than gapStuds counts as gapStuds, and only the first such step after a
 * server teleport (the teleport itself) counts nothing.
 */
export class SampleTracker {
	private bad = 0;
	private path = new Array<Point>();
	/** Studs counted along `path` (the sum of its points' d, but the first's). */
	private walked = 0;
	private settleFrom?: number;
	private teleported = false;

	/**
	 * After a server teleport or a checkpoint reset: the bad-sample count starts again, the next
	 * long step (the teleport) counts nothing, and with the server time of the teleport, wall and
	 * high samples are not judged for settleTenths after it. The speed window keeps running.
	 */
	reset(t?: number): void {
		this.bad = 0;
		this.teleported = true;
		this.settleFrom = t;
	}

	observe(
		verdict: SampleVerdict,
		worldX: number,
		worldZ: number,
		t: number,
		th: AntiCheatThresholds,
	): { readonly reject?: SampleReject; readonly speedFlag: boolean } {
		const prev = this.path[this.path.size() - 1];
		const step = prev === undefined ? 0 : math.sqrt((worldX - prev.x) ** 2 + (worldZ - prev.z) ** 2);
		let counted = step;
		if (step > th.gapStuds) {
			counted = this.teleported ? 0 : th.gapStuds;
			this.teleported = false;
		} else if (prev !== undefined && this.settleFrom !== undefined && t - this.settleFrom < th.settleTenths / 10) {
			// Just after a put back, the server's own short teleport (under gapStuds) shows up as one
			// step: count it at speedRejectStuds at most, so it cannot flag an honest walk, while a
			// fast runner who keeps getting put back still fills the window.
			counted = math.min(step, th.speedRejectStuds * (t - prev.t));
		}
		this.path.push({ x: worldX, z: worldZ, t, d: counted });
		this.walked += counted;
		// Keep the shortest tail that still spans the window.
		const window = th.speedWindowTenths / 10;
		while (this.path.size() >= 2 && t - this.path[1].t >= window) {
			this.path.shift();
			this.walked -= this.path[0].d;
		}
		const span = t - this.path[0].t;
		const average = span >= window && span > 0 ? this.walked / span : 0;
		const speedFlag = average > th.speedFlagStuds;
		if (average > th.speedRejectStuds) {
			this.path = [{ x: worldX, z: worldZ, t, d: 0 }];
			this.walked = 0;
			this.bad = 0;
			return { reject: "speed", speedFlag };
		}
		if (this.settleFrom !== undefined && t - this.settleFrom < th.settleTenths / 10) {
			this.bad = 0;
			return { speedFlag };
		}
		if (verdict === "ok") {
			this.bad = 0;
			return { speedFlag };
		}
		this.bad += 1;
		if (this.bad >= th.graceSamples) {
			this.bad = 0;
			return { reject: verdict, speedFlag };
		}
		return { speedFlag };
	}
}
