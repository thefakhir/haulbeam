// RemoteGuard (plan 2.8): malformed payloads are rejected and counted, floods are dropped
// silently without counting, and more than 30 strikes in 60 s kicks.
import { RemoteGuardState } from "shared/net/guard";
import { DockClaim, MAX_STRING_LENGTH, TowDrop, TowLock, isWreckId } from "shared/net/remotes";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 1001;

describe("RemoteGuard payloads", (it) => {
	it("accepts a well-formed TowLock and returns the typed id", () => {
		const guard = new RemoteGuardState(new FakeClock());
		const r = guard.check(USER, TowLock, ["w12"]);
		expect(r.verdict).toBe("accept");
		expect(r.verdict === "accept" && r.args[0] === "w12").toBe(true);
	});
	it("rejects malformed TowLock and DockClaim payloads and counts each", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const bad: Array<Array<unknown>> = [
			[],
			[12],
			[true],
			[{}],
			["w1", "extra"],
			["x1"],
			["w"],
			["w1a"],
			["w" + string.rep("9", MAX_STRING_LENGTH)],
		];
		let rejects = 0;
		for (const args of bad) {
			const r = guard.check(USER, TowLock, args);
			clock.advance(1); // stay inside the rate, so each one reaches the parser
			if (r.verdict === "reject") rejects += 1;
		}
		expect(rejects).toBe(bad.size());
		expect(guard.check(USER, DockClaim, [undefined]).verdict).toBe("reject");
		expect(guard.strikeCount(USER)).toBe(bad.size() + 1);
	});
	it("takes TowDrop with exactly one wreck id", () => {
		const guard = new RemoteGuardState(new FakeClock());
		expect(guard.check(USER, TowDrop, ["w1"]).verdict).toBe("accept");
		expect(guard.check(USER, TowDrop, []).verdict).toBe("reject");
	});
	it("wreck ids are bounded by the max string length", () => {
		expect(isWreckId("w" + string.rep("1", MAX_STRING_LENGTH - 1))).toBe(true);
		expect(isWreckId("w" + string.rep("1", MAX_STRING_LENGTH))).toBe(false);
	});
});

describe("RemoteGuard rate limit", (it) => {
	it("drops a flood of valid calls silently, with no strikes and no kick", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let dropped = 0;
		let other = 0;
		// 1,000 calls in one second at a 4/s limit.
		for (let i = 0; i < 1000; i++) {
			const r = guard.check(USER, TowLock, ["w1"]);
			if (r.verdict === "accept") accepted += 1;
			else if (r.verdict === "drop") dropped += 1;
			else other += 1;
			clock.advance(0.001);
		}
		expect(accepted <= 8).toBe(true);
		expect(accepted >= 4).toBe(true);
		expect(dropped).toBe(1000 - accepted);
		expect(other).toBe(0);
		expect(guard.strikeCount(USER)).toBe(0);
	});
	it("refills at the remote's rate", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (let i = 0; i < 4; i++) expect(guard.check(USER, TowLock, ["w1"]).verdict).toBe("accept");
		expect(guard.check(USER, TowLock, ["w1"]).verdict).toBe("drop");
		clock.advance(0.25);
		expect(guard.check(USER, TowLock, ["w1"]).verdict).toBe("accept");
	});
	it("keeps separate buckets per remote and per player", () => {
		const guard = new RemoteGuardState(new FakeClock());
		for (let i = 0; i < 4; i++) guard.check(USER, TowLock, ["w1"]);
		expect(guard.check(USER, TowLock, ["w1"]).verdict).toBe("drop");
		expect(guard.check(USER, DockClaim, ["w1"]).verdict).toBe("accept");
		expect(guard.check(USER + 1, TowLock, ["w1"]).verdict).toBe("accept");
	});
	it("drops a malformed flood over the rate without counting the dropped calls", () => {
		const guard = new RemoteGuardState(new FakeClock());
		for (let i = 0; i < 100; i++) guard.check(USER, TowLock, [i]);
		// Only the 4 calls the bucket let through reached the parser.
		expect(guard.strikeCount(USER)).toBe(4);
	});
});

describe("RemoteGuard kick", (it) => {
	it("kicks on the 31st malformed payload within 60 s", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const verdicts = new Array<string>();
		for (let i = 0; i < 31; i++) {
			verdicts.push(guard.check(USER, TowLock, [i]).verdict);
			clock.advance(1);
		}
		expect(verdicts[29]).toBe("reject");
		expect(verdicts[30]).toBe("kick");
	});
	it("does not kick when strikes are spread beyond the window", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let kicked = false;
		for (let i = 0; i < 100; i++) {
			if (guard.check(USER, TowLock, [i]).verdict === "kick") kicked = true;
			clock.advance(2.5); // 24 strikes per 60 s
		}
		expect(kicked).toBe(false);
	});
	it("forgets a player who leaves", () => {
		const guard = new RemoteGuardState(new FakeClock());
		guard.check(USER, TowLock, [1]);
		guard.forget(USER);
		expect(guard.strikeCount(USER)).toBe(0);
	});
});
