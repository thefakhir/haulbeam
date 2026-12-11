// The Daily Derelict visibility pieces: the results card's headline (shared/daily/results.ts),
// the lit accents' maths and the per-room accents (shared/daily/lighting.ts), and where the
// results card goes (shared/daily/resultsLayout.ts).
import { RunResult } from "shared/daily/contract";
import {
	DERELICT_PAINT,
	ROOM_ACCENTS,
	ROOM_LIGHT,
	WALL_STRIP,
	accentForRoom,
	mixHex,
	roomLightAt,
	wallRunsByRoom,
	wallStrip,
} from "shared/daily/lighting";
import { RESULTS_LAYOUT, resultsLayout } from "shared/daily/resultsLayout";
import { glowSafeHex, paintSafeHex } from "shared/art/style";
import { resultDetailLines, resultHeadline, resultLines } from "shared/daily/results";
import { describe, expect } from "./harness";

const base: RunResult = {
	timeMs: 185000,
	parMs: 150000,
	practice: false,
	date: "20261210",
	boltMs: 200000,
	beatBolt: true,
	bestMs: 185000,
	newBest: true,
};

describe("results headline", (it) => {
	it("puts the time on its own, and BOLT-9's time with the gap under it", () => {
		const h = resultHeadline(base);
		expect(h.time).toBe("3:05.0");
		expect(h.versus).toBe("BOLT-9 3:20.0  (-0:15.0)");
		expect(h.ahead).toBe(true);
		const behind = resultHeadline({ ...base, timeMs: 210500, beatBolt: false });
		expect(behind.versus).toBe("BOLT-9 3:20.0  (+0:10.5)");
		expect(behind.ahead).toBe(false);
	});
	it("leaves the other lines to the card, without the line the headline shows", () => {
		const r: RunResult = { ...base, reward: { scrap: 300, signal: true, streak: 3, newStamps: [] } };
		const all = resultLines(r);
		const detail = resultDetailLines(r);
		expect(detail.size()).toBe(all.size() - 1);
		expect(detail[0]).toBe(all[1]);
		expect(detail.includes("Daily reward: +300 Scrap")).toBe(true);
	});
});

describe("Derelict lit accents", (it) => {
	it("runs a wall's strip along its long side, a little shorter than the wall", () => {
		const long = wallStrip(5, 1);
		expect(long.sizeX).toBe(5 * 4 - 0.4);
		expect(long.sizeZ).toBe(WALL_STRIP.width);
		const deep = wallStrip(1, 3);
		expect(deep.sizeX).toBe(WALL_STRIP.width);
		expect(deep.sizeZ).toBe(3 * 4 - 0.4);
		const pillar = wallStrip(1, 1);
		expect(pillar.sizeX <= 4 && pillar.sizeZ <= 4).toBe(true);
	});
	it("hangs the room light over the room's middle, above the wall tops", () => {
		const cell = (x: number, y: number) => ({ x: x * 4 + 2, y: 300, z: -(y * 4 + 2) });
		const at = roomLightAt(2, 10, 5, 4, cell, 12);
		expect(at.x).toBe((cell(2, 10).x + cell(6, 13).x) / 2);
		expect(at.z).toBe((cell(2, 10).z + cell(6, 13).z) / 2);
		expect(at.y).toBe(300 + 12 + ROOM_LIGHT.lift);
		expect(ROOM_LIGHT.range <= 60).toBe(true);
	});
	it("keeps the room light soft and high (1.6 at 6 studs left white hot spots)", () => {
		expect(ROOM_LIGHT.brightness <= 0.5).toBe(true);
		expect(ROOM_LIGHT.lift >= 10).toBe(true);
	});
	it("paints the checkpoint and the crate in colours that keep their hue under the lift", () => {
		// The checkpoint is Neon: saturated enough that the pale-glow cap leaves it as it is.
		expect(glowSafeHex(DERELICT_PAINT.checkpointHex)).toBe(DERELICT_PAINT.checkpointHex);
		// The crate's paint is under the paint ceiling.
		expect(paintSafeHex(DERELICT_PAINT.crateHex)).toBe(DERELICT_PAINT.crateHex);
	});
});

