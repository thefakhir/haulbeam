// @haulbeam/utc-schedule: UTC calendar helpers, version lookup, slot boundaries, rules (fixed and
// re-pick), the look-ahead across a version switch, and golden picks from the independent
// Python reference (tools/py/ref_rng.py hash32 and pick_index over the same tables).
import {
	ScheduleVersion,
	inWindow,
	matchingRule,
	slotAt,
	slotIndex,
	slotKey,
	upcomingSlots,
	utcHour,
	utcWeekday,
	versionIndexAt,
} from "@haulbeam/utc-schedule";
import { describe, expect } from "./harness";

type Id = "clear" | "cryo" | "ion" | "meteor" | "solar" | "eclipse";

const BASE = [
	{ id: "clear" as Id, weight: 3700 },
	{ id: "cryo" as Id, weight: 1800 },
	{ id: "ion" as Id, weight: 1800 },
	{ id: "meteor" as Id, weight: 1500 },
	{ id: "solar" as Id, weight: 1200 },
	{ id: "eclipse" as Id, weight: 0 },
];
const PRIME = [
	{ id: "clear" as Id, weight: 0 },
	{ id: "cryo" as Id, weight: 2857 },
	{ id: "ion" as Id, weight: 2857 },
	{ id: "meteor" as Id, weight: 2381 },
	{ id: "solar" as Id, weight: 1905 },
	{ id: "eclipse" as Id, weight: 0 },
];
const RULES = [
	{ startHoursUtc: [14, 1], weekdaysUtc: [6, 0], fixed: "eclipse" as Id },
	{ startHoursUtc: [14, 1], table: PRIME },
];
const TEN: ScheduleVersion<Id> = { effectiveFrom: 0, slotSeconds: 600, windowSeconds: 240, table: BASE, rules: RULES };

// 2026-12-07 00:00:00 UTC, a Monday.
const MONDAY = 1796601600;

describe("UTC calendar", (it) => {
	it("1970-01-01 was a Thursday and 2026-12-07 a Monday", () => {
		expect(utcWeekday(0)).toBe(4);
		expect(utcWeekday(MONDAY)).toBe(1);
		expect(utcWeekday(MONDAY + 5 * 86400)).toBe(6);
		expect(utcWeekday(MONDAY + 6 * 86400 + 86399)).toBe(0);
	});
	it("reads the UTC hour", () => {
		expect(utcHour(MONDAY + 14 * 3600)).toBe(14);
		expect(utcHour(MONDAY + 14 * 3600 - 1)).toBe(13);
	});
	it("formats slot keys as prefix + decimal slot", () => {
		expect(slotKey("wx:", 2994396)).toBe("wx:2994396");
		expect(slotIndex(1796637780, 600)).toBe(2994396);
	});
});

describe("versionIndexAt", (it) => {
	const versions = [{ effectiveFrom: 0 }, { effectiveFrom: 1000 }, { effectiveFrom: 2000 }];
	it("takes the last version in force", () => {
		expect(versionIndexAt(versions, 0)).toBe(0);
		expect(versionIndexAt(versions, 999)).toBe(0);
		expect(versionIndexAt(versions, 1000)).toBe(1);
		expect(versionIndexAt(versions, 1999.5)).toBe(1);
		expect(versionIndexAt(versions, 5000)).toBe(2);
	});
	it("uses the first version before any takes effect", () => {
		expect(versionIndexAt([{ effectiveFrom: 500 }], 10)).toBe(0);
	});
});

