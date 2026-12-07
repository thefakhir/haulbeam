// The slice-2 remotes through RemoteGuard: ClaimOffline, SetLite and PerfReport payloads, floods
// (dropped silently, no strikes), the economy mutex (one economy operation at a time per player,
// released after errors), a double claim while the first is suspended, and the server dispatch
// (preconditions, then the mutex) that RemoteGuard uses.
// Run: scripts/test-file.sh tests/specs/fleetRemotes.spec.ts
import { ECONOMY } from "shared/content/generated";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { applyOffline, claimOffline, dockRateBp } from "shared/economy/income";
import { placeholderBot, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { RemoteGuardState } from "shared/net/guard";
import { dispatchRemote } from "shared/net/dispatch";
import { EconomyMutex } from "shared/net/mutex";
import { CLIENT_REMOTES, ClaimOffline, DockClaim, PerfReport, SetLite } from "shared/net/remotes";
import { newProfile } from "shared/profile/schema";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 2002;

describe("slice-2 remote payloads", (it) => {
	it("ClaimOffline takes no arguments", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(USER, ClaimOffline, []).verdict).toBe("accept");
		// Trailing nils pack to an empty table in Luau, so (nil, nil) is the same as () and carries
		// nothing; it is not listed here.
		for (const bad of [[1], ["100"], [{ amount: 1e9 }], [false, "x"]]) {
			clock.advance(2);
			expect(guard.check(USER, ClaimOffline, bad).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(4);
	});
	it("SetLite takes exactly one known mode", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const mode of ["auto", "on", "off"]) {
			clock.advance(2);
			expect(guard.check(USER, SetLite, [mode]).verdict).toBe("accept");
		}
		for (const bad of [[], ["fast"], [true], ["on", "off"], [string.rep("a", 40)]]) {
			clock.advance(2);
			expect(guard.check(USER, SetLite, bad).verdict).toBe("reject");
		}
	});
	it("PerfReport takes a known bucket and device", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(USER, PerfReport, ["30to45", "phone"]).verdict).toBe("accept");
		clock.advance(301);
		expect(guard.check(USER, PerfReport, ["31", "phone"]).verdict).toBe("reject");
		clock.advance(301);
		expect(guard.check(USER, PerfReport, ["lt20"]).verdict).toBe("reject");
	});
	it("every economy remote needs a loaded profile; ClaimOffline also needs an unfrozen one", () => {
		for (const spec of CLIENT_REMOTES) {
			if (spec.economy === true) expect(spec.preconditions.includes("profileLoaded")).toBe(true);
		}
		expect(ClaimOffline.economy).toBe(true);
		expect(ClaimOffline.preconditions.includes("notFrozen")).toBe(true);
		expect(DockClaim.economy).toBe(true);
	});
});

describe("slice-2 remote floods", (it) => {
	it("drops a ClaimOffline flood silently without strikes", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let other = 0;
		for (let i = 0; i < 500; i++) {
			const v = guard.check(USER, ClaimOffline, []).verdict;
			if (v === "accept") accepted += 1;
			else if (v !== "drop") other += 1;
			clock.advance(0.01);
		}
		// 5 seconds at 1/s with a burst of 1.
		expect(accepted >= 5 && accepted <= 6).toBe(true);
		expect(other).toBe(0);
		expect(guard.strikeCount(USER)).toBe(0);
	});
	it("allows about one PerfReport per 5 minutes", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		for (let i = 0; i < 600; i++) {
			if (guard.check(USER, PerfReport, ["60plus", "desktop"]).verdict === "accept") accepted += 1;
			clock.advance(1);
		}
		// Burst of 2, then one per 300 s over 600 s.
		expect(accepted >= 3 && accepted <= 4).toBe(true);
	});
});

