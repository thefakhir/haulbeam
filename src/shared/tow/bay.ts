// Where a player may dock a towed wreck. Pure: no Roblox APIs, so it runs in Lune specs.
//
// Each dock plot has its own dock bay, a box beside the plot on the deck-centre side, so a
// wreck brought to the player's own dock (where the bots stand) claims there. The shared
// central bay of slice 1 (on the Dock Platform) still counts too. Both the client (to decide
// when to claim) and the server (to check the claim) compute the boxes from here, from the
// plot index alone, so the client never depends on a bay part being streamed in.

import { DOCK, TOW } from "shared/content/generated";
import { plotOrigin, plotSize } from "shared/fleet/layout";
import { maxPadCount } from "shared/training/upgrades";
import { BayVolume, dockBay } from "shared/towserver/rules";
import { insideBay } from "shared/towserver/validation";
import { Vec3, vec } from "./vec";

/** Height of every bay's centre above the deck top: a towed wreck trails about 3 studs above the root. */
export const BAY_CENTRE_HEIGHT = 6;
/** Studs between a plot's inner edge and its bay. */
const BAY_GAP = 1;

/** The shared central bay of slice 1. */
export const CENTRAL_BAY: BayVolume = dockBay(TOW.dockBayRadiusStuds);

/** The dock bay of plot `index` (0-based): beside the plot, toward the deck centre line. */
export function plotBay(index: number, radius: number = TOW.dockBayRadiusStuds): BayVolume {
	const o = plotOrigin(index);
	const size = plotSize(maxPadCount(DOCK), DOCK.padSpacingStuds);
	// Plots sit at -x and +x; the bay is on the inner side, toward x = 0.
	const inward = o.x < 0 ? 1 : -1;
	const centre = vec(o.x + inward * (size.x / 2 + BAY_GAP + radius), o.y + BAY_CENTRE_HEIGHT, o.z);
	return { centre, halfSize: vec(radius, radius, radius) };
}

/** The bays a player may dock at: their own plot's bay first (when they have a plot), then the central one. */
export function homeBays(plotIndex: number | undefined): ReadonlyArray<BayVolume> {
	if (plotIndex === undefined) return [CENTRAL_BAY];
	return [plotBay(plotIndex), CENTRAL_BAY];
}

/** The home bay `position` is inside, or undefined. */
export function homeBayAt(position: Vec3, plotIndex: number | undefined): BayVolume | undefined {
	for (const bay of homeBays(plotIndex)) if (insideBay(position, bay)) return bay;
	return undefined;
}

/** The bay a claim is checked against: the one the wreck is in, else the player's own bay. */
export function claimBay(position: Vec3, plotIndex: number | undefined): BayVolume {
	return homeBayAt(position, plotIndex) ?? homeBays(plotIndex)[0];
}

/**
 * The home bay a claim is checked against, when the character's position is known too: the bay
 * the character stands in wins (a player who walks into their bay docks at once, with the wreck
 * still trailing behind), then the bay the wreck is in, else the player's own bay.
 */
export function claimBayFor(wreck: Vec3, character: Vec3 | undefined, plotIndex: number | undefined): BayVolume {
	const standing = character !== undefined ? homeBayAt(character, plotIndex) : undefined;
	return standing ?? claimBay(wreck, plotIndex);
}

/**
 * Client side: true when the client should send a dock claim for its tow: the character stands
 * in one of its home bays, or the wreck is in one. The server checks everything again.
 */
export function shouldClaimHome(
	character: Vec3 | undefined,
	wreck: Vec3 | undefined,
	plotIndex: number | undefined,
): boolean {
	if (character !== undefined && homeBayAt(character, plotIndex) !== undefined) return true;
	return wreck !== undefined && homeBayAt(wreck, plotIndex) !== undefined;
}
