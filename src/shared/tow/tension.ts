// Beam tension (PLAN 2.3), shared by the client (tension bar and beam colour) and the server
// (overload check). Pure: no Roblox services.
//   tension = max(0, distance - rope length) / tolerance
// where distance is from the character to the wreck. 0 is slack; from tow.strainTension the
// beam strains (amber); above tow.overloadTension it is overloading (red), and it stays red until
// the tension falls below tow.overloadReleaseTension (OverloadLatch, the server's hysteresis).
// The rope reels in: a beam locks at up to its full length, so at lock the rope is as long as the
// distance, and it shortens as the wreck closes in, down to the rope length. It never pays out
// again. So a wreck locked at the far end of the beam is not strained while it is reeled in; a
// player who walks away faster than it follows strains it.
import { TowConstants } from "shared/content/generated";

export type TensionStage = "slack" | "strain" | "overload";

export function tensionOf(distance: number, ropeLength: number, tolerance: number): number {
	if (!(tolerance > 0) || distance !== distance) return 0;
	return math.max(0, distance - ropeLength) / tolerance;
}

export function tensionStage(tension: number, tow: TowConstants): TensionStage {
	if (tension > tow.overloadTension) return "overload";
	if (tension >= tow.strainTension) return "strain";
	return "slack";
}

/** The reeling rope of one tow: the shortest distance seen so far, but never below the base. */
export class ReelRope {
	private shortest = math.huge;

	constructor(private readonly base: number) {}

	/** Takes a distance sample and returns the rope length to measure tension against. */
	update(distance: number): number {
		if (distance === distance && distance < this.shortest) this.shortest = distance;
		return math.max(this.base, this.shortest === math.huge ? this.base : this.shortest);
	}
}

/**
 * The client's copy of the server's overload hysteresis (shared/towserver/tension): once the
 * tension rises above tow.overloadTension the beam counts as over, and it stops only when the
 * tension falls below tow.overloadReleaseTension. The server keeps counting toward a drop in that
 * band, so the client keeps the red and the claw flicker on there too.
 */
export class OverloadLatch {
	private over = false;

	constructor(private readonly tow: TowConstants) {}

	/** Takes a tension sample; returns true while the beam counts as over. */
	update(tension: number): boolean {
		if (tension !== tension) return this.over;
		if (!this.over && tension > this.tow.overloadTension) this.over = true;
		else if (this.over && tension < this.tow.overloadReleaseTension) this.over = false;
		return this.over;
	}

	isOver(): boolean {
		return this.over;
	}
}

/** Just above the overload line, so tensionStage and the beam style read it as overload. */
const OVER_NUDGE = 1e-6;

/**
 * The tension to show: the measured one, but at least just over tow.overloadTension while the
 * latch is over, so the bar stays full and red and the claws keep flickering in the release band.
 */
export function shownTension(tension: number, over: boolean, tow: TowConstants): number {
	return over ? math.max(tension, tow.overloadTension + OVER_NUDGE) : tension;
}
