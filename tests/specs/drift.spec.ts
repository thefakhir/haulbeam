// Drift path: determinism, start and arrival, the before-spawn case, bounded sway far in the
// future, and that the seed changes the path.
import { DRIFT_DEFAULT_AMPLITUDE, driftProgress, DriftSpec, driftWobble, sampleDrift } from "shared/tow/drift";
import { distance, Vec3 } from "shared/tow/vec";
import { describe, expect } from "./harness";

const EPS = 1e-9;
// Computed separately in Python with the same xorshift32 steps (amp.x, period.y, phase.z).
const GOLDEN_12345 = "1.390621 6.148624 5.910106";

function near(a: Vec3, b: Vec3, tolerance = EPS): boolean {
	return distance(a, b) <= tolerance;
}

const SPEC: DriftSpec = {
	seed: 12345,
	spawnTime: 1000,
	from: { x: -80, y: 12, z: 40 },
	to: { x: 0, y: 8, z: 0 },
	travelSeconds: 20,
};

describe("sampleDrift", (it) => {
	it("gives the same position for the same spec and time", () => {
		const a = sampleDrift(SPEC, 1007.25);
		const b = sampleDrift({ ...SPEC, from: { ...SPEC.from }, to: { ...SPEC.to } }, 1007.25);
		expect(a.x === b.x && a.y === b.y && a.z === b.z).toBe(true);
	});
	it("starts exactly at `from` at the spawn time", () => {
		expect(near(sampleDrift(SPEC, SPEC.spawnTime), SPEC.from)).toBe(true);
	});
	it("stays at `from` before the spawn time", () => {
		expect(near(sampleDrift(SPEC, SPEC.spawnTime - 500), SPEC.from)).toBe(true);
	});
	it("ends within the sway bound of `to` on arrival", () => {
		const p = sampleDrift(SPEC, SPEC.spawnTime + SPEC.travelSeconds);
		expect(distance(p, SPEC.to) <= 2 * DRIFT_DEFAULT_AMPLITUDE * math.sqrt(3) + EPS).toBe(true);
	});
	it("stays within the sway bound of `to` a day later", () => {
		let ok = true;
		for (let i = 0; i < 200; i++) {
			const p = sampleDrift(SPEC, SPEC.spawnTime + 86400 + i * 0.37);
			const bound = 2 * DRIFT_DEFAULT_AMPLITUDE + EPS;
			if (math.abs(p.x - SPEC.to.x) > bound || math.abs(p.y - SPEC.to.y) > bound || math.abs(p.z - SPEC.to.z) > bound) {
				ok = false;
			}
		}
		expect(ok).toBe(true);
	});
	it("keeps sway within the spec's amplitude", () => {
		const spec: DriftSpec = { ...SPEC, amplitude: 3, period: 12 };
		const w = driftWobble(spec);
		const ok = w.amp.x <= 3 && w.amp.z <= 3 && w.amp.y <= 1.5 && w.amp.x > 0 && w.amp.y > 0;
		expect(ok).toBe(true);
	});
	it("sways around the spawn point when `from` equals `to`", () => {
		const spec: DriftSpec = { ...SPEC, from: SPEC.to, travelSeconds: 0, amplitude: 3, period: 12 };
		expect(near(sampleDrift(spec, spec.spawnTime), spec.to)).toBe(true);
		const p = sampleDrift(spec, spec.spawnTime + 4);
		expect(distance(p, spec.to) > 0.01 && distance(p, spec.to) <= 2 * 3 * math.sqrt(3)).toBe(true);
	});
	it("moves along the path without jumps (frame to frame)", () => {
		let worst = 0;
		let prev = sampleDrift(SPEC, SPEC.spawnTime);
		for (let i = 1; i <= 2400; i++) {
			const p = sampleDrift(SPEC, SPEC.spawnTime + i / 60);
			worst = math.max(worst, distance(p, prev));
			prev = p;
		}
		// The glide covers about 90 studs in 20 s; no 1/60 s step should exceed 0.5 studs.
		expect(worst < 0.5).toBe(true);
	});
	it("gives different sway for different seeds", () => {
		const a = sampleDrift({ ...SPEC, seed: 1 }, SPEC.spawnTime + 30);
		const b = sampleDrift({ ...SPEC, seed: 2 }, SPEC.spawnTime + 30);
		expect(near(a, b, 1e-6)).toBe(false);
	});
	it("accepts seeds that are negative or above 2^32", () => {
		const a = sampleDrift({ ...SPEC, seed: -7 }, SPEC.spawnTime + 30);
		const b = sampleDrift({ ...SPEC, seed: 4294967296 - 7 }, SPEC.spawnTime + 30);
		expect(near(a, b)).toBe(true);
	});
	it("matches a fixed wobble for seed 12345", () => {
		// Golden values: if the seed mixing changes, server and old clients would disagree.
		const w = driftWobble(SPEC);
		expect(string.format("%.6f %.6f %.6f", w.amp.x, w.period.y, w.phase.z)).toBe(GOLDEN_12345);
	});
});

describe("driftProgress", (it) => {
	it("is 0 at spawn, 1 on arrival and after", () => {
		expect(driftProgress(SPEC, SPEC.spawnTime)).toBe(0);
		expect(driftProgress(SPEC, SPEC.spawnTime + SPEC.travelSeconds)).toBe(1);
		expect(driftProgress(SPEC, SPEC.spawnTime + 9999)).toBe(1);
	});
	it("is 1 when travelSeconds is 0", () => {
		expect(driftProgress({ ...SPEC, travelSeconds: 0 }, SPEC.spawnTime)).toBe(1);
	});
	it("never goes backwards", () => {
		let ok = true;
		let prev = -1;
		for (let i = 0; i <= 100; i++) {
			const e = driftProgress(SPEC, SPEC.spawnTime + (i / 100) * SPEC.travelSeconds);
			if (e < prev) ok = false;
			prev = e;
		}
		expect(ok).toBe(true);
	});
});
