// DockClaim. The client names the wreck; the server checks its own view (shared/towserver/
// validation validateDockClaim): the character standing in one of the player's dock bays (their
// own plot's bay or the central one, shared/tow/bay) with the wreck on the beam close behind, or
// the wreck in the bay with the character close to it; enough tow time for the distance; and a
// smooth sampled path. Accepted: the wreck docks, flies to the pad its bot reboots on, and
// leaves. Refused because of lag or timing (the server's view of the character or wreck is a
// moment behind the client's, or towed in less time than its path needs): the tow goes on, and
// the server checks the claim again at its sample rate for PENDING_SECONDS, so the dock lands as
// soon as the server's own view agrees, without waiting for the client to claim again. Refused
// otherwise: the tow is dropped and the wreck stays where the server last trusted it
// (Tow.dropTow). Every refusal logs tow_reject (a soft one once, when its wait runs out) and
// prints a [Haulbeam] line.
// Slice 2: an accepted wreck reboots into a bot (Fleet.onDocked); a full fleet refuses the claim.
// Slice 3: the checks use the tow's own speed (set by mass against Beam Power at lock), and the
// tow adds the Beam Power of the wreck's mass band.
// Slice 5: a claim may also be aimed at a Relay Pad the player owns. The pad runs the same
// dock-claim checks against its own bay (Zone.checkRelayClaim), and an accepted relay dock ends
// exactly like a home dock. A claim for a wreck from a zone the player has not unlocked is
// refused and the tow dropped (zone_locked), wherever it is aimed.
import { Players, RunService } from "@rbxts/services";
import { TRAINING } from "shared/content/generated";
import { RebootResult } from "shared/fleet/fleet";
import { plotOrigin } from "shared/fleet/layout";
import { claimBayFor, homeBayAt } from "shared/tow/bay";
import { SERVER_TOW_RULES } from "shared/towserver/rules";
import { beamPowerGain } from "shared/training/weight";
import { DockClaim } from "shared/net/remotes";
import { validateDockClaim } from "shared/towserver/validation";
import { RelayRejectReason, isSoftRelayReject, pickClaimTarget } from "shared/zones/relay";
import { mayTowFrom } from "shared/zones/state";
import { serverClock } from "../serverClock";
import { logTowReject } from "./Analytics";
import { padPivot } from "./Docks";
import * as Fleet from "./Fleet";
import * as Drive from "./Drive";
import { onClientRemote, runEconomy } from "./RemoteGuard";
import { removeWreck, zoneOfWreck } from "./Spawn";
import { ActiveTow, activeTow, dropTow, finishTow, rootPosition, toVec } from "./Tow";
import * as Tutorial from "./Tutorial";
import * as Zone from "./Zone";

type ClaimVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: RelayRejectReason };

/** A claim's verdict and whether it was aimed at a home bay (false: a Relay Pad). */
interface CheckedClaim {
	readonly verdict: ClaimVerdict;
	readonly home: boolean;
}

/** Seconds the server keeps checking a softly refused claim before it gives up. */
const PENDING_SECONDS = 1.5;
/** Studs above the pad top the docked wreck flies to (about a bot's middle). */
const FLIGHT_LIFT = 1.5;

/** Runs the home dock check, or the relay check when the wreck is at a Relay Pad. */
function checkClaim(player: Player, tow: ActiveTow): CheckedClaim {
	const wreckPosition = toVec(tow.part.Position);
	const characterPosition = rootPosition(player);
	const now = serverClock.now();
	const plot = Fleet.plotOf(player);
	// A character standing in a home bay docks there, whatever the trailing wreck's position.
	const standing = characterPosition !== undefined ? homeBayAt(characterPosition, plot) : undefined;
	const bay = claimBayFor(wreckPosition, characterPosition, plot);
	const target =
		standing !== undefined
			? ({ kind: "dock", bay } as const)
			: pickClaimTarget(wreckPosition, bay, { relays: Zone.stateOf(player)?.relays ?? [] });
	if (target.kind === "relay") {
		const verdict = Zone.checkRelayClaim(
			player,
			{ track: tow.track, wreckPosition, characterPosition, now, zone: target.zone },
			tow.rules,
		);
		return { verdict, home: false };
	}
	const verdict = validateDockClaim({ track: tow.track, wreckPosition, characterPosition, bay, now }, tow.rules);
	return { verdict, home: true };
}

/** userId -> the claim the server is still checking after a soft refusal. */
const pending = new Map<number, { readonly wreckId: string; readonly until: number; reason: RelayRejectReason }>();

/** Where the docked wreck flies: the pad its bot rebooted on, else the middle of the dock. */
function flightTarget(player: Player, result: RebootResult | undefined): CFrame | undefined {
	const plot = Fleet.plotOf(player);
	if (plot === undefined || result === undefined || !result.ok) return undefined;
	if (result.pad !== undefined) return padPivot(plot, result.pad).mul(new CFrame(0, FLIGHT_LIFT, 0));
	const o = plotOrigin(plot);
	return new CFrame(o.x, o.y + FLIGHT_LIFT, o.z);
}

