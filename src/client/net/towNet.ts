// Client adapter for the tow remotes. Every server contract the client depends on goes through
// here, so a change on the server side touches one file.
//
// The remotes are RemoteEvents in ReplicatedStorage.HaulbeamRemotes, declared with their guards
// in shared/net/remotes.ts:
//   TowLock(wreckId)   client -> server: lock the beam onto a drifting wreck
//   TowDrop()          client -> server: let go
//   DockClaim(wreckId) client -> server: the towed wreck is in the dock bay
//   TowResult(wreckId, ok, reason?)  server -> client: lock answer, or ok=false when the tow ends
//   DockResult(wreckId, ok, reason?) server -> client: ok=true means one wreck docked
// The names are repeated here until this branch and the server's share shared/net/remotes.ts.
//
// The remotes are looked up in the background. Until they exist, sends are dropped with one
// warning, so the client never blocks on a missing remote.

import { ReplicatedStorage } from "@rbxts/services";

const REMOTES_FOLDER = "HaulbeamRemotes";
const NAMES = {
	towLock: "TowLock",
	towDrop: "TowDrop",
	dockClaim: "DockClaim",
	towResult: "TowResult",
	dockResult: "DockResult",
} as const;

/** What the client's hold state machine needs to hear from the server. */
export type TowNetEvent = "locked" | "dropped" | "docked";

export interface TowNet {
	readonly lock: (wreckId: string) => void;
	readonly drop: () => void;
	readonly claimDock: (wreckId: string) => void;
	readonly onEvent: (handler: (kind: TowNetEvent, wreckId: string) => void) => void;
}

const WAIT_SECONDS = 30;

export function createTowNet(): TowNet {
	const remotes = new Map<string, RemoteEvent>();
	const handlers = new Array<(kind: TowNetEvent, wreckId: string) => void>();
	const warned = new Set<string>();

	function emit(kind: TowNetEvent, wreckId: string) {
		for (const h of handlers) h(kind, wreckId);
	}

	function fire(name: string, ...args: string[]) {
		const remote = remotes.get(name);
		if (remote === undefined) {
			if (!warned.has(name)) {
				warned.add(name);
				warn(`[Haulbeam] remote ${name} is not available yet; request dropped`);
			}
			return;
		}
		remote.FireServer(...args);
	}

	function listen(name: string, remote: RemoteEvent) {
		if (name === NAMES.towResult) {
			remote.OnClientEvent.Connect((wreckId: unknown, ok: unknown) => {
				if (!typeIs(wreckId, "string") || !typeIs(ok, "boolean")) return;
				// ok=false covers both a refused lock and a tow the server ended; the client
				// handles them the same way (beam off, back to idle).
				emit(ok ? "locked" : "dropped", wreckId);
			});
		} else if (name === NAMES.dockResult) {
			remote.OnClientEvent.Connect((wreckId: unknown, ok: unknown) => {
				// A refused claim needs nothing here: the server resets the wreck and ends the
				// tow through TowResult.
				if (typeIs(wreckId, "string") && ok === true) emit("docked", wreckId);
			});
		}
	}

	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, WAIT_SECONDS);
		if (folder === undefined) {
			warn(`[Haulbeam] ReplicatedStorage.${REMOTES_FOLDER} not found; towing is off`);
			return;
		}
		for (const [, name] of pairs(NAMES)) {
			task.spawn(() => {
				const remote = folder.WaitForChild(name, WAIT_SECONDS);
				if (remote === undefined || !remote.IsA("RemoteEvent")) {
					warn(`[Haulbeam] RemoteEvent ${REMOTES_FOLDER}.${name} not found`);
					return;
				}
				remotes.set(name, remote);
				listen(name, remote);
			});
		}
	});

	return {
		lock: (wreckId) => fire(NAMES.towLock, wreckId),
		drop: () => fire(NAMES.towDrop),
		claimDock: (wreckId) => fire(NAMES.dockClaim, wreckId),
		onEvent: (handler) => {
			handlers.push(handler);
		},
	};
}
