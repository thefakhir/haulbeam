// Where the Registry banner stands on a dock plot (slice 7): upright on the plot's outer edge,
// facing the deck's centre line, clear of the pad grid. Pure: no Roblox services.
import { Vec3, vec } from "shared/tow/vec";
import { plotOrigin, plotSize } from "shared/fleet/layout";

export interface BannerPlacement {
	/** Centre of the banner panel, in world space. */
	readonly centre: Vec3;
	/** Unit vector the banner's front faces (toward the deck's centre line). */
	readonly facing: Vec3;
	/** Panel width (along the plot edge), height and thickness, in studs. */
	readonly width: number;
	readonly height: number;
	readonly thickness: number;
}

/** Studs kept between the banner's ends and the plot's corners. */
const END_INSET = 3;
export const BANNER_HEIGHT = 3;
export const BANNER_THICKNESS = 0.4;
/** The plot deck is this thick; the banner stands on top of it. */
const DECK_THICKNESS = 0.4;

export function bannerPlacement(plotIndex: number, maxPads: number, padSpacing: number): BannerPlacement {
	const o = plotOrigin(plotIndex);
	const size = plotSize(maxPads, padSpacing);
	// Plots on the -X side face +X, and the other way round (same rule as the bots on the pads).
	const side = o.x < 0 ? -1 : 1;
	const edgeX = o.x + side * (size.x / 2 - BANNER_THICKNESS / 2);
	return {
		centre: vec(edgeX, o.y + DECK_THICKNESS + BANNER_HEIGHT / 2, o.z),
		facing: vec(-side, 0, 0),
		width: math.max(size.z - 2 * END_INSET, 4),
		height: BANNER_HEIGHT,
		thickness: BANNER_THICKNESS,
	};
}

/** The text the banner shows: models seen out of the denominator. */
export function bannerText(seen: number, total: number): string {
	return `REGISTRY ${seen}/${total}`;
}
