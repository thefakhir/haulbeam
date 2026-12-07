// The slice-3 remotes through RemoteGuard: Capacitor and BuyUpgrade payloads (malformed ones are
// strikes), floods (dropped silently, no strikes), their preconditions, and BuyUpgrade under the
// per-player economy mutex.
// Run: scripts/test-file.sh tests/specs/trainingRemotes.spec.ts
import { mintScrap } from "@haulbeam/ledger";
import { UPGRADES, UPGRADE_IDS } from "shared/content/generated";
import { RemoteGuardState } from "shared/net/guard";
import { dispatchRemote } from "shared/net/dispatch";
import { EconomyMutex } from "shared/net/mutex";
import { BuyUpgrade, CLIENT_REMOTES, Capacitor } from "shared/net/remotes";
import { newProfile } from "shared/profile/schema";
import { buyUpgrade, levelOf } from "shared/training/upgrades";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 4004;

describe("slice-3 remote payloads", (it) => {
	it("Capacitor takes exactly 'press' or 'release', and never a time", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const action of ["press", "release"]) {
			clock.advance(1);
			expect(guard.check(USER, Capacitor, [action]).verdict).toBe("accept");
		}
		const bad: Array<Array<unknown>> = [[], ["hold"], [1.2], ["press", 1.2], ["release", 0.5], [true], [{}], ["PRESS"]];
		for (const args of bad) {
			clock.advance(1);
			expect(guard.check(USER, Capacitor, args).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("BuyUpgrade takes exactly one known upgrade id, and never a price", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const id of UPGRADE_IDS) {
			clock.advance(1);
			expect(guard.check(USER, BuyUpgrade, [id]).verdict).toBe("accept");
		}
		const bad: Array<Array<unknown>> = [
			[],
			[""],
			["tow_speed", 25],
			[25],
			["TOW_SPEED"],
			["rarity_luck"],
			[string.rep("a", 40)],
			[{ id: "tow_speed" }],
		];
		for (const args of bad) {
			clock.advance(1);
			expect(guard.check(USER, BuyUpgrade, args).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("too many malformed payloads kick", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let kicked = false;
		for (let i = 0; i < 40; i++) {
			clock.advance(0.6);
			if (guard.check(USER, BuyUpgrade, [i]).verdict === "kick") kicked = true;
		}
		expect(kicked).toBe(true);
	});
	it("declares the preconditions: BuyUpgrade moves value under the mutex and needs an unfrozen profile", () => {
		expect(BuyUpgrade.economy).toBe(true);
		expect(BuyUpgrade.preconditions.includes("profileLoaded")).toBe(true);
		expect(BuyUpgrade.preconditions.includes("notFrozen")).toBe(true);
		expect(BuyUpgrade.preconditions.includes("ready")).toBe(true);
		expect(Capacitor.preconditions.includes("ready")).toBe(true);
		expect(Capacitor.preconditions.includes("characterAlive")).toBe(true);
		expect(Capacitor.preconditions.includes("profileLoaded")).toBe(true);
		expect(CLIENT_REMOTES.includes(Capacitor)).toBe(true);
		expect(CLIENT_REMOTES.includes(BuyUpgrade)).toBe(true);
	});
});

describe("slice-3 remote floods", (it) => {
	it("drops a BuyUpgrade flood silently, without strikes", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let other = 0;
		for (let i = 0; i < 1000; i++) {
			const v = guard.check(USER, BuyUpgrade, ["tow_speed"]).verdict;
			if (v === "accept") accepted += 1;
			else if (v !== "drop") other += 1;
			clock.advance(0.01);
		}
		// 10 seconds at 2/s with a burst of 3.
		expect(accepted >= 20 && accepted <= 24).toBe(true);
		expect(other).toBe(0);
		expect(guard.strikeCount(USER)).toBe(0);
	});
	it("a flood of buys through the guard never spends more than the levels cost", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const data = newProfile();
		mintScrap(data, "debug_grant", 1_000_000);
		for (let i = 0; i < 2000; i++) {
			if (guard.check(USER, BuyUpgrade, ["beam_length"]).verdict === "accept") buyUpgrade(data, "beam_length");
			clock.advance(0.01);
		}
		let total = 0;
		for (const level of UPGRADES.beam_length.levels) total += level.cost;
		expect(levelOf(data, "beam_length")).toBe(UPGRADES.beam_length.levels.size());
		expect(data.scrap).toBe(1_000_000 - total);
	});
});

describe("BuyUpgrade through the server dispatch (preconditions, then the economy mutex)", (it) => {
	it("is dropped while another economy operation of the player is running", () => {
		const mutex = new EconomyMutex();
		const data = newProfile();
		mintScrap(data, "debug_grant", 1000);
		const co = coroutine.create(() =>
			mutex.run(USER, () => {
				coroutine.yield();
				return 0;
			}),
		);
		coroutine.resume(co);
		const always = () => true;
		const buy = () => {
			buyUpgrade(data, "tow_speed");
		};
		expect(dispatchRemote(BuyUpgrade, USER, always, mutex, buy)).toBe("busy");
		expect(levelOf(data, "tow_speed")).toBe(0);
		expect(data.scrap).toBe(1000);
		coroutine.resume(co);
		expect(dispatchRemote(BuyUpgrade, USER, always, mutex, buy)).toBe("ran");
		expect(levelOf(data, "tow_speed")).toBe(1);
	});
	it("is refused for a frozen player before anything is spent", () => {
		const mutex = new EconomyMutex();
		const data = newProfile();
		mintScrap(data, "debug_grant", 1000);
		const frozen = (c: string) => c !== "notFrozen";
		const outcome = dispatchRemote(BuyUpgrade, USER, frozen, mutex, () => {
			buyUpgrade(data, "tow_speed");
		});
		expect(outcome).toBe("precondition");
		expect(data.scrap).toBe(1000);
	});
});
