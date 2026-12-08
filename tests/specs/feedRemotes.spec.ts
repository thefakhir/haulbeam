// The rare-catch feed's remotes through RemoteGuard (slice 13): SetFeedOptOut takes exactly one
// boolean, FeedClick takes nothing; malformed payloads are rejected and counted; floods are
// dropped silently without strikes; neither moves value.
// Run: scripts/test-file.sh tests/specs/feedRemotes.spec.ts
import { dispatchRemote } from "shared/net/dispatch";
import { RemoteGuardState } from "shared/net/guard";
import { EconomyMutex } from "shared/net/mutex";
import { CLIENT_REMOTES, FeedClick, SERVER_EVENT_NAMES, SetFeedOptOut } from "shared/net/remotes";
import { FEED_REMOTES, FEED_UPDATE_EVENT } from "shared/feed/contract";
import { newProfile } from "shared/profile/schema";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 1313;

describe("feed remote payloads", (it) => {
	it("SetFeedOptOut takes exactly one boolean", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const v of [true, false]) {
			clock.advance(2);
			const r = guard.check(USER, SetFeedOptOut, [v]);
			expect(r.verdict).toBe("accept");
			expect(r.verdict === "accept" && r.args[0] === v).toBe(true);
		}
		const bad: Array<Array<unknown>> = [[], ["true"], [1], [{}], [true, false], [string.rep("a", 40)]];
		for (const args of bad) {
			clock.advance(2);
			expect(guard.check(USER, SetFeedOptOut, args).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("FeedClick takes no arguments", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(USER, FeedClick, []).verdict).toBe("accept");
		for (const bad of [[1], ["x"], [true], [{ count: 9 }]]) {
			clock.advance(5);
			expect(guard.check(USER, FeedClick, bad).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(4);
	});
	it("a flood of either is dropped silently, with no strikes and no kick", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let dropped = 0;
		for (let i = 0; i < 200; i++) {
			const a = guard.check(USER, FeedClick, []).verdict;
			const b = guard.check(USER, SetFeedOptOut, [i % 2 === 0]).verdict;
			for (const v of [a, b]) {
				if (v === "accept") accepted += 1;
				else if (v === "drop") dropped += 1;
				else error(`unexpected verdict ${v}`);
			}
			clock.advance(0.01);
		}
		expect(guard.strikeCount(USER)).toBe(0);
		// Two seconds of flood: the bursts (2 each) plus about 1 click and 2 opt-outs of refill.
		expect(accepted <= 8).toBe(true);
		expect(dropped >= 392).toBe(true);
	});
	it("neither remote moves value; both are declared once; the update event exists", () => {
		expect(SetFeedOptOut.economy === undefined).toBe(true);
		expect(FeedClick.economy === undefined).toBe(true);
		expect(SetFeedOptOut.preconditions.includes("profileLoaded")).toBe(true);
		expect(FeedClick.preconditions.includes("ready")).toBe(true);
		let found = 0;
		for (const spec of CLIENT_REMOTES) if (spec.name === FEED_REMOTES.setOptOut || spec.name === FEED_REMOTES.click) found += 1;
		expect(found).toBe(2);
		expect(SERVER_EVENT_NAMES.includes(FEED_UPDATE_EVENT)).toBe(true);
	});
	it("a fresh profile shows the name (opt-out off)", () => {
		expect(newProfile().settings.feedOptOut).toBe(false);
	});
});

describe("feed remotes out of order (the server dispatch)", (it) => {
	it("SetFeedOptOut before the profile has loaded does not run its handler", () => {
		let ran = false;
		const noProfile = (c: string) => c !== "profileLoaded";
		expect(dispatchRemote(SetFeedOptOut, USER, noProfile, new EconomyMutex(), () => (ran = true))).toBe("precondition");
		expect(ran).toBe(false);
		expect(dispatchRemote(SetFeedOptOut, USER, () => true, new EconomyMutex(), () => (ran = true))).toBe("ran");
		expect(ran).toBe(true);
	});
	it("FeedClick before Ready does not run its handler", () => {
		let ran = false;
		const notReady = (c: string) => c !== "ready";
		expect(dispatchRemote(FeedClick, USER, notReady, new EconomyMutex(), () => (ran = true))).toBe("precondition");
		expect(ran).toBe(false);
		expect(dispatchRemote(FeedClick, USER, () => true, new EconomyMutex(), () => (ran = true))).toBe("ran");
		expect(ran).toBe(true);
	});
});
