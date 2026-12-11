// A first Daily Derelict run (shared/daily/controlsHint): the controls hint per input kind and
// when it shows, the "way on is sealed" refusal with the hint, the airlock refusal toasts, the
// results hold that waits for today's board, and Reset and Leave kept clear of the touch
// controls at 44 px tall.
// Run: scripts/test-file.sh tests/specs/dailyControlsHint.spec.ts
import { REFUSAL_TEXT } from "shared/daily/contract";
import {
	AIRLOCK_OPENING_TEXT,
	RESULTS_HOLD,
	RUN_BUTTON,
	airlockRefusalText,
	controlsHint,
	hintShown,
	refusalLine,
	resultsHoldOver,
	runButtons,
	touchControlsArea,
} from "shared/daily/controlsHint";
import { RESULTS_LAYOUT } from "shared/daily/resultsLayout";
import { shareJoinText } from "shared/daily/share";
import { Rect, overlaps } from "shared/ui/menuRail";
import { describe, expect } from "./harness";

/** Roblox's touch jump button (TouchJump): 70 px at (W-95, H-90) on a small screen, else 120 px at (W-170, H-210). */
function jumpButton(w: number, h: number): Rect {
	return math.min(w, h) <= 500 ? { x: w - 95, y: h - 90, w: 70, h: 70 } : { x: w - 170, y: h - 210, w: 120, h: 120 };
}

function inside(a: Rect, w: number, h: number): boolean {
	return a.x >= 0 && a.y >= 0 && a.x + a.w <= w && a.y + a.h <= h;
}

describe("controls hint", (it) => {
	it("is worded for each input kind", () => {
		expect(controlsHint("keyboard")).toBe("E: grab / place crate - R: reset room");
		expect(controlsHint("touch")).toBe("Tap GRAB - Tap RESET");
		expect(controlsHint("gamepad")).toBe("X: grab - Y: reset");
	});
	it("shows in the first room until the first grab", () => {
		expect(hintShown(0, false)).toBe(true);
		expect(hintShown(0, true)).toBe(false);
		expect(hintShown(1, false)).toBe(false);
		expect(hintShown(3, true)).toBe(false);
	});
	it("ends the sealed-way refusal, and only that one", () => {
		expect(refusalLine("mechanic_missing", "touch")).toBe(`${REFUSAL_TEXT.mechanic_missing} Tap GRAB - Tap RESET`);
		expect(refusalLine("mechanic_missing", "keyboard")).toBe(`${REFUSAL_TEXT.mechanic_missing} E: grab / place crate - R: reset room`);
		expect(refusalLine("laser", "keyboard")).toBe(REFUSAL_TEXT.laser);
		expect(refusalLine("", "keyboard")).toBe("");
		expect(refusalLine("not_a_reason", "gamepad")).toBe("");
	});
});

describe("airlock feedback", (it) => {
	it("has an opening line", () => {
		expect(AIRLOCK_OPENING_TEXT).toBe("Opening the airlock...");
	});
	it("says why an entry was refused, in the share-join wording where it fits", () => {
		expect(airlockRefusalText("no_course")).toBe(shareJoinText("no_course"));
		expect(airlockRefusalText("error")).toBe("Could not start the Derelict. Try again later");
		expect(airlockRefusalText("daily_off")).toBe("The Daily Derelict is closed right now");
		expect(airlockRefusalText("dead")).toBe("Wait for your respawn, then try the airlock again");
		expect(airlockRefusalText("no_character")).toBe("Your suit did not load. Try the airlock again");
		expect(airlockRefusalText("not_ready")).toBe("Your save is still loading. Try again in a moment");
	});
	it("says nothing for a player already in a run or gone, or a payload that is not a reason", () => {
		expect(airlockRefusalText("already_running")).toBe(undefined);
		expect(airlockRefusalText("left")).toBe(undefined);
		expect(airlockRefusalText(undefined)).toBe(undefined);
		expect(airlockRefusalText(42)).toBe(undefined);
	});
});

