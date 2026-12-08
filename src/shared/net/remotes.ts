// The one declarative table of remotes. Every client-to-server remote has a
// hand-written parser, a token-bucket rate and its preconditions. Clients send intents and
// ids only, never positions, times, amounts or prices.
// Pure: no Roblox services. The server wires these in src/server/services/RemoteGuard.ts.
// Remote and folder names come from shared/tow/contract, which the client uses too.

import { REVEAL_REMOTE_NAME } from "shared/collection/reveal";
import { EVICT_RESULT_EVENT, FLEET_REMOTES, isBotUid } from "shared/fleet/contract";
import { isDeviceClass, isFpsBucket } from "shared/fleet/perf";
import { isLiteSetting } from "shared/profile/schema";
import { SUIT_REMOTE, parseSuitArgs } from "shared/suit/setting";
import { TOW_REMOTES } from "shared/tow/contract";
import { CapacitorAction, TRAINING_REMOTES, isCapacitorAction } from "shared/training/contract";
import { isUpgradeId } from "shared/training/upgrades";
import { UpgradeId } from "shared/content/generated";
import { ZoneId } from "shared/content/generatedZones";
import { ZONE_REMOTES, ZONE_RESULT_EVENT } from "shared/zones/contract";
import { isZoneId } from "shared/zones/state";
import { WearSlot, WearableId, isWearSlot, isWearableId, wearableOf } from "shared/registry/book";
import { REGISTRY_REMOTES } from "shared/registry/contract";
import { EXCHANGE_REMOTES, EXCHANGE_RESULT_EVENT, EXCHANGE_STATE_EVENT, SellRequest, parseSell } from "shared/exchange/contract";
import { FEED_REMOTES, FEED_UPDATE_EVENT } from "shared/feed/contract";
import { DAILY_CELL_REMOTE, DAILY_EVENT_REMOTE, DAILY_SHARE_REMOTE, DailyIntent, MAX_COURSE_COORD, isDailyIntent } from "shared/daily/contract";
import { ShareKind, isShareKind } from "shared/daily/share";

/** Longest string any remote accepts. */
export const MAX_STRING_LENGTH = 32;

/**
 * Checked by the server after the payload parses. Failing one is a reject, not a strike.
 * - ready: the player's Ready attribute is set (boot order done).
 * - characterAlive: the character exists and has health.
 * - profileLoaded: the player's profile session is open.
 * - notFrozen: the ledger check has not frozen this player's economy remotes.
 */
export type Precondition = "ready" | "characterAlive" | "profileLoaded" | "notFrozen";

export interface ClientRemoteSpec<A extends ReadonlyArray<unknown>> {
	readonly name: string;
	/** Tokens added per second. */
	readonly ratePerSecond: number;
	/** Bucket size: how many calls may arrive at once. */
	readonly burst: number;
	readonly preconditions: ReadonlyArray<Precondition>;
	/** Moves value: the handler runs under the per-player economy mutex. */
	readonly economy?: boolean;
	/** Returns the typed arguments, or undefined if the payload is malformed. */
	readonly parse: (args: ReadonlyArray<unknown>) => A | undefined;
}

/** A wreck id as the server issues them: "w" and digits, at most MAX_STRING_LENGTH long. */
export function isWreckId(value: unknown): value is string {
	return (
		typeIs(value, "string") &&
		value.size() >= 2 &&
		value.size() <= MAX_STRING_LENGTH &&
		string.match(value, "^w%d+$")[0] !== undefined
	);
}

function parseWreckIdOnly(args: ReadonlyArray<unknown>): [string] | undefined {
	if (args.size() !== 1) return undefined;
	const id = args[0];
	return isWreckId(id) ? [id] : undefined;
}

/** Client asks to lock its beam onto a drifting wreck: TowLock(wreckId). */
export const TowLock: ClientRemoteSpec<[string]> = {
	name: TOW_REMOTES.towLock,
	ratePerSecond: 4,
	burst: 4,
	preconditions: ["ready", "characterAlive"],
	parse: parseWreckIdOnly,
};

/** Client lets go of the beam: TowDrop(wreckId). The wreck goes back to its drift path. */
export const TowDrop: ClientRemoteSpec<[string]> = {
	name: TOW_REMOTES.towDrop,
	ratePerSecond: 4,
	burst: 4,
	preconditions: ["ready"],
	parse: parseWreckIdOnly,
};

