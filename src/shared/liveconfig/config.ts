// Live config: the Config_v1 DataStore entry "flags", written by scripts/ops-config.sh through
// Open Cloud and read by every server at boot and every 5 minutes (sooner after a "flags"
// MessagingService bump). It holds flag overrides (kill switches included), minContentVersion
// (servers built from older content retire themselves), the unfreeze list and the Daily Derelict
// anti-cheat threshold overrides ("antiCheat").
//
// The parser is tolerant field by field: a server may read a value written for a newer build, so
// unknown flag names and unknown top-level keys are ignored. A field that is present but of the
// wrong type keeps its previous value (and is reported) without throwing the rest away, so a
// damaged value can never quietly switch a kill-switched feature back on or cancel a retire. Only
// a value that is not a table at all is refused, and the caller then keeps the whole last good
// config. A field that is absent means "no override" for that field.
// Pure: no Roblox services, so Lune specs can use it.
import { FLAG_DEFAULTS, FlagName } from "shared/content/generated";
import { AntiCheatLiveKey, antiCheatValueOk, isAntiCheatLiveKey } from "shared/daily/anticheat";

/** DataStore and key the config lives in. */
export const CONFIG_STORE = "Config_v1";
export const CONFIG_KEY = "flags";
/** MessagingService topic: a message asks every server to read the config again now. */
export const CONFIG_BUMP_TOPIC = "flags";

/** At most this many unfreeze entries are read; the rest are ignored (and reported). */
export const MAX_UNFREEZE_ENTRIES = 500;

/**
 * An unfreeze ticket (Unix seconds) older than this is ignored, so an entry left in the list (a
 * mistyped userId, or a player who was not frozen when it was issued) cannot lift a freeze that
 * happens weeks later without an operator decision. ops-config.sh prunes entries past this age.
 */
export const UNFREEZE_TICKET_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
/** A ticket more than this far in the future (a wrong clock) is ignored too. */
export const UNFREEZE_TICKET_MAX_AHEAD_SECONDS = 24 * 60 * 60;

/**
 * One unfreeze request. `ticket` is a whole number (ops-config.sh uses Unix seconds) that must be
 * higher than the last ticket the profile took, so each entry unfreezes a profile once: a
 * profile that is frozen again later stays frozen until the operator issues a new ticket.
 */
export interface UnfreezeEntry {
	readonly userId: number;
	readonly ticket: number;
}

export interface LiveConfig {
	/** Overrides only; a flag not listed here uses its content/flags.json5 default. */
	readonly flags: Partial<Record<FlagName, boolean>>;
	/** Servers whose CONTENT_VERSION is lower than this retire themselves. 0 = no minimum. */
	readonly minContentVersion: number;
	/** userId -> the highest ticket listed for that user. */
	readonly unfreeze: ReadonlyMap<number, number>;
	/** Revision written by ops-config.sh, for logs only. 0 when absent. */
	readonly rev: number;
	/** Daily Derelict anti-cheat overrides; a key not listed uses its content/bolt9.json5 default. */
	readonly antiCheat: Partial<Record<AntiCheatLiveKey, number>>;
}

/** The config when Config_v1 has no entry: every flag at its default, no minimum, no unfreezes. */
export function defaultConfig(): LiveConfig {
	return { flags: {}, minContentVersion: 0, unfreeze: new Map(), rev: 0, antiCheat: {} };
}

export interface ParseResult {
	readonly config: LiveConfig;
	/** Short notes about ignored parts (unknown flags, wrong types). Safe to log. */
	readonly warnings: ReadonlyArray<string>;
}

const MAX_WHOLE = 2 ** 53;

function isWhole(value: unknown): value is number {
	return typeIs(value, "number") && value === value && math.floor(value) === value && value >= 0 && value < MAX_WHOLE;
}

function isFlagName(name: string): name is FlagName {
	return (FLAG_DEFAULTS as unknown as Record<string, boolean | undefined>)[name] !== undefined;
}

/**
 * Parses a raw DataStore value. Returns undefined only when the value is not a table, so the
 * caller keeps what it had. A missing entry is not a parse: the caller uses defaultConfig().
 * `previous` is the config in use: a present but wrong-typed field (or flag) keeps its value there.
 */