/** Lands an accepted claim: the bot reboots, then the wreck flies to its pad and leaves. */
function land(player: Player, tow: ActiveTow, wreckId: string, home: boolean): void {
	removeWreck(wreckId);
	print(`[Haulbeam] docked ${wreckId} for ${player.UserId}`);
	// Funnel step 3 (first_dock) before the reveal's steps 4 and 6, which Fleet.onDocked logs.
	// Tutorial.onDock logs it (shared/tutorial/dock), counts the tow (the 5th unseals the airlock)
	// and takes the guide's scripted catch before the guide's step moves past it. Before the
	// reboot: once the bot exists, the guide's step already reads as done.
	const scripted = Tutorial.onDock(player, wreckId);
	Tutorial.advance(player, "docked", wreckId);
	let result: RebootResult | undefined;
	const [ok, err] = pcall(() => {
		result = Fleet.onDocked(player, wreckId, beamPowerGain(tow.params.mass, TRAINING), scripted);
	});
	// A relay dock is far from the pads: its wreck just goes.
	finishTow(player, home ? flightTarget(player, result) : undefined);
	if (!ok) warn(`[Haulbeam] reboot of ${wreckId} failed: ${tostring(err)}`);
	// Slice 12: an accepted, rebooted tow fills the Salvage Drive.
	if (ok && result?.ok === true) Drive.onTowDocked(player);
}

/**
 * Checks a claim. A soft refusal starts (or keeps) the server's own re-checks; recheck is true
 * when this call is one of them.
 */
function handleClaim(player: Player, wreckId: string, recheck = false): void {
	const tow = activeTow(player);
	if (!tow || tow.wreckId !== wreckId) {
		pending.delete(player.UserId);
		if (!recheck) logTowReject(player, "not_towing");
		return;
	}
	// Second line behind the lock check (Tow.ts): never dock a wreck of a zone the player lacks.
	if (!mayTowFrom(Zone.stateOf(player), zoneOfWreck(wreckId))) {
		pending.delete(player.UserId);
		dropTow(player, "zone_locked");
		return;
	}
	// The guide's Rare below its Beam Power wall never docks: the claim is ignored and the tow goes
	// on until its forced overload (Tutorial.overloadAfter), which leads to the Capacitor beat.
	if (Tutorial.holdsClaim(player, wreckId)) {
		pending.delete(player.UserId);
		return;
	}
	const { verdict, home } = checkClaim(player, tow);
	if (!verdict.ok) {
		// The relay-only reasons are hard; the rest are slice 1's soft and hard reasons.
		if (isSoftRelayReject(verdict.reason)) {
			const waiting = pending.get(player.UserId);
			if (recheck && waiting !== undefined && waiting.wreckId === wreckId) {
				waiting.reason = verdict.reason;
			} else {
				// A new claim, or the client claimed again: (re)start the server's checks.
				pending.set(player.UserId, { wreckId, until: os.clock() + PENDING_SECONDS, reason: verdict.reason });
			}
		} else {
			pending.delete(player.UserId);
			print(`[Haulbeam] dock claim refused for ${player.UserId} ${wreckId}: ${verdict.reason} (tow dropped)`);
			dropTow(player, verdict.reason);
		}
		return;
	}
	pending.delete(player.UserId);
	if (!Fleet.canAccept(player)) {
		dropTow(player, "storage_full");
		return;
	}
	land(player, tow, wreckId, home);
}

/** The server's re-checks of softly refused claims, at the tow sample rate. */
function recheckPending(): void {
	const now = os.clock();
	for (const [userId, claim] of pending) {
		const player = Players.GetPlayerByUserId(userId);
		if (player === undefined) {
			pending.delete(userId);
			continue;
		}
		if (now > claim.until) {
			pending.delete(userId);
			logTowReject(player, claim.reason);
			print(`[Haulbeam] dock claim not yet for ${userId} ${claim.wreckId}: ${claim.reason} (tow goes on)`);
			continue;
		}
		// Under the player's economy lock, like the remote: never beside a running purchase.
		runEconomy(player, () => handleClaim(player, claim.wreckId, true));
	}
}

export function start(): void {
	onClientRemote(DockClaim, (player, [wreckId]) => handleClaim(player, wreckId));
	Players.PlayerRemoving.Connect((player) => pending.delete(player.UserId));
	let last = 0;
	RunService.Heartbeat.Connect(() => {
		const now = os.clock();
		if (now - last < 1 / SERVER_TOW_RULES.sampleHz) return;
		last = now;
		if (pending.size() > 0) recheckPending();
	});
}
