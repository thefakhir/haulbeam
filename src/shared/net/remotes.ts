// The one declarative table of remotes (plan 2.8). Every client-to-server remote has a
// hand-written parser, a token-bucket rate and its preconditions. Clients send intents and
// ids only, never positions, times, amounts or prices.
// Pure: no Roblox services. The server wires these in src/server/services/RemoteGuard.ts.
// Remote and folder names come from shared/tow/contract, which the client uses too.

import { TOW_REMOTES } from "shared/tow/contract";

/** Longest string any remote accepts. */
export const MAX_STRING_LENGTH = 32;

/** Checked by the server after the payload parses. Failing one is a reject, not a strike. */
export type Precondition = "ready" | "characterAlive";

export interface ClientRemoteSpec<A extends ReadonlyArray<unknown>> {
	readonly name: string;
	/** Tokens added per second. */
	readonly ratePerSecond: number;
	/** Bucket size: how many calls may arrive at once. */
	readonly burst: number;
	readonly preconditions: ReadonlyArray<Precondition>;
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

/** Client says its towed wreck is in the bay: DockClaim(wreckId). */
export const DockClaim: ClientRemoteSpec<[string]> = {
	name: TOW_REMOTES.dockClaim,
	ratePerSecond: 2,
	burst: 2,
	preconditions: ["ready", "characterAlive"],
	parse: parseWreckIdOnly,
};

export const CLIENT_REMOTES = [TowLock, TowDrop, DockClaim] as const;

/**
 * The one server-to-client event, TOW_REMOTES.towEvent: (kind: TowEventKind, wreckId: string).
 * - "locked": TowLock accepted. "rejected": TowLock refused.
 * - "dropped": the tow ended without a dock (TowDrop, a failed dock check, death, overspeed).
 * - "docked": DockClaim accepted; the client shows "+1".
 */
export const SERVER_EVENT_NAMES = [TOW_REMOTES.towEvent] as const;
