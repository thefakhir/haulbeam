// The edit step of scripts/ops-config.sh: reads the current Config_v1/flags value (JSON on stdin;
// empty or "null" when the entry does not exist), applies one change, checks the result and prints
// the new value (JSON on stdout). It never talks to the network and never sees a key: the script
// does the HTTP calls through scripts/lib-cloud.sh.
//
// Usage (stdin = current value):
//   tsx tools/liveConfig.ts edit flag <name> on|off|default --now <unixSeconds>
//   tsx tools/liveConfig.ts edit min-content-version <n> --now <unixSeconds> [--confirm-raise]
//   tsx tools/liveConfig.ts edit unfreeze <userId> --now <unixSeconds>
//   tsx tools/liveConfig.ts edit unfreeze-remove <userId> --now <unixSeconds>
//   tsx tools/liveConfig.ts edit anticheat <key> <wholeNumber>|default --now <unixSeconds>
//   tsx tools/liveConfig.ts show
//
// The game reads the same value through src/shared/liveconfig/config.ts. The game is tolerant
// (it ignores what it does not know); this tool is strict, so nothing malformed is written.
import { readFileSync } from "node:fs";
import { CONTENT_VERSION } from "../src/shared/version";
import { ANTI_CHEAT_LIVE_RANGES, type AntiCheatLiveKey } from "./schema/bolt9";
import { FLAG_NAMES } from "./schema/content";

export interface UnfreezeEntry {
	userId: number;
	ticket: number;
}

/** The stored value. Unknown top-level keys from other builds are kept as they are. */
export interface StoredConfig {
	flags: Record<string, boolean>;
	minContentVersion: number;
	unfreeze: Array<UnfreezeEntry>;
	rev: number;
	/** ISO time of the last edit, for people reading the store. */
	updatedAt: string;
	[other: string]: unknown;
}

export type Edit =
	| { kind: "flag"; name: string; value: boolean | "default" }
	| { kind: "minContentVersion"; value: number }
	| { kind: "unfreeze"; userId: number }
	| { kind: "unfreezeRemove"; userId: number }
	| { kind: "antiCheat"; key: string; value: number | "default" };

export interface EditOptions {
	/** Unix seconds; unfreeze tickets are made from it. */
	now: number;
	/** CONTENT_VERSION of this checkout: the newest content any server can have. */
	contentVersion: number;
	flagNames: ReadonlyArray<string>;
	/**
	 * Raising minContentVersion above the stored value is refused unless this is true: the
	 * operator confirms a build with that CONTENT_VERSION is already published to the target.
	 * This checkout's CONTENT_VERSION cannot prove that (the checkout may be ahead of the publish).
	 */
	confirmRaise?: boolean;
}

/** Same bound as the game's parser: it reads at most this many unfreeze entries. */
export const MAX_UNFREEZE_ENTRIES = 500;
/**
 * Same as UNFREEZE_TICKET_MAX_AGE_SECONDS in src/shared/liveconfig/config.ts: the game ignores
 * older tickets, and every edit drops them from the list.
 */
