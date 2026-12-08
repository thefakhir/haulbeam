// The space backdrop's pure logic (shared/look/backdrop.ts): Lite gives the sky alone, the
// streak cap and gaps, the streak paths stay high in the sky, the disk turns, and the far debris
// stays outside every zone box and within its budget.
import { ZONE_IDS, ZONES } from "shared/content/generatedZones";
import {
	BACKDROP_COLOURS,
	DEBRIS_MAX,
	DEBRIS_MIN_SIDE,
	backdropLook,
	blendDir,
	canStartStreak,
	debrisSpots,
	diskAngle,
	lcg,
	nextStreakGap,
	skyDirection,
	streakAlpha,
	streakPath,
	studsForAngle,
} from "shared/look/backdrop";
import { zoneAt } from "shared/zones/layout";
import { describe, expect } from "./harness";

const close = (a: number, b: number, eps = 1e-6) => math.abs(a - b) <= eps;

describe("backdropLook", (it) => {
	it("shows nothing beyond the sky faces in Lite mode", () => {
		for (const id of ZONE_IDS) {
			const look = backdropLook(ZONES[id].look, true);
			expect(look.blackHole === undefined).toBe(true);
			expect(look.streaks === undefined).toBe(true);
			expect(canStartStreak(0, look.streaks)).toBe(false);
		}
	});
	it("puts the black hole in the same place in every zone, tinted to the zone", () => {
		const dock = backdropLook("dockRing", false).blackHole!;
		const ice = backdropLook("iceBelt", false).blackHole!;
		const rust = backdropLook("rustMoon", false).blackHole!;
		expect(dock.azDeg === ice.azDeg && ice.azDeg === rust.azDeg).toBe(true);
		expect(dock.elDeg === rust.elDeg).toBe(true);
		expect(dock.tintHex).toBe("#FFFFFF");
		expect(ice.tintHex !== rust.tintHex && ice.tintHex !== dock.tintHex).toBe(true);
	});
	it("keeps the black hole high and small, never behind the deck", () => {
		const bh = backdropLook("dockRing", false).blackHole!;
		expect(bh.elDeg >= 15).toBe(true);
		expect(bh.sizeDeg <= 15).toBe(true);
	});
	it("never uses the beam cyan or the Meteor Shower gold for streaks", () => {
		for (const id of ZONE_IDS) {
			const s = backdropLook(ZONES[id].look, false).streaks!;
			expect(s.colourHex !== "#3FF0FF" && s.colourHex !== "#D99A2B").toBe(true);
		}
		expect(backdropLook("dockRing", false).streaks!.colourHex !== BACKDROP_COLOURS.star).toBe(true);
	});
});

describe("streaks", (it) => {
	const look = backdropLook("dockRing", false).streaks!;
	it("never starts one above the cap", () => {
		expect(canStartStreak(look.maxActive - 1, look)).toBe(true);
		expect(canStartStreak(look.maxActive, look)).toBe(false);
		expect(canStartStreak(look.maxActive + 1, look)).toBe(false);
		expect(look.maxActive <= 3).toBe(true);
	});
	it("keeps the gap between the min and max, for any draw", () => {
		for (const u of [0, 0.001, 0.3, 0.5, 0.9, 0.999999, 1, -1, 2]) {
			const g = nextStreakGap(u, look);
			expect(g >= look.minGapSec && g <= look.maxGapSec).toBe(true);
		}
		expect(nextStreakGap(0.5, look) < nextStreakGap(0.9, look)).toBe(true);
	});
	it("runs each path high in the sky and short", () => {
		const r = lcg(42);
		for (let i = 0; i < 200; i++) {
			const p = streakPath(r(), r(), r(), r());
			expect(p.from.y >= math.sin(math.rad(24))).toBe(true);
			expect(p.to.y >= math.sin(math.rad(11))).toBe(true);
			expect(p.durationSec >= 0.8 && p.durationSec <= 1.5).toBe(true);
			for (const t of [0, 0.5, 1]) {
				const d = blendDir(p.from, p.to, t);
				expect(close(d.x * d.x + d.y * d.y + d.z * d.z, 1, 1e-5)).toBe(true);
			}
		}
	});
	it("fades in and out", () => {
		expect(streakAlpha(0)).toBe(0);
		expect(streakAlpha(1)).toBe(0);
		expect(streakAlpha(0.5) > 0.99).toBe(true);
		expect(streakAlpha(0.1) < streakAlpha(0.4)).toBe(true);
	});
});

describe("geometry", (it) => {
	it("uses the sky painter's axes: azimuth 0 is +Z, 90 is +X", () => {
		const z = skyDirection(0, 0);
		const x = skyDirection(90, 0);
		const up = skyDirection(0, 90);
		expect(close(z.z, 1) && close(x.x, 1) && close(up.y, 1)).toBe(true);
	});
	it("sizes by angle", () => {
		expect(close(studsForAngle(90, 100), 200, 1e-4)).toBe(true);
		expect(close(studsForAngle(9, 900), 2 * 900 * math.tan(math.rad(4.5)), 1e-6)).toBe(true);
	});
	it("turns the disk and wraps the angle", () => {
		expect(diskAngle(0, 4)).toBe(0);
		expect(close(diskAngle(10, 4), 40)).toBe(true);
		expect(close(diskAngle(100, 4), 40)).toBe(true);
		const neg = diskAngle(10, -4);
		expect(neg >= 0 && neg < 360).toBe(true);
	});
});

describe("debrisSpots", (it) => {
	const bands = [
		{ zone: "dockRing" as const, keys: ["a", "b"], zMin: -200, zMax: 200 },
		{ zone: "iceBelt" as const, keys: ["c"], zMin: 240, zMax: 640 },
		{ zone: "rustMoon" as const, keys: ["d", "e"], zMin: 680, zMax: 1080 },
	];
	it("is the same on every client (same seed, same spots)", () => {
		const a = debrisSpots(bands, 6, 7177);
		const b = debrisSpots(bands, 6, 7177);
		expect(a.size()).toBe(18);
		for (let i = 0; i < a.size(); i++) expect(a[i].x === b[i].x && a[i].y === b[i].y && a[i].key === b[i].key).toBe(true);
	});
	it("keeps every piece outside every zone box", () => {
		for (const s of debrisSpots(bands, 6, 7177)) {
			expect(math.abs(s.x) >= DEBRIS_MIN_SIDE).toBe(true);
			expect(zoneAt({ x: s.x, y: s.y, z: s.z }) === undefined).toBe(true);
		}
	});
	it("never places more than the budget", () => {
		expect(debrisSpots(bands, 50, 1).size()).toBe(DEBRIS_MAX);
	});
	it("uses each band's own keys", () => {
		for (const s of debrisSpots(bands, 6, 3)) {
			if (s.zone === "iceBelt") expect(s.key).toBe("c");
			if (s.zone === "dockRing") expect(s.key === "a" || s.key === "b").toBe(true);
		}
	});
});
