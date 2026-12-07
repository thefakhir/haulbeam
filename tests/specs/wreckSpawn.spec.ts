// Server wreck spawning and drift determinism (plan 2.3): one server seed always gives the same
// wrecks, ids and drift specs, so the path the server validates against is the path every
// client draws (both use shared/tow/drift).
import { DOCK_RING_SPAWN } from "shared/towserver/rules";
import { seedStream } from "shared/towserver/seedStream";
import { WreckTable, specFromSeed } from "shared/towserver/wreckTable";
import { sampleDrift } from "shared/tow/drift";
import { distance } from "shared/tow/vec";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const R = DOCK_RING_SPAWN;
const LOOK = { amplitude: 3, period: 12 };

describe("seed stream", (it) => {
	it("gives the pinned xorshift32 sequence for seed 1", () => {
		// Computed separately with 32-bit unsigned arithmetic from state 1 xor 0x9e3779b9.
		const s = seedStream(1);
		expect(s.nextU32()).toBe(0x51086638);
		expect(s.nextU32()).toBe(0xe426533f);
		expect(s.nextU32()).toBe(0xe67527ff);
	});
	it("stays in [0, 1) for nextUnit", () => {
		const s = seedStream(42);
		let ok = true;
		for (let i = 0; i < 1000; i++) {
			const u = s.nextUnit();
			if (!(u >= 0 && u < 1)) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("never sticks at zero", () => {
		expect(seedStream(0x9e3779b9).nextU32() !== 0).toBe(true);
	});
});

describe("drift spec from a seed", (it) => {
	it("is identical for the same seed and spawn time, and so is every sampled position", () => {
		const a = specFromSeed(123456, 1000, R, LOOK);
		const b = specFromSeed(123456, 1000, R, LOOK);
		let same = a.from.x === b.from.x && a.to.z === b.to.z && a.travelSeconds === b.travelSeconds;
		for (let t = 990; t <= 1100; t += 0.37) {
			const pa = sampleDrift(a, t);
			const pb = sampleDrift(b, t);
			if (pa.x !== pb.x || pa.y !== pb.y || pa.z !== pb.z) same = false;
		}
		expect(same).toBe(true);
	});
	it("differs between seeds", () => {
		const a = specFromSeed(1, 0, R, LOOK);
		const b = specFromSeed(2, 0, R, LOOK);
		expect(distance(a.from, b.from) > 0.01).toBe(true);
	});
	it("enters and rests inside the configured areas, with travel time in range", () => {
		let ok = true;
		for (let seed = 1; seed <= 200; seed++) {
			const s = specFromSeed(seed * 7919, 0, R, LOOK);
			if (math.abs(s.from.x - R.entryCentre.x) > R.entrySpread) ok = false;
			if (math.abs(s.from.z - R.entryCentre.z) > R.entrySpread) ok = false;
			if (math.abs(s.to.x - R.restCentre.x) > R.restSpread) ok = false;
			if (math.abs(s.to.z - R.restCentre.z) > R.restSpread) ok = false;
			if (!(s.travelSeconds >= R.minTravelSeconds && s.travelSeconds < R.maxTravelSeconds)) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("starts exactly at its entry point", () => {
		const s = specFromSeed(777, 50, R, LOOK);
		expect(distance(sampleDrift(s, 50), s.from) < 1e-9).toBe(true);
	});
});

describe("wreck table", (it) => {
	it("gives the same ids, specs and positions for the same server seed", () => {
		const c1 = new FakeClock(10);
		const c2 = new FakeClock(10);
		const t1 = new WreckTable(4242, c1, R, LOOK);
		const t2 = new WreckTable(4242, c2, R, LOOK);
		let same = true;
		for (let i = 0; i < 5; i++) {
			const a = t1.spawn();
			const b = t2.spawn();
			if (a.id !== b.id || a.spec.seed !== b.spec.seed || a.spec.spawnTime !== b.spec.spawnTime) same = false;
			c1.advance(3);
			c2.advance(3);
			const pa = t1.positionOf(a);
			const pb = t2.positionOf(b);
			if (pa.x !== pb.x || pa.y !== pb.y || pa.z !== pb.z) same = false;
		}
		expect(same).toBe(true);
		expect(t1.get("w3") !== undefined).toBe(true);
	});
	it("matches the shared drift function a client would use", () => {
		const clock = new FakeClock(500);
		const wt = new WreckTable(9, clock, R, LOOK);
		const w = wt.spawn();
		clock.advance(12.5);
		expect(distance(wt.positionOf(w), sampleDrift(w.spec, 512.5)) === 0).toBe(true);
	});
	it("removes expired wrecks but keeps towed ones", () => {
		const clock = new FakeClock(0);
		const wt = new WreckTable(1, clock, R, LOOK);
		const a = wt.spawn();
		const b = wt.spawn();
		b.towedBy = 7;
		clock.advance(R.lifetime + 1);
		const gone = wt.removeExpired();
		expect(gone.size()).toBe(1);
		expect(gone[0]).toBe(a.id);
		expect(wt.count()).toBe(1);
		expect(wt.get(b.id) !== undefined).toBe(true);
	});
});
