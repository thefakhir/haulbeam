// The Capacitor Rig (PLAN 1.3): the server grades the hold from when the press and the release
// reach it, and caps gains per minute, so an auto-clicker gains no more than a perfect human.
// Every input pattern here goes through RemoteGuard (Capacitor: 4/s, burst 4) and then the charge
// rules, the same order as on the server.
// Run: scripts/test-file.sh tests/specs/capacitor.spec.ts
import { Rng } from "@haulbeam/rng";
import { CAPACITOR } from "shared/content/generated";
import { RemoteGuardState } from "shared/net/guard";
import { Capacitor } from "shared/net/remotes";
import { CAP_WINDOW_SECONDS, CapacitorCharge, gradeHold } from "shared/training/capacitor";
import { CapacitorAction } from "shared/training/contract";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const C = CAPACITOR;
const USER = 3003;
const MINUTES = 10;

/** One input event at a time (seconds since start). */
interface Input {
	readonly at: number;
	readonly action: CapacitorAction;
}

/** Feeds inputs through the guard and the charge rules; returns the Beam Power gained. */
function play(inputs: ReadonlyArray<Input>, stopAt: number): number {
	const clock = new FakeClock();
	const guard = new RemoteGuardState(clock);
	const charge = new CapacitorCharge(C);
	let gained = 0;
	let t = 0;
	for (const input of inputs) {
		if (input.at > stopAt) break;
		clock.advance(input.at - t);
		t = input.at;
		const verdict = guard.check(USER, Capacitor, [input.action]);
		if (verdict.verdict !== "accept") continue;
		if (input.action === "press") charge.press(clock.now());
		else gained += charge.release(clock.now())?.gain ?? 0;
	}
	return gained;
}

/** A perfect human: holds exactly the target, waits out the cooldown, repeats. */
function perfectHuman(stopAt: number): Array<Input> {
	const out = new Array<Input>();
	let t = 0.5;
	while (t < stopAt) {
		out.push({ at: t, action: "press" });
		out.push({ at: t + C.targetHoldSeconds, action: "release" });
		t += C.targetHoldSeconds + C.cooldownSeconds + 0.01;
	}
	return out;
}

/** An auto-clicker: press and release every `period` seconds, holding for `hold`. */
function clicker(period: number, hold: number, stopAt: number): Array<Input> {
	const out = new Array<Input>();
	for (let t = 0.01; t < stopAt; t += period) {
		out.push({ at: t, action: "press" });
		out.push({ at: t + hold, action: "release" });
	}
	return out;
}

/** Random presses and releases, as a fuzzing bot would send them. */
function randomBot(seed: number, stopAt: number): Array<Input> {
	const rng = new Rng(seed);
	const out = new Array<Input>();
	let t = 0;
	while (t < stopAt) {
		t += rng.nextFloat() * 0.6;
		out.push({ at: t, action: rng.nextFloat() < 0.5 ? "press" : "release" });
	}
	return out;
}

describe("grading a hold", (it) => {
	it("perfect within the perfect window, good within the good window, else miss", () => {
		expect(gradeHold(C.targetHoldSeconds, C)).toBe("perfect");
		expect(gradeHold(C.targetHoldSeconds + C.perfectWindowSeconds * 0.9, C)).toBe("perfect");
		expect(gradeHold(C.targetHoldSeconds - (C.perfectWindowSeconds + C.goodWindowSeconds) / 2, C)).toBe("good");
		expect(gradeHold(C.targetHoldSeconds + C.goodWindowSeconds + 0.05, C)).toBe("miss");
		expect(gradeHold(0.05, C)).toBe("miss");
		expect(gradeHold(C.maxHoldSeconds + 1, C)).toBe("miss");
		expect(gradeHold(-1, C)).toBe("miss");
	});
	it("a release with nothing held does nothing", () => {
		const charge = new CapacitorCharge(C);
		expect(charge.release(5)).toBe(undefined);
	});
	it("ignores presses during the cooldown and while a press is held", () => {
		const charge = new CapacitorCharge(C);
		expect(charge.press(10)).toBe(true);
		expect(charge.press(10.2)).toBe(false);
		const r = charge.release(10 + C.targetHoldSeconds);
		expect(r?.grade).toBe("perfect");
		expect(charge.press(10 + C.targetHoldSeconds + C.cooldownSeconds / 2)).toBe(false);
		expect(charge.press(10 + C.targetHoldSeconds + C.cooldownSeconds + 0.01)).toBe(true);
	});
	it("a lost release is forgiven: a press after maxHoldSeconds starts a new charge", () => {
		const charge = new CapacitorCharge(C);
		charge.press(0);
		expect(charge.press(C.maxHoldSeconds + 0.5)).toBe(true);
		expect(charge.release(C.maxHoldSeconds + 0.5 + C.targetHoldSeconds)?.grade).toBe("perfect");
	});
});

