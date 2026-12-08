// The Daily Derelict reward: once per UTC date, Scrap by Beam Power (ledger source "daily"), the
// Derelict Signal (the next tow reboots with Echo, soulbound), the streak and its stamps, and the
// personal bests. Pure: no Roblox services; dates come in as "yyyymmdd" keys and day numbers.
//
// - Once per date: the profile keeps the rewarded dates of the last REWARD_WINDOW_DAYS days. A
//   finish for a date already in that set, or for a date older than the window (which the set
//   can no longer vouch for), pays nothing. The date is the course's date, not the clock at the
//   finish: a runner still on yesterday's course after 00:00 UTC earns yesterday's reward.
// - Streak: a reward the day after the last streak day adds one. A gap of missed days drops one
//   stamp tier per missed day (to the next lower stamp's day count, or 0 below the first), then
//   adds one. A late reward for a date before the last streak day leaves the streak alone. A
//   Practice Day pays like any other day and keeps the streak going (no streak loss).
// - Stamps: reaching a tier's day count earns its stamp (and its beam trail) for good.
import { mintScrap } from "@haulbeam/ledger";
import { BOLT9 } from "shared/content/generatedBolt9";
import { DailyState, emptyDailyState } from "shared/profile/schema";
import type { LedgerBook } from "@haulbeam/ledger";
import { RewardSummary } from "./contract";
import { dateKeyOfDay, dayOfDateKey } from "./date";

/** Ledger source of the daily Scrap. */
export const SOURCE_DAILY = "daily";
/** Rewarded dates are kept for this many days (today and the two before). */
export const REWARD_WINDOW_DAYS = 3;
/** Personal bests are kept for this many dates. */
export const PB_KEEP_DATES = 14;

/** The part of a profile the reward reads and writes. */
export interface RewardHolder {
	scrap: number;
	ledger: LedgerBook;
	beamPower: number;
	daily: DailyState;
}

export type ClaimRefusal = "rewarded" | "too_old" | "future" | "bad_date" | "mint_failed";

export type ClaimResult =
	| {
			readonly ok: true;
			readonly scrap: number;
			readonly streak: number;
			/** Stamps earned by this reward (day counts), lowest first. */
			readonly newStamps: ReadonlyArray<number>;
	  }
	| { readonly ok: false; readonly reason: ClaimRefusal };

function isWhole(v: unknown): v is number {
	return typeIs(v, "number") && v === v && v >= 0 && v % 1 === 0 && v < 2 ** 53;
}

/** A loaded daily value made safe to use: lists of the right types, whole numbers. */
export function normalizeDailyState(value: unknown): DailyState {
	const out = emptyDailyState();
	if (!typeIs(value, "table")) return out;
	const t = value as Record<string, unknown>;
	if (typeIs(t.rewardedDates, "table")) {
		for (const d of t.rewardedDates as Array<unknown>) {
			if (typeIs(d, "string") && dayOfDateKey(d) !== undefined && !out.rewardedDates.includes(d)) out.rewardedDates.push(d);
		}
	}
	if (isWhole(t.streak)) out.streak = t.streak;
	if (typeIs(t.lastStreakDate, "string") && dayOfDateKey(t.lastStreakDate) !== undefined) out.lastStreakDate = t.lastStreakDate;
	if (typeIs(t.stamps, "table")) {
		for (const s of t.stamps as Array<unknown>) if (isWhole(s) && !out.stamps.includes(s)) out.stamps.push(s);
	}
	if (typeIs(t.pb, "table")) {
		for (const [k, v] of pairs(t.pb as Record<string, unknown>)) {
			if (typeIs(k, "string") && dayOfDateKey(k) !== undefined && isWhole(v) && v > 0) out.pb[k] = v;
		}
	}
	out.signalPending = t.signalPending === true;
	return out;
}

/** Daily Scrap for a Beam Power: the highest tier reached, capped. */
export function scrapFor(beamPower: number): number {
	let scrap = 0;
	for (const t of BOLT9.reward.scrapTiers) if (beamPower >= t.minBeamPower) scrap = t.scrap;
	return math.min(scrap, BOLT9.reward.capScrap);
}

/** The streak after `missed` missed days: one stamp tier lower per missed day, never below 0. */
export function dropStreak(streak: number, missed: number): number {
	let s = streak;
	for (let i = 0; i < missed && s > 0; i++) {
		// The tier the streak is in, then one below it.
		let below = 0;
		let tierDays = 0;
		for (const t of BOLT9.streakTiers) {
			if (s >= t.days) {
				below = tierDays;
				tierDays = t.days;
			}
		}
		s = tierDays === 0 ? 0 : below;
	}
	return s;
}

/** The streak after a reward for day `day`, from the stored streak and last streak day. */
export function streakAfter(daily: DailyState, day: number): number {
	const last = daily.lastStreakDate !== undefined ? dayOfDateKey(daily.lastStreakDate) : undefined;
	if (last === undefined) return 1;
	if (day <= last) return daily.streak; // a late reward for an earlier date
	return dropStreak(daily.streak, day - last - 1) + 1;
}

