// Income maths: the dock rate, live accrual with its carry, offline income (50%, 8 h cap) and the
// offline claim through the ledger, including leave-and-rejoin without loss or double claims.
// Run: scripts/test-file.sh tests/specs/income.spec.ts
import { audit } from "@haulbeam/ledger";
import { ECONOMY, EconomyConstants } from "shared/content/generated";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import {
	BP,
	MAX_ACCRUAL_SECONDS,
	SOURCE_OFFLINE,
	accrue,
	applyOffline,
	botRateBp,
	claimOffline,
	dockRateBp,
	offlineEarnings,
} from "shared/economy/income";
import { placeholderBot, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { Bot, ProfileV1, botCount, newProfile } from "shared/profile/schema";
import { describe, expect } from "./harness";

const CAPS = { padCount: 6, storageCap: 300 };
const BASE_C = ECONOMY.baseByRarity.C;

function fleetOf(n: number): ProfileV1 {
	const data = newProfile();
	const ids = new CountingIds("b");
	for (let i = 0; i < n; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
	return data;
}

describe("dock rate", (it) => {
	it("is base by rarity x size", () => {
		const bot: Bot = { ...placeholderBot(PLACEHOLDER_ROLLS), rarity: "R", size: 15000 };
		expect(botRateBp(bot, ECONOMY)).toBe(ECONOMY.baseByRarity.R * 15000);
	});
	it("counts only bots on pads", () => {
		expect(dockRateBp(fleetOf(4), ECONOMY)).toBe(4 * BASE_C * BP);
		// 8 bots: 6 on pads, 2 in storage.
		const eight = fleetOf(8);
		expect(eight.docked.size()).toBe(6);
		expect(dockRateBp(eight, ECONOMY)).toBe(6 * BASE_C * BP);
	});
	it("skips listed bots", () => {
		const data = fleetOf(2);
		data.bots[data.docked[0]].state = "listed";
		expect(dockRateBp(data, ECONOMY)).toBe(BASE_C * BP);
	});
});

describe("live accrual", (it) => {
	it("earns whole Scrap and carries the rest", () => {
		// 1.5 Scrap per second.
		let carry = 0;
		let total = 0;
		for (let i = 0; i < 10; i++) {
			const step = accrue(carry, 15000, 1);
			carry = step.carryBp;
			total += step.scrap;
		}
		expect(total).toBe(15);
		expect(carry).toBe(0);
		const half = accrue(0, 15000, 1);
		expect(half.scrap).toBe(1);
		expect(half.carryBp).toBe(5000);
	});
	it("ignores negative and NaN time and caps a long stall", () => {
		expect(accrue(0, 10000, -5).scrap).toBe(0);
		expect(accrue(0, 10000, 0 / 0).scrap).toBe(0);
		expect(accrue(0, 10000, 3600).scrap).toBe(MAX_ACCRUAL_SECONDS);
	});
});

describe("offline income", (it) => {
	it("is 50% of the rate, capped at 8 hours", () => {
		const rate = 6 * BASE_C * BP;
		expect(offlineEarnings(rate, 3600, ECONOMY)).toBe(math.floor((6 * BASE_C * 3600) / 2));
		const cap = offlineEarnings(rate, ECONOMY.offlineCapSeconds, ECONOMY);
		expect(offlineEarnings(rate, 10 * ECONOMY.offlineCapSeconds, ECONOMY)).toBe(cap);
	});
	it("earns nothing with no bots, no time, or a clock that went backwards", () => {
		expect(offlineEarnings(0, 3600, ECONOMY)).toBe(0);
		expect(offlineEarnings(10000, 0, ECONOMY)).toBe(0);
		expect(offlineEarnings(10000, -100, ECONOMY)).toBe(0);
		expect(offlineEarnings(10000, 0 / 0, ECONOMY)).toBe(0);
	});
	it("a new profile (lastSeen 0) gets nothing", () => {
		const data = fleetOf(6);
		expect(applyOffline(data, 0, 1_800_000_000, dockRateBp(data, ECONOMY), ECONOMY).added).toBe(0);
		expect(data.offlinePending).toBe(0);
	});
	it("claiming mints through the ledger once and clears the pending amount", () => {
		const data = fleetOf(6);
		const rate = dockRateBp(data, ECONOMY);
		const r = applyOffline(data, 1000, 1000 + 7200, rate, ECONOMY);
		expect(r.secondsAway).toBe(7200);
		expect(r.added > 0).toBe(true);
		const amount = claimOffline(data);
		expect(amount).toBe(r.added);
		expect(data.scrap).toBe(amount);
		expect(data.ledger.minted[SOURCE_OFFLINE]).toBe(amount);
		expect(data.offlinePending).toBe(0);
		expect(claimOffline(data)).toBe(0);
		expect(data.scrap).toBe(amount);
		expect(audit(data, botCount(data)).ok).toBe(true);
	});
	it("leaving without claiming keeps the amount; rejoining cannot stack past one cap", () => {
		const data = fleetOf(6);
		const rate = dockRateBp(data, ECONOMY);
		const cap = offlineEarnings(rate, ECONOMY.offlineCapSeconds, ECONOMY);
		applyOffline(data, 1000, 1000 + 3600, rate, ECONOMY);
		const first = data.offlinePending;
		// Left without claiming, came back an hour later: it adds up.
		applyOffline(data, 1000 + 3600, 1000 + 7200, rate, ECONOMY);
		expect(data.offlinePending).toBe(2 * first);
		// Many long absences: never more than one cap.
		for (let i = 0; i < 5; i++) applyOffline(data, 1000, 1000 + 2 * ECONOMY.offlineCapSeconds, rate, ECONOMY);
		expect(data.offlinePending).toBe(cap);
	});
	it("never shrinks a pending amount when the rate drops", () => {
		const data = fleetOf(6);
		applyOffline(data, 1000, 1000 + 3600, dockRateBp(data, ECONOMY), ECONOMY);
		const before = data.offlinePending;
		applyOffline(data, 1000, 1000 + 3600, 0, ECONOMY);
		expect(data.offlinePending).toBe(before);
	});
	it("uses the content numbers: 50% for at most 8 hours", () => {
		const economy: EconomyConstants = ECONOMY;
		expect(economy.offlineRateBp).toBe(5000);
		expect(economy.offlineCapSeconds).toBe(8 * 3600);
	});
});
