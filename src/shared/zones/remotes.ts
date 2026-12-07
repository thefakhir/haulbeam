// The zone remotes. Their specs live in shared/net/remotes.ts with every other client remote
// (CLIENT_REMOTES); this module re-exports them for the zone code. Pure: no Roblox services.
export { BuyRelayPad, UnlockZone } from "shared/net/remotes";
export { ZONE_REMOTES } from "./contract";
