// The last two steps of a client remote on the server, after the guard has accepted the payload
// (shared/net/guard): the preconditions, then the handler, under the per-player economy mutex
// when the remote moves value. RemoteGuard.onClientRemote calls this; specs drive it directly.
// Pure: no Roblox services.
import { EconomyMutex } from "./mutex";
import { Precondition } from "./remotes";

/** The parts of a ClientRemoteSpec the dispatch reads. */
export interface DispatchSpec {
	readonly preconditions: ReadonlyArray<Precondition>;
	readonly economy?: boolean;
}

/**
 * precondition: a precondition failed and the handler did not run (the caller logs a reject).
 * busy: an economy remote arrived while the same player's earlier one was still running; dropped.
 * ran: the handler ran.
 */
export type DispatchOutcome = "precondition" | "busy" | "ran";

/**
 * Checks the preconditions in order, then runs the handler (under the mutex for an economy
 * remote). A handler error is re-raised after the mutex is released.
 */
export function dispatchRemote(
	spec: DispatchSpec,
	userId: number,
	meets: (condition: Precondition) => boolean,
	mutex: EconomyMutex,
	handler: () => void,
): DispatchOutcome {
	for (const condition of spec.preconditions) {
		if (!meets(condition)) return "precondition";
	}
	if (spec.economy !== true) {
		handler();
		return "ran";
	}
	return mutex.run(userId, handler).ran ? "ran" : "busy";
}
