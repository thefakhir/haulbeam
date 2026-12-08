// The saved profile, as far as slices 2 and 3 use it (PLAN 2.2 shows the end state). Fields are added
// to this template by the slice that first uses them; ProfileStore's Reconcile fills the defaults
// into older saves, so adding a field needs no schema bump before launch.
// Pure: no Roblox services, so Lune specs can use it.
import { LedgerBook, emptyBook } from "@haulbeam/ledger";
import { UPGRADE_IDS, UpgradeId } from "shared/content/generated";
import type { RarityId } from "shared/content/generatedCollection";
import { FIRST_STEP } from "shared/tutorial/steps";

/** The newest schema this build understands. A save with a higher one is refused. */
export const LATEST_SCHEMA = 1;

export type LiteSetting = "auto" | "on" | "off";

/** Upgrade id -> level bought (0 = none). Slice 3. */
export type UpgradeLevels = { [K in UpgradeId]: number };

/** Every upgrade at level 0. */
export function noUpgrades(): UpgradeLevels {
	const out = {} as Record<UpgradeId, number>;
	for (const id of UPGRADE_IDS) out[id] = 0;
	return out;
}

/** One robot. Its rolls are made on the server when its wreck spawns (shared/collection). */
export interface Bot {
	/** Bot model id (content/bots.json5). A string: a save may hold a model this build lacks. */
	model: string;
	/**
	 * Rarity id: always the model's tier (a roll picks the tier, then a model of it). Stored with
	 * the bot so income needs no model lookup and a save keeps its tier if a model is retuned.
	 */
	rarity: RarityId;
	/** Size in basis points (10000 = 1.0x). */
	size: number;
	muts: Array<string>;
	variant: string;
	bound: boolean;
	state: "owned" | "listed";
	origin: "tow" | "exchange" | "trade" | "daily";
}

export interface ProfileV1 {
	schema: number;
	/** A new GUID each session; used by the save confirmation of the trade protocol (PLAN 2.4). */
	sessionNonce: string;
	saveSeq: number;
	/** Whole Scrap, below 2^53. */
	scrap: number;
	ledger: LedgerBook;
	/** Set when the ledger check froze the economy remotes. Absent when not frozen. */
	frozenReason?: string;
	/**
	 * The last live-config unfreeze ticket this profile took (Config_v1 unfreeze list). Absent until
	 * the first unfreeze. A ticket is used once: a later freeze needs a newer ticket.
	 */
	unfreezeTicket?: number;
	beamPower: number;
	/** Levels of the beam and dock upgrades (slice 3). */
	upgrades: UpgradeLevels;
	/**
	 * The Capacitor gains of the last minute, in wall-clock Unix seconds, so the per-minute cap
	 * holds across a rejoin or a server hop (slice 3).
	 */
	capacitor: { gains: Array<{ at: number; amount: number }> };
	/** Bot uid (a GUID) -> bot. At most dock.storageCap entries. */
	bots: Record<string, Bot>;
	/**
	 * Zones unlocked (slice 5), as zone ids. A string list: a save may hold a zone this build
	 * lacks. The starting zone needs no entry; read it through normalizeZoneList.
	 */
	zones: Array<string>;
	/** Zones whose Relay Pad the player bought (slice 5). Kept by Decommission. */
	relays: Array<string>;
	/** Uids of the bots on dock pads, in pad order. The rest are in storage. */
	docked: Array<string>;
	/**
	 * The Registry (slice 7): model id -> the sizes and variants seen as bitmasks (bit i = the
	 * i-th size or variant in content). A key present means the model has been seen.
	 */
	registry: Record<string, RegistryEntry>;
	/** Account-bound cosmetics (slice 7): ids owned, and the one worn in each slot. */
	cosmetics: CosmeticsState;
	/** Offline income waiting on the "While you were away" claim, in Scrap. */
	offlinePending: number;
	/**
	 * Client settings saved with the profile. suit: "Wear space suit", read through suitOn.
	 * fadeBots: fade bots and wrecks that block the camera's view of the character. feedOptOut
	 * (slice 13): true keeps the player's name out of the rare-catch feed. suit and fadeBots are
	 * absent in older saves (Reconcile fills them; absent means on).
	 */
	settings: { lite: LiteSetting; suit?: boolean; fadeBots?: boolean; feedOptOut: boolean };
	/** Unix seconds of the last save or load. Offline time counts from here. */
	lastSeen: number;
	/**
	 * The first-time guide's step (shared/tutorial/steps): "grab", "bring", ... "done". A string:
	 * a save may hold a step this build lacks; read it through normalizeTutorialStep.
	 */
	tutorialStep: string;
	/**
	 * Wrecks docked over the profile's life (slice 8). Never goes down; the 5th unseals the
	 * airlock (shared/tutorial/airlock). Saves from before it are seeded from ledger.botsMinted.
	 */
	towsDocked: number;
	/**
	 * The guide's first-upgrade price (shared/tutorial/price), saved when the guide's upgrade step
	 * starts and cleared when it ends, so a rejoin keeps it. Absent outside that step.
	 */
	tutorialUpgradePrice?: number;
	/** Seconds played over all sessions (slice 10: KZ-4 trades after 15 minutes of play). */
	playSeconds: number;
	/** KZ-4 Exchange caps (slice 10), kept in the save so a rejoin cannot reset them. */
	exchange: ExchangeCaps;
	/** The Daily Derelict (slice 15): rewarded dates, streak, stamps, personal bests, the Signal. */
	daily: DailyState;
}