/** Client says its towed wreck is in the bay: DockClaim(wreckId). A good claim mints a bot. */
export const DockClaim: ClientRemoteSpec<[string]> = {
	name: TOW_REMOTES.dockClaim,
	ratePerSecond: 2,
	burst: 2,
	preconditions: ["ready", "characterAlive", "profileLoaded"],
	economy: true,
	parse: parseWreckIdOnly,
};

/** Client claims its offline income: ClaimOffline(). No amount: the server knows it. */
export const ClaimOffline: ClientRemoteSpec<[]> = {
	name: FLEET_REMOTES.claimOffline,
	ratePerSecond: 1,
	burst: 1,
	preconditions: ["ready", "profileLoaded", "notFrozen"],
	economy: true,
	parse: (args) => (args.size() === 0 ? [] : undefined),
};

/** Client saves its Lite setting: SetLite(mode). */
export const SetLite: ClientRemoteSpec<["auto" | "on" | "off"]> = {
	name: FLEET_REMOTES.setLite,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["profileLoaded"],
	parse: (args) => {
		if (args.size() !== 1) return undefined;
		const mode = args[0];
		return isLiteSetting(mode) ? [mode] : undefined;
	},
};

/** Client saves its "Fade bots that block the view" setting: SetFadeBots(on). */
export const SetFadeBots: ClientRemoteSpec<[boolean]> = {
	name: FLEET_REMOTES.setFadeBots,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["profileLoaded"],
	parse: (args) => (args.size() === 1 && typeIs(args[0], "boolean") ? [args[0]] : undefined),
};

/**
 * Client evicts a bot from its dock pad: EvictBot(botUid). The bot is destroyed (no Scrap back).
 * Bot uids are GUIDs (36 characters), so this remote has its own uid guard instead of
 * MAX_STRING_LENGTH. The server answers on EVICT_RESULT_EVENT.
 */
export const EvictBot: ClientRemoteSpec<[string]> = {
	name: FLEET_REMOTES.evict,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "profileLoaded", "notFrozen"],
	economy: true,
	parse: (args) => (args.size() === 1 && isBotUid(args[0]) ? [args[0]] : undefined),
};

/** Client reports its frame-rate bucket and device class: PerfReport(fpsBucket, device). */
export const PerfReport: ClientRemoteSpec<[string, string]> = {
	name: FLEET_REMOTES.perfReport,
	// One report per 5 minutes, with room for one more at join.
	ratePerSecond: 1 / 300,
	burst: 2,
	preconditions: ["profileLoaded"],
	parse: (args) => {
		if (args.size() !== 2) return undefined;
		const [fps, device] = [args[0], args[1]];
		return isFpsBucket(fps) && isDeviceClass(device) ? [fps, device] : undefined;
	},
};

/**
 * Client presses or releases the Capacitor Rig charge: Capacitor("press" | "release"). No time
 * is sent: the server stamps each one when it arrives. A press also needs the character at the
 * rig (checked by the handler, so a release still lands after a step away).
 */
export const Capacitor: ClientRemoteSpec<[CapacitorAction]> = {
	name: TRAINING_REMOTES.capacitor,
	ratePerSecond: 4,
	burst: 4,
	preconditions: ["ready", "characterAlive", "profileLoaded"],
	parse: (args) => {
		if (args.size() !== 1) return undefined;
		const action = args[0];
		return isCapacitorAction(action) ? [action] : undefined;
	},
};

/** Client buys the next level of an upgrade: BuyUpgrade(upgradeId). The server knows the cost. */
export const BuyUpgrade: ClientRemoteSpec<[UpgradeId]> = {
	name: TRAINING_REMOTES.buyUpgrade,
	ratePerSecond: 2,
	burst: 3,
	preconditions: ["ready", "profileLoaded", "notFrozen"],
	economy: true,
	parse: (args) => {
		if (args.size() !== 1) return undefined;
		const id = args[0];
		return typeIs(id, "string") && id.size() <= MAX_STRING_LENGTH && isUpgradeId(id) ? [id] : undefined;
	},
};

