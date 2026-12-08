// DockClaim. The client names the wreck; the server checks its own view: the wreck in one of
// the player's dock bays (their own plot's bay or the central one, shared/tow/bay), the
// character within dockMaxCharacterDistanceStuds of that bay's centre, enough tow time for the distance, and a
// smooth sampled path. Accepted: the wreck docks and leaves. Refused because of lag or timing
// (not in the bay yet, character a step too far, towed in less time than its path needs): the
// tow goes on and the client may claim again. Refused otherwise: the tow is dropped and the
// wreck stays where the server last trusted it (Tow.dropTow). Every refusal logs tow_reject and
// prints a [Haulbeam] line.
// Slice 2: an accepted wreck reboots into a bot (Fleet.onDocked); a full fleet refuses the claim.
// Slice 3: the checks use the tow's own speed (set by mass against Beam Power at lock), and the
// tow adds the Beam Power of the wreck's mass band.
// Slice 5: a claim may also be aimed at a Relay Pad the player owns. The pad runs the same
// dock-claim checks against its own bay (Zone.checkRelayClaim), and an accepted relay dock ends
// exactly like a home dock. A claim for a wreck from a zone the player has not unlocked is
// refused and the tow dropped (zone_locked), wherever it is aimed.
import { Players } from "@rbxts/services";
import { TRAINING } from "shared/content/generated";
import { claimBay } from "shared/tow/bay";
import { beamPowerGain } from "shared/training/weight";
import { DockClaim } from "shared/net/remotes";
import { validateDockClaim } from "shared/towserver/validation";
import { RelayRejectReason, isSoftRelayReject, pickClaimTarget } from "shared/zones/relay";
import { mayTowFrom } from "shared/zones/state";
import { serverClock } from "../serverClock";
import { logFunnel, logTowReject } from "./Analytics";
import * as Fleet from "./Fleet";
import { onClientRemote } from "./RemoteGuard";
import { removeWreck, zoneOfWreck } from "./Spawn";
import { ActiveTow, activeTow, dropTow, finishTow, rootPosition, toVec } from "./Tow";
import * as Tutorial from "./Tutorial";
import * as Zone from "./Zone";

type ClaimVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: RelayRejectReason };

/** Runs the home dock check, or the relay check when the wreck is at a Relay Pad. */
function checkClaim(player: Player, tow: ActiveTow): ClaimVerdict {
	const wreckPosition = toVec(tow.part.Position);
	const characterPosition = rootPosition(player);
	const now = serverClock.now();
	const bay = claimBay(wreckPosition, Fleet.plotOf(player));
	const target = pickClaimTarget(wreckPosition, bay, { relays: Zone.stateOf(player)?.relays ?? [] });
	if (target.kind === "relay") {
		return Zone.checkRelayClaim(
			player,
			{ track: tow.track, wreckPosition, characterPosition, now, zone: target.zone },
			tow.rules,
		);
	}
	return validateDockClaim({ track: tow.track, wreckPosition, characterPosition, bay, now }, tow.rules);
}

/** userId -> last soft-reject print time, so a client claiming every second prints rarely. */
const lastSoftPrint = new Map<number, number>();

function logSoftReject(player: Player, wreckId: string, reason: string): void {
	const now = os.clock();
	const last = lastSoftPrint.get(player.UserId);
	if (last !== undefined && now - last < 5) return;
	lastSoftPrint.set(player.UserId, now);
	print(`[Haulbeam] dock claim not yet for ${player.UserId} ${wreckId}: ${reason} (tow goes on)`);
}

function handleClaim(player: Player, wreckId: string): void {
	const tow = activeTow(player);
	if (!tow || tow.wreckId !== wreckId) {
		logTowReject(player, "not_towing");
		return;
	}
	// Second line behind the lock check (Tow.ts): never dock a wreck of a zone the player lacks.
	if (!mayTowFrom(Zone.stateOf(player), zoneOfWreck(wreckId))) {
		dropTow(player, "zone_locked");
		return;
	}
	const verdict = checkClaim(player, tow);
	if (!verdict.ok) {
		// The relay-only reasons are hard; the rest are slice 1's soft and hard reasons.
		if (isSoftRelayReject(verdict.reason)) {
			logTowReject(player, verdict.reason);
			logSoftReject(player, wreckId, verdict.reason);
		} else {
			print(`[Haulbeam] dock claim refused for ${player.UserId} ${wreckId}: ${verdict.reason} (tow dropped)`);
			dropTow(player, verdict.reason);
		}
		return;
	}
	if (!Fleet.canAccept(player)) {
		dropTow(player, "storage_full");
		return;
	}
	finishTow(player);
	removeWreck(wreckId);
	print(`[Haulbeam] docked ${wreckId} for ${player.UserId}`);
	// Funnel step 3 before the reveal's steps 4 and 6, which Fleet.onDocked logs.
	logFunnel(player, "first_dock");
	// Before the reboot: once the bot exists, the guide's step already reads as done.
	Tutorial.advance(player, "docked");
	Fleet.onDocked(player, wreckId, beamPowerGain(tow.params.mass, TRAINING));
}

export function start(): void {
	onClientRemote(DockClaim, (player, [wreckId]) => handleClaim(player, wreckId));
	Players.PlayerRemoving.Connect((player) => lastSoftPrint.delete(player.UserId));
}