/**
 * Daily Derelict state. Dates are UTC "yyyymmdd" strings. rewardedDates holds the dates of the
 * last 3 days whose reward was paid, so a late run for one of them cannot pay twice; older
 * dates are refused outright. stamps lists the streak stamps earned (their day counts); a stamp
 * is kept when the streak drops. pb is the best time in ms per date, last 14 dates.
 * signalPending: the Derelict Signal waits for the next tow (it reboots with Echo, soulbound).
 */
export interface DailyState {
	rewardedDates: Array<string>;
	streak: number;
	lastStreakDate?: string;
	stamps: Array<number>;
	pb: Record<string, number>;
	signalPending: boolean;
}

/** A fresh Daily Derelict state. */
export function emptyDailyState(): DailyState {
	return { rewardedDates: [], streak: 0, stamps: [], pb: {}, signalPending: false };
}

/**
 * The KZ-4 caps of one UTC day. fills is keyed "<slot>:<orderIndex>" and holds only the current
 * slot's orders (older keys are dropped: their orders are gone). restockToday is for the later
 * Restock feature and stays 0 until it ships.
 */
export interface ExchangeCaps {
	/** UTC day the counters below belong to, as yyyymmdd; "" before the first trade. */
	day: string;
	fills: Record<string, number>;
	fillsToday: number;
	salvageScrapToday: number;
	restockToday: number;
}

/** Empty KZ-4 caps. */
export function emptyExchangeCaps(): ExchangeCaps {
	return { day: "", fills: {}, fillsToday: 0, salvageScrapToday: 0, restockToday: 0 };
}

/** One seen model in the Registry. */
export interface RegistryEntry {
	sizes: number;
	variants: number;
}

/** Cosmetic ids are strings: a save may hold a cosmetic this build lacks. */
export interface CosmeticsState {
	owned: Array<string>;
	/** dock: a shop dock theme (slice 11a). */
	equipped: { beam?: string; banner?: string; dock?: string };
}

/** A fresh profile: the ProfileStore template. */
export function newProfile(): ProfileV1 {
	return {
		schema: LATEST_SCHEMA,
		sessionNonce: "",
		saveSeq: 0,
		scrap: 0,
		ledger: emptyBook(),
		beamPower: 0,
		upgrades: noUpgrades(),
		capacitor: { gains: [] },
		zones: [],
		relays: [],
		bots: {},
		docked: [],
		registry: {},
		cosmetics: { owned: [], equipped: {} },
		offlinePending: 0,
		settings: { lite: "auto", suit: true, fadeBots: true, feedOptOut: false },
		lastSeen: 0,
		tutorialStep: FIRST_STEP,
		towsDocked: 0,
		playSeconds: 0,
		exchange: emptyExchangeCaps(),
		daily: emptyDailyState(),
	};
}

export function isLiteSetting(value: unknown): value is LiteSetting {
	return value === "auto" || value === "on" || value === "off";
}

/** Number of bots a profile holds. */
export function botCount(data: ProfileV1): number {
	let n = 0;
	for (const [, bot] of pairs(data.bots)) if (bot !== undefined) n += 1;
	return n;
}

/** A deep copy of plain table data (no metatables, no Instances). */
export function deepCopy<T>(value: T): T {
	if (!typeIs(value, "table")) return value;
	const out = new Map<unknown, unknown>();
	for (const [k, v] of pairs(value as unknown as Map<unknown, unknown>)) out.set(k, deepCopy(v));
	return out as unknown as T;
}
