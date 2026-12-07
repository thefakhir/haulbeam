// Auto-target cone: range, angle, height, scoring and tie-breaks.
import { coneScore, horizontalAngleDeg, pickTarget, TargetCandidate, TOW_TARGET_RANGE } from "shared/tow/target";
import { vec } from "shared/tow/vec";
import { describe, expect } from "./harness";

const ORIGIN = vec(0, 0, 0);
const FORWARD = vec(0, 0, -1); // Roblox look vectors face -Z
const CONE = { range: 25, halfAngleDeg: 35 };

describe("horizontalAngleDeg", (it) => {
	it("is 0 straight ahead and 90 to the side", () => {
		expect(math.abs(horizontalAngleDeg(ORIGIN, FORWARD, vec(0, 0, -10)) ?? -1) < 1e-9).toBe(true);
		expect(math.abs((horizontalAngleDeg(ORIGIN, FORWARD, vec(10, 0, 0)) ?? -1) - 90) < 1e-9).toBe(true);
	});
	it("ignores height", () => {
		expect(math.abs(horizontalAngleDeg(ORIGIN, FORWARD, vec(0, 50, -10)) ?? -1) < 1e-9).toBe(true);
	});
	it("is undefined for a point straight above", () => {
		expect(horizontalAngleDeg(ORIGIN, FORWARD, vec(0, 5, 0))).toBe(undefined);
	});
});

describe("coneScore", (it) => {
	it("accepts a wreck ahead inside the range", () => {
		expect(coneScore(ORIGIN, FORWARD, vec(0, 3, -20), CONE) !== undefined).toBe(true);
	});
	it("rejects a wreck beyond the range", () => {
		expect(coneScore(ORIGIN, FORWARD, vec(0, 0, -25.01), CONE)).toBe(undefined);
	});
	it("uses straight-line distance, so height counts toward range", () => {
		expect(coneScore(ORIGIN, FORWARD, vec(0, 20, -20), CONE)).toBe(undefined);
	});
	it("accepts the cone edge and rejects just outside it", () => {
		const inside = math.rad(34.9);
		const outside = math.rad(35.1);
		expect(coneScore(ORIGIN, FORWARD, vec(math.sin(inside) * 10, 0, -math.cos(inside) * 10), CONE) !== undefined).toBe(true);
		expect(coneScore(ORIGIN, FORWARD, vec(math.sin(outside) * 10, 0, -math.cos(outside) * 10), CONE)).toBe(undefined);
	});
	it("rejects a wreck behind the player", () => {
		expect(coneScore(ORIGIN, FORWARD, vec(0, 0, 5), CONE)).toBe(undefined);
	});
	it("drops the angle test when looking straight up", () => {
		expect(coneScore(ORIGIN, vec(0, 1, 0), vec(0, 0, 5), CONE) !== undefined).toBe(true);
	});
	it("uses the 25-stud default range", () => {
		expect(TOW_TARGET_RANGE).toBe(25);
		expect(coneScore(ORIGIN, FORWARD, vec(0, 0, -24.9)) !== undefined).toBe(true);
		expect(coneScore(ORIGIN, FORWARD, vec(0, 0, -25.1))).toBe(undefined);
	});
});

describe("pickTarget", (it) => {
	it("returns undefined with no candidates", () => {
		expect(pickTarget(ORIGIN, FORWARD, [], CONE)).toBe(undefined);
	});
	it("prefers the wreck nearer the centre of the cone", () => {
		const list: TargetCandidate[] = [
			{ id: "side", position: vec(8, 0, -10) },
			{ id: "centre", position: vec(0, 0, -12) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, CONE)).toBe("centre");
	});
	it("prefers the nearer wreck on the same line", () => {
		const list: TargetCandidate[] = [
			{ id: "far", position: vec(0, 0, -20) },
			{ id: "near", position: vec(0, 0, -6) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, CONE)).toBe("near");
	});
	it("skips wrecks outside the cone", () => {
		const list: TargetCandidate[] = [
			{ id: "behind", position: vec(0, 0, 3) },
			{ id: "toofar", position: vec(0, 0, -40) },
			{ id: "ok", position: vec(2, 0, -15) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, CONE)).toBe("ok");
	});
	it("breaks exact ties by the lower id, in any order", () => {
		const a: TargetCandidate = { id: "b", position: vec(3, 0, -10) };
		const b: TargetCandidate = { id: "a", position: vec(-3, 0, -10) };
		expect(pickTarget(ORIGIN, FORWARD, [a, b], CONE)).toBe("a");
		expect(pickTarget(ORIGIN, FORWARD, [b, a], CONE)).toBe("a");
	});
	it("works from any origin and facing", () => {
		const origin = vec(100, 5, 100);
		const facing = vec(1, 0, 0);
		const list: TargetCandidate[] = [
			{ id: "east", position: vec(115, 7, 101) },
			{ id: "west", position: vec(85, 5, 100) },
		];
		expect(pickTarget(origin, facing, list, CONE)).toBe("east");
	});
});
