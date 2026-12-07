// The zone ports over a real profile: the zone lists live in ProfileV1, and Scrap is burned
// through the profile's ledger (@haulbeam/ledger), so the save audit sees every fee and price.
// Pure: no Roblox services. The server passes how to find a profile and what to do after a
// change (publish the attributes); specs pass a profile held in memory.
import { burnScrap } from "@haulbeam/ledger";
import { ProfileV1 } from "shared/profile/schema";
import { ScrapSinkPort, SpendResult, ZoneProfilePort } from "./seams";
import { normalizeRelayList, normalizeZoneList } from "./state";

export interface ProfileAccess {
	/** The player's loaded profile data, or undefined (refuse everything). */
	dataOf(userId: number): ProfileV1 | undefined;
	/** True while the player's economy is frozen (the ledger audit failed). */
	isFrozen(userId: number): boolean;
	/** Called after any change, so the server can publish the attributes. */
	changed(userId: number): void;
}

/**
 * The stored list with every id of `ids` it lacks added at the end. Entries this build does not
 * know (a zone from a newer release, bought on a newer server) stay, so a purchase here never
 * erases them; reads normalize to known ids instead.
 */
export function keepAndAdd(stored: ReadonlyArray<string>, ids: ReadonlyArray<string>): Array<string> {
	const out = [...stored];
	for (const id of ids) if (!out.includes(id)) out.push(id);
	return out;
}

/** Reads and writes the zone fields of the loaded profile. Writes only ever add ids. */
export function profileZonePort(access: ProfileAccess): ZoneProfilePort {
	return {
		read(userId) {
			const data = access.dataOf(userId);
			if (!data) return undefined;
			return {
				beamPower: data.beamPower,
				scrap: data.scrap,
				zones: normalizeZoneList(data.zones ?? []),
				relays: normalizeRelayList(data.relays ?? []),
			};
		},
		writeZones(userId, zones) {
			const data = access.dataOf(userId);
			if (!data) return;
			data.zones = keepAndAdd(data.zones ?? [], zones);
			access.changed(userId);
		},
		writeRelays(userId, relays) {
			const data = access.dataOf(userId);
			if (!data) return;
			data.relays = keepAndAdd(data.relays ?? [], relays);
			access.changed(userId);
		},
	};
}

/** Burns through the profile's ledger. No yield between the balance check and the burn. */
export function profileScrapSink(access: ProfileAccess): ScrapSinkPort {
	return {
		spend(userId, request): SpendResult {
			const data = access.dataOf(userId);
			if (!data) return "no_profile";
			if (access.isFrozen(userId)) return "frozen";
			if (!burnScrap(data, request.sink, request.amount)) return "insufficient";
			access.changed(userId);
			return "spent";
		},
	};
}
