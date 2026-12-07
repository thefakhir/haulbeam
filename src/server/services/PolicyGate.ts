// PolicyGate on the server: fetches each player's PolicyService info once per session (pcall,
// 3 retries with backoff, shared/policy/gate) and answers can(player, capability). Every answer
// is false while the fetch is pending, after it failed, and for a player who has left (fail
// closed). The fetch runs in its own thread, so it never holds up the join.
import { PolicyService, Players } from "@rbxts/services";
import { GateState, PENDING, PolicyCapability, allows, fetchGateState } from "shared/policy/gate";

/** Player -> their gate. Keyed by the Player object: a rejoin is a new Player and fetches again. */
const states = new Map<Player, GateState>();
const resolvedHandlers = new Array<(player: Player) => void>();

/** The fetch, replaceable so the smoke test can stub PolicyService. */
let fetchPolicy: (player: Player) => unknown = (player) => PolicyService.GetPolicyInfoForPlayerAsync(player);

/** True when the player's policy allows the capability. False while pending or on any failure. */
export function can(player: Player, cap: PolicyCapability): boolean {
	return allows(states.get(player), cap);
}

/** The player's gate state, for logs and the smoke test. undefined before their join started it. */
export function stateOf(player: Player): GateState | undefined {
	return states.get(player);
}

/** Calls handler (in a new thread) each time a player's fetch finishes, allowed or not. */
export function onResolved(handler: (player: Player) => void): void {
	resolvedHandlers.push(handler);
}

/** Replaces the PolicyService call (smoke tests only). */
export function setFetchForTests(fetch: (player: Player) => unknown): void {
	fetchPolicy = fetch;
}

/** Starts the player's fetch once; safe to call again. */
export function watch(player: Player): void {
	if (states.has(player)) return;
	states.set(player, PENDING);
	task.spawn(() => {
		const state = fetchGateState({
			fetch: () => fetchPolicy(player),
			wait: (seconds) => task.wait(seconds),
			stillWanted: () => player.Parent === Players && states.has(player),
		});
		// The player left while the fetch ran: keep nothing.
		if (!states.has(player)) return;
		states.set(player, state);
		if (state.kind === "failed") warn(`[Haulbeam] policy fetch failed for ${player.UserId}; policy features stay hidden`);
		for (const handler of resolvedHandlers) task.spawn(handler, player);
	});
}

export function start(): void {
	Players.PlayerAdded.Connect(watch);
	Players.PlayerRemoving.Connect((player) => states.delete(player));
	for (const player of Players.GetPlayers()) watch(player);
}
