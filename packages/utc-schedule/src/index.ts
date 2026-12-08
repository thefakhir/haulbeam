// @haulbeam/utc-schedule: effective-dated slot schedules on the UTC clock.
// Time is cut into fixed slots (slot = floor(unixSeconds / slotSeconds)); each slot gets one entry
// from a basis-point table, picked by hash32(prefix + slot), so every server and every client
// that knows the time and the tables gets the same answer with no messages between them.
// A schedule is a list of versions, each with the time it takes effect; the version in force at
// time t is the last one whose effectiveFrom is at or before t. Rules can replace the pick for
// slots that start at given UTC hours (and, optionally, on given UTC weekdays).
// Pure: no Roblox services, no task library. Runs in Lune specs and in the game alike.
import { hash32, pickWeighted, rollFromHash } from "@haulbeam/rng";

export const SECONDS_PER_HOUR = 3600;
export const SECONDS_PER_DAY = 86400;

/** One entry of a basis-point table (weights sum to 10,000). */
export interface ScheduleEntry<Id extends string> {
	readonly id: Id;
	readonly weight: number;
}

/**
 * A rule for slots that start exactly at one of `startHoursUtc` (minute 0), and, when
 * `weekdaysUtc` is given, only on those UTC weekdays (0 = Sunday ... 6 = Saturday). The first
 * matching rule wins. A rule either names a fixed entry or re-picks from its own table with the
 * same hash roll.
 */
export interface SlotRule<Id extends string> {
	readonly startHoursUtc: ReadonlyArray<number>;
	readonly weekdaysUtc?: ReadonlyArray<number>;
	readonly fixed?: Id;
	readonly table?: ReadonlyArray<ScheduleEntry<Id>>;
}

/** One table version. slotSeconds must divide an hour, so slots line up with whole hours. */
export interface ScheduleVersion<Id extends string> {
	/** Unix seconds (UTC) when this version takes effect. */
	readonly effectiveFrom: number;
	readonly slotSeconds: number;
	/** The entry holds for the first windowSeconds of its slot; the rest of the slot is the fallback. */
	readonly windowSeconds: number;
	readonly table: ReadonlyArray<ScheduleEntry<Id>>;
	readonly rules: ReadonlyArray<SlotRule<Id>>;
}

/** What the schedule says about one slot. */
export interface ScheduledSlot<Id extends string> {
	/** Index of the version in force for this slot. */
	readonly version: number;
	readonly slot: number;
	/** Unix seconds. */
	readonly start: number;
	readonly windowEnd: number;
	readonly end: number;
	/** The entry picked for this slot (it holds from start to windowEnd). */
	readonly id: Id;
	/** Index of the rule that decided the pick, or -1 for the version's own table. */
	readonly rule: number;
	/** The basis-point roll (0..9999) the pick used. */
	readonly roll: number;
}

/** Day of the week in UTC for unix seconds t: 0 = Sunday ... 6 = Saturday (1970-01-01 was a Thursday). */
export function utcWeekday(t: number): number {
	return (math.floor(t / SECONDS_PER_DAY) + 4) % 7;
}

/** Hour of the day in UTC (0..23). */
export function utcHour(t: number): number {
	return math.floor((t % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
}

/** Seconds past the start of the UTC hour (0..3599). */
export function secondsIntoHour(t: number): number {
	return t % SECONDS_PER_HOUR;
}

/**
 * The index of the version in force at t: the last version whose effectiveFrom <= t. Versions are
 * in ascending effectiveFrom order. Before the first version takes effect, the first one is used.
 */
export function versionIndexAt(versions: ReadonlyArray<{ readonly effectiveFrom: number }>, t: number): number {
	if (versions.size() === 0) error("utc-schedule: no versions", 2);
	let index = 0;
	for (let i = 1; i < versions.size(); i++) {
		if (versions[i].effectiveFrom <= t) index = i;
		else break;
	}
	return index;
}

/** The slot index of t for a slot length. */
export function slotIndex(t: number, slotSeconds: number): number {
	return math.floor(t / slotSeconds);
}

/** The key hashed for a slot's pick: prefix followed by the slot index in decimal. */
export function slotKey(prefix: string, slot: number): string {
	return string.format("%s%d", prefix, slot);
}

function contains(list: ReadonlyArray<number>, value: number): boolean {
	for (const v of list) if (v === value) return true;
	return false;
}

/** The first rule that applies to a slot starting at `start`, or -1. */
export function matchingRule<Id extends string>(rules: ReadonlyArray<SlotRule<Id>>, start: number): number {
	if (secondsIntoHour(start) !== 0) return -1;
	const hour = utcHour(start);
	const weekday = utcWeekday(start);
	for (let i = 0; i < rules.size(); i++) {
		const rule = rules[i];
		if (!contains(rule.startHoursUtc, hour)) continue;
		if (rule.weekdaysUtc !== undefined && !contains(rule.weekdaysUtc, weekday)) continue;
		return i;
	}
	return -1;
}

/** The scheduled slot that contains t. */
export function slotAt<Id extends string>(
	versions: ReadonlyArray<ScheduleVersion<Id>>,
	t: number,
	prefix: string,
): ScheduledSlot<Id> {
	const version = versionIndexAt(versions, t);
	const v = versions[version];
	const slot = slotIndex(t, v.slotSeconds);
	const start = slot * v.slotSeconds;
	const roll = rollFromHash(hash32(slotKey(prefix, slot)));
	const rule = matchingRule(v.rules, start);
	let id: Id;
	if (rule >= 0 && v.rules[rule].fixed !== undefined) {
		id = v.rules[rule].fixed as Id;
	} else if (rule >= 0 && v.rules[rule].table !== undefined) {
		id = pickWeighted(v.rules[rule].table as ReadonlyArray<ScheduleEntry<Id>>, roll).id;
	} else {
		id = pickWeighted(v.table, roll).id;
	}
	return {
		version,
		slot,
		start,
		windowEnd: start + math.min(v.windowSeconds, v.slotSeconds),
		end: start + v.slotSeconds,
		id,
		rule,
		roll,
	};
}

/** True while t is inside the slot's window. */
export function inWindow(slot: { readonly start: number; readonly windowEnd: number }, t: number): boolean {
	return t >= slot.start && t < slot.windowEnd;
}

/**
 * The next `count` slots after the one containing t whose pick passes `keep`, looking at most
 * `maxSlots` slots ahead. Each slot is resolved with the version in force at its own start, so a
 * version switch inside the look-ahead is honoured. The slot containing t is not included.
 */
export function upcomingSlots<Id extends string>(
	versions: ReadonlyArray<ScheduleVersion<Id>>,
	t: number,
	prefix: string,
	count: number,
	keep: (id: Id) => boolean,
	maxSlots: number,
): Array<ScheduledSlot<Id>> {
	const out = new Array<ScheduledSlot<Id>>();
	let cursor = slotAt(versions, t, prefix).end;
	for (let i = 0; i < maxSlots && out.size() < count; i++) {
		const s = slotAt(versions, cursor, prefix);
		if (keep(s.id)) out.push(s);
		cursor = s.end;
	}
	return out;
}