describe("per-minute cap", (it) => {
	it("a perfect human gains exactly the cap each minute, never more", () => {
		const perMinute = new Array<number>();
		for (let m = 1; m <= 3; m++) perMinute.push(play(perfectHuman(m * 60), m * 60));
		expect(perMinute[0]).toBe(C.perMinuteCap);
		expect(perMinute[2] <= 3 * C.perMinuteCap).toBe(true);
		const charge = new CapacitorCharge(C);
		let t = 0;
		for (let i = 0; i < 40; i++) {
			charge.press(t);
			charge.release(t + C.targetHoldSeconds);
			t += C.targetHoldSeconds + C.cooldownSeconds + 0.01;
			expect(charge.gainedWithin(t) <= C.perMinuteCap).toBe(true);
		}
	});
	it("past the cap a perfect charge is 'capped' and gains nothing", () => {
		const charge = new CapacitorCharge(C);
		let t = 0;
		let last = charge.release(0);
		for (let i = 0; i < 30; i++) {
			charge.press(t);
			last = charge.release(t + C.targetHoldSeconds);
			t += C.targetHoldSeconds + C.cooldownSeconds + 0.01;
		}
		expect(last?.grade).toBe("capped");
		expect(last?.gain).toBe(0);
		// A minute later the rig gives again.
		charge.press(t + CAP_WINDOW_SECONDS);
		expect(charge.release(t + CAP_WINDOW_SECONDS + C.targetHoldSeconds)?.gain).toBe(C.perfectGain);
	});
});

describe("the cap window survives a rejoin or a server hop", (it) => {
	/** Fills one charge to the cap; returns the end time on its clock. */
	function fillToCap(charge: CapacitorCharge): number {
		let t = 0;
		while (charge.gainedWithin(t) < C.perMinuteCap) {
			charge.press(t);
			charge.release(t + C.targetHoldSeconds);
			t += C.targetHoldSeconds + C.cooldownSeconds + 0.01;
		}
		return t;
	}
	it("a new charge seeded from the saved window is still capped", () => {
		const first = new CapacitorCharge(C);
		const stopAt = fillToCap(first);
		const unixAtEnd = 1_800_000_000;
		const saved = first.saved(stopAt, unixAtEnd);
		// Rejoin 5 s later on a server whose own clock reads 42.
		const second = new CapacitorCharge(C);
		second.seed(saved, 42, unixAtEnd + 5);
		expect(second.gainedWithin(42)).toBe(C.perMinuteCap);
		second.press(42);
		const r = second.release(42 + C.targetHoldSeconds);
		expect(r?.grade).toBe("capped");
		expect(r?.gain).toBe(0);
	});
	it("a seeded window still expires a minute after the gains", () => {
		const first = new CapacitorCharge(C);
		const stopAt = fillToCap(first);
		const saved = first.saved(stopAt, 1_000);
		const second = new CapacitorCharge(C);
		second.seed(saved, 0, 1_000 + CAP_WINDOW_SECONDS);
		expect(second.gainedWithin(0)).toBe(0);
		second.press(0);
		expect(second.release(C.targetHoldSeconds)?.gain).toBe(C.perfectGain);
	});
	it("ignores bad saved entries (future times, negative or huge amounts)", () => {
		const charge = new CapacitorCharge(C);
		charge.seed(
			[
				{ at: 2_000, amount: 5 },
				{ at: 990, amount: -5 },
				{ at: 990, amount: math.huge },
				{ at: 990, amount: 4 },
			],
			10,
			1_000,
		);
		expect(charge.gainedWithin(10)).toBe(4);
	});
});

describe("an auto-clicker gains no more than a perfect human", (it) => {
	const stopAt = MINUTES * 60;
	const human = play(perfectHuman(stopAt), stopAt);
	it("the perfect human's total is the cap times the minutes", () => {
		expect(human <= MINUTES * C.perMinuteCap).toBe(true);
		expect(human >= (MINUTES - 1) * C.perMinuteCap).toBe(true);
	});
	it("fixed-rate clickers at every period and hold", () => {
		for (const period of [0.05, 0.1, 0.25, 0.5, 1, 1.25, 1.61, 2, 3]) {
			for (const hold of [0.01, 0.5, C.targetHoldSeconds, 1.5, 2.9]) {
				if (hold >= period) continue;
				expect(play(clicker(period, hold, stopAt), stopAt) <= human).toBe(true);
			}
		}
	});
	it("a bot that holds exactly the target and spams the rest", () => {
		const out = new Array<Input>();
		for (let t = 0; t < stopAt; t += C.targetHoldSeconds + 0.001) {
			out.push({ at: t, action: "press" });
			out.push({ at: t + 0.0005, action: "press" });
			out.push({ at: t + C.targetHoldSeconds, action: "release" });
		}
		expect(play(out, stopAt) <= human).toBe(true);
	});
	it("random press and release streams", () => {
		for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
			expect(play(randomBot(seed, stopAt), stopAt) <= human).toBe(true);
		}
	});
	it("a 4/s flood is dropped silently, never kicked", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let kicked = false;
		for (let i = 0; i < 2000; i++) {
			const v = guard.check(USER, Capacitor, [i % 2 === 0 ? "press" : "release"]).verdict;
			if (v === "kick" || v === "reject") kicked = true;
			clock.advance(0.01);
		}
		expect(kicked).toBe(false);
		expect(guard.strikeCount(USER)).toBe(0);
	});
});
