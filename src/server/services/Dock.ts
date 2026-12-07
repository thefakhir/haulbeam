// DockClaim. The client names the wreck; the server checks its own view: the wreck in the
// bay, the character within 20 studs of the bay centre, enough tow time for the distance, and a
// smooth sampled path. Accepted: the wreck docks and leaves. Refused because of lag (not in
// the bay yet, character a step too far): the tow goes on and the client may claim again.
// Refused otherwise: the wreck resets to its drift path. Every refusal logs tow_reject.
// Slice 2: an accepted wreck reboots into a bot (Fleet.onDocked); a full fleet refuses the claim.
// Slice 3: the checks use the tow's own speed (set by mass against Beam Power at lock), and the
// tow adds the Beam Power of the wreck's mass band.
import { TRAINING } from "shared/content/generated";
import { beamPowerGain } from "shared/training/weight";
import { DockClaim } from "shared/net/remotes";
import { isSoftReject, validateDockClaim } from "shared/towserver/validation";
import { serverClock } from "../serverClock";
import { logFunnel, logTowReject } from "./Analytics";
import * as Fleet from "./Fleet";
import { onClientRemote } from "./RemoteGuard";
import { removeWreck } from "./Spawn";
import { activeTow, dropTow, finishTow, rootPosition, toVec } from "./Tow";
import { DOCK_BAY } from "./World";

function handleClaim(player: Player, wreckId: string): void {
	const tow = activeTow(player);
	if (!tow || tow.wreckId !== wreckId) {
		logTowReject(player, "not_towing");
		return;
	}
	const verdict = validateDockClaim(
		{
			track: tow.track,
			wreckPosition: toVec(tow.part.Position),
			characterPosition: rootPosition(player),
			bay: DOCK_BAY,
			now: serverClock.now(),
		},
		tow.rules,
	);
	if (!verdict.ok) {
		if (isSoftReject(verdict.reason)) {
			logTowReject(player, verdict.reason);
		} else {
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
	// Funnel step 3 before the reveal's steps 4 and 6, which Fleet.onDocked logs.
	logFunnel(player, "first_dock");
	Fleet.onDocked(player, wreckId, beamPowerGain(tow.params.mass, TRAINING));
}

export function start(): void {
	onClientRemote(DockClaim, (player, [wreckId]) => handleClaim(player, wreckId));
}
