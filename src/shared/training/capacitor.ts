// The Capacitor Rig's charge rules (PLAN 1.3). Pure: no Roblox services.
//
// The player holds the charge and lets go on the beat. The server stamps the press and the
// release with its own clock when each one arrives; the client sends no times. The hold length
// is graded against content/training.json5:
//   |hold - target| <= perfectWindowSeconds  -> perfect (perfectGain)
//   |hold - target| <= goodWindowSeconds     -> good (goodGain)
//   otherwise, or a hold over maxHoldSeconds -> miss (0)
// Gains in any 60 seconds add up to at most perMinuteCap; past it a charge is "capped". Each
// charge needs a hold of at least target - good window plus the cooldown, and pays at most
// perfectGain, so no input pattern (an auto-clicker included) gains more than a perfect human.
import { CapacitorConstants } from "shared/content/generated";

export type ChargeGrade = "perfect" | "good" | "miss" | "capped";

export interface ChargeResult {
	readonly grade: ChargeGrade;
	/** Beam Power to add. */
	readonly gain: number;
	/** The hold the server measured, in seconds. */
	readonly holdSeconds: number;
}

/** The cap counts gains over this many seconds. */
export const CAP_WINDOW_SECONDS = 60;

interface Gain {
	readonly time: number;
	readonly amount: number;
}

/** Grades a hold, before the per-minute cap. */
export function gradeHold(holdSeconds: number, c: CapacitorConstants): ChargeGrade {
	if (!(holdSeconds >= 0) || holdSeconds > c.maxHoldSeconds) return "miss";
	const off = math.abs(holdSeconds - c.targetHoldSeconds);
	if (off <= c.perfectWindowSeconds) return "perfect";
	if (off <= c.goodWindowSeconds) return "good";
	return "miss";
}

export function gainFor(grade: ChargeGrade, c: CapacitorConstants): number {
	return grade === "perfect" ? c.perfectGain : grade === "good" ? c.goodGain : 0;
}

/** One player's charge state at the rig. */
export class CapacitorCharge {
	private pressedAt: number | undefined;
	private lastRelease = -math.huge;
	private readonly gains: Array<Gain> = [];

	constructor(private readonly c: CapacitorConstants) {}

	/**
	 * A press arrived at `now`. Ignored (false) during the cooldown after a release, or while a
	 * press is already held, unless that press is older than maxHoldSeconds (its release was
	 * lost), in which case this press starts a new charge.
	 */
	press(now: number): boolean {
		if (now - this.lastRelease < this.c.cooldownSeconds) return false;
		const held = this.pressedAt;
		if (held !== undefined && now - held <= this.c.maxHoldSeconds) return false;
		this.pressedAt = now;
		return true;
	}

	/** True while a press is held. */
	isHeld(): boolean {
		return this.pressedAt !== undefined;
	}

	/** A release arrived at `now`. Returns undefined when nothing was held. */
	release(now: number): ChargeResult | undefined {
		const pressedAt = this.pressedAt;
		if (pressedAt === undefined) return undefined;
		this.pressedAt = undefined;
		this.lastRelease = now;
		const holdSeconds = now - pressedAt;
		const grade = gradeHold(holdSeconds, this.c);
		const wanted = gainFor(grade, this.c);
		if (wanted === 0) return { grade, gain: 0, holdSeconds };
		const room = math.max(0, this.c.perMinuteCap - this.gainedWithin(now));
		const gain = math.min(wanted, room);
		if (gain <= 0) return { grade: "capped", gain: 0, holdSeconds };
		this.gains.push({ time: now, amount: gain });
		return { grade, gain, holdSeconds };
	}

	/** Beam Power gained in the CAP_WINDOW_SECONDS before `now` (the window includes now). */
	gainedWithin(now: number): number {
		while (this.gains.size() > 0 && now - this.gains[0].time >= CAP_WINDOW_SECONDS) this.gains.shift();
		let total = 0;
		for (const g of this.gains) total += g.amount;
		return total;
	}
}
