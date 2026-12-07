// The Zone service's logic: unlock a zone, buy a Relay Pad, check a relay dock. Every outside
// system comes in through a seam (seams.ts), so this runs in Lune with the defaults and on the
// server with the real profile, ledger and analytics.
// Pure: no Roblox services. The server wraps it with remotes (server/services/Zone.ts).

import { TowConstants } from "shared/content/generated";
import { ZoneId } from "shared/content/generatedZones";
import { GateRejectReason, applyUnlock, planUnlock } from "./gate";
import { RelayBuyRejectReason, RelayClaimInput, RelayVerdict, applyRelayPurchase, planRelayPurchase, validateRelayClaim } from "./relay";
import { ScrapSinkPort, SpendResult, ZoneAnalyticsPort, ZoneProfilePort } from "./seams";
import { SinkRequest } from "./state";

/** Refusals from the ledger, passed through so the UI can say "economy paused" etc. */
export type LedgerRefusal = Exclude<SpendResult, "spent">;

export type UnlockOutcome =
	| { readonly ok: true; readonly changed: boolean }
	| { readonly ok: false; readonly reason: GateRejectReason | LedgerRefusal };

export type RelayBuyOutcome =
	| { readonly ok: true; readonly changed: boolean }
	| { readonly ok: false; readonly reason: RelayBuyRejectReason | LedgerRefusal };

export interface ZoneServiceDeps {
	readonly profiles: ZoneProfilePort;
	readonly ledger: ScrapSinkPort;
	readonly analytics: ZoneAnalyticsPort;
}

/**
 * Spends a sink request through the ledger and logs it. A request for 0 Scrap (a gate tuned to
 * Beam Power only) counts as spent without a ledger call or an economy event: the real ledger
 * refuses a burn of 0, which would otherwise leave a free gate shut with "not enough Scrap".
 */
export function chargeSink(
	deps: Pick<ZoneServiceDeps, "ledger" | "analytics">,
	userId: number,
	request: SinkRequest,
): SpendResult {
	if (request.amount === 0) return "spent";
	const spent = deps.ledger.spend(userId, request);
	if (spent === "spent") deps.analytics.scrapSpent(userId, request);
	return spent;
}

export class ZoneLogic {
	constructor(private readonly deps: ZoneServiceDeps) {}

	/**
	 * Unlocks a zone: gate check, fee through the zone_fee sink, then the zone is added.
	 * Idempotent: an open zone returns ok with changed = false and charges nothing.
	 * The caller holds the player's economy mutex.
	 */
	unlock(userId: number, zone: ZoneId): UnlockOutcome {
		const state = this.deps.profiles.read(userId);
		if (!state) return { ok: false, reason: "no_profile" };
		const plan = planUnlock(state, zone);
		if (plan.kind === "already") return { ok: true, changed: false };
		if (plan.kind === "rejected") return { ok: false, reason: plan.reason };
		const spent = this.charge(userId, plan.request);
		if (spent !== "spent") return { ok: false, reason: spent };
		this.deps.profiles.writeZones(userId, applyUnlock(state.zones, zone));
		this.deps.analytics.zoneUnlocked(userId, zone);
		return { ok: true, changed: true };
	}

	/** Buys a zone's Relay Pad through the relay sink. Idempotent like unlock. */
	buyRelay(userId: number, zone: ZoneId): RelayBuyOutcome {
		const state = this.deps.profiles.read(userId);
		if (!state) return { ok: false, reason: "no_profile" };
		const plan = planRelayPurchase(state, zone);
		if (plan.kind === "already") return { ok: true, changed: false };
		if (plan.kind === "rejected") return { ok: false, reason: plan.reason };
		const spent = this.charge(userId, plan.request);
		if (spent !== "spent") return { ok: false, reason: spent };
		this.deps.profiles.writeRelays(userId, applyRelayPurchase(state.relays, zone));
		return { ok: true, changed: true };
	}

	/** Checks a relay dock for a player, reading their owned pads and zones from the profile. */
	checkRelayClaim(userId: number, input: Omit<RelayClaimInput, "player">, tow: TowConstants): RelayVerdict {
		const state = this.deps.profiles.read(userId);
		if (!state) return { ok: false, reason: "relay_not_owned" };
		return validateRelayClaim({ ...input, player: state }, tow);
	}

	private charge(userId: number, request: SinkRequest): SpendResult {
		return chargeSink(this.deps, userId, request);
	}
}
