// Beam auto-target: the nearest wreck in range of the character, with a small facing tie-break.
import {
	DEFAULT_TARGETING,
	horizontalAngleDeg,
	pickTarget,
	TargetCandidate,
	targetScore,
	TOW_TARGET_RANGE,
} from "shared/tow/target";
import { vec } from "shared/tow/vec";
import { describe, expect } from "./harness";

const ORIGIN = vec(0, 0, 0);
const FORWARD = vec(0, 0, -1); // Roblox look vectors face -Z
const OPTS = { range: 25, facingBiasStuds: 3 };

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

describe("targetScore", (it) => {
	it("accepts a wreck behind the player inside the range", () => {
		expect(targetScore(ORIGIN, FORWARD, vec(0, 0, 20), OPTS) !== undefined).toBe(true);
	});
	it("rejects a wreck beyond the range", () => {
		expect(targetScore(ORIGIN, FORWARD, vec(0, 0, -25.01), OPTS)).toBe(undefined);
	});
	it("uses straight-line distance, so height counts toward range", () => {
		expect(targetScore(ORIGIN, FORWARD, vec(0, 20, -20), OPTS)).toBe(undefined);
	});
	it("adds no bias ahead and the full bias straight behind", () => {
		expect(math.abs((targetScore(ORIGIN, FORWARD, vec(0, 0, -10), OPTS) ?? -1) - 10) < 1e-9).toBe(true);
		expect(math.abs((targetScore(ORIGIN, FORWARD, vec(0, 0, 10), OPTS) ?? -1) - 13) < 1e-9).toBe(true);
	});
	it("adds no bias when looking straight up", () => {
		expect(math.abs((targetScore(ORIGIN, vec(0, 1, 0), vec(0, 0, 5), OPTS) ?? -1) - 5) < 1e-9).toBe(true);
	});
	it("uses the 25-stud default range", () => {
		expect(TOW_TARGET_RANGE).toBe(25);
		expect(DEFAULT_TARGETING.range).toBe(25);
		expect(targetScore(ORIGIN, FORWARD, vec(0, 0, 24.9)) !== undefined).toBe(true);
		expect(targetScore(ORIGIN, FORWARD, vec(0, 0, -25.1))).toBe(undefined);
	});
});

describe("pickTarget", (it) => {
	it("returns undefined with no candidates", () => {
		expect(pickTarget(ORIGIN, FORWARD, [], OPTS)).toBe(undefined);
	});
	it("picks the nearest wreck even when it is behind or beside the player", () => {
		const list: TargetCandidate[] = [
			{ id: "ahead", position: vec(0, 0, -15) },
			{ id: "behind", position: vec(0, 0, 6) },
			{ id: "side", position: vec(9, 0, 0) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, OPTS)).toBe("behind");
	});
	it("breaks a near-tie toward the facing direction", () => {
		const list: TargetCandidate[] = [
			{ id: "behind", position: vec(0, 0, 10) },
			{ id: "ahead", position: vec(0, 0, -11) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, OPTS)).toBe("ahead");
	});
	it("a clearly nearer wreck beats facing", () => {
		const list: TargetCandidate[] = [
			{ id: "behind", position: vec(0, 0, 10) },
			{ id: "ahead", position: vec(0, 0, -14) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, OPTS)).toBe("behind");
	});
	it("skips wrecks out of range", () => {
		const list: TargetCandidate[] = [
			{ id: "toofar", position: vec(0, 0, -40) },
			{ id: "ok", position: vec(2, 0, 15) },
		];
		expect(pickTarget(ORIGIN, FORWARD, list, OPTS)).toBe("ok");
	});
	it("breaks exact ties by the lower id, in any order", () => {
		const a: TargetCandidate = { id: "b", position: vec(3, 0, -10) };
		const b: TargetCandidate = { id: "a", position: vec(-3, 0, -10) };
		expect(pickTarget(ORIGIN, FORWARD, [a, b], OPTS)).toBe("a");
		expect(pickTarget(ORIGIN, FORWARD, [b, a], OPTS)).toBe("a");
	});
	it("works from any origin and facing", () => {
		const origin = vec(100, 5, 100);
		const facing = vec(1, 0, 0);
		const list: TargetCandidate[] = [
			{ id: "east", position: vec(115, 7, 101) },
			{ id: "west", position: vec(88, 5, 100) },
		];
		expect(pickTarget(origin, facing, list, OPTS)).toBe("west");
	});
});
