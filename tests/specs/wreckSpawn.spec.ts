// Server wreck spawning and drift determinism: one server seed always gives the same
// wrecks, ids and drift specs, so the path the server validates against is the path every
// client draws (both use shared/tow/drift).
import { DOCK_RING_SPAWN } from "shared/towserver/rules";
import {
	DROPPED_WRECK_GRACE_SECONDS,
	MAX_WRECK_AGE_SECONDS,
	WreckSpawnType,
	WreckTable,
	dropExpiry,
	seedRng,
	specFromSeed,
	typeIndexForSeed,
} from "shared/towserver/wreckTable";
import { sampleDrift } from "shared/tow/drift";
import { distance, vec } from "shared/tow/vec";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const R = DOCK_RING_SPAWN;
const LOOK = { amplitude: 3, period: 12 };
/** Slice 3: three types with basis-point spawn weights. */
const TYPES: ReadonlyArray<WreckSpawnType> = [
	{ id: "light", weightBp: 6000, look: LOOK },
	{ id: "medium", weightBp: 2800, look: { amplitude: 2.5, period: 14 } },
	{ id: "heavy", weightBp: 1200, look: { amplitude: 2, period: 16 } },
];

describe("seed generator", (it) => {
	it("gives the pinned xorshift32 sequence for seed 1", () => {
		// Computed separately with 32-bit unsigned arithmetic from state 1 xor 0x9e3779b9.
		const s = seedRng(1);
		expect(s.nextU32()).toBe(0x51086638);
		expect(s.nextU32()).toBe(0xe426533f);
		expect(s.nextU32()).toBe(0xe67527ff);
	});
	it("stays in [0, 1) for nextFloat", () => {
		const s = seedRng(42);
		let ok = true;
		for (let i = 0; i < 1000; i++) {
			const u = s.nextFloat();
			if (!(u >= 0 && u < 1)) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("never sticks at zero", () => {
		expect(seedRng(0x9e3779b9).nextU32() !== 0).toBe(true);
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

describe("placed wrecks (slice 8: the guide's scripted wrecks)", (it) => {
	it("glide along the given path, then hover, and expire after their own lifetime", () => {
		const clock = new FakeClock(100);
		const ids = { n: 0 };
		const wt = new WreckTable(5, clock, R, LOOK, [], () => {
			ids.n += 1;
			return `s${ids.n}`;
		});
		const w = wt.place({ from: vec(20, 4, 0), to: vec(0, 4, 0), travelSeconds: 8 }, "debris_pipe_elbow", LOOK, 50);
		expect(w.id).toBe("s1");
		expect(w.typeId).toBe("debris_pipe_elbow");
		expect(distance(wt.positionOf(w), vec(20, 4, 0)) < 1e-6).toBe(true);
		clock.advance(30);
		// Settled at the end of the path; only the sway remains.
		expect(distance(wt.positionOf(w), vec(0, 4, 0)) <= LOOK.amplitude + 1e-6).toBe(true);
		clock.advance(19);
		expect(wt.removeExpired().size()).toBe(0);
		clock.advance(2);
		expect(wt.removeExpired()[0]).toBe("s1");
	});
	it("a hovering placement (no glide) starts where it is put", () => {
		const clock = new FakeClock(0);
		const wt = new WreckTable(6, clock, R, LOOK);
		const w = wt.place({ from: vec(3, 4, 5), to: vec(3, 4, 5), travelSeconds: 0 }, "hull_fragment", LOOK, 600);
		expect(distance(wt.positionOf(w), vec(3, 4, 5)) <= LOOK.amplitude + 1e-6).toBe(true);
		expect(w.expiresAt).toBe(600);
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
	it("positionOf is sampleDrift at the server clock time", () => {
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

describe("typed wreck spawning (slice 3)", (it) => {
	it("gives every wreck a type, the same one for the same server seed", () => {
		const t1 = new WreckTable(77, new FakeClock(0), R, LOOK, TYPES);
		const t2 = new WreckTable(77, new FakeClock(0), R, LOOK, TYPES);
		let same = true;
		for (let i = 0; i < 50; i++) {
			const a = t1.spawn();
			const b = t2.spawn();
			if (a.typeId === undefined || a.typeId !== b.typeId) same = false;
		}
		expect(same).toBe(true);
	});
	it("leaves drift seeds as they were before types existed", () => {
		const plain = new WreckTable(4242, new FakeClock(0), R, LOOK);
		const typed = new WreckTable(4242, new FakeClock(0), R, LOOK, TYPES);
		let same = true;
		for (let i = 0; i < 20; i++) if (plain.spawn().spec.seed !== typed.spawn().spec.seed) same = false;
		expect(same).toBe(true);
	});
	it("uses the type's drift look", () => {
		const wt = new WreckTable(5, new FakeClock(0), R, LOOK, TYPES);
		let ok = true;
		for (let i = 0; i < 40; i++) {
			const w = wt.spawn();
			const spawnType = TYPES.find((t) => t.id === w.typeId);
			if (spawnType === undefined || w.spec.amplitude !== spawnType.look.amplitude) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("spawns each type at close to its basis-point weight", () => {
		const weights = TYPES.map((t) => t.weightBp);
		const counts = [0, 0, 0];
		const n = 20000;
		const rng = seedRng(99);
		for (let i = 0; i < n; i++) counts[typeIndexForSeed(rng.nextU32(), weights)] += 1;
		for (let i = 0; i < 3; i++) {
			const share = (counts[i] / n) * 10000;
			expect(math.abs(share - weights[i]) < 150).toBe(true);
		}
	});
});

describe("wreck tables per zone (slice 5)", (it) => {
	it("never issue the same id when they share one id source", () => {
		let n = 0;
		const issue = () => {
			n += 1;
			return `w${n}`;
		};
		const clock = new FakeClock();
		const a = new WreckTable(1, clock, R, LOOK, TYPES, issue);
		const b = new WreckTable(2, clock, R, LOOK, TYPES, issue);
		const seen = new Set<string>();
		for (let i = 0; i < 20; i++) {
			for (const t of [a, b]) {
				const e = t.spawn();
				expect(seen.has(e.id)).toBe(false);
				seen.add(e.id);
				expect(t.get(e.id) !== undefined).toBe(true);
			}
		}
		expect(a.count()).toBe(20);
		expect(b.count()).toBe(20);
		expect(a.get("w2")).toBe(undefined);
	});
	it("keeps its own counter without an id source", () => {
		const t = new WreckTable(3, new FakeClock(), R, LOOK, TYPES);
		expect(t.spawn().id).toBe("w1");
		expect(t.spawn().id).toBe("w2");
	});
});

describe("dropped wrecks", (it) => {
	it("hover where they were dropped, with no jump at the drop", () => {
		const clock = new FakeClock(100);
		const wt = new WreckTable(5, clock, R, LOOK);
		const w = wt.spawn();
		clock.advance(30);
		const at = vec(12, 7, -20);
		wt.rehome(w.id, at);
		expect(distance(wt.positionOf(w), at) < 1e-9).toBe(true);
		// It sways in place afterwards: never further than twice the sway amplitude on each axis.
		let ok = true;
		for (let t = 0; t < 120; t += 0.5) {
			clock.advance(0.5);
			if (distance(wt.positionOf(w), at) > 2 * LOOK.amplitude * math.sqrt(3) + 1e-6) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("keep their seed and sway look", () => {
		const clock = new FakeClock(0);
		const wt = new WreckTable(5, clock, R, LOOK);
		const w = wt.spawn();
		const seed = w.spec.seed;
		wt.rehome(w.id, vec(0, 6, 0));
		expect(w.spec.seed).toBe(seed);
		expect(w.spec.amplitude).toBe(LOOK.amplitude);
		expect(w.spec.travelSeconds).toBe(0);
	});
	it("stay at least the drop grace, even when dropped after their lifetime", () => {
		const clock = new FakeClock(0);
		const wt = new WreckTable(5, clock, R, LOOK);
		const w = wt.spawn();
		w.towedBy = 3;
		clock.advance(R.lifetime + 60);
		wt.rehome(w.id, vec(0, 6, 0));
		w.towedBy = undefined;
		clock.advance(DROPPED_WRECK_GRACE_SECONDS - 1);
		expect(wt.removeExpired().size()).toBe(0);
		clock.advance(2);
		expect(wt.removeExpired()[0]).toBe(w.id);
	});
	it("never lose expiry time by being dropped early", () => {
		expect(dropExpiry({ bornAt: 0, expiresAt: 150 }, 5)).toBe(150);
	});
	it("cannot be kept past the age cap by dropping them again and again", () => {
		const late = MAX_WRECK_AGE_SECONDS - 10;
		expect(dropExpiry({ bornAt: 0, expiresAt: late }, late)).toBe(MAX_WRECK_AGE_SECONDS);
		expect(dropExpiry({ bornAt: 0, expiresAt: MAX_WRECK_AGE_SECONDS }, MAX_WRECK_AGE_SECONDS + 50)).toBe(
			MAX_WRECK_AGE_SECONDS,
		);
	});
	it("return undefined for an unknown id", () => {
		const wt = new WreckTable(5, new FakeClock(0), R, LOOK);
		expect(wt.rehome("nope", vec(0, 0, 0))).toBe(undefined);
	});
});