describe("economy mutex", (it) => {
	it("refuses a second operation while the first is running (yielded)", () => {
		const mutex = new EconomyMutex();
		const co = coroutine.create(() =>
			mutex.run(USER, () => {
				coroutine.yield();
				return 1;
			}),
		);
		coroutine.resume(co);
		expect(mutex.isHeld(USER)).toBe(true);
		expect(mutex.run(USER, () => 2).ran).toBe(false);
		// Another player is not blocked.
		expect(mutex.run(USER + 1, () => 3).ran).toBe(true);
		coroutine.resume(co);
		expect(mutex.isHeld(USER)).toBe(false);
		expect(mutex.run(USER, () => 4).ran).toBe(true);
	});
	it("releases the lock when the operation throws, and re-raises", () => {
		const mutex = new EconomyMutex();
		const [ok] = pcall(() => mutex.run(USER, () => error("boom")));
		expect(ok).toBe(false);
		expect(mutex.isHeld(USER)).toBe(false);
	});
	it("a double ClaimOffline pays once: the second arrives while the first is suspended", () => {
		const mutex = new EconomyMutex();
		const data = newProfile();
		const ids = new CountingIds("b");
		for (let i = 0; i < 3; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, { padCount: 6, storageCap: 300 });
		applyOffline(data, 1000, 1000 + 3600, dockRateBp(data, ECONOMY), ECONOMY);
		const pending = data.offlinePending;
		expect(pending > 0).toBe(true);
		let started = 0;
		// A handler that yields before it pays (as a handler waiting on a save or a DataStore
		// call would). Without the mutex both calls would start and read the same pending amount.
		const handler = () => {
			started += 1;
			const amount = data.offlinePending;
			coroutine.yield();
			if (amount > 0) claimOffline(data);
		};
		const always = () => true;
		const first = coroutine.create(() => dispatchRemote(ClaimOffline, USER, always, mutex, handler));
		coroutine.resume(first);
		expect(dispatchRemote(ClaimOffline, USER, always, mutex, handler)).toBe("busy");
		const [resumed, outcome] = coroutine.resume(first);
		expect(resumed).toBe(true);
		expect(outcome).toBe("ran");
		expect(started).toBe(1);
		expect(data.scrap).toBe(pending);
		expect(data.offlinePending).toBe(0);
	});
});

describe("remote dispatch (the server wiring in RemoteGuard)", (it) => {
	it("a frozen player's ClaimOffline is refused before the handler runs", () => {
		const mutex = new EconomyMutex();
		let ran = false;
		const frozen = (c: string) => c !== "notFrozen";
		expect(dispatchRemote(ClaimOffline, USER, frozen, mutex, () => (ran = true))).toBe("precondition");
		expect(ran).toBe(false);
		expect(mutex.isHeld(USER)).toBe(false);
	});
	it("checks every precondition before an economy handler takes the mutex", () => {
		const mutex = new EconomyMutex();
		const seen = new Array<string>();
		const meets = (c: string) => {
			seen.push(c);
			return c !== "profileLoaded";
		};
		expect(dispatchRemote(DockClaim, USER, meets, mutex, () => error("must not run"))).toBe("precondition");
		expect(seen.includes("profileLoaded")).toBe(true);
	});
	it("runs a non-economy remote without the mutex, even while the player holds it", () => {
		const mutex = new EconomyMutex();
		let ran = 0;
		const co = coroutine.create(() => mutex.run(USER, () => coroutine.yield()));
		coroutine.resume(co);
		expect(dispatchRemote(SetLite, USER, () => true, mutex, () => (ran += 1))).toBe("ran");
		expect(ran).toBe(1);
		coroutine.resume(co);
	});
	it("releases the mutex when an economy handler throws, and re-raises", () => {
		const mutex = new EconomyMutex();
		const [ok] = pcall(() => dispatchRemote(ClaimOffline, USER, () => true, mutex, () => error("boom")));
		expect(ok).toBe(false);
		expect(mutex.isHeld(USER)).toBe(false);
	});
});
