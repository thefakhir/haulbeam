// The guard for selling or scrapping a bot: assertOwnedAndFree, then the burn. KZ-4 fills and
// Salvage use it now; Decommission, favourites and player listings use it when they ship, adding
// their own refusals here (a favourited bot, a pending trade) so no seller can skip one. Evicting
// a bot from its pad has its own checks in shared/fleet/evict: it refuses a listed bot but, unlike
// a sale, takes a soulbound one (destroyed for nothing, after a second confirm).
// Pure: no Roblox services.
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
	freePad(data, uid);
	burnBot(data, sink);
	return guard.bot;
}

/**
 * Takes a consumed bot off its pad without moving the bots on the other pads: the first stored
 * bot (in uid order, as fillPads takes them) steps onto the freed pad; with none stored, the bot
 * on the last pad moves over, so at most one bot moves and the dock stays without gaps.
 */
function freePad(data: ProfileV1, uid: string): void {
	const pad = data.docked.indexOf(uid);
	if (pad < 0) return;
	const onPad = new Set<string>(data.docked);
	let stored: string | undefined;
	for (const [other, bot] of pairs(data.bots)) {
		if (bot.state !== "owned" || onPad.has(other)) continue;
		if (stored === undefined || other < stored) stored = other;
	}
	if (stored !== undefined) {
		data.docked[pad] = stored;
		return;
	}
	const last = data.docked.pop();
	if (last !== undefined && pad < data.docked.size()) data.docked[pad] = last;
}
