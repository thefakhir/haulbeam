// The one guard every bot-consuming operation goes through: assertOwnedAndFree, then the burn.
// KZ-4 fills and Salvage use it now; Decommission, favourites and player listings use it when
// they ship, adding their own refusals here (a favourited bot, a pending trade) so no consumer
// can skip one. Pure: no Roblox services.
import { burnBot } from "@haulbeam/ledger";
import { Bot, ProfileV1 } from "shared/profile/schema";

/**
 * Why a bot cannot be consumed:
 * - missing: no bot with this uid in the profile (sold already, or never owned);
 * - listed: on a player stall (a listing owns it until it settles);
 * - bound: soulbound (Echo from the daily); never sold, listed or gifted.
 */
export type NotFreeReason = "missing" | "listed" | "bound";

export type OwnedAndFree = { readonly ok: true; readonly bot: Bot } | { readonly ok: false; readonly reason: NotFreeReason };

/** Checks that the profile owns the bot and nothing else holds it. Changes nothing. */
export function assertOwnedAndFree(data: ProfileV1, uid: string): OwnedAndFree {
	const bot = data.bots[uid];
	if (bot === undefined) return { ok: false, reason: "missing" };
	if (bot.state !== "owned") return { ok: false, reason: "listed" };
	if (bot.bound) return { ok: false, reason: "bound" };
	return { ok: true, bot };
}

/**
 * Destroys a bot that assertOwnedAndFree accepted: it leaves the profile's bots and its pad, and
 * the ledger counts the burn under `sink`, in the same step. Returns the bot, or undefined (and
 * changes nothing) when the guard refuses. The caller must not yield between its own checks and
 * this call.
 */
export function consumeBot(data: ProfileV1, uid: string, sink: string): Bot | undefined {
	const guard = assertOwnedAndFree(data, uid);
	if (!guard.ok) return undefined;
	delete data.bots[uid];
	const pad = data.docked.indexOf(uid);
	if (pad >= 0) data.docked.remove(pad);
	burnBot(data, sink);
	return guard.bot;
}
