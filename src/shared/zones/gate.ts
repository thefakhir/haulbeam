// Zone gates: a Beam Power requirement plus a one-time Scrap fee (zone_fee sink).
// Unlocking is two steps so the ledger stays the authority on Scrap:
//   1. planUnlock: already open, refused (with a reason), or a charge request;
//   2. the caller sends the request to the ledger; only if it is spent, applyUnlock.
// applyUnlock is idempotent: unlocking an open zone again changes nothing and charges nothing.
// Pure: no Roblox services, so Lune specs can use it.

import { ZONES, ZoneId } from "shared/content/generatedZones";
import { SinkRequest, ZonePlayerState, hasZone, isZoneId, normalizeZoneList } from "./state";

/** Why a gate stays shut. Shown in the gate panel and logged; keep them short. */
export type GateRejectReason = "unknown_zone" | "needs_previous" | "beam_power_low" | "scrap_low";

export type GateVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: GateRejectReason };

export type UnlockPlan =
	| { readonly kind: "already" }
	| { readonly kind: "rejected"; readonly reason: GateRejectReason }
	| { readonly kind: "charge"; readonly request: SinkRequest };

/**
 * Checks a zone's gate for a player, in a fixed order: the zone before it, Beam Power, then
 * Scrap. Does not look at whether the zone is already open (see planUnlock).
 */
export function checkGate(state: ZonePlayerState, zone: ZoneId): GateVerdict {
	if (!isZoneId(zone)) return { ok: false, reason: "unknown_zone" };
	const gate = ZONES[zone].gate;
	if (gate.requires !== undefined && !hasZone(state, gate.requires)) return { ok: false, reason: "needs_previous" };
	if (!(state.beamPower >= gate.beamPower)) return { ok: false, reason: "beam_power_low" };
	if (!(state.scrap >= gate.fee)) return { ok: false, reason: "scrap_low" };
	return { ok: true };
}

/**
 * What unlocking `zone` would take. A zone with no fee still goes through the charge step; the
 * charge (chargeSink in service.ts) treats 0 Scrap as paid without calling the ledger.
 */
export function planUnlock(state: ZonePlayerState, zone: ZoneId): UnlockPlan {
	if (!isZoneId(zone)) return { kind: "rejected", reason: "unknown_zone" };
	if (hasZone(state, zone)) return { kind: "already" };
	const verdict = checkGate(state, zone);
	if (!verdict.ok) return { kind: "rejected", reason: verdict.reason };
	return { kind: "charge", request: { sink: "zone_fee", amount: ZONES[zone].gate.fee, ref: zone } };
}

/** The zone list after unlocking `zone`. Idempotent; the result is always normalized. */
export function applyUnlock(zones: ReadonlyArray<ZoneId>, zone: ZoneId): Array<ZoneId> {
	const updated = [...zones];
	if (isZoneId(zone) && !updated.includes(zone)) updated.push(zone);
	return normalizeZoneList(updated);
}
