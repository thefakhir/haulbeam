// PolicyGate's rules: which PolicyService field opens which capability, the fetch with retries,
// and the deny-all default. A capability is true only after a fetch succeeded and its field
// said yes; while the fetch is pending, after it failed, or when the field is missing or not a
// boolean, every capability is false (fail closed).
// Capabilities are added by the slice that first needs one: slice 13 adds endlessFeed, slice 16b
// contentSharing (the Daily Derelict share links).
// Pure: no Roblox services (the fetch and the wait are passed in), so Lune specs can use it.

/** What a feature may ask PolicyGate for. */
export type PolicyCapability = "endlessFeed" | "contentSharing";

export interface PolicyField {
	/** The field of GetPolicyInfoForPlayerAsync's result. */
	readonly field: string;
	/** True when the field means "restricted" (the capability is its opposite). */
	readonly inverted: boolean;
}

export const POLICY_FIELDS: { readonly [K in PolicyCapability]: PolicyField } = {
	// The feed shows at most the last few lines, so it is not endless content; it is gated anyway.
	endlessFeed: { field: "IsEndlessContentLoadAllowed", inverted: false },
	// Share links and the friend's time they carry (slice 16b).
	contentSharing: { field: "IsContentSharingAllowed", inverted: false },
};

export const POLICY_CAPABILITIES: ReadonlyArray<PolicyCapability> = ["endlessFeed", "contentSharing"];

export type PolicyCaps = { readonly [K in PolicyCapability]: boolean };

export type GateState =
	| { readonly kind: "pending" }
	| { readonly kind: "ready"; readonly caps: PolicyCaps }
	| { readonly kind: "failed" };

export const PENDING: GateState = { kind: "pending" };
export const FAILED: GateState = { kind: "failed" };

/** Seconds to wait before each retry: 3 retries after the first try, so 4 tries in all. */
export const POLICY_RETRY_DELAYS: ReadonlyArray<number> = [1, 2, 4];

/** Every capability false. */
export function denyAll(): PolicyCaps {
	return { endlessFeed: false, contentSharing: false };
}

/** The capabilities a policy result grants. A field that is not a boolean grants nothing. */
export function capsFromPolicy(info: unknown): PolicyCaps {
	const caps = denyAll() as { [K in PolicyCapability]: boolean };
	if (!typeIs(info, "table")) return caps;
	const t = info as { [key: string]: unknown };
	for (const cap of POLICY_CAPABILITIES) {
		const { field, inverted } = POLICY_FIELDS[cap];
		const value = t[field];
		if (!typeIs(value, "boolean")) continue;
		caps[cap] = inverted ? !value : value;
	}
	return caps;
}

/** True only when the state is ready and grants the capability. */
export function allows(state: GateState | undefined, cap: PolicyCapability): boolean {
	return state !== undefined && state.kind === "ready" && state.caps[cap] === true;
}

export interface PolicyFetchDeps {
	/** Calls PolicyService for the player; may throw or yield. */
	readonly fetch: () => unknown;
	/** Waits this many seconds (task.wait on the server, nothing in specs). */
	readonly wait: (seconds: number) => void;
	/** False once the player has left: no more retries. */
	readonly stillWanted: () => boolean;
	readonly retryDelays?: ReadonlyArray<number>;
}

/**
 * Fetches a player's policy: one try, then a retry after each delay. Returns ready with the
 * granted capabilities, or failed (deny all) when every try threw or returned no table, or the
 * player left. Yields only through deps.
 */
export function fetchGateState(deps: PolicyFetchDeps): GateState {
	const delays = deps.retryDelays ?? POLICY_RETRY_DELAYS;
	for (let attempt = 0; attempt <= delays.size(); attempt++) {
		if (attempt > 0) {
			deps.wait(delays[attempt - 1]);
		}
		if (!deps.stillWanted()) return FAILED;
		const [ok, info] = pcall(deps.fetch);
		if (ok && typeIs(info, "table")) return { kind: "ready", caps: capsFromPolicy(info) };
	}
	return FAILED;
}
