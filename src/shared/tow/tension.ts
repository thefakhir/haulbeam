// Beam tension (PLAN 2.3), shared by the client (tension bar and beam colour) and the server
// (overload check). Pure: no Roblox services.
//   tension = max(0, distance - rope length) / tolerance
// where distance is from the character to the wreck. 0 is slack; from tow.strainTension the
// beam strains (amber); above tow.overloadTension it is overloading (red).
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
