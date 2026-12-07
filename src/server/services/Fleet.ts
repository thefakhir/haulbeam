// The player's fleet on the server: their dock plot, rebooting docked wrecks into bots, the
// offline claim and the Lite setting. Rules live in shared/fleet and shared/economy (pure);
// this file wires them to players, plots and remotes.
import { Players } from "@rbxts/services";
import { DOCK, ECONOMY, PLACEHOLDER_ROLLS } from "shared/content/generated";
import { PLAYER_ATTR } from "shared/fleet/contract";
import {
	FleetCaps,
	RebootResult,
	canReboot,
	dockedBots,
	fillPads,
	placeholderBot,
	pruneDocked,
	rebootBot,
} from "shared/fleet/fleet";
import { freePlot } from "shared/fleet/layout";
import { applyOffline, claimOffline, dockRateBp } from "shared/economy/income";
import { ClaimOffline, PerfReport, SetLite } from "shared/net/remotes";
import { ProfileV1 } from "shared/profile/schema";
import { padCountOf } from "shared/training/upgrades";
import { serverClock } from "../serverClock";
import { guidIds } from "../ids";
import { logPerfBucket } from "./Analytics";
import * as Docks from "./Docks";
import * as Profile from "./Profile";
import { onClientRemote, setPreconditionCheck } from "./RemoteGuard";

/** The player's own caps: their pad count (with the Dock Pads upgrade) and the storage cap. */
export function capsOf(data: ProfileV1): FleetCaps {
	return { padCount: padCountOf(data, DOCK), storageCap: DOCK.storageCap };
}

/** userId -> plot index. */
const plots = new Map<number, number>();

function takenPlots(): Set<number> {
	const taken = new Set<number>();
	for (const [, index] of plots) taken.add(index);
	return taken;
}

export function plotOf(player: Player): number | undefined {
	return plots.get(player.UserId);
}

/** Updates the HUD attributes and the dock models from the profile. */
export function refresh(player: Player, rebootUid?: string): void {
	const session = Profile.sessionOf(player);
	const index = plots.get(player.UserId);
	if (!session || index === undefined) return;
	const data = session.data();
	const caps = capsOf(data);
	pruneDocked(data, caps);
	Docks.setPadCount(index, caps.padCount);
	Docks.renderBots(index, dockedBots(data), rebootUid, serverClock.now());
	player.SetAttribute(PLAYER_ATTR.rate, dockRateBp(data, ECONOMY) / 10000);
	Profile.publishAttributes(player);
}

/** Re-renders every attached player's dock (after the art loads, primitive bots become meshes). */
export function refreshAll(): void {
	for (const player of Players.GetPlayers()) if (plots.has(player.UserId)) refresh(player);
}

const SERVER_FULL_MESSAGE = "This server is full. Please rejoin.";

/**
 * Before the profile loads: hold a free plot for the player. Returns false (and kicks) when every
 * plot is taken. This runs before Profile.load on purpose: loading stamps lastSeen, so a player
 * kicked after the load would lose the offline income for their whole time away.
 */
export function reserve(player: Player): boolean {
	if (plots.has(player.UserId)) return true;
	const index = freePlot(takenPlots(), DOCK.plotCount);
	if (index === undefined) {
		player.Kick(SERVER_FULL_MESSAGE);
		return false;
	}
	plots.set(player.UserId, index);
	return true;
}

/** Gives back a reserved plot (the profile did not load). Safe to call more than once. */
export function unreserve(player: Player): void {
	detach(player);
}

/**
 * After the profile loads: take the reserved plot, add the income earned while away to the
 * pending claim, and show their bots. Returns false when the player has no profile or no
 * reserved plot (reserve was not called, or they left while the profile loaded).
 */
export function attach(player: Player, lastSeenBefore: number): boolean {
	const session = Profile.sessionOf(player);
	const index = plots.get(player.UserId);
	if (!session || index === undefined) return false;
	Docks.setOwner(index, player.UserId);
	player.SetAttribute(PLAYER_ATTR.plot, index);

	const data = session.data();
	pruneDocked(data, capsOf(data));
	const offline = applyOffline(data, lastSeenBefore, Profile.nowUnix(), dockRateBp(data, ECONOMY), ECONOMY);
	player.SetAttribute(PLAYER_ATTR.offlineSeconds, offline.secondsAway);
	refresh(player);
	return true;
}

/** True when the player's fleet has room for one more bot (checked before a dock claim lands). */
export function canAccept(player: Player): boolean {
	const session = Profile.sessionOf(player);
	return session !== undefined && canReboot(session.data(), capsOf(session.data()));
}

/**
 * A wreck docked: it reboots into a bot with the placeholder rolls, and the tow adds
 * beamPowerGain Beam Power (by the wreck's mass band).
 */
export function onDocked(player: Player, beamPowerGain: number): RebootResult | undefined {
	const session = Profile.sessionOf(player);
	if (!session) return undefined;
	const data = session.data();
	const result = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), guidIds, capsOf(data), beamPowerGain);
	if (result.ok) refresh(player, result.uid);
	return result;
}

/** After the Dock Pads upgrade: stored bots move onto the new pads, and the dock redraws. */
export function onPadsChanged(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	fillPads(session.data(), capsOf(session.data()));
	refresh(player);
}

function handleClaimOffline(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	claimOffline(session.data());
	refresh(player);
}

function handleSetLite(player: Player, mode: "auto" | "on" | "off"): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	session.data().settings.lite = mode;
	player.SetAttribute(PLAYER_ATTR.lite, mode);
}

function detach(player: Player): void {
	const index = plots.get(player.UserId);
	plots.delete(player.UserId);
	if (index !== undefined) Docks.clearPlot(index);
}

export function start(): void {
	// One plot per player: a server bigger than the plot count kicks the extra players at join.
	if (Players.MaxPlayers > DOCK.plotCount) {
		warn(`[Haulbeam] server size ${Players.MaxPlayers} is above dock.plotCount ${DOCK.plotCount}; set the experience's server size to ${DOCK.plotCount}`);
	}
	setPreconditionCheck("profileLoaded", (player) => Profile.sessionOf(player) !== undefined);
	setPreconditionCheck("notFrozen", (player) => Profile.sessionOf(player)?.frozen() === false);
	Profile.onFreeze((player) => refresh(player));
	onClientRemote(ClaimOffline, (player) => handleClaimOffline(player));
	onClientRemote(SetLite, (player, [mode]) => handleSetLite(player, mode));
	onClientRemote(PerfReport, (player, [fps, device]) => logPerfBucket(player, fps, device));
	Players.PlayerRemoving.Connect(detach);
}
