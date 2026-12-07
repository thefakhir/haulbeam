// Zone layout in world space. Content stores every point local to the zone's origin; these
// helpers add the origin. Pure: no Roblox services, so Lune specs can use it.

import { ZONE_IDS, ZONES, ZoneBox, ZoneId, ZoneVec } from "shared/content/generatedZones";
import { BayVolume } from "shared/towserver/rules";
import { insideBay } from "shared/towserver/validation";
import { Vec3, add } from "shared/tow/vec";

/** A local point of `zone` in world space. */
export function toWorld(zone: ZoneId, point: ZoneVec): Vec3 {
	return add(ZONES[zone].layout.origin, point);
}

/** A local box of `zone` in world space, as the bay type the tow checks use. */
export function boxToWorld(zone: ZoneId, box: ZoneBox): BayVolume {
	return { centre: toWorld(zone, box.centre), halfSize: box.halfSize };
}

/** The zone's whole box in world space. */
export function zoneBounds(zone: ZoneId): BayVolume {
	const layout = ZONES[zone].layout;
	return { centre: layout.origin, halfSize: layout.bounds };
}

/** The zone containing a world position, or undefined between zones. Zones never overlap. */
export function zoneAt(position: Vec3): ZoneId | undefined {
	for (const id of ZONE_IDS) {
		if (insideBay(position, zoneBounds(id))) return id;
	}
	return undefined;
}

/** Where a player appears on entering the zone, in world space. */
export function arrivalPoint(zone: ZoneId): Vec3 {
	return toWorld(zone, ZONES[zone].layout.arrival);
}

/** The zone's gate in world space, or undefined for the starting zone. */
export function gateVolume(zone: ZoneId): BayVolume | undefined {
	const volume = ZONES[zone].gate.volume;
	return volume === undefined ? undefined : boxToWorld(zone, volume);
}

/** The zone's Relay Pad bay in world space. */
export function relayPadBay(zone: ZoneId): BayVolume {
	return boxToWorld(zone, ZONES[zone].layout.relayPad);
}

/** The zone's landmark in world space (for the zone look and the gate panel's camera). */
export function landmarkPoint(zone: ZoneId): Vec3 {
	return toWorld(zone, ZONES[zone].layout.landmark);
}

/** The zone's deck (the floor players walk on) in world space. */
export function deckBox(zone: ZoneId): BayVolume {
	return boxToWorld(zone, ZONES[zone].layout.deck);
}

/** Where a player without `zone` is sent back to, in world space (the start zone has none). */
export function gateOutside(zone: ZoneId): Vec3 | undefined {
	const outside = ZONES[zone].gate.outside;
	return outside === undefined ? undefined : toWorld(zone, outside);
}

/** The answer to "may a player with these zones stand here?". */
export type EntryVerdict = { readonly ok: true } | { readonly ok: false; readonly zone: ZoneId; readonly sendTo: Vec3 };

/**
 * Checks a position against the zones a player has. Inside a zone they do not have, the answer
 * names that zone and where to send them: the outside point of its gate, or, if the zone before
 * it is also shut, the arrival point of the furthest zone they have (always at least the start
 * zone). Between zones, or inside a zone they have, it is ok.
 */
export function canEnter(has: (zone: ZoneId) => boolean, position: Vec3): EntryVerdict {
	const zone = zoneAt(position);
	if (zone === undefined || has(zone)) return { ok: true };
	const requires = ZONES[zone].gate.requires;
	const outside = gateOutside(zone);
	if (requires !== undefined && has(requires) && outside !== undefined) return { ok: false, zone, sendTo: outside };
	let furthest = ZONE_IDS[0];
	for (const id of ZONE_IDS) if (has(id)) furthest = id;
	return { ok: false, zone, sendTo: arrivalPoint(furthest) };
}