describe("results hold", (it) => {
	it("holds at least the minimum, board or not", () => {
		expect(resultsHoldOver(0, true, 2)).toBe(false);
		expect(resultsHoldOver(RESULTS_HOLD.min - 0.1, false, undefined)).toBe(false);
	});
	it("ends at the minimum with no board to wait for (a Practice Day)", () => {
		expect(resultsHoldOver(RESULTS_HOLD.min, false, undefined)).toBe(true);
	});
	it("ends at the minimum when the board came early enough to read", () => {
		expect(resultsHoldOver(RESULTS_HOLD.min, true, 2)).toBe(true);
	});
	it("waits for a slow board (the 9.7 s round trip seen in play tests), then gives it time on screen", () => {
		expect(resultsHoldOver(15, true, undefined)).toBe(false);
		expect(resultsHoldOver(15, true, 9.7)).toBe(false);
		expect(resultsHoldOver(9.7 + RESULTS_HOLD.boardRead, true, 9.7)).toBe(true);
		expect(resultsHoldOver(25, true, undefined)).toBe(false);
		expect(resultsHoldOver(25, true, 24)).toBe(false);
	});
	it("never holds past the maximum", () => {
		expect(resultsHoldOver(RESULTS_HOLD.max, true, undefined)).toBe(true);
		expect(resultsHoldOver(RESULTS_HOLD.max, true, RESULTS_HOLD.max - 1)).toBe(true);
	});
});

describe("Reset and Leave", (it) => {
	// HUD sizes (viewport under the top bar): iPhone 7 and a small Android sideways, an iPad, desktop.
	const touchViews: Array<[number, number]> = [
		[666, 316],
		[740, 324],
		[1024, 712],
		[1180, 760],
	];
	it("are at least 44 px tall everywhere", () => {
		for (const [w, h] of [...touchViews, [1280, 684] as [number, number]]) {
			for (const touch of [true, false]) {
				const b = runButtons(w, h, touch);
				expect(b.reset.h >= 44 && b.leave.h >= 44 && b.leaveResults.h >= 44).toBe(true);
			}
		}
		expect(RUN_BUTTON.h >= 44).toBe(true);
	});
	it("keep clear of the touch jump button and the controls around it, and of each other", () => {
		for (const [w, h] of touchViews) {
			const b = runButtons(w, h, true);
			const jump = jumpButton(w, h);
			const area = touchControlsArea(w, h);
			expect(overlaps(b.reset, jump)).toBe(false);
			expect(overlaps(b.leave, jump)).toBe(false);
			expect(overlaps(b.reset, area)).toBe(false);
			expect(overlaps(b.leave, area)).toBe(false);
			expect(overlaps(b.reset, b.leave)).toBe(false);
			expect(inside(b.reset, w, h) && inside(b.leave, w, h)).toBe(true);
		}
	});
	it("on an iPhone 7 sideways sit above the jump button at the right edge", () => {
		const b = runButtons(666, 316, true);
		expect(b.leave.y + b.leave.h <= jumpButton(666, 316).y).toBe(true);
		// The probe's Grab button at (496, 218) 35 x 35.
		expect(overlaps(b.leave, { x: 496, y: 218, w: 35, h: 35 })).toBe(false);
		expect(overlaps(b.reset, { x: 496, y: 218, w: 35, h: 35 })).toBe(false);
	});
	it("put Leave on the results card in the bottom band the card keeps free, clear of the jump button", () => {
		for (const [w, h] of [...touchViews, [1280, 684] as [number, number]]) {
			for (const touch of [true, false]) {
				const l = runButtons(w, h, touch).leaveResults;
				expect(l.y >= h - RESULTS_LAYOUT.leaveH).toBe(true);
				expect(inside(l, w, h)).toBe(true);
				if (touch) expect(overlaps(l, jumpButton(w, h))).toBe(false);
				// In the corner column unless that is the jump button's (a small touch screen).
				if (!touch || math.min(w, h) > 500) expect(l.x >= w - RESULTS_LAYOUT.leaveW).toBe(true);
			}
		}
	});
	it("on an iPhone 7 sideways keep the results Leave off the jump button (the probe saw them overlap)", () => {
		const l = runButtons(666, 316, true).leaveResults;
		expect(overlaps(l, { x: 571, y: 226, w: 70, h: 70 })).toBe(false);
		expect(l.h >= 44).toBe(true);
	});
	it("sit side by side at the bottom right for keyboard and gamepad", () => {
		const b = runButtons(1280, 684, false);
		expect(b.reset.y).toBe(b.leave.y);
		expect(b.reset.x + b.reset.w < b.leave.x).toBe(true);
		expect(b.leave.x + b.leave.w).toBe(1280 - RUN_BUTTON.edge);
	});
});