function parseZoneIdOnly(args: ReadonlyArray<unknown>): [ZoneId] | undefined {
	if (args.size() !== 1) return undefined;
	const id = args[0];
	if (!typeIs(id, "string") || id.size() > MAX_STRING_LENGTH) return undefined;
	return isZoneId(id) ? [id] : undefined;
}

/** Client asks to open a zone's gate: UnlockZone(zoneId). The fee comes from content. */
export const UnlockZone: ClientRemoteSpec<[ZoneId]> = {
	name: ZONE_REMOTES.unlockZone,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "profileLoaded", "notFrozen"],
	economy: true,
	parse: parseZoneIdOnly,
};

/** Client asks to buy a zone's Relay Pad: BuyRelayPad(zoneId). The price comes from content. */
export const BuyRelayPad: ClientRemoteSpec<[ZoneId]> = {
	name: ZONE_REMOTES.buyRelayPad,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "profileLoaded", "notFrozen"],
	economy: true,
	parse: parseZoneIdOnly,
};

/**
 * Client wears a cosmetic it owns, or takes a slot off: EquipCosmetic(slot, cosmeticId | "").
 * The id must be a known cosmetic of that slot (a Registry reward or, from slice 11a, a shop pass
 * cosmetic; the dock slot holds the shop's dock themes); ownership is the handler's check. Moves
 * no value.
 */
export const EquipCosmetic: ClientRemoteSpec<[WearSlot, WearableId | ""]> = {
	name: REGISTRY_REMOTES.equip,
	ratePerSecond: 2,
	burst: 3,
	preconditions: ["ready", "profileLoaded"],
	parse: (args) => {
		if (args.size() !== 2) return undefined;
		const [slot, id] = [args[0], args[1]];
		if (!isWearSlot(slot) || !typeIs(id, "string") || id.size() > MAX_STRING_LENGTH) return undefined;
		if (id === "") return [slot, ""];
		return isWearableId(id) && wearableOf(id).slot === slot ? [slot, id] : undefined;
	},
};

/** Client opened the Registry screen: RegistryOpened(). Logs funnel step 8 once per session. */
export const RegistryOpened: ClientRemoteSpec<[]> = {
	name: REGISTRY_REMOTES.opened,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "profileLoaded"],
	parse: (args) => (args.size() === 0 ? [] : undefined),
};

/** Client saves its "Wear space suit" setting: SetSuit(on). The server dresses the character. */
export const SetSuit: ClientRemoteSpec<[boolean]> = {
	name: SUIT_REMOTE,
	ratePerSecond: 0.5,
	burst: 3,
	preconditions: ["profileLoaded"],
	parse: parseSuitArgs,
};

/**
 * Client sells a bot to KZ-4: Sell("order", botUid, orderIndex, slot) or Sell("salvage", botUid).
 * slot is the board the player saw; a sale against another board is refused. The
 * server reads the order, the payout and the caps itself; the handler also checks the
 * exchange.enabled flag, the 15-minute unlock and that the character stands at KZ-4. Bot uids are
 * GUIDs (36 characters), so this remote has its own uid guard instead of MAX_STRING_LENGTH.
 */
export const Sell: ClientRemoteSpec<[SellRequest]> = {
	name: EXCHANGE_REMOTES.sell,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "characterAlive", "profileLoaded", "notFrozen"],
	economy: true,
	parse: parseSell,
};

/** Client asks for its KZ-4 board: ExchangeView(). The server answers with ExchangeState. */
export const ExchangeView: ClientRemoteSpec<[]> = {
	name: EXCHANGE_REMOTES.view,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready", "profileLoaded"],
	parse: (args) => (args.size() === 0 ? [] : undefined),
};

/** Client keeps its name out of the rare-catch feed, or puts it back: SetFeedOptOut(optOut). */
export const SetFeedOptOut: ClientRemoteSpec<[boolean]> = {
	name: FEED_REMOTES.setOptOut,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["profileLoaded"],
	parse: (args) => {
		if (args.size() !== 1) return undefined;
		const optOut = args[0];
		return typeIs(optOut, "boolean") ? [optOut] : undefined;
	},
};

