// Zones and Relay Pads on the server (slice 5).
// - UnlockZone(zoneId): the Beam Power gate and the zone_fee sink; BuyRelayPad(zoneId): the relay
//   sink. Both run under the per-player economy mutex (RemoteGuard), read every price from
//   content and answer with a ZoneResult event. The logic is shared/zones (ZoneLogic); this file
//   gives it the real profile, ledger and analytics.
// - Access: a few times a second every character is checked against the zones its player has. A
//   character inside a zone it has not unlocked is sent back before that zone's gate, and a tow
//   it holds is dropped. The current zone is set on the player as an attribute.
// - Relay docking: Dock.ts asks checkRelayClaim for a claim aimed at a Relay Pad.
import { Players } from "@rbxts/services";
import { TowConstants } from "shared/content/generated";
import { ZONE_IDS, ZoneId } from "shared/content/generatedZones";
import { BuyRelayPad, UnlockZone } from "shared/net/remotes";
import { ProfileV1 } from "shared/profile/schema";
import { ZONE_ATTR, ZONE_RESULT_EVENT, ZoneRequestKind } from "shared/zones/contract";
import { canEnter, zoneAt } from "shared/zones/layout";
import { RelayClaimInput, RelayVerdict } from "shared/zones/relay";
import { ProfileAccess, profileScrapSink, profileZonePort } from "shared/zones/profilePorts";
import { ZoneAnalyticsPort } from "shared/zones/seams";
import { ZoneLogic } from "shared/zones/service";
import { SinkRequest, ZonePlayerState, hasZone } from "shared/zones/state";
import { logEconomySink, logZoneUnlock } from "./Analytics";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** Seconds between access checks. */
const ACCESS_CHECK_SECONDS = 0.5;

function playerById(userId: number): Player | undefined {
	return Players.GetPlayerByUserId(userId);
}

function dataOf(userId: number): ProfileV1 | undefined {
	const player = playerById(userId);
	return player ? Profile.sessionOf(player)?.data() : undefined;
}

/** The loaded profile behind the zone ports (shared/zones/profilePorts). */
const access: ProfileAccess = {
	dataOf(userId) {
		return dataOf(userId);
	},
	isFrozen(userId) {
		const player = playerById(userId);
		return player !== undefined && Profile.sessionOf(player)?.frozen() === true;
	},
	changed(userId) {
		const player = playerById(userId);
		if (player) Profile.publishAttributes(player);
	},
};
const profiles = profileZonePort(access);
const ledger = profileScrapSink(access);

const analytics: ZoneAnalyticsPort = {
	zoneUnlocked(userId, zone) {
		const player = playerById(userId);
		if (player) logZoneUnlock(player, zone, ZONE_IDS.indexOf(zone) + 1);
	},
	scrapSpent(userId, request: SinkRequest) {
		const player = playerById(userId);
		const data = dataOf(userId);
		if (player && data) logEconomySink(player, request.sink, request.amount, data.scrap, request.ref);
	},
};

const logic = new ZoneLogic({ profiles, ledger, analytics });

/** The player's zone state, or undefined before their profile loads. */
export function stateOf(player: Player): ZonePlayerState | undefined {
	return profiles.read(player.UserId);
}

/** Checks a dock claim aimed at a Relay Pad (Dock.ts). */
export function checkRelayClaim(
	player: Player,
	input: Omit<RelayClaimInput, "player">,
	tow: TowConstants,
): RelayVerdict {
	return logic.checkRelayClaim(player.UserId, input, tow);
}

function reply(player: Player, kind: ZoneRequestKind, zone: ZoneId, ok: boolean, reason: string): void {
	remoteEvent(ZONE_RESULT_EVENT)?.FireClient(player, kind, zone, ok, reason);
}

function handleUnlock(player: Player, zone: ZoneId): void {
	const outcome = logic.unlock(player.UserId, zone);
	reply(player, "unlock", zone, outcome.ok, outcome.ok ? "" : outcome.reason);
}

function handleBuyRelay(player: Player, zone: ZoneId): void {
	const outcome = logic.buyRelay(player.UserId, zone);
	reply(player, "relay", zone, outcome.ok, outcome.ok ? "" : outcome.reason);
}

/** Called when a character is sent back from a zone it may not enter (Tow.ts drops its tow). */
let onSentBack: ((player: Player) => void) | undefined;

export function setOnSentBack(handler: (player: Player) => void): void {
	onSentBack = handler;
}

function checkAccess(player: Player): void {
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	if (!root || !root.IsA("BasePart")) return;
	const p = root.Position;
	const position = { x: p.X, y: p.Y, z: p.Z };
	const state = stateOf(player);
	if (state === undefined) return;
	const verdict = canEnter((zone) => hasZone(state, zone), position);
	if (!verdict.ok) {
		onSentBack?.(player);
		const to = verdict.sendTo;
		player.Character?.PivotTo(new CFrame(to.x, to.y, to.z));
		player.SetAttribute(ZONE_ATTR.current, zoneAt({ x: to.x, y: to.y, z: to.z }) ?? "");
		return;
	}
	player.SetAttribute(ZONE_ATTR.current, zoneAt(position) ?? "");
}

export function start(): void {
	onClientRemote(UnlockZone, (player, [zone]) => handleUnlock(player, zone));
	onClientRemote(BuyRelayPad, (player, [zone]) => handleBuyRelay(player, zone));
	task.spawn(() => {
		for (;;) {
			task.wait(ACCESS_CHECK_SECONDS);
			for (const player of Players.GetPlayers()) checkAccess(player);
		}
	});
}
