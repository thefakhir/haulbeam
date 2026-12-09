// Evicting a bot from a dock pad, so a better one can land there without the Dock Pads upgrade.
// The bot is destroyed: it leaves the profile's bots and its pad, and the ledger counts a bot
// burn under the "evict" sink, in the same step. No Scrap comes back (KZ-4 Salvage is the way to
// turn a bot into Scrap). Anything kept about bots ever owned (the Registry) is not touched.
// A soulbound bot (an Echo bot from the Derelict Signal) may be evicted too, after a second
// confirm: it is never sold, listed or gifted, but without a way off its pad a daily player's
// Echo bots would fill every pad for good. Pure: no Roblox services.
import { burnBot } from "@haulbeam/ledger";
import { Bot, ProfileV1 } from "shared/profile/schema";

/** The ledger sink an eviction burns its bot into. */
export const EVICT_SINK = "evict";

/**
 * Why a bot cannot be evicted:
 * - frozen: the ledger check froze this profile's economy;
 * - missing: no bot with this uid in the profile;
 * - not_docked: the bot is in storage, not on a pad (only pads are evicted from);
 * - listed: on a player stall (a listing owns it until it settles).
 * A soulbound bot is not refused: the dialog asks a second time for it (needsSecondConfirm).
 */
export type EvictRefusal = "frozen" | "missing" | "not_docked" | "listed";

export type EvictResult =
	| { readonly ok: true; readonly bot: Bot; readonly pad: number }
	| { readonly ok: false; readonly reason: EvictRefusal };

/** Checks that bot `uid` may be evicted. Changes nothing. */
export function canEvict(data: ProfileV1, uid: string): EvictResult {
	if (data.frozenReason !== undefined) return { ok: false, reason: "frozen" };
	const bot = data.bots[uid];
	if (bot === undefined) return { ok: false, reason: "missing" };
	const pad = data.docked.indexOf(uid);
	if (pad < 0) return { ok: false, reason: "not_docked" };
	if (bot.state !== "owned") return { ok: false, reason: "listed" };
	return { ok: true, bot, pad };
}

/**
 * Evicts bot `uid` from its pad: the bot is removed and burned through the ledger. The bot on the
 * last pad moves into the freed pad, so at most one bot moves and the free pad is the last one,
 * where the next docked wreck lands. Stored bots stay in storage: the pad is kept free for the
 * next dock. Returns the refusal, with nothing changed, when canEvict refuses.
 */
export function evictBot(data: ProfileV1, uid: string): EvictResult {
	const verdict = canEvict(data, uid);
	if (!verdict.ok) return verdict;
	delete data.bots[uid];
	const last = data.docked.pop();
	if (last !== undefined && last !== uid) data.docked[verdict.pad] = last;
	burnBot(data, EVICT_SINK);
	return verdict;
}

// ---- The evict dialog's words (pure, so specs can read them) ------------------------------

/** Rarity rank (shared/collection/catalog rarityRank) from which a second confirm is asked: Epic. */
export const SECOND_CONFIRM_FROM_RANK = 3;

/**
 * True when evicting a bot needs a second confirm: Epic or better, or soulbound (an Echo bot can
 * never be caught again).
 */
export function needsSecondConfirm(rank: number, bound = false): boolean {
	return bound || rank >= SECOND_CONFIRM_FROM_RANK;
}

/** What the confirm dialogs say. rateText is the bot's income, e.g. "+12 Scrap/s". */
export interface EvictWords {
	readonly title: string;
	readonly body: string;
	readonly confirm: string;
}

export function evictConfirmWords(name: string, rarity: string, rateText: string): EvictWords {
	return {
		title: `Evict ${name}?`,
		body: `${name} (${rarity}) earns ${rateText} on its pad. Evicting destroys it for good, with no Scrap back, and frees the pad for your next catch.`,
		confirm: "EVICT",
	};
}

export function evictSecondWords(name: string, rarity: string, bound = false): EvictWords {
	return {
		title: "Are you sure?",
		body: bound
			? `${name} is a soulbound Echo bot (${rarity}). Echo comes only from the daily Signal; once evicted this bot cannot be brought back.`
			: `${name} is ${rarity}. Once evicted it cannot be brought back.`,
		confirm: "EVICT FOR GOOD",
	};
}

/** The line the dock panel shows after the server answers. */
export function evictResultText(ok: boolean, name: string, reason: string): string {
	if (ok) return `${name} evicted. The pad is free for your next catch.`;
	switch (reason) {
		case "frozen":
			return "Your account is being checked; evicting is paused.";
		case "listed":
			return `${name} is listed for sale and cannot be evicted.`;
		default:
			return `${name} is no longer on a pad.`;
	}
}
