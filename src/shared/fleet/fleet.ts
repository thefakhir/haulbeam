// Fleet rules: rebooting a docked wreck into a bot, pads and storage. Pure: no Roblox services.
// Every new bot goes through the ledger (mintBot) in the same step it is added.
import { mintBot } from "@haulbeam/ledger";
import { BotRollFields } from "shared/collection/bot";
import { PlaceholderRolls } from "shared/content/generatedCollection";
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

/**
 * Beam Power a tow adds when the caller gives no gain (PLAN 1.3: +1 per tow). Slice 3's docks
 * pass the wreck's mass-band gain (shared/training/weight).
 */
export const BEAM_POWER_PER_TOW = 1;

/** True when there is room for one more bot. */
export function canReboot(data: ProfileV1, caps: FleetCaps): boolean {
	return botCount(data) < caps.storageCap;
}

/** A new towed bot with the rolls of its wreck (shared/collection/bot toBotFields). */
export function rolledBot(fields: BotRollFields): Bot {
	return {
		model: fields.model,
		rarity: fields.rarity,
		size: fields.size,
		muts: [...fields.muts],
		variant: fields.variant,
		bound: false,
		state: "owned",
		origin: "tow",
	};
}

/** The bot the placeholder rolls give: used when the server holds no roll for a docked wreck. */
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
 * in storage, and add Beam Power for the tow (beamPowerGain, by the wreck's mass band). Refused,
 * with nothing changed, when storage is full.
 */
export function rebootBot(
	data: ProfileV1,
	bot: Bot,
	ids: IdSource,
	caps: FleetCaps,
	beamPowerGain = BEAM_POWER_PER_TOW,
): RebootResult {
	if (!canReboot(data, caps)) return { ok: false, reason: "storage_full" };
	const uid = freshUid(data, ids);
	mintBot(data);
	data.bots[uid] = bot;
	data.beamPower += beamPowerGain;
	pruneDocked(data, caps);
	if (data.docked.size() < caps.padCount) {
		data.docked.push(uid);
		return { ok: true, uid, placed: "pad", pad: data.docked.size() - 1 };
	}
	return { ok: true, uid, placed: "storage" };
}

/**
 * Drops pad entries that no longer name a bot, duplicates, and any past the pad count. Callers
 * pass the player's own pad count (shared/training/upgrades padCountOf), never the base count,
 * or bots on upgraded pads would drop back to storage.
 */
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

/**
 * Moves stored bots onto free pads (after the Dock Pads upgrade adds pads). Stored bots are taken
 * in uid order, so the result does not depend on table order. Returns how many moved.
 */
export function fillPads(data: ProfileV1, caps: FleetCaps): number {
	pruneDocked(data, caps);
	if (data.docked.size() >= caps.padCount) return 0;
	const onPad = new Set<string>(data.docked);
	const stored = new Array<string>();
	for (const [uid, bot] of pairs(data.bots)) {
		if (bot !== undefined && bot.state === "owned" && !onPad.has(uid)) stored.push(uid);
	}
	stored.sort((a, b) => a < b);
	let moved = 0;
	for (const uid of stored) {
		if (data.docked.size() >= caps.padCount) break;
		data.docked.push(uid);
		moved += 1;
	}
	return moved;
}
