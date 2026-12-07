// Fleet rules: rebooting a docked wreck into a bot, pads and storage. Pure: no Roblox services.
// Every new bot goes through the ledger (mintBot) in the same step it is added.
import { mintBot } from "@haulbeam/ledger";
import { PlaceholderRolls } from "shared/content/generated";
import { IdSource } from "shared/ids";
import { Bot, ProfileV1, botCount } from "shared/profile/schema";

export interface FleetCaps {
	readonly padCount: number;
	readonly storageCap: number;
}

export interface DockedBot {
	readonly uid: string;
	readonly bot: Bot;
	readonly pad: number;
}

export type RebootResult =
	| { readonly ok: true; readonly uid: string; readonly placed: "pad" | "storage"; readonly pad?: number }
	| { readonly ok: false; readonly reason: "storage_full" };

/** Beam Power each tow adds (PLAN 1.3: +1 per tow; slice 3 scales it by mass band). */
export const BEAM_POWER_PER_TOW = 1;

/** True when there is room for one more bot. */
export function canReboot(data: ProfileV1, caps: FleetCaps): boolean {
	return botCount(data) < caps.storageCap;
}

/** The bot the placeholder rolls give (fixed until slice 4). */
export function placeholderBot(rolls: PlaceholderRolls): Bot {
	return {
		model: rolls.model,
		rarity: rolls.rarity,
		size: rolls.sizeBp,
		muts: [],
		variant: rolls.variant,
		bound: false,
		state: "owned",
		origin: "tow",
	};
}

/** A fresh uid; on a collision with an existing key it draws again (re-key, PLAN 2.2). */
export function freshUid(data: ProfileV1, ids: IdSource): string {
	for (let attempt = 0; attempt < 16; attempt++) {
		const uid = ids.next();
		if (data.bots[uid] === undefined) return uid;
	}
	error("could not draw a free bot uid");
}

/**
 * A docked wreck reboots into a bot: mint it through the ledger, put it on the first free pad or
 * in storage, and add Beam Power for the tow. Refused, with nothing changed, when storage is full.
 */
export function rebootBot(data: ProfileV1, bot: Bot, ids: IdSource, caps: FleetCaps): RebootResult {
	if (!canReboot(data, caps)) return { ok: false, reason: "storage_full" };
	const uid = freshUid(data, ids);
	mintBot(data);
	data.bots[uid] = bot;
	data.beamPower += BEAM_POWER_PER_TOW;
	pruneDocked(data, caps);
	if (data.docked.size() < caps.padCount) {
		data.docked.push(uid);
		return { ok: true, uid, placed: "pad", pad: data.docked.size() - 1 };
	}
	return { ok: true, uid, placed: "storage" };
}

/** Drops pad entries that no longer name a bot, duplicates, and any past the pad count. */
export function pruneDocked(data: ProfileV1, caps: FleetCaps): void {
	const seen = new Set<string>();
	const kept = new Array<string>();
	for (const uid of data.docked) {
		if (seen.has(uid) || data.bots[uid] === undefined || kept.size() >= caps.padCount) continue;
		seen.add(uid);
		kept.push(uid);
	}
	data.docked = kept;
}

/** The bots on pads, in pad order. Listed bots earn nothing and are skipped. */
export function dockedBots(data: ProfileV1): Array<DockedBot> {
	const out = new Array<DockedBot>();
	data.docked.forEach((uid, pad) => {
		const bot = data.bots[uid];
		if (bot !== undefined && bot.state === "owned") out.push({ uid, bot, pad });
	});
	return out;
}
