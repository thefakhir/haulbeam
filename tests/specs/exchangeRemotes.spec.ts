// The Sell and ExchangeView remotes: payload parsing (malformed payloads are rejected and counted),
// floods dropped silently, real GUID bot uids accepted, and Sell runs under the economy mutex.
import { isBotUid, parseSell } from "shared/exchange/contract";
import { dispatchRemote } from "shared/net/dispatch";
import { RemoteGuardState } from "shared/net/guard";
import { EconomyMutex } from "shared/net/mutex";
import { CLIENT_REMOTES, ExchangeView, MAX_STRING_LENGTH, Sell } from "shared/net/remotes";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 2002;
/** The shape HttpService:GenerateGUID(false) returns: 36 characters. */
const GUID = "0F8FAD5B-D9CB-469F-A165-70867728950E";
/** A board slot of December 2026 (unix seconds / 1800). */
const SLOT = 998136;

describe("Sell payloads", (it) => {
	it("accepts an order sale and a Salvage with a real GUID uid", () => {
		const guard = new RemoteGuardState(new FakeClock());
		const order = guard.check(USER, Sell, ["order", GUID, 2, SLOT]);
		expect(
			order.verdict === "accept" &&
				order.args[0].kind === "order" &&
				order.args[0].uid === GUID &&
				order.args[0].orderIndex === 2 &&
				order.args[0].slot === SLOT,
		).toBe(true);
		const clock = new FakeClock();
		const g2 = new RemoteGuardState(clock);
		const sv = g2.check(USER, Sell, ["salvage", GUID]);
		expect(sv.verdict === "accept" && sv.args[0].kind === "salvage").toBe(true);
	});
	it("bot uids may be longer than MAX_STRING_LENGTH (GUIDs are 36) but no longer than 36", () => {
		expect(GUID.size() > MAX_STRING_LENGTH).toBe(true);
		expect(isBotUid(GUID)).toBe(true);
		expect(isBotUid(GUID + "A")).toBe(false);
		expect(isBotUid("")).toBe(false);
		expect(isBotUid("b1")).toBe(true);
		expect(isBotUid("{0F8FAD5B}")).toBe(false);
		expect(isBotUid("a b")).toBe(false);
	});
	it("rejects malformed payloads and counts each as a strike", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const bad: Array<Array<unknown>> = [
			[],
			["order"],
			["order", GUID],
			["order", GUID, 1],
			["order", GUID, -1, SLOT],
			["order", GUID, 8, SLOT],
			["order", GUID, 1.5, SLOT],
			["order", GUID, 0 / 0, SLOT],
			["order", GUID, "1", SLOT],
			["order", GUID, 1, -1],
			["order", GUID, 1, 2.5],
			["order", GUID, 1, 0 / 0],
			["order", GUID, 1, math.huge],
			["order", GUID, 1, 2 ** 32],
			["order", GUID, 1, "998000"],
			["order", GUID, 1, SLOT, "extra"],
			["salvage"],
			["salvage", GUID, 0],
			["salvage", 12],
			["sell", GUID],
			["salvage", string.rep("A", 37)],
			[{}, GUID],
		];
		let rejects = 0;
		for (const args of bad) {
			const r = guard.check(USER, Sell, args);
			clock.advance(1);
			if (r.verdict === "reject") rejects += 1;
		}
		expect(rejects).toBe(bad.size());
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("parseSell never sends an amount or price through", () => {
		const parsed = parseSell(["order", GUID, 0, SLOT]);
		expect(parsed !== undefined && (parsed[0] as unknown as { scrap?: number }).scrap === undefined).toBe(true);
	});
	it("ExchangeView takes no arguments", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(USER, ExchangeView, []).verdict).toBe("accept");
		clock.advance(1);
		expect(guard.check(USER, ExchangeView, [1]).verdict).toBe("reject");
	});
});

describe("Sell rate limit", (it) => {
	it("drops a flood silently: 1,000 calls in a second pass at most the burst, with no strikes or kick", () => {
		const guard = new RemoteGuardState(new FakeClock());
		let accepted = 0;
		let dropped = 0;
		let other = 0;
		for (let i = 0; i < 1000; i++) {
			const r = guard.check(USER, Sell, ["salvage", GUID]);
			if (r.verdict === "accept") accepted += 1;
			else if (r.verdict === "drop") dropped += 1;
			else other += 1;
		}
		expect(accepted).toBe(Sell.burst);
		expect(dropped).toBe(1000 - Sell.burst);
		expect(other).toBe(0);
		expect(guard.strikeCount(USER)).toBe(0);
	});
	it("refills at 1 per second", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (let i = 0; i < Sell.burst; i++) guard.check(USER, Sell, ["salvage", GUID]);
		expect(guard.check(USER, Sell, ["salvage", GUID]).verdict).toBe("drop");
		clock.advance(1);
		expect(guard.check(USER, Sell, ["salvage", GUID]).verdict).toBe("accept");
	});
});

describe("Sell dispatch", (it) => {
	it("is declared once, as an economy remote that needs a loaded, unfrozen profile", () => {
		let count = 0;
		for (const spec of CLIENT_REMOTES) if (spec.name === Sell.name) count += 1;
		expect(count).toBe(1);
		expect(Sell.economy).toBe(true);
		expect(Sell.preconditions.includes("profileLoaded")).toBe(true);
		expect(Sell.preconditions.includes("notFrozen")).toBe(true);
		expect(Sell.ratePerSecond).toBe(1);
	});
	it("refuses a second sale while one is running for the same player", () => {
		const mutex = new EconomyMutex();
		let inner = "";
		const outer = dispatchRemote(Sell, USER, () => true, mutex, () => {
			inner = dispatchRemote(Sell, USER, () => true, mutex, () => {});
		});
		expect(outer).toBe("ran");
		expect(inner).toBe("busy");
	});
	it("does not run the handler when a precondition fails (frozen economy)", () => {
		let ran = false;
		const out = dispatchRemote(Sell, USER, (c) => c !== "notFrozen", new EconomyMutex(), () => {
			ran = true;
		});
		expect(out).toBe("precondition");
		expect(ran).toBe(false);
	});
});
