// Zone layout in world space. Content stores every point local to the zone's origin; these
// helpers add the origin. Pure: no Roblox services, so Lune specs can use it.

import { ZONE_IDS, ZONES, ZoneBox, ZoneId, ZoneVec } from "shared/content/generatedZones";
import { BayVolume } from "shared/towserver/rules";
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

export function insideBox(position: Vec3, box: BayVolume): boolean {
	return (
		math.abs(position.x - box.centre.x) <= box.halfSize.x &&
		math.abs(position.y - box.centre.y) <= box.halfSize.y &&
		math.abs(position.z - box.centre.z) <= box.halfSize.z
	);
}

/** The zone containing a world position, or undefined between zones. Zones never overlap. */
export function zoneAt(position: Vec3): ZoneId | undefined {
	for (const id of ZONE_IDS) {
		if (insideBox(position, zoneBounds(id))) return id;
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
