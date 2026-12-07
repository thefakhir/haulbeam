// Remote specs for zones and Relay Pads, in the same shape as shared/net/remotes.ts. They are
// not in CLIENT_REMOTES yet: adding them there and wiring the handlers is an integration step
// (INTEGRATION-slice5.md). Clients send a zone id only; the fee and price come from content.
// Docking on a Relay Pad needs no new remote: DockClaim picks the pad (relay.ts pickClaimTarget).
// Pure: no Roblox services.

import { ClientRemoteSpec, MAX_STRING_LENGTH } from "shared/net/remotes";
import { ZoneId } from "shared/content/generatedZones";
import { isZoneId } from "./state";

export const ZONE_REMOTES = {
	unlockZone: "UnlockZone",
	buyRelayPad: "BuyRelayPad",
} as const;

function parseZoneIdOnly(args: ReadonlyArray<unknown>): [ZoneId] | undefined {
	if (args.size() !== 1) return undefined;
	const id = args[0];
	if (!typeIs(id, "string") || id.size() > MAX_STRING_LENGTH) return undefined;
	return isZoneId(id) ? [id] : undefined;
}

/** Client asks to open a zone's gate: UnlockZone(zoneId). Moves Scrap: needs the economy mutex. */
export const UnlockZone: ClientRemoteSpec<[ZoneId]> = {
	name: ZONE_REMOTES.unlockZone,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready"],
	parse: parseZoneIdOnly,
};

/** Client asks to buy a zone's Relay Pad: BuyRelayPad(zoneId). Moves Scrap: needs the economy mutex. */
export const BuyRelayPad: ClientRemoteSpec<[ZoneId]> = {
	name: ZONE_REMOTES.buyRelayPad,
	ratePerSecond: 1,
	burst: 2,
	preconditions: ["ready"],
	parse: parseZoneIdOnly,
};

export const ZONE_CLIENT_REMOTES = [UnlockZone, BuyRelayPad] as const;
