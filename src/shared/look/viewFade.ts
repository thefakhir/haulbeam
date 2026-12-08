// Fading what blocks the view: a bot or wreck between the camera and the player's character turns
// see-through on that client. This is the geometry, free of Roblox so Lune specs can run it; the
// client (controllers/ViewFade) feeds it the camera, the character and each nearby box.
import { Vec3 } from "shared/tow/vec";

/** LocalTransparencyModifier a blocking bot or wreck gets. */
export const VIEW_FADE = 0.75;

/** Studs added around each box, so a sliver at the edge of the line of sight counts too. */
export const VIEW_FADE_MARGIN = 0.5;

const AXES = ["x", "y", "z"] as const;

/**
 * True when the segment from `a` to `b` passes through a box centred on the origin with half size
 * `halfSize` grown by `margin`. `a` and `b` are in the box's own space (the caller turns world
 * points into it, so rotated boxes work). The slab test: the segment is clipped against the
 * three pairs of faces; it hits when something is left.
 */
export function segmentHitsBox(a: Vec3, b: Vec3, halfSize: Vec3, margin = 0): boolean {
	let enter = 0;
	let leave = 1;
	for (const axis of AXES) {
		const h = halfSize[axis] + margin;
		const from = a[axis];
		const d = b[axis] - from;
		if (math.abs(d) < 1e-9) {
			// Parallel to this pair of faces: it hits only if it runs between them.
			if (math.abs(from) > h) return false;
			continue;
		}
		let t1 = (-h - from) / d;
		let t2 = (h - from) / d;
		if (t1 > t2) [t1, t2] = [t2, t1];
		enter = math.max(enter, t1);
		leave = math.min(leave, t2);
		if (enter > leave) return false;
	}
	return true;
}

/**
 * The transparency modifier a part should get. `blocking`: its object blocks the view now.
 * `current`: the modifier it has. Parts another controller hid (above the fade, mid-reveal or a
 * towed wreck's hidden drift copy) are left alone, and only a fade this module set is undone.
 */
export function fadedModifier(blocking: boolean, current: number): number {
	if (blocking) return current < VIEW_FADE ? VIEW_FADE : current;
	return current === VIEW_FADE ? 0 : current;
}
