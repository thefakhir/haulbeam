// Client adapter for the tow remotes. Every server contract the client depends on goes through
// here, so a change on the server side touches one file. Names come from shared/tow/contract.
//
// The remotes are looked up in the background. Until they exist, sends are dropped with one
// warning, so the client never blocks on a missing remote.

import { ReplicatedStorage } from "@rbxts/services";
import { isTowEventKind, REMOTES_FOLDER, TOW_REMOTES, TowEventKind } from "shared/tow/contract";

export interface TowNet {
	readonly lock: (wreckId: string) => void;
	readonly drop: (wreckId: string) => void;
	readonly claimDock: (wreckId: string) => void;
	readonly onEvent: (handler: (kind: TowEventKind, wreckId: string) => void) => void;
}

const WAIT_SECONDS = 30;

export function createTowNet(): TowNet {
	const remotes = new Map<string, RemoteEvent>();
	const handlers = new Array<(kind: TowEventKind, wreckId: string) => void>();
	const warned = new Set<string>();

	function fire(name: string, wreckId: string) {
		const remote = remotes.get(name);
		if (remote === undefined) {
			if (!warned.has(name)) {
				warned.add(name);
				warn(`[Haulbeam] remote ${name} is not available yet; request dropped`);
			}
			return;
		}
		remote.FireServer(wreckId);
	}

	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, WAIT_SECONDS);
		if (folder === undefined) {
			warn(`[Haulbeam] ReplicatedStorage.${REMOTES_FOLDER} not found; towing is off`);
			return;
		}
		for (const name of [TOW_REMOTES.towLock, TOW_REMOTES.towDrop, TOW_REMOTES.dockClaim, TOW_REMOTES.towEvent]) {
			task.spawn(() => {
				const remote = folder.WaitForChild(name, WAIT_SECONDS);
				if (remote === undefined || !remote.IsA("RemoteEvent")) {
					warn(`[Haulbeam] RemoteEvent ${REMOTES_FOLDER}.${name} not found`);
					return;
				}
				remotes.set(name, remote);
				if (name === TOW_REMOTES.towEvent) {
					remote.OnClientEvent.Connect((kind: unknown, wreckId: unknown) => {
						if (!isTowEventKind(kind) || !typeIs(wreckId, "string")) return;
						for (const h of handlers) h(kind, wreckId);
					});
				}
			});
		}
	});

	return {
		lock: (wreckId) => fire(TOW_REMOTES.towLock, wreckId),
		drop: (wreckId) => fire(TOW_REMOTES.towDrop, wreckId),
		claimDock: (wreckId) => fire(TOW_REMOTES.dockClaim, wreckId),
		onEvent: (handler) => {
			handlers.push(handler);
		},
	};
}
