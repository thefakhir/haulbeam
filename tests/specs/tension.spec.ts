// Beam tension and the server's overload check (PLAN 2.3) under simulated network jitter: the
// server samples at about 10 Hz and sees each position 150-250 ms late, by a different amount
// each time. Short strains, wobble and lag spikes must not drop a wreck; a sustained overload
// must, within 1.5 s of over-time plus the smoothing lag; and hovering at the line must not dodge
// it (hysteresis).
// Run: scripts/test-file.sh tests/specs/tension.spec.ts
import { Rng } from "@haulbeam/rng";
import { TOW } from "shared/content/generated";
import { OverloadLatch, ReelRope, shownTension, tensionOf, tensionStage } from "shared/tow/tension";
import { beamStyle } from "shared/look/beamStyle";
import { TensionMonitor } from "shared/towserver/tension";
import { describe, expect } from "./harness";

const ROPE = TOW.ropeLengthStuds;
const TOL = TOW.tensionToleranceStuds;

/** True tension over time for a scenario. */
type Scenario = (t: number) => number;

interface RunResult {
	/** Time of the overload, or undefined when the wreck held for the whole run. */
	readonly overloadAt: number | undefined;
	readonly maxOverSeconds: number;
}

/**
 * Runs a scenario through the monitor the way the server sees it: samples every 0.1 s (+-20 ms
 * when jittered), each showing the distance from a moment 150-250 ms earlier.
 */
function run(scenario: Scenario, seconds: number, jitter: boolean, seed = 7): RunResult {
	const rng = new Rng(seed);
	const monitor = new TensionMonitor(TOW);
	let t = 0;
	let maxOver = 0;
	while (t < seconds) {
		t += jitter ? 0.08 + rng.nextFloat() * 0.04 : 0.1;
		const delay = jitter ? 0.15 + rng.nextFloat() * 0.1 : 0.2;
		const seen = math.max(0, t - delay);
		const distance = ROPE + scenario(seen) * TOL;
		const raw = tensionOf(distance, ROPE, TOL);
		const over = monitor.add(raw, t);
		maxOver = math.max(maxOver, monitor.overSeconds());
		if (over) return { overloadAt: t, maxOverSeconds: maxOver };
	}
	return { overloadAt: undefined, maxOverSeconds: maxOver };
}

describe("tension formula", (it) => {
	it("is 0 while the wreck is within the rope, then grows by the tolerance", () => {
		expect(tensionOf(ROPE - 2, ROPE, TOL)).toBe(0);
		expect(tensionOf(ROPE, ROPE, TOL)).toBe(0);
		expect(tensionOf(ROPE + TOL, ROPE, TOL)).toBe(1);
		expect(tensionOf(ROPE + TOL / 2, ROPE, TOL)).toBe(0.5);
	});
	it("treats a broken distance or tolerance as slack", () => {
		expect(tensionOf(0 / 0, ROPE, TOL)).toBe(0);
		expect(tensionOf(50, ROPE, 0)).toBe(0);
	});
	it("names the stages: slack, strain from strainTension, overload above overloadTension", () => {
		expect(tensionStage(0.2, TOW)).toBe("slack");
		expect(tensionStage(TOW.strainTension, TOW)).toBe("strain");
		expect(tensionStage(TOW.overloadTension, TOW)).toBe("strain");
		expect(tensionStage(TOW.overloadTension + 0.01, TOW)).toBe("overload");
	});
});

describe("overload under 150-250 ms jitter", (it) => {
	it("a steady strained tow with walking wobble never overloads", () => {
		for (const seed of [1, 2, 3, 4, 5]) {
			const r = run((t) => 0.8 + 0.12 * math.sin(t * 2 * math.pi), 60, true, seed);
			expect(r.overloadAt).toBe(undefined);
		}
	});
	it("one-second sprints past overload, with rests between, never overload", () => {
		for (const seed of [11, 12, 13]) {
			const r = run((t) => (t % 3 < 1 ? 1.4 : 0.3), 60, true, seed);
			expect(r.overloadAt).toBe(undefined);
			expect(r.maxOverSeconds < TOW.overloadSeconds).toBe(true);
		}
	});
	it("a single lag spike (one wild sample) never overloads", () => {
		const monitor = new TensionMonitor(TOW);
		let t = 0;
		let dropped = false;
		for (let i = 0; i < 300; i++) {
			t += 0.1;
			const raw = i % 25 === 10 ? 4 : 0.5;
			if (monitor.add(raw, t)) dropped = true;
		}
		expect(dropped).toBe(false);
	});
	it("a sustained overload drops the wreck after 1.5 s over, with or without jitter", () => {
		const start = 5;
		const scenario: Scenario = (t) => (t < start ? 0.4 : 1.3);
		for (const jitter of [false, true]) {
			for (const seed of [21, 22, 23]) {
				const r = run(scenario, 20, jitter, seed);
				const at = r.overloadAt;
				expect(at !== undefined).toBe(true);
				if (at === undefined) continue;
				// Delay (up to 0.25 s) plus smoothing lag plus 1.5 s over: well inside 1.5..2.6 s.
				expect(at - start >= TOW.overloadSeconds).toBe(true);
				expect(at - start <= 2.6).toBe(true);
			}
		}
	});
	it("hovering right at the line does not dodge the overload (hysteresis)", () => {
		for (const seed of [31, 32, 33]) {
			const r = run((t) => (t < 2 ? 0.4 : 1.0 + 0.06 * math.sin(t * 4 * math.pi)), 20, true, seed);
			expect(r.overloadAt !== undefined).toBe(true);
		}
	});
	it("letting the beam relax below the release line stops the count", () => {
		// Over, then well below the release line, then over again: no window holds 1.5 s of over.
		const r = run((t) => (t % 4 < 1 ? 1.3 : 0.2), 40, true, 41);
		expect(r.overloadAt).toBe(undefined);
	});
	it("ignores samples that arrive out of order", () => {
		const monitor = new TensionMonitor(TOW);
		monitor.add(0.5, 1);
		monitor.add(0.5, 1.1);
		const before = monitor.smoothed();
		monitor.add(9, 1.05);
		expect(monitor.smoothed()).toBe(before);
	});
});

