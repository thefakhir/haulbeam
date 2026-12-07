// Income maths: the dock rate, live accrual and offline income. Pure: no Roblox
// services. Rates are kept in basis points of Scrap per second (Scrap/s x 10000), so every
// multiplier is an integer and the order of steps matches the economy simulation in
// content/validate.ts, which proves every intermediate stays below 2^53.
import { mintScrap } from "@haulbeam/ledger";
import { variantTermBp } from "shared/collection/income";
import { EconomyConstants } from "shared/content/generated";
import { DockedBot, dockedBots } from "shared/fleet/fleet";
import { Bot, ProfileV1 } from "shared/profile/schema";
import { mutationTermBp } from "shared/weather/mutations";

/** Ledger sources added by slice 2. */
export const SOURCE_INCOME = "tow_income";
export const SOURCE_OFFLINE = "offline";
export const SOURCE_DEBUG = "debug_grant";

export const BP = 10000;

/** Longest stretch one accrual step may cover; a longer gap (a stalled server) is cut to this. */
export const MAX_ACCRUAL_SECONDS = 60;

/**
 * One bot's rate in bp of Scrap per second: base by rarity x size, then x the mutation term
 * (1 + the capped sum of bonuses), then x the variant term, flooring after each multiply.
 * Decommission adds the Core Shards last; the economy simulation in content/validate.ts
 * multiplies in the same order. A bot with no mutations earns exactly what it did before.
 */
export function botRateBp(bot: Bot, economy: EconomyConstants): number {
	const base = economy.baseByRarity[bot.rarity];
	if (base === undefined) return 0;
	const mutated = math.floor((base * bot.size * mutationTermBp(bot.muts)) / BP);
	return math.floor((mutated * variantTermBp(bot.variant)) / BP);
}

/** The dock rate: the sum over bots on pads. */
export function dockRateBp(data: ProfileV1, economy: EconomyConstants): number {
	return rateOf(dockedBots(data), economy);
}

export function rateOf(bots: ReadonlyArray<DockedBot>, economy: EconomyConstants): number {
	let total = 0;
	for (const d of bots) total += botRateBp(d.bot, economy);
	return total;
}

export interface Accrual {
	/** Whole Scrap earned in this step. */
	readonly scrap: number;
	/** Leftover below one Scrap, in basis points, carried to the next step. */
	readonly carryBp: number;
}

/** Live income for `seconds` at `rateBp`, with the leftover from the last step. */
export function accrue(carryBp: number, rateBp: number, seconds: number): Accrual {
	const dt = seconds === seconds ? math.clamp(seconds, 0, MAX_ACCRUAL_SECONDS) : 0;
	const total = carryBp + math.floor(rateBp * dt);
	const scrap = math.floor(total / BP);
	return { scrap, carryBp: total - scrap * BP };
}

/** Offline income for `secondsAway` at `rateBp`: offlineRateBp of the rate, capped in time. */
export function offlineEarnings(rateBp: number, secondsAway: number, economy: EconomyConstants): number {
	if (!(secondsAway > 0) || rateBp <= 0) return 0;
	const seconds = math.floor(math.min(secondsAway, economy.offlineCapSeconds));
	const scrap = math.floor((rateBp * seconds) / BP);
	return math.floor((scrap * economy.offlineRateBp) / BP);
}

export interface OfflineResult {
	/** Scrap added to the pending claim. */
	readonly added: number;
	readonly secondsAway: number;
}

/**
 * At load: add the income earned while away to the pending claim. lastSeenBefore is the saved
 * lastSeen (0 for a new profile, which earns nothing). The pending amount never shrinks here, and
 * never grows past one full cap at the current rate, so leaving without claiming loses nothing
 * and rejoining many times cannot stack more than one cap.
 */
export function applyOffline(
	data: ProfileV1,
	lastSeenBefore: number,
	nowUnix: number,
	rateBp: number,
	economy: EconomyConstants,
): OfflineResult {
	const secondsAway = lastSeenBefore > 0 ? math.max(0, nowUnix - lastSeenBefore) : 0;
	const earned = offlineEarnings(rateBp, secondsAway, economy);
	const cap = math.max(data.offlinePending, offlineEarnings(rateBp, economy.offlineCapSeconds, economy));
	const pending = math.min(data.offlinePending + earned, cap);
	const added = pending - data.offlinePending;
	data.offlinePending = pending;
	return { added, secondsAway };
}

/**
 * The offline claim: mints the pending amount through the ledger (source "offline") and clears
 * it. Returns the amount, or 0 when there was nothing to claim (or the mint was refused).
 */
export function claimOffline(data: ProfileV1): number {
	const amount = data.offlinePending;
	if (amount <= 0) return 0;
	if (!mintScrap(data, SOURCE_OFFLINE, amount)) return 0;
	data.offlinePending = 0;
	return amount;
}