/** Client tapped the rare-catch feed: FeedClick(). Only logs feed_click. */
export const FeedClick: ClientRemoteSpec<[]> = {
	name: FEED_REMOTES.click,
	ratePerSecond: 0.5,
	burst: 2,
	preconditions: ["ready"],
	parse: (args) => (args.size() === 0 ? [] : undefined),
};

/**
 * Daily Derelict cell intent: DailyCell(kind, x, y) with whole course-cell coordinates. The
 * handler checks the runner has an active run and that the cell agrees with the character's
 * position; the shared rules decide the rest. Nothing here moves value (no mutex).
 */
export const DailyCell: ClientRemoteSpec<[DailyIntent, number, number]> = {
	name: DAILY_CELL_REMOTE,
	ratePerSecond: 12,
	burst: 12,
	preconditions: ["ready", "characterAlive"],
	parse: (args) => {
		if (args.size() !== 3) return undefined;
		const [kind, x, y] = [args[0], args[1], args[2]];
		if (!isDailyIntent(kind)) return undefined;
		const coord = (v: unknown): v is number => typeIs(v, "number") && v % 1 === 0 && v >= 0 && v <= MAX_COURSE_COORD;
		return coord(x) && coord(y) ? [kind, x, y] : undefined;
	},
};

/**
 * Daily Derelict share link: DailyShare(kind), "today" or "time". The server writes the link's
 * launch data from its own records (today's date, the player's best time today) and checks
 * PolicyGate contentSharing and daily.enabled; the client sends no date or time. Moves no value.
 */
export const DailyShare: ClientRemoteSpec<[ShareKind]> = {
	name: DAILY_SHARE_REMOTE,
	ratePerSecond: 0.2,
	burst: 2,
	preconditions: ["ready", "profileLoaded"],
	parse: (args) => {
		if (args.size() !== 1) return undefined;
		const kind = args[0];
		return isShareKind(kind) ? [kind] : undefined;
	},
};

export const CLIENT_REMOTES = [
	TowLock,
	TowDrop,
	DockClaim,
	ClaimOffline,
	SetLite,
	PerfReport,
	Capacitor,
	BuyUpgrade,
	UnlockZone,
	BuyRelayPad,
	EquipCosmetic,
	RegistryOpened,
	SetSuit,
	SetFadeBots,
	EvictBot,
	Sell,
	ExchangeView,
	SetFeedOptOut,
	FeedClick,
	DailyCell,
	DailyShare,
] as const;

/**
 * Server-to-client events.
 * TOW_REMOTES.towEvent: (kind: TowEventKind, wreckId: string).
 * - "locked": TowLock accepted. "rejected": TowLock refused.
 * - "dropped": the tow ended without a dock (TowDrop, a failed dock check, death, overspeed).
 * - "overloaded": the beam overloaded and the wreck dropped (slice 3).
 * - "docked": DockClaim accepted; the client shows "+1".
 * TRAINING_REMOTES.capacitorResult and upgradeResult: see shared/training/contract.
 * ZONE_RESULT_EVENT: (kind: "unlock" | "relay", zone: ZoneId, ok: boolean, reason: string).
 * REGISTRY_REMOTES.reward: (cosmeticId: CosmeticId), a Registry reward was just unlocked.
 * EVICT_RESULT_EVENT: (ok: boolean, uid: string, reason: string), the answer to EvictBot.
 * EXCHANGE_STATE_EVENT and EXCHANGE_RESULT_EVENT: see shared/exchange/contract.
 * FEED_UPDATE_EVENT: (allowed: boolean, lines: Array<FeedLine>); see shared/feed/contract.
 * DAILY_EVENT_REMOTE: (kind: DailyEventKind, payload) - see shared/daily/contract.
 */
export const SERVER_EVENT_NAMES = [
	TOW_REMOTES.towEvent,
	REVEAL_REMOTE_NAME,
	TRAINING_REMOTES.capacitorResult,
	TRAINING_REMOTES.upgradeResult,
	ZONE_RESULT_EVENT,
	REGISTRY_REMOTES.reward,
	EVICT_RESULT_EVENT,
	EXCHANGE_STATE_EVENT,
	EXCHANGE_RESULT_EVENT,
	FEED_UPDATE_EVENT,
	DAILY_EVENT_REMOTE,
] as const;