describe("the reeling rope", (it) => {
	/**
	 * A tow locked `lockDistance` studs away: the wreck closes in at `wreckSpeed` while the player
	 * walks away at `walkSpeed`, both along one line. Returns the overload time, if any.
	 */
	function reelRun(lockDistance: number, wreckSpeed: number, walkSpeed: number, seconds: number): number | undefined {
		const rope = new ReelRope(ROPE);
		const monitor = new TensionMonitor(TOW);
		let player = 0;
		let wreck = -lockDistance;
		const follow = 8.5;
		for (let t = 0.1; t <= seconds; t += 0.1) {
			player += walkSpeed * 0.1;
			// The wreck heads for the follow point behind the player at its tow speed.
			const target = player - follow;
			wreck += math.clamp(target - wreck, -wreckSpeed * 0.1, wreckSpeed * 0.1);
			const d = player - wreck;
			if (monitor.add(tensionOf(d, rope.update(d), TOL), t)) return t;
		}
		return undefined;
	}
	it("starts as long as the lock distance and reels in, never below the base", () => {
		const rope = new ReelRope(ROPE);
		expect(rope.update(30)).toBe(30);
		expect(rope.update(20)).toBe(20);
		expect(rope.update(25)).toBe(20);
		expect(rope.update(3)).toBe(ROPE);
		expect(rope.update(0 / 0)).toBe(ROPE);
	});
	it("a slow wreck locked at the far end of the beam is not strained while the player waits", () => {
		expect(reelRun(30, 5, 0, 20)).toBe(undefined);
	});
	it("a light wreck locked far away follows a walking player without overload", () => {
		expect(reelRun(30, 18, 16, 30)).toBe(undefined);
	});
	it("a slow heavy wreck overloads when the player walks off at full speed", () => {
		const at = reelRun(20, 5, 16, 30);
		expect(at !== undefined && at < 4).toBe(true);
	});
});

describe("the client's overload warning matches the server's hysteresis", (it) => {
	it("stays red in the release band after one crossing, and clears below it", () => {
		const latch = new OverloadLatch(TOW);
		const inBand = (TOW.overloadReleaseTension + TOW.overloadTension) / 2;
		expect(latch.update(inBand)).toBe(false);
		expect(latch.update(TOW.overloadTension + 0.01)).toBe(true);
		expect(latch.update(inBand)).toBe(true);
		const shown = shownTension(inBand, latch.isOver(), TOW);
		expect(tensionStage(shown, TOW)).toBe("overload");
		expect(beamStyle(shown, false).flicker).toBe(true);
		expect(latch.update(TOW.overloadReleaseTension - 0.01)).toBe(false);
		expect(tensionStage(shownTension(TOW.overloadReleaseTension - 0.01, false, TOW), TOW)).toBe("strain");
	});
	it("is over on the client whenever the server monitor counts as over, for the same samples", () => {
		const latch = new OverloadLatch(TOW);
		const monitor = new TensionMonitor({ ...TOW, tensionSmoothing: 1 });
		const samples = [0.5, 0.95, 1.05, 0.99, 0.93, 0.91, 0.95, 0.89, 0.97, 1.2, 0.92];
		samples.forEach((v, i) => {
			monitor.add(v, i * 0.1);
			expect(latch.update(v)).toBe(monitor.isOver());
		});
	});
	it("shows the measured tension when not over", () => {
		expect(shownTension(0.4, false, TOW)).toBe(0.4);
		expect(shownTension(1.3, true, TOW)).toBe(1.3);
	});
});