export const UNFREEZE_TICKET_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function isWhole(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isAntiCheatKey(key: string): key is AntiCheatLiveKey {
	return Object.prototype.hasOwnProperty.call(ANTI_CHEAT_LIVE_RANGES, key);
}

function antiCheatValueOk(key: AntiCheatLiveKey, v: unknown): boolean {
	const r = ANTI_CHEAT_LIVE_RANGES[key];
	return typeof v === "number" && Number.isSafeInteger(v) && v >= r.min && v <= r.max;
}

/** Problems that would make the game ignore part of the value, or that look like mistakes. */
export function validateStored(raw: unknown, opts: Pick<EditOptions, "flagNames" | "contentVersion">): Array<string> {
	const errors: Array<string> = [];
	if (!isPlainObject(raw)) return ["the value is not a JSON object"];
	const flags = raw["flags"];
	if (flags !== undefined) {
		if (!isPlainObject(flags)) errors.push("flags is not an object");
		else
			for (const [name, on] of Object.entries(flags)) {
				if (!opts.flagNames.includes(name)) errors.push(`flags: unknown flag "${name}"`);
				if (typeof on !== "boolean") errors.push(`flags: "${name}" is not true or false`);
			}
	}
	const min = raw["minContentVersion"];
	if (min !== undefined) {
		if (!isWhole(min)) errors.push("minContentVersion is not a whole number");
		else if (min > opts.contentVersion)
			errors.push(
				`minContentVersion ${min} is above this checkout's CONTENT_VERSION ${opts.contentVersion}: every server, new ones included, would retire. Publish a build with the higher CONTENT_VERSION first.`,
			);
	}
	const list = raw["unfreeze"];
	if (list !== undefined) {
		if (!Array.isArray(list)) errors.push("unfreeze is not a list");
		else {
			if (list.length > MAX_UNFREEZE_ENTRIES) errors.push(`unfreeze has more than ${MAX_UNFREEZE_ENTRIES} entries`);
			list.forEach((e: unknown, i) => {
				if (!isPlainObject(e) || !isWhole(e["userId"]) || e["userId"] === 0 || !isWhole(e["ticket"]) || e["ticket"] === 0)
					errors.push(`unfreeze[${i}] is not {userId, ticket} with whole numbers above 0`);
			});
		}
	}
	const rev = raw["rev"];
	if (rev !== undefined && !isWhole(rev)) errors.push("rev is not a whole number");
	const antiCheat = raw["antiCheat"];
	if (antiCheat !== undefined) {
		if (!isPlainObject(antiCheat)) errors.push("antiCheat is not an object");
		else
			for (const [key, v] of Object.entries(antiCheat)) {
				// A key this checkout does not know was written by another checkout: kept, like a flag.
				if (isAntiCheatKey(key) && !antiCheatValueOk(key, v)) {
					const r = ANTI_CHEAT_LIVE_RANGES[key];
					errors.push(`antiCheat: "${key}" must be a whole number from ${r.min} to ${r.max}`);
				}
			}
	}
	return errors;
}

/** Normalises the current value: absent becomes an empty config. Throws if it is malformed. */
export function readCurrent(raw: unknown, opts: EditOptions): StoredConfig {
	if (raw === undefined || raw === null) {
		return { flags: {}, minContentVersion: 0, unfreeze: [], rev: 0, updatedAt: "" };
	}
	// An unknown flag already in the store (written by a newer checkout) is kept, not refused. A
	// stored minContentVersion above this checkout's means the checkout is out of date: refused.
	const errors = validateStored(raw, { ...opts, flagNames: [...opts.flagNames, ...knownFlagsIn(raw)] });
	if (errors.length > 0) throw new Error(`the stored config does not pass the checks (is this checkout up to date?): ${errors.join("; ")}`);
	const obj = raw as Record<string, unknown>;
	return {
		...obj,
		flags: { ...((obj["flags"] as Record<string, boolean> | undefined) ?? {}) },
		minContentVersion: (obj["minContentVersion"] as number | undefined) ?? 0,
		unfreeze: [...((obj["unfreeze"] as Array<UnfreezeEntry> | undefined) ?? [])].map((e) => ({
			userId: e.userId,
			ticket: e.ticket,
		})),
		rev: (obj["rev"] as number | undefined) ?? 0,
		updatedAt: typeof obj["updatedAt"] === "string" ? obj["updatedAt"] : "",
	};
}

function knownFlagsIn(raw: unknown): Array<string> {
	if (!isPlainObject(raw) || !isPlainObject(raw["flags"])) return [];
	return Object.keys(raw["flags"]);
}

/** Applies one edit to the current value and returns the value to write. Throws on a bad edit. */
export function applyEdit(current: unknown, edit: Edit, opts: EditOptions): StoredConfig {
	const next = readCurrent(current, opts);
	switch (edit.kind) {
		case "flag":
			// "default" may clear a stored override this checkout does not know (written by another
			// checkout); setting one needs the flag to exist here.
			if (!opts.flagNames.includes(edit.name) && !(edit.value === "default" && edit.name in next.flags))
				throw new Error(`unknown flag "${edit.name}". Known flags: ${opts.flagNames.join(", ")}`);
			if (edit.value === "default") delete next.flags[edit.name];
			else next.flags[edit.name] = edit.value;
			break;
		case "minContentVersion":
			if (!isWhole(edit.value)) throw new Error("minContentVersion must be a whole number");
			if (edit.value > next.minContentVersion && opts.confirmRaise !== true)
				throw new Error(
					`raising minContentVersion from ${next.minContentVersion} to ${edit.value} retires every server built with a lower CONTENT_VERSION, new ones included if the published build is older. Publish a build with CONTENT_VERSION ${edit.value} or higher first, then run again with --published.`,
				);
			next.minContentVersion = edit.value;
			break;
		case "unfreeze": {
			if (!isWhole(edit.userId) || edit.userId === 0) throw new Error("userId must be a whole number above 0");
			const prev = next.unfreeze.find((e) => e.userId === edit.userId);
			// A new ticket must beat the one before, or a profile that already took it would ignore it.
			const ticket = Math.max(Math.floor(opts.now), (prev?.ticket ?? 0) + 1);
			next.unfreeze = next.unfreeze.filter((e) => e.userId !== edit.userId);
			next.unfreeze.push({ userId: edit.userId, ticket });
			break;
		}
		case "unfreezeRemove":
			next.unfreeze = next.unfreeze.filter((e) => e.userId !== edit.userId);
			break;
		case "antiCheat": {
			if (!isAntiCheatKey(edit.key))
				throw new Error(`unknown anti-cheat key "${edit.key}". Known keys: ${Object.keys(ANTI_CHEAT_LIVE_RANGES).join(", ")}`);
			const table = isPlainObject(next["antiCheat"]) ? { ...(next["antiCheat"] as Record<string, number>) } : {};
			if (edit.value === "default") delete table[edit.key];
			else table[edit.key] = edit.value;
			next["antiCheat"] = table;
			break;
		}
	}
	// Tickets the game would ignore anyway are dropped, so the list never keeps a stale entry armed.
	const oldest = Math.floor(opts.now) - UNFREEZE_TICKET_MAX_AGE_SECONDS;
	next.unfreeze = next.unfreeze.filter((e) => e.ticket >= oldest);
	next.rev += 1;
	next.updatedAt = new Date(opts.now * 1000).toISOString();
	const errors = validateStored(next, { ...opts, flagNames: [...opts.flagNames, ...knownFlagsIn(current)] });
	if (errors.length > 0) throw new Error(errors.join("; "));
	return next;
}

/** Parses the edit words after "edit". */
export function parseEditArgs(words: ReadonlyArray<string>): Edit {
	const [op, a, b] = words;
	const whole = (s: string | undefined, what: string): number => {
		if (s === undefined || !/^[0-9]+$/.test(s)) throw new Error(`${what} must be a whole number`);
		return Number(s);
	};
	switch (op) {
		case "flag": {
			if (a === undefined) throw new Error("flag needs a name");
			const value = b === "on" ? true : b === "off" ? false : b === "default" ? "default" : undefined;
			if (value === undefined) throw new Error("flag needs on, off or default");
			if (words.length !== 3) throw new Error("flag takes a name and on|off|default");
			return { kind: "flag", name: a, value };
		}
		case "min-content-version":
			if (words.length !== 2) throw new Error("min-content-version takes one number");
			return { kind: "minContentVersion", value: whole(a, "the version") };
		case "unfreeze":
			if (words.length !== 2) throw new Error("unfreeze takes one userId");
			return { kind: "unfreeze", userId: whole(a, "userId") };
		case "unfreeze-remove":
			if (words.length !== 2) throw new Error("unfreeze-remove takes one userId");
			return { kind: "unfreezeRemove", userId: whole(a, "userId") };
		case "anticheat":
			if (words.length !== 3 || a === undefined) throw new Error("anticheat takes a key and a whole number or default");
			return { kind: "antiCheat", key: a, value: b === "default" ? "default" : whole(b, "the value") };
		default:
			throw new Error(`unknown change "${op ?? ""}" (flag, min-content-version, unfreeze, unfreeze-remove, anticheat)`);
	}
}

/** A short human summary of a stored value. */
export function describeConfig(raw: unknown): string {
	if (raw === undefined || raw === null) return "Config_v1/flags is not set: every server uses the content defaults.";
	if (!isPlainObject(raw)) return "Config_v1/flags is not a JSON object; servers keep their last good config.";
	const lines: Array<string> = [];
	lines.push(`rev ${String(raw["rev"] ?? 0)}, updated ${String(raw["updatedAt"] ?? "(unknown)")}`);
	const flags = isPlainObject(raw["flags"]) ? Object.entries(raw["flags"]) : [];
	lines.push(flags.length === 0 ? "flags: no overrides" : "flags:");
	for (const [name, on] of flags) lines.push(`  ${name} = ${String(on)}`);
	lines.push(`minContentVersion: ${String(raw["minContentVersion"] ?? 0)} (this checkout: ${CONTENT_VERSION})`);
	const list = Array.isArray(raw["unfreeze"]) ? (raw["unfreeze"] as Array<unknown>) : [];
	lines.push(`unfreeze: ${list.length} entr${list.length === 1 ? "y" : "ies"}`);
	for (const e of list) if (isPlainObject(e)) lines.push(`  user ${String(e["userId"])} ticket ${String(e["ticket"])}`);
	const anti = isPlainObject(raw["antiCheat"]) ? Object.entries(raw["antiCheat"]) : [];
	lines.push(anti.length === 0 ? "antiCheat: no overrides" : "antiCheat:");
	for (const [key, v] of anti) lines.push(`  ${key} = ${String(v)}`);
	return lines.join("\n");
}

function readStdinJson(): unknown {
	const text = readFileSync(0, "utf8").trim();
	if (text === "" || text === "null") return undefined;
	return JSON.parse(text) as unknown;
}

function main(argv: ReadonlyArray<string>): number {
	const [cmd, ...rest] = argv;
	if (cmd === "show") {
		process.stdout.write(`${describeConfig(readStdinJson())}\n`);
		return 0;
	}
	if (cmd !== "edit") {
		process.stderr.write("usage: liveConfig.ts edit <change...> --now <unixSeconds> [--confirm-raise] | show\n");
		return 2;
	}
	const nowAt = rest.indexOf("--now");
	if (nowAt < 0 || rest[nowAt + 1] === undefined || !/^[0-9]+$/.test(rest[nowAt + 1]!)) {
		process.stderr.write("edit needs --now <unixSeconds>\n");
		return 2;
	}
	const now = Number(rest[nowAt + 1]);
	const confirmRaise = rest.includes("--confirm-raise");
	const words = rest.filter((w, i) => i !== nowAt && i !== nowAt + 1 && w !== "--confirm-raise");
	try {
		const edit = parseEditArgs(words);
		const next = applyEdit(readStdinJson(), edit, {
			now,
			contentVersion: CONTENT_VERSION,
			flagNames: FLAG_NAMES,
			confirmRaise,
		});
		process.stdout.write(`${JSON.stringify(next)}\n`);
		return 0;
	} catch (e) {
		process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
		return 1;
	}
}

if (process.argv[1] !== undefined && /liveConfig\.ts$/.test(process.argv[1])) {
	process.exitCode = main(process.argv.slice(2));
}
