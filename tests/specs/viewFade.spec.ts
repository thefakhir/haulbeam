// Fading what blocks the view (shared/look/viewFade): the camera-to-head segment against a box in
// the box's own space, and the transparency a part gets without fighting other controllers.
// Run: scripts/test-file.sh tests/specs/viewFade.spec.ts
import { VIEW_FADE, fadedModifier, segmentHitsBox } from "shared/look/viewFade";
import { SERVER_TOW_RULES } from "shared/towserver/rules";
import { Vec3, sub, vec } from "shared/tow/vec";
import { describe, expect } from "./harness";

const HALF = vec(2, 1.5, 2);

/** The segment eye -> head against a box centred at `centre` (not rotated). */
function hits(eye: Vec3, head: Vec3, centre: Vec3, half: Vec3 = HALF, margin = 0): boolean {
	return segmentHitsBox(sub(eye, centre), sub(head, centre), half, margin);
}

describe("segmentHitsBox", (it) => {
	it("hits a box straight between the camera and the head", () => {
		expect(hits(vec(0, 5, 12), vec(0, 1.5, 0), vec(0, 3, 6))).toBe(true);
	});
	it("misses a box beside the line of sight", () => {
		expect(hits(vec(0, 5, 12), vec(0, 1.5, 0), vec(6, 3, 6))).toBe(false);
	});
	it("misses a box behind the camera or beyond the head", () => {
		expect(hits(vec(0, 5, 12), vec(0, 5, 0), vec(0, 5, 18))).toBe(false);
		expect(hits(vec(0, 5, 12), vec(0, 5, 0), vec(0, 5, -6))).toBe(false);
	});
	it("hits when the camera is inside the box", () => {
		expect(hits(vec(0, 3, 6), vec(0, 1.5, -10), vec(0, 3, 6))).toBe(true);
	});
	it("counts the margin around the box", () => {
		// The line passes 2.3 studs from the centre on x: outside the 2-stud half size, inside 2.5.
		expect(hits(vec(2.3, 3, 12), vec(2.3, 3, 0), vec(0, 3, 6))).toBe(false);
		expect(hits(vec(2.3, 3, 12), vec(2.3, 3, 0), vec(0, 3, 6), HALF, 0.5)).toBe(true);
	});
	it("handles a segment parallel to a pair of faces", () => {
		expect(hits(vec(0, 3, 12), vec(0, 3, 0), vec(0, 3, 6))).toBe(true);
		expect(hits(vec(0, 9, 12), vec(0, 9, 0), vec(0, 3, 6))).toBe(false);
	});
	it("catches the towed wreck when the player walks away from the camera", () => {
		// The character walks toward -z, away from the camera that follows behind it at +z; the
		// wreck trails followBehind studs back (+z) and followAbove up, between the two. The default
		// camera sits about 12.5 studs from the head.
		const root = vec(0, 3, 0);
		const head = vec(0, 4.5, 0);
		const wreck = vec(0, root.y + SERVER_TOW_RULES.followAbove, root.z + SERVER_TOW_RULES.followBehind);
		const eye = vec(0, 8, 12);
		expect(hits(eye, head, wreck)).toBe(true);
	});
});

describe("fadedModifier", (it) => {
	it("fades a visible part that blocks the view, and only to the fade value", () => {
		expect(fadedModifier(true, 0)).toBe(VIEW_FADE);
		expect(fadedModifier(true, VIEW_FADE)).toBe(VIEW_FADE);
	});
	it("leaves a hidden part hidden (mid-reveal, or a towed wreck's drift copy)", () => {
		expect(fadedModifier(true, 1)).toBe(1);
		expect(fadedModifier(false, 1)).toBe(1);
	});
	it("undoes only its own fade once clear", () => {
		expect(fadedModifier(false, VIEW_FADE)).toBe(0);
		expect(fadedModifier(false, 0)).toBe(0);
		expect(fadedModifier(false, 0.4)).toBe(0.4);
	});
});
