// Relay Pads: one per zone near its entry, bought once with Scrap (relay sink). Towing a wreck
// onto a pad you own docks it remotely.
//
// The relay dock check is slice 1's dock-claim validator (validateDockClaim), run against the
// pad's bay instead of the dock's. Only the relay-specific checks (is there a pad, does the
// player own it, is its zone open) come first, here. Owning a pad costs Scrap once; docking on
// it costs nothing.
// Pure: no Roblox services, so Lune specs can use it.

import { TowConstants } from "shared/content/generated";
import { ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { BayVolume } from "shared/towserver/rules";
import { TowRejectReason, TowTrack, insideBay, isSoftReject, validateDockClaim } from "shared/towserver/validation";
import { Vec3 } from "shared/tow/vec";
import { relayPadBay } from "./layout";
import { SinkRequest, ZonePlayerState, hasRelay, hasZone, isZoneId, normalizeRelayList } from "./state";

// ---- Buying a pad -------------------------------------------------------------------------

export type RelayBuyRejectReason = "unknown_zone" | "zone_locked" | "scrap_low";

export type RelayBuyPlan =
	| { readonly kind: "already" }
	| { readonly kind: "rejected"; readonly reason: RelayBuyRejectReason }
	| { readonly kind: "charge"; readonly request: SinkRequest };

/** What buying `zone`'s Relay Pad would take. Same two steps as unlocking a zone (gate.ts). */
export function planRelayPurchase(state: ZonePlayerState, zone: ZoneId): RelayBuyPlan {
	if (!isZoneId(zone)) return { kind: "rejected", reason: "unknown_zone" };
	if (hasRelay(state, zone)) return { kind: "already" };
	if (!hasZone(state, zone)) return { kind: "rejected", reason: "zone_locked" };
	const price = ZONES[zone].relayPadPrice;
	if (!(state.scrap >= price)) return { kind: "rejected", reason: "scrap_low" };
	return { kind: "charge", request: { sink: "relay", amount: price, ref: zone } };
}

/** The relay list after buying `zone`'s pad. Idempotent; the result is always normalized. */
export function applyRelayPurchase(relays: ReadonlyArray<ZoneId>, zone: ZoneId): Array<ZoneId> {
	const updated = [...relays];
	if (isZoneId(zone) && !updated.includes(zone)) updated.push(zone);
	return normalizeRelayList(updated);
}

// ---- Docking on a pad ---------------------------------------------------------------------

/** Every reason a relay dock is refused: slice 1's reasons plus the relay-only ones. */
export type RelayRejectReason = TowRejectReason | "no_relay" | "relay_not_owned" | "zone_locked";

export type RelayVerdict =
	| { readonly ok: true; readonly zone: ZoneId }
	| { readonly ok: false; readonly reason: RelayRejectReason };

/**
 * Rejections that keep the tow going (the client may claim again): slice 1's soft reasons.
 * The relay-only reasons are hard: owning the pad or opening the zone cannot happen mid-tow.
 */
export function isSoftRelayReject(reason: RelayRejectReason): boolean {
	if (reason === "no_relay" || reason === "relay_not_owned" || reason === "zone_locked") return false;
	return isSoftReject(reason);
}

/**
 * Client side: true when the towed wreck sits in a Relay Pad the player owns, so the client
 * sends DockClaim. The server decides with pickClaimTarget and validateRelayClaim.
 */
export function inOwnedRelayPad(position: Vec3, player: Pick<ZonePlayerState, "relays">): boolean {
	const pad = relayPadAt(position);
	return pad !== undefined && hasRelay(player, pad);
}

/** The zone whose Relay Pad bay contains a world position, if any. */
export function relayPadAt(position: Vec3): ZoneId | undefined {
	for (const id of ZONE_IDS) {
		if (insideBay(position, relayPadBay(id))) return id;
	}
	return undefined;
}

export interface RelayClaimInput {
	readonly track: TowTrack | undefined;
	readonly wreckPosition: Vec3;
	readonly characterPosition: Vec3 | undefined;
	readonly now: number;
	/** The pad the claim is for (relayPadAt on the server's wreck position, or pickClaimTarget). */
	readonly zone: ZoneId;
	readonly player: Pick<ZonePlayerState, "zones" | "relays">;
}

/**
 * Checks a dock claim on a Relay Pad. Relay checks first; then slice 1's validateDockClaim
 * against the pad's bay, which keeps every dock rule (track, bay, 20 studs, minimum time,
 * smooth path). Call it once per claim: validateDockClaim adds the claim-time sample to the track.
 */
export function validateRelayClaim(input: RelayClaimInput, tow: TowConstants): RelayVerdict {
	if (!isZoneId(input.zone)) return { ok: false, reason: "no_relay" };
	if (!hasRelay(input.player, input.zone)) return { ok: false, reason: "relay_not_owned" };
	if (!hasZone(input.player, input.zone)) return { ok: false, reason: "zone_locked" };
	const verdict = validateDockClaim(
		{
			track: input.track,
			wreckPosition: input.wreckPosition,
			characterPosition: input.characterPosition,
			bay: relayPadBay(input.zone),
			now: input.now,
		},
		tow,
	);
	return verdict.ok ? { ok: true, zone: input.zone } : verdict;
}

/** How far outside a pad (studs) a wreck still counts as aimed at it. */
const NEAR_PAD_MARGIN = 6;

function grow(half: Vec3, by: number): Vec3 {
	return { x: half.x + by, y: half.y + by, z: half.z + by };
}

/** Where a dock claim is aimed: the home dock bay, a Relay Pad, or neither. */
export type ClaimTarget =
	| { readonly kind: "dock"; readonly bay: BayVolume }
	| { readonly kind: "relay"; readonly zone: ZoneId }
	| { readonly kind: "none" };

/**
 * Picks the target for a DockClaim from the wreck's server position: the home dock bay wins,
 * then a Relay Pad the player owns, then any Relay Pad (so the refusal says relay_not_owned),
 * else none (the caller runs the dock check as before, which answers not_in_bay).
 */
export function pickClaimTarget(
	wreckPosition: Vec3,
	dockBay: BayVolume,
	player: Pick<ZonePlayerState, "relays">,
): ClaimTarget {
	if (insideBay(wreckPosition, dockBay)) return { kind: "dock", bay: dockBay };
	const pad = relayPadAt(wreckPosition);
	if (pad !== undefined) return { kind: "relay", zone: pad };
	// A wreck near but not in a pad it owns: aim at that pad so the soft not_in_bay applies.
	for (const id of player.relays) {
		const bay = relayPadBay(id);
		if (insideBay(wreckPosition, { centre: bay.centre, halfSize: grow(bay.halfSize, NEAR_PAD_MARGIN) })) {
			return { kind: "relay", zone: id };
		}
	}
	return { kind: "none" };
}
