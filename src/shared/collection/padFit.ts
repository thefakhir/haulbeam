// How big a bot looks on its dock pad. Size multiplies income by its full multiplier, but the
// model's on-screen scale must keep its footprint inside the pad grid, or large bots overlap the
// bots on the next pads. Pure: no Roblox services, so Lune specs can use it.
import { DOCK } from "shared/content/generated";
import { SIZES } from "shared/content/generatedCollection";

/** Space kept free between two bots on neighbouring pads, in studs. */
export const PAD_GAP_STUDS = 0.5;

/** The widest a bot may be on X or Z, in studs: the pad spacing less the gap. */
export const MAX_BOT_FOOTPRINT_STUDS = DOCK.padSpacingStuds - PAD_GAP_STUDS;

const MIN_SCALE = 0.3;
const MAX_SCALE = 3;

/** The size multiplier as a plain scale (10,000 bp = 1), clamped to what ScaleTo should get. */
export function sizeScale(sizeBp: number): number {
	return math.clamp(sizeBp / 10000, MIN_SCALE, MAX_SCALE);
}

function largestSizeBp(): number {
	let best = 10000;
	for (const s of SIZES) best = math.max(best, s.multiplierBp);
	return best;
}

/**
 * The scale to draw a bot at. `footprintStuds` is the model's larger side on X or Z at scale 1.
 * A bot whose largest size fits keeps its true size scale. Otherwise the range is squeezed for
 * that model so its largest size just fits, and every size still looks bigger than the one below:
 * - if the model fits at scale 1, sizes up to Standard are unchanged and the sizes above it share
 *   the room left between 1 and the cap;
 * - if it does not fit even at scale 1, every size shrinks by the same factor.
 * `largestBp` is the largest size in content (tests may pass another).
 */
export function botDisplayScale(
	sizeBp: number,
	footprintStuds: number,
	maxFootprintStuds = MAX_BOT_FOOTPRINT_STUDS,
	largestBp = largestSizeBp(),
): number {
	const scale = sizeScale(sizeBp);
	if (!(footprintStuds > 0)) return scale;
	const top = sizeScale(largestBp);
	const cap = maxFootprintStuds / footprintStuds;
	if (cap >= top) return scale;
	if (cap > 1 && top > 1) {
		if (scale <= 1) return scale;
		return 1 + ((scale - 1) * (cap - 1)) / (top - 1);
	}
	return (scale * cap) / top;
}
