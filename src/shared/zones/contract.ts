// Names shared by the server and client for zones and Relay Pads: the player attributes the
// server replicates and the result event. Pure: no Roblox services.
import { ZONES, ZoneId, ZoneLookId } from "shared/content/generatedZones";
import { Vec3 } from "shared/tow/vec";
import { zoneAt } from "./layout";
import { isZoneId, normalizeRelayList, normalizeZoneList } from "./state";

/** Player attributes, set by the server from the profile (comma-separated zone ids). */
export const ZONE_ATTR = {
	zones: "Zones",
	relays: "Relays",
	/** The zone the character stands in (empty between zones), set by the server's access check. */
	current: "Zone",
} as const;

/** Client to server remotes (specs in shared/net/remotes.ts). */
export const ZONE_REMOTES = {
	unlockZone: "UnlockZone",
	buyRelayPad: "BuyRelayPad",
} as const;

/** Server to client: the result of an UnlockZone or BuyRelayPad request. */
export const ZONE_RESULT_EVENT = "ZoneResult";

/** What a ZoneResult says: which request, which zone, and ok or a short reason. */
export type ZoneRequestKind = "unlock" | "relay";

/** A zone list as an attribute value. */
export function encodeZoneList(list: ReadonlyArray<ZoneId>): string {
	return list.join(",");
}

/** A zone list from an attribute value; unknown ids are dropped. */
export function decodeZoneList(value: unknown): Array<ZoneId> {
	if (!typeIs(value, "string") || value === "") return normalizeZoneList([]);
	return normalizeZoneList(value.split(","));
}

/** A Relay Pad list from an attribute value; unknown ids are dropped. */
export function decodeRelayList(value: unknown): Array<ZoneId> {
	if (!typeIs(value, "string") || value === "") return [];
	return normalizeRelayList(value.split(","));
}

/** The Zone attribute value for a character at `position`: the zone's id, or "" between zones. */
export function zoneAttributeAt(position: Vec3): string {
	return zoneAt(position) ?? "";
}

/**
 * The look the client shows for a Zone attribute value, or undefined (between zones, or an id
 * this build does not know) to keep the look already on screen.
 */
export function lookForZoneAttribute(value: unknown): ZoneLookId | undefined {
	return isZoneId(value) ? ZONES[value].look : undefined;
}