describe("slotAt", (it) => {
	it("is pure: same time, same answer", () => {
		const a = slotAt([TEN], MONDAY + 1234, "wx:");
		const b = slotAt([TEN], MONDAY + 1234, "wx:");
		expect(a.id).toBe(b.id);
		expect(a.roll).toBe(b.roll);
		expect(a.slot).toBe(b.slot);
	});
	it("keeps a slot from its first second to just before the next", () => {
		const start = MONDAY + 600 * 7;
		const first = slotAt([TEN], start, "wx:");
		const last = slotAt([TEN], start + 599.999, "wx:");
		const nextSlot = slotAt([TEN], start + 600, "wx:");
		expect(first.start).toBe(start);
		expect(first.slot).toBe(last.slot);
		expect(first.id).toBe(last.id);
		expect(nextSlot.slot).toBe(first.slot + 1);
		expect(first.windowEnd).toBe(start + 240);
		expect(first.end).toBe(start + 600);
	});
	it("holds only inside the window", () => {
		const s = slotAt([TEN], MONDAY, "wx:");
		expect(inWindow(s, MONDAY)).toBe(true);
		expect(inWindow(s, MONDAY + 239.9)).toBe(true);
		expect(inWindow(s, MONDAY + 240)).toBe(false);
	});
	it("matches the Python reference for ten fixed slots", () => {
		// [unix time, slot, roll, pick] from tools/py/ref_rng.py over BASE / PRIME / RULES.
		const golden: Array<[number, number, number, Id]> = [
			[1796637780, 2994396, 1258, "clear"],
			[1796638380, 2994397, 8877, "solar"],
			[1796638980, 2994398, 1888, "clear"],
			[1796639580, 2994399, 9507, "solar"],
			[1796640180, 2994400, 6180, "ion"],
			[1796652000, 2994420, 3222, "ion"],
			[1796691600, 2994486, 8966, "solar"],
			[1797084000, 2995140, 4922, "eclipse"],
			[1797123900, 2995206, 1989, "eclipse"],
			[1797084600, 2995141, 2541, "clear"],
		];
		for (const [t, slot, roll, id] of golden) {
			const s = slotAt([TEN], t, "wx:");
			expect(s.slot).toBe(slot);
			expect(s.roll).toBe(roll);
			expect(s.id).toBe(id);
		}
	});
});

describe("rules", (it) => {
	it("prime-time slots never pick the zero-weight entry, weekend prime time is fixed", () => {
		for (let day = 0; day < 60; day++) {
			for (const hour of [1, 14]) {
				const t = MONDAY + day * 86400 + hour * 3600;
				const s = slotAt([TEN], t, "wx:");
				const weekend = utcWeekday(t) === 6 || utcWeekday(t) === 0;
				expect(s.rule).toBe(weekend ? 0 : 1);
				expect(s.id === "clear").toBe(false);
				expect(s.id === "eclipse").toBe(weekend);
			}
		}
	});
	it("applies only to the slot starting on the hour", () => {
		expect(matchingRule(RULES, MONDAY + 14 * 3600)).toBe(1);
		expect(matchingRule(RULES, MONDAY + 14 * 3600 + 600)).toBe(-1);
		expect(matchingRule(RULES, MONDAY + 13 * 3600)).toBe(-1);
		expect(matchingRule(RULES, MONDAY + 5 * 86400 + 3600)).toBe(0);
	});
});

describe("effective dates", (it) => {
	const SWITCH = MONDAY + 7 * 86400;
	const TWENTY: ScheduleVersion<Id> = { effectiveFrom: SWITCH, slotSeconds: 1200, windowSeconds: 360, table: BASE, rules: RULES };
	const versions = [TEN, TWENTY];
	it("switches slot length at the version's time", () => {
		const before = slotAt(versions, SWITCH - 1, "wx:");
		const after = slotAt(versions, SWITCH, "wx:");
		expect(before.version).toBe(0);
		expect(before.end).toBe(SWITCH);
		expect(after.version).toBe(1);
		expect(after.start).toBe(SWITCH);
		expect(after.end - after.start).toBe(1200);
		expect(after.windowEnd - after.start).toBe(360);
	});
	it("resolves each upcoming slot with the version in force at its start", () => {
		const t = SWITCH - 1800;
		const all = upcomingSlots(versions, t, "wx:", 10, () => true, 10);
		expect(all.size()).toBe(10);
		expect(all[0].start).toBe(SWITCH - 1200);
		expect(all[1].start).toBe(SWITCH - 600);
		expect(all[2].start).toBe(SWITCH);
		expect(all[2].version).toBe(1);
		expect(all[3].start).toBe(SWITCH + 1200);
		for (let i = 1; i < all.size(); i++) expect(all[i].start).toBe(all[i - 1].end);
	});
	it("skips filtered picks and stops at the look-ahead limit", () => {
		const nonClear = upcomingSlots([TEN], MONDAY, "wx:", 3, (id) => id !== "clear", 200);
		expect(nonClear.size()).toBe(3);
		for (const s of nonClear) expect(s.id === "clear").toBe(false);
		expect(upcomingSlots([TEN], MONDAY, "wx:", 3, () => false, 5).size()).toBe(0);
	});
});
