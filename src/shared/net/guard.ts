// RemoteGuard rules (plan 2.8), free of Roblox so Lune specs can drive them with a fake clock.
// - Each player has a token bucket per remote. Calls over the rate are dropped silently and
//   do not count against the player.
// - A malformed payload is rejected and counts as a strike. More than `strikeLimit` strikes in
//   `strikeWindow` seconds means kick.

import { Clock } from "../clock";
import { ClientRemoteSpec } from "./remotes";

export type GuardResult<A> =
	| { readonly verdict: "accept"; readonly args: A }
	| { readonly verdict: "drop" }
	| { readonly verdict: "reject" }
	| { readonly verdict: "kick" };

export interface GuardPolicy {
	readonly strikeLimit: number;
	readonly strikeWindow: number;
}

export const DEFAULT_GUARD_POLICY: GuardPolicy = { strikeLimit: 30, strikeWindow: 60 };

interface Bucket {
	tokens: number;
	updated: number;
}

interface PlayerState {
	readonly buckets: Map<string, Bucket>;
	/** Times of recent strikes, oldest first. */
	readonly strikes: Array<number>;
}

export class RemoteGuardState {
	private readonly players = new Map<number, PlayerState>();

	constructor(
		private readonly clock: Clock,
		private readonly policy: GuardPolicy = DEFAULT_GUARD_POLICY,
	) {}

	check<A extends ReadonlyArray<unknown>>(
		userId: number,
		spec: ClientRemoteSpec<A>,
		args: ReadonlyArray<unknown>,
	): GuardResult<A> {
		const state = this.stateOf(userId);
		const now = this.clock.now();
		if (!this.take(state, spec, now)) {
			return { verdict: "drop" };
		}
		const parsed = spec.parse(args);
		if (parsed === undefined) {
			return this.strike(state, now) ? { verdict: "kick" } : { verdict: "reject" };
		}
		return { verdict: "accept", args: parsed };
	}

	/** Strikes in the current window, for tests and logs. */
	strikeCount(userId: number): number {
		const state = this.players.get(userId);
		if (!state) return 0;
		this.prune(state, this.clock.now());
		return state.strikes.size();
	}

	forget(userId: number): void {
		this.players.delete(userId);
	}

	private stateOf(userId: number): PlayerState {
		let state = this.players.get(userId);
		if (!state) {
			state = { buckets: new Map(), strikes: [] };
			this.players.set(userId, state);
		}
		return state;
	}

	private take<A extends ReadonlyArray<unknown>>(state: PlayerState, spec: ClientRemoteSpec<A>, now: number): boolean {
		let bucket = state.buckets.get(spec.name);
		if (!bucket) {
			bucket = { tokens: spec.burst, updated: now };
			state.buckets.set(spec.name, bucket);
		}
		const elapsed = math.max(0, now - bucket.updated);
		bucket.tokens = math.min(spec.burst, bucket.tokens + elapsed * spec.ratePerSecond);
		bucket.updated = now;
		if (bucket.tokens >= 1) {
			bucket.tokens -= 1;
			return true;
		}
		return false;
	}

	/** Records a strike; returns true when the player is now over the limit. */
	private strike(state: PlayerState, now: number): boolean {
		state.strikes.push(now);
		this.prune(state, now);
		return state.strikes.size() > this.policy.strikeLimit;
	}

	private prune(state: PlayerState, now: number): void {
		while (state.strikes.size() > 0 && now - state.strikes[0] >= this.policy.strikeWindow) {
			state.strikes.shift();
		}
	}
}