/** sRGB hex -> CIE L*a*b* (D65), for the ΔE76 and lightness checks. */
function lab(hex: string): [number, number, number] {
	const ch = (i: number) => {
		const c = (tonumber(hex.sub(i, i + 1), 16) ?? 0) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	const [r, g, b] = [ch(2), ch(4), ch(6)];
	const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
	const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
	const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
	const f = (t: number) => (t > 0.008856 ? t ** (1 / 3) : 7.787 * t + 16 / 116);
	return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function deltaE(a: string, b: string): number {
	const [l1, a1, b1] = lab(a);
	const [l2, a2, b2] = lab(b);
	return math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

describe("Derelict room accents", (it) => {
	it("gives neighbouring rooms clearly different accents, the first one warm", () => {
		expect(accentForRoom(0).name).toBe("amber");
		for (let k = 0; k < 12; k++) {
			expect(deltaE(accentForRoom(k).glowHex, accentForRoom(k + 1).glowHex) >= 20).toBe(true);
			expect(deltaE(accentForRoom(k).paintHex, accentForRoom(k + 1).paintHex) >= 20).toBe(true);
		}
		expect(accentForRoom(ROOM_ACCENTS.size())).toBe(accentForRoom(0));
	});
	it("keeps every accent's hue: saturated glow, paint under the ceiling", () => {
		for (const a of ROOM_ACCENTS) {
			expect(glowSafeHex(a.glowHex)).toBe(a.glowHex);
			expect(paintSafeHex(a.paintHex)).toBe(a.paintHex);
		}
		// The cyan room is the old strip colour.
		expect(ROOM_ACCENTS.some((a) => a.glowHex === WALL_STRIP.colorHex)).toBe(true);
	});
	it("parts the floor from the walls by value", () => {
		expect(lab(DERELICT_PAINT.floorHex)[0] - lab(DERELICT_PAINT.wallHex)[0] >= 25).toBe(true);
		expect(paintSafeHex(DERELICT_PAINT.floorHex)).toBe(DERELICT_PAINT.floorHex);
		expect(paintSafeHex(DERELICT_PAINT.wallHex)).toBe(DERELICT_PAINT.wallHex);
	});
	it("cuts a wall block at room boundaries and keeps every cell", () => {
		const rooms = [
			{ y0: 0, h: 5 },
			{ y0: 5, h: 4 },
			{ y0: 9, h: 6 },
		];
		const runs = wallRunsByRoom([{ x: 0, y: 3, w: 2, h: 8 }], rooms);
		expect(runs.size()).toBe(3);
		expect(runs[0].y).toBe(3);
		expect(runs[0].h).toBe(2);
		expect(runs[0].room).toBe(0);
		expect(runs[1].y).toBe(5);
		expect(runs[1].h).toBe(4);
		expect(runs[1].room).toBe(1);
		expect(runs[2].y).toBe(9);
		expect(runs[2].h).toBe(2);
		expect(runs[2].room).toBe(2);
		const inside = wallRunsByRoom([{ x: 4, y: 6, w: 3, h: 2 }], rooms);
		expect(inside.size()).toBe(1);
		expect(inside[0].room).toBe(1);
		expect(inside[0].w).toBe(3);
	});
	it("mixes two colours part way", () => {
		expect(mixHex("#000000", "#FFFFFF", 0)).toBe("#000000");
		expect(mixHex("#000000", "#FFFFFF", 1)).toBe("#FFFFFF");
		expect(mixHex("#000000", "#C8C8C8", 0.5)).toBe("#646464");
	});
});

describe("results card layout", (it) => {
	const L = RESULTS_LAYOUT;
	// Results with five lines and the share row, and a board of three heads and a 156 px list.
	const resultsH = 352;
	const boardHeadsH = 3 * 24 + 4;
	const boardListH = 156 + 4;
	const fitsIn = (lay: ReturnType<typeof resultsLayout>, viewH: number) =>
		!lay.scroll && lay.top >= L.edge - 1e-9 && lay.top + lay.cardH * lay.scale <= viewH - L.edge + 0.5;
	it("puts the whole card on a desktop screen at full size, board under the results", () => {
		const lay = resultsLayout({ viewW: 1280, viewH: 684, resultsH, boardHeadsH, boardListH });
		expect(lay.columns).toBe(1);
		expect(lay.scale).toBe(1);
		expect(lay.listH).toBe(boardListH);
		expect(fitsIn(lay, 684)).toBe(true);
	});
	it("puts the whole card on a phone held sideways, board beside the results, clear of Leave", () => {
		for (const [w, h] of [
			[667, 375 - 36],
			[844, 390 - 36],
			[915, 412 - 36],
		]) {
			const lay = resultsLayout({ viewW: w, viewH: h, resultsH, boardHeadsH, boardListH });
			expect(lay.columns).toBe(2);
			expect(lay.scale >= L.minScale).toBe(true);
			expect(fitsIn(lay, h)).toBe(true);
			// Above the Leave button when it reaches over its column.
			const right = w / 2 + (lay.cardW * lay.scale) / 2;
			if (right > w - L.leaveW) expect(lay.top + lay.cardH * lay.scale <= h - L.leaveH + 0.5).toBe(true);
		}
	});
	it("says when the card reaches under the menu rail, and never says so when it is clear", () => {
		// The rail's buttons and open tab run from x 5 to x 178, in the same HUD coordinates.
		expect(L.railRight).toBe(178);
		// An iPhone 17 Pro held sideways: a 750x381 viewport, 323 px under the top bar inset.
		const phone = resultsLayout({ viewW: 750, viewH: 381 - 58, resultsH, boardHeadsH, boardListH });
		expect(phone.columns).toBe(2);
		expect(fitsIn(phone, 381 - 58)).toBe(true);
		expect(phone.left < L.railRight).toBe(true);
		expect(phone.overRail).toBe(true);
		// The card is centred across the view, so its left edge is what the rail would cover.
		expect(phone.left).toBe(750 / 2 - (phone.cardW * phone.scale) / 2);
		for (const [w, h] of [
			[667, 375 - 36],
			[750, 381 - 58],
			[844, 390 - 36],
			[915, 412 - 36],
			[1280, 684],
			[1920, 1020],
		]) {
			const lay = resultsLayout({ viewW: w, viewH: h, resultsH, boardHeadsH, boardListH });
			// Either the card stays right of the rail, or the layout asks for the rail to go.
			expect(lay.overRail).toBe(lay.left < L.railRight);
			if (!lay.overRail) expect(lay.left >= L.railRight).toBe(true);
		}
		// A desktop screen keeps the rail: the card is clear of it.
		expect(resultsLayout({ viewW: 1280, viewH: 684, resultsH, boardHeadsH, boardListH }).overRail).toBe(false);
	});
	it("puts the whole card on a phone held upright, in one column", () => {
		const lay = resultsLayout({ viewW: 375, viewH: 667 - 48, resultsH, boardHeadsH, boardListH });
		expect(lay.columns).toBe(1);
		expect(fitsIn(lay, 667 - 48)).toBe(true);
		expect(lay.cardW * lay.scale <= 375).toBe(true);
	});
	it("fits the results alone (no board yet) on a phone held sideways", () => {
		const lay = resultsLayout({ viewW: 667, viewH: 339, resultsH, boardHeadsH: 0, boardListH: 0 });
		expect(lay.columns).toBe(1);
		expect(fitsIn(lay, 339)).toBe(true);
	});
	it("shrinks the board list before the text, never under three rows", () => {
		const lay = resultsLayout({ viewW: 1280, viewH: 560, resultsH, boardHeadsH, boardListH });
		expect(lay.scale).toBe(1);
		expect(lay.listH < boardListH && lay.listH >= L.minRows * L.rowH).toBe(true);
	});
	it("scrolls only when nothing fits", () => {
		const lay = resultsLayout({ viewW: 300, viewH: 200, resultsH, boardHeadsH, boardListH });
		expect(lay.scroll).toBe(true);
		expect(lay.shownH <= 200).toBe(true);
	});
});
