// The Daily Derelict results card on a touch screen (client ui/DailyHud with
// shared/daily/resultsLayout.ts): the share row is taller on touch so its buttons stay at least
// 44 px on screen at the smallest card scale, and the taller card still fits on a phone without
// scrolling (the results view only scrolls when the card does not fit, and a scrolling frame can
// take a tap meant for a button on it).
import { RESULTS_LAYOUT, resultsLayout } from "shared/daily/resultsLayout";
import { describe, expect } from "./harness";

// The sizes ui/DailyHud uses (title, time and BOLT-9's time above the lines, then the lines,
// then the share row). Kept in step with DailyHud.ts by tests/node/dailyHudShare.test.ts.
const CARD_LINES_TOP = 154;
const CARD_LINE_STEP = 28;
const TOUCH_BUTTON_H = math.ceil(44 / RESULTS_LAYOUT.minScale);
const TOUCH_ROW_H = TOUCH_BUTTON_H + 1;
const DESKTOP_ROW_H = 48;
const boardHeadsH = 2 * 24 + 4;
const boardListH = 156 + 4;

function resultsH(lines: number, rowH: number): number {
	return CARD_LINES_TOP + lines * CARD_LINE_STEP + 10 + rowH;
}

/** The card's layout on touch, as DailyHud builds it: the roomy row, or the row 9 px higher if that scrolls. */
function touchLayout(w: number, h: number, lines: number, board: boolean) {
	const heads = board ? boardHeadsH : 0;
	const list = board ? boardListH : 0;
	const roomy = resultsLayout({ viewW: w, viewH: h, resultsH: resultsH(lines, TOUCH_ROW_H), boardHeadsH: heads, boardListH: list });
	if (!roomy.scroll) return roomy;
	return resultsLayout({ viewW: w, viewH: h, resultsH: resultsH(lines, TOUCH_ROW_H) - 9, boardHeadsH: heads, boardListH: list });
}

/** Phones held sideways and upright: the HUD size under the top bar inset. */
const PHONES: ReadonlyArray<[number, number]> = [
	[667, 375 - 36], // iPhone 7 / SE held sideways
	[750, 381 - 58],
	[844, 390 - 36],
	[915, 412 - 36],
	[375, 667 - 48], // iPhone 7 held upright
];

describe("results card share row on touch", (it) => {
	const L = RESULTS_LAYOUT;
	it("makes the share buttons at least 44 px on screen at the smallest card scale", () => {
		expect(TOUCH_BUTTON_H).toBe(63);
		expect(TOUCH_BUTTON_H * L.minScale >= 44).toBe(true);
		expect(TOUCH_ROW_H > TOUCH_BUTTON_H).toBe(true);
	});
	// The most detail lines a result has: best time, reward, Signal, streak and one streak stamp
	// (stamps come at 3, 7, 14 and 30 days and the streak grows by one a day, so one at most).
	// Most days have four (no stamp); a Practice Day or an unpaid run has two and no board.
	it("still fits the taller card on a phone without scrolling, with the board and without it", () => {
		for (const [w, h] of PHONES) {
			for (const lines of [2, 4, 5]) {
				for (const board of [true, false]) {
					const lay = touchLayout(w, h, lines, board);
					expect(lay.scroll).toBe(false);
					expect(lay.scale >= L.minScale).toBe(true);
					expect(TOUCH_BUTTON_H * lay.scale >= 44).toBe(true);
					expect(lay.top + lay.cardH * lay.scale <= h - L.edge + 0.5).toBe(true);
					// Above the Leave button when the card reaches over its column.
					const right = w / 2 + (lay.cardW * lay.scale) / 2;
					if (right > w - L.leaveW) expect(lay.top + lay.cardH * lay.scale <= h - L.leaveH + 0.5).toBe(true);
				}
			}
		}
	});
	it("cuts the gap above the row only where the roomy card would scroll", () => {
		// A streak-stamp day with the board on a 750x323 phone: the card sits above the Leave band,
		// and even at scale 0.7 the roomy card is 6 px too tall, so the gap goes to 1 px.
		const h = 381 - 58;
		const roomy = resultsLayout({ viewW: 750, viewH: h, resultsH: resultsH(5, TOUCH_ROW_H), boardHeadsH, boardListH });
		expect(roomy.scroll).toBe(true);
		const lay = touchLayout(750, h, 5, true);
		expect(lay.columns).toBe(2);
		expect(lay.scale).toBe(L.minScale);
		expect(lay.scroll).toBe(false);
		// The other phones and days keep the full gap.
		expect(resultsLayout({ viewW: 667, viewH: 375 - 36, resultsH: resultsH(4, TOUCH_ROW_H), boardHeadsH, boardListH }).scroll).toBe(false);
	});
	it("keeps the desktop card as it was: full size, no scrolling", () => {
		const lay = resultsLayout({ viewW: 1280, viewH: 684, resultsH: resultsH(5, DESKTOP_ROW_H), boardHeadsH, boardListH });
		expect(lay.scale).toBe(1);
		expect(lay.scroll).toBe(false);
	});
});
