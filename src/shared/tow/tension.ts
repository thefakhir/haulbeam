// Beam tension (PLAN 2.3), shared by the client (tension bar and beam colour) and the server
// (overload check). Pure: no Roblox services.
//   tension = max(0, distance - rope length) / tolerance
// where distance is from the character to the wreck. 0 is slack; from tow.strainTension the
// beam strains (amber); above tow.overloadTension it is overloading (red).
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