export function parseLiveConfig(raw: unknown, previous: LiveConfig = defaultConfig()): ParseResult | undefined {
	if (!typeIs(raw, "table")) return undefined;
	const value = raw as Record<string, unknown>;
	const warnings = new Array<string>();
	let flags: Partial<Record<FlagName, boolean>> = {};

	const rawFlags = value["flags"];
	if (typeIs(rawFlags, "table")) {
		for (const [name, on] of pairs(rawFlags as Record<string, unknown>)) {
			if (!typeIs(name, "string")) {
				warnings.push("flags: a key is not a string");
			} else if (!isFlagName(name)) {
				// Written for another build; this one has no such flag.
				warnings.push(`flags: unknown flag ${string.sub(name, 1, 40)}`);
			} else if (!typeIs(on, "boolean")) {
				warnings.push(`flags: ${name} is not true or false; keeping its previous value`);
				const before = previous.flags[name];
				if (before !== undefined) flags[name] = before;
			} else {
				flags[name] = on;
			}
		}
	} else if (rawFlags !== undefined) {
		warnings.push("flags is not a table; keeping the previous overrides");
		flags = { ...previous.flags };
	}

	let minContentVersion = 0;
	const rawMin = value["minContentVersion"];
	if (isWhole(rawMin)) minContentVersion = rawMin;
	else if (rawMin !== undefined) {
		warnings.push("minContentVersion is not a whole number; keeping the previous value");
		minContentVersion = previous.minContentVersion;
	}

	let unfreeze: ReadonlyMap<number, number> = new Map<number, number>();
	const rawUnfreeze = value["unfreeze"];
	if (typeIs(rawUnfreeze, "table")) {
		const list = new Map<number, number>();
		unfreeze = list;
		let count = 0;
		for (const entry of rawUnfreeze as Array<unknown>) {
			count += 1;
			if (count > MAX_UNFREEZE_ENTRIES) {
				warnings.push(`unfreeze: more than ${MAX_UNFREEZE_ENTRIES} entries; the rest are ignored`);
				break;
			}
			const e = typeIs(entry, "table") ? (entry as Record<string, unknown>) : undefined;
			const userId = e?.["userId"];
			const ticket = e?.["ticket"];
			if (!isWhole(userId) || userId === 0 || !isWhole(ticket) || ticket === 0) {
				warnings.push(`unfreeze: entry ${count} is not {userId, ticket}`);
				continue;
			}
			const known = list.get(userId);
			if (known === undefined || ticket > known) list.set(userId, ticket);
		}
	} else if (rawUnfreeze !== undefined) {
		warnings.push("unfreeze is not a list; keeping the previous list");
		unfreeze = previous.unfreeze;
	}

	const rawRev = value["rev"];
	const rev = isWhole(rawRev) ? rawRev : 0;

	// Anti-cheat overrides: unknown keys are ignored (another build's); a known key with a value
	// out of its range keeps the previous override, so a typo can never switch a check off.
	let antiCheat: Partial<Record<AntiCheatLiveKey, number>> = {};
	const rawAntiCheat = value["antiCheat"];
	if (typeIs(rawAntiCheat, "table")) {
		for (const [key, v] of pairs(rawAntiCheat as Record<string, unknown>)) {
			if (!isAntiCheatLiveKey(key)) {
				warnings.push(`antiCheat: unknown key ${typeIs(key, "string") ? string.sub(key, 1, 40) : "?"}`);
			} else if (!antiCheatValueOk(key, v)) {
				warnings.push(`antiCheat: ${key} is out of range; keeping its previous value`);
				const before = previous.antiCheat[key];
				if (before !== undefined) antiCheat[key] = before;
			} else {
				antiCheat[key] = v;
			}
		}
	} else if (rawAntiCheat !== undefined) {
		warnings.push("antiCheat is not a table; keeping the previous overrides");
		antiCheat = { ...previous.antiCheat };
	}

	return { config: { flags, minContentVersion, unfreeze, rev, antiCheat }, warnings };
}

/** The live value of a flag: the override when there is one, else the content default. */
export function flagValue(config: LiveConfig, name: FlagName): boolean {
	const override = config.flags[name];
	return override !== undefined ? override : FLAG_DEFAULTS[name];
}

/**
 * The unfreeze ticket to apply to a profile, or undefined when nothing should happen: the profile
 * is not frozen, has no entry, already took this ticket (or a later one), or the ticket is older
 * than UNFREEZE_TICKET_MAX_AGE_SECONDS (or too far ahead) at `nowUnix`.
 */
export function unfreezeTicketFor(
	config: LiveConfig,
	userId: number,
	frozen: boolean,
	lastTicket: number | undefined,
	nowUnix: number,
): number | undefined {
	if (!frozen) return undefined;
	const ticket = config.unfreeze.get(userId);
	if (ticket === undefined) return undefined;
	if (lastTicket !== undefined && ticket <= lastTicket) return undefined;
	if (ticket < nowUnix - UNFREEZE_TICKET_MAX_AGE_SECONDS) return undefined;
	if (ticket > nowUnix + UNFREEZE_TICKET_MAX_AHEAD_SECONDS) return undefined;
	return ticket;
}
