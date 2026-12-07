// The decisions of scripts/erase-player.sh, the right-to-erasure runbook: which data store keys
// hold a player's data, and whether a game server holds the profile right now. It never talks to
// the network and never sees a key: the script does the HTTP calls through scripts/lib-cloud.sh.
//
// Usage:
//   tsx tools/erasure.ts targets <userId>          one "store<TAB>scope<TAB>key" line per target
//   tsx tools/erasure.ts session --now <unixSeconds> entry value JSON on stdin; prints
//                                                   none | stale | active
//   tsx tools/erasure.ts window                     ACTIVE_WINDOW_SECONDS, for the script's messages
//
// Today a player's data is one entry: Profiles_v1, scope global, key P_<userId>. MemoryStore
// entries (boards) expire by themselves within about 30 hours. A slice that adds a store holding
// a user id adds its keys to erasureTargets() in the same PR, with a spec.
import { readFileSync } from "node:fs";

export interface Target {
	store: string;
	scope: string;
	key: string;
}

/** Largest user id accepted: ids are positive whole numbers that fit a double exactly. */
const MAX_USER_ID = Number.MAX_SAFE_INTEGER;

/** A positive whole user id from text, or undefined. No signs, spaces, leading zeros or exponents. */
export function parseUserId(text: string): number | undefined {
	if (!/^[1-9][0-9]{0,15}$/.test(text)) return undefined;
	const n = Number(text);
	return Number.isSafeInteger(n) && n <= MAX_USER_ID ? n : undefined;
}

/** Every data store entry that holds this player's data. Exact keys only, never a prefix. */
export function erasureTargets(userId: number): Array<Target> {
	if (!Number.isSafeInteger(userId) || userId < 1) throw new Error(`bad user id: ${userId}`);
	return [{ store: "Profiles_v1", scope: "global", key: `P_${userId}` }];
}

/**
 * ProfileStore saves at least every 300 s while a server holds the profile, and MetaData.LastUpdate
 * is the time of the last save. A held session saved within this window is treated as live.
 * ProfileStore 1.0.3 itself treats a session as dead only after ASSUME_DEAD = 630 s without a
 * save, so the window must be at least that; 900 s leaves room for clock skew between the game
 * servers and this machine.
 */
export const ACTIVE_WINDOW_SECONDS = 900;

export type SessionState = "none" | "stale" | "active";

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Whether a game server holds the profile (MetaData.ActiveSession). After a delete, the holder's
 * saves fail on the missing entry (ProfileStore 1.0.3 source) while the player keeps playing on
 * unsaved data, so the script refuses while the session is active.
 * A session with no LastUpdate, or one in the future, counts as active (fail closed).
 */
export function sessionState(value: unknown, now: number): SessionState {
	if (!isRecord(value) || !isRecord(value.MetaData)) return "none";
	const meta = value.MetaData;
	if (meta.ActiveSession === undefined || meta.ActiveSession === null) return "none";
	const last = meta.LastUpdate;
	if (typeof last !== "number" || !Number.isFinite(last)) return "active";
	const age = now - last;
	return age > ACTIVE_WINDOW_SECONDS ? "stale" : "active";
}

/** A key-value store as far as erasure needs it (the spec uses a Map; Open Cloud in the script). */
export interface EntryStore {
	keys(store: string, scope: string): Array<string>;
	remove(store: string, scope: string, key: string): void;
}

/** Removes every target of the user from the store; returns the keys it removed. */
export function erase(store: EntryStore, userId: number): Array<string> {
	const removed: Array<string> = [];
	for (const t of erasureTargets(userId)) {
		if (store.keys(t.store, t.scope).includes(t.key)) {
			store.remove(t.store, t.scope, t.key);
			removed.push(`${t.store}/${t.scope}/${t.key}`);
		}
	}
	return removed;
}

// ----- CLI -----

function main(argv: ReadonlyArray<string>): number {
	const [cmd, ...args] = argv;
	if (cmd === "targets") {
		const userId = parseUserId(args[0] ?? "");
		if (userId === undefined) throw new Error("the user id must be a positive whole number with no leading zero");
		for (const t of erasureTargets(userId)) console.log(`${t.store}\t${t.scope}\t${t.key}`);
		return 0;
	}
	if (cmd === "session") {
		const i = args.indexOf("--now");
		const now = Number(i >= 0 ? args[i + 1] : NaN);
		if (!Number.isSafeInteger(now)) throw new Error("--now must be Unix seconds");
		const text = readFileSync(0, "utf8").trim();
		console.log(sessionState(text.length > 0 ? (JSON.parse(text) as unknown) : null, now));
		return 0;
	}
	if (cmd === "window") {
		console.log(ACTIVE_WINDOW_SECONDS);
		return 0;
	}
	throw new Error(`unknown command: ${cmd ?? "(none)"} (expected targets, session or window)`);
}

if (process.argv[1] !== undefined && /erasure\.ts$/.test(process.argv[1])) {
	try {
		process.exitCode = main(process.argv.slice(2));
	} catch (err) {
		console.error(`erasure.ts: ${err instanceof Error ? err.message : String(err)}`);
		process.exitCode = 2;
	}
}
