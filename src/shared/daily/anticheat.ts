// Daily Derelict anti-cheat checks. The character is client-authoritative, so nothing here trusts
// JumpHeight or WalkSpeed: the server samples each runner's position at 10 Hz and checks it
// against that runner's logical state. Pure: no Roblox services; positions come in as numbers.
//
// - Samples: the root must stand in a cell the runner may stand in for their own gates and
//   bridges (shared/daily/run standable), at most heightStuds above the floor. A cell only counts
//   against a sample that is edgeTenths / 10 studs inside it, and only graceSamples bad samples in
//   a row put the runner back at the checkpoint (daily_reject), so lag at a gate is not punished.
// - Speed: horizontal speed between two samples above speedFlagStuds is flagged (logged only).
//   Server teleports restart the baseline.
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

/**
 * One runner's sample state: consecutive bad samples and the last position for the speed check.
 * `observe` returns what to do with this sample.
 */
export class SampleTracker {
	private bad = 0;
	private last?: { x: number; z: number; t: number };

	/** Forget the baseline (after a server teleport or a checkpoint reset). */
	reset(): void {
		this.bad = 0;
		this.last = undefined;
	}

	observe(
		verdict: SampleVerdict,
		worldX: number,
		worldZ: number,
		t: number,
		th: AntiCheatThresholds,
	): { readonly reject?: SampleVerdict; readonly speedFlag: boolean } {
		const prev = this.last;
		this.last = { x: worldX, z: worldZ, t };
		const speedFlag = prev !== undefined && sampleSpeed(prev.x, prev.z, prev.t, worldX, worldZ, t) > th.speedFlagStuds;
		if (verdict === "ok") {
			this.bad = 0;
			return { speedFlag };
		}
		this.bad += 1;
		if (this.bad >= th.graceSamples) {
			this.reset();
			return { reject: verdict, speedFlag };
		}
		return { speedFlag };
	}
}
