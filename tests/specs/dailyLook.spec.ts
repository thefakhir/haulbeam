// The Daily Derelict visibility pieces: the results card's headline (shared/daily/results.ts)
// and the lit accents' maths (shared/daily/lighting.ts).
import { RunResult } from "shared/daily/contract";
import { DERELICT_PAINT, ROOM_LIGHT, WALL_STRIP, roomLightAt, wallStrip } from "shared/daily/lighting";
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
		expect(ROOM_LIGHT.brightness <= 0.8).toBe(true);
		expect(ROOM_LIGHT.lift >= 10).toBe(true);
	});
	it("paints the checkpoint and the crate in colours that keep their hue under the lift", () => {
		// The checkpoint is Neon: saturated enough that the pale-glow cap leaves it as it is.
		expect(glowSafeHex(DERELICT_PAINT.checkpointHex)).toBe(DERELICT_PAINT.checkpointHex);
		// The crate's paint is under the paint ceiling.
		expect(paintSafeHex(DERELICT_PAINT.crateHex)).toBe(DERELICT_PAINT.crateHex);
	});
});
