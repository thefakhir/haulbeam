// What the zone logic needs to know about a player, and the sink requests it produces.
// Pure: no Roblox services, so Lune specs can use it. Lives under shared/ so specs can load it;
// the economy parts run on the server only.

import { START_ZONE, ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";

/**
 * The slice of a player's profile the zone logic reads. Field names match the profile
 * (`beamPower`, `scrap`, `zones`, `relays`), so the profile itself fits this shape.
 */
export interface ZonePlayerState {
	readonly beamPower: number;
	readonly scrap: number;
	/** Unlocked zones. The starting zone counts as unlocked even if it is missing here. */
	readonly zones: ReadonlyArray<ZoneId>;
	/** Zones whose Relay Pad the player owns. */
	readonly relays: ReadonlyArray<ZoneId>;
}

/** The ledger sinks this slice adds. */
export type ZoneSinkId = "zone_fee" | "relay";

/**
 * A request to burn Scrap through the ledger. The zone logic never changes Scrap itself: it
 * asks, and acts only once the ledger says the Scrap was spent.
 */
export interface SinkRequest {
	readonly sink: ZoneSinkId;
	/** Whole Scrap, from content (never from the client). */
	readonly amount: number;
	/** The zone the Scrap was spent on, for the ledger and analytics. */
	readonly ref: ZoneId;
}

/** True for a string that names a zone in content. */
export function isZoneId(value: unknown): value is ZoneId {
	return typeIs(value, "string") && ZONES[value as ZoneId] !== undefined;
}

/** True if the player has the zone (the starting zone always counts). */
export function hasZone(state: Pick<ZonePlayerState, "zones">, zone: ZoneId): boolean {
	return zone === START_ZONE || state.zones.includes(zone);
}

/**
 * True if the player may lock onto, or dock, a wreck that spawned in `zone`: the zone must be one
 * they have. The access check only sees where the character stands, and the space outside every
 * zone box counts as "between zones", so without this a character placed just past a zone's far
 * edge could tow that zone's wrecks without its gate. With no loaded state only the starting
 * zone's wrecks pass; a wreck with no known zone counts as the starting zone's.
 */
export function mayTowFrom(state: Pick<ZonePlayerState, "zones"> | undefined, zone: ZoneId | undefined): boolean {
	if (zone === undefined || zone === START_ZONE) return true;
	return state !== undefined && hasZone(state, zone);
}

/** True if the player owns the zone's Relay Pad. */
export function hasRelay(state: Pick<ZonePlayerState, "relays">, zone: ZoneId): boolean {
	return state.relays.includes(zone);
}

/**
 * A clean zone list: known ids only, each once, the starting zone first, in unlock order.
 * Use on a loaded profile list before trusting it.
 */
export function normalizeZoneList(list: ReadonlyArray<string>): Array<ZoneId> {
	const out = new Array<ZoneId>();
	for (const id of ZONE_IDS) {
		if (id === START_ZONE || list.includes(id)) out.push(id);
	}
	return out;
}

/** Like normalizeZoneList, without forcing the starting zone in (relays are bought one by one). */
export function normalizeRelayList(list: ReadonlyArray<string>): Array<ZoneId> {
	const out = new Array<ZoneId>();
	for (const id of ZONE_IDS) {
		if (list.includes(id)) out.push(id);
	}
	return out;
}