/** Drops rewarded dates and personal bests that fell out of their windows. */
export function pruneDaily(daily: DailyState, today: number): void {
	const keep = new Array<string>();
	for (const d of daily.rewardedDates) {
		const n = dayOfDateKey(d);
		if (n !== undefined && n > today - REWARD_WINDOW_DAYS && n <= today) keep.push(d);
	}
	daily.rewardedDates = keep;
	const pbDates = new Array<string>();
	for (const [d] of pairs(daily.pb)) pbDates.push(d);
	// Sort newest first ("yyyymmdd" compares as text), keep PB_KEEP_DATES.
	pbDates.sort((a, b) => a > b);
	for (let i = PB_KEEP_DATES; i < pbDates.size(); i++) delete daily.pb[pbDates[i]];
}

/** Why a finish for `date` would pay nothing on `today`, or undefined when it would pay. */
export function claimRefusal(daily: DailyState, date: string, today: number): ClaimRefusal | undefined {
	const day = dayOfDateKey(date);
	if (day === undefined) return "bad_date";
	if (day > today) return "future";
	if (day <= today - REWARD_WINDOW_DAYS) return "too_old";
	if (daily.rewardedDates.includes(date)) return "rewarded";
	return undefined;
}

/**
 * Pays the daily reward for a finish on `date`'s course, on UTC day `today`. Changes nothing when
 * refused. The caller holds the player's economy lock and has checked the profile is not frozen.
 */
export function claimDailyReward(holder: RewardHolder, date: string, today: number): ClaimResult {
	const daily = holder.daily;
	pruneDaily(daily, today);
	const refusal = claimRefusal(daily, date, today);
	if (refusal !== undefined) return { ok: false, reason: refusal };
	const day = dayOfDateKey(date)!;
	const scrap = scrapFor(holder.beamPower);
	if (scrap > 0 && !mintScrap(holder, SOURCE_DAILY, scrap)) return { ok: false, reason: "mint_failed" };
	daily.rewardedDates.push(date);
	const streak = streakAfter(daily, day);
	const last = daily.lastStreakDate !== undefined ? dayOfDateKey(daily.lastStreakDate) : undefined;
	if (last === undefined || day > last) {
		daily.streak = streak;
		daily.lastStreakDate = dateKeyOfDay(day);
	}
	const newStamps = new Array<number>();
	for (const t of BOLT9.streakTiers) {
		if (daily.streak >= t.days && !daily.stamps.includes(t.days)) {
			daily.stamps.push(t.days);
			newStamps.push(t.days);
		}
	}
	daily.signalPending = true;
	return { ok: true, scrap, streak: daily.streak, newStamps };
}

/** Records a finish time; returns true when it is a new personal best for that date. */
export function recordPersonalBest(daily: DailyState, date: string, timeMs: number, today: number): boolean {
	if (dayOfDateKey(date) === undefined || !isWhole(timeMs) || timeMs <= 0) return false;
	const best = daily.pb[date];
	const better = best === undefined || timeMs < best;
	if (better) daily.pb[date] = timeMs;
	pruneDaily(daily, today);
	return better && daily.pb[date] === timeMs;
}

/** The trail ids of the stamps earned, in tier order. */
export function earnedTrails(daily: DailyState): Array<string> {
	const out = new Array<string>();
	for (const t of BOLT9.streakTiers) if (daily.stamps.includes(t.days)) out.push(t.trail);
	return out;
}

/** The trail a player wears: the highest stamp's, or undefined with none. */
export function wornTrail(daily: DailyState): string | undefined {
	const trails = earnedTrails(daily);
	return trails[trails.size() - 1];
}

/** The profile side of a finish: the best time, and the reward or why none was paid. */
export interface FinishSettlement {
	readonly bestMs: number;
	readonly newBest: boolean;
	readonly reward?: RewardSummary;
	/** Why nothing was paid: "frozen" or a ClaimRefusal. */
	readonly unpaid?: string;
}

/**
 * Settles a finish of `date`'s course in `timeMs` on UTC day `today`: the personal best, then the
 * daily reward (claimDailyReward). A frozen profile is not written at all (no best time, no
 * reward). reward.signal is true when this reward armed the Signal, false when one was already
 * waiting (Signals do not stack: the next tow carries one Echo either way). The caller holds the
 * player's economy lock; nothing yields.
 */
export function settleFinish(holder: RewardHolder, frozen: boolean, date: string, today: number, timeMs: number): FinishSettlement {
	if (frozen) return { bestMs: normalizeDailyState(holder.daily).pb[date] ?? timeMs, newBest: false, unpaid: "frozen" };
	holder.daily = normalizeDailyState(holder.daily);
	const daily = holder.daily;
	const waiting = daily.signalPending;
	const newBest = recordPersonalBest(daily, date, timeMs, today);
	const bestMs = daily.pb[date] ?? timeMs;
	const claim = claimDailyReward(holder, date, today);
	if (!claim.ok) return { bestMs, newBest, unpaid: claim.reason };
	return { bestMs, newBest, reward: { scrap: claim.scrap, signal: !waiting, streak: claim.streak, newStamps: claim.newStamps } };
}
