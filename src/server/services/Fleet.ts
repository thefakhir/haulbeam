// The player's fleet on the server: their dock plot, rebooting docked wrecks into bots, the
// offline claim and the Lite setting. Rules live in shared/fleet and shared/economy (pure);
// this file wires them to players, plots and remotes.
import { withSignal } from "shared/daily/signal";
import { MutationId } from "shared/content/generatedWeather";
import { countedMutations } from "shared/weather/mutations";
import { Players } from "@rbxts/services";
import { reportReveal } from "shared/collection/analytics";
import { toBotFields } from "shared/collection/bot";
import { buildRevealPayload } from "shared/collection/reveal";
import { BotRoll } from "shared/collection/roll";
import { DOCK, ECONOMY } from "shared/content/generated";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { EVICT_RESULT_EVENT, PLAYER_ATTR } from "shared/fleet/contract";
import { evictBot } from "shared/fleet/evict";
import {
	FleetCaps,
	RebootResult,
	canReboot,
	dockedBots,
	fillPads,
	placeholderBot,
	pruneDocked,
	rebootBot,
	rolledBot,
} from "shared/fleet/fleet";
import { freePlot } from "shared/fleet/layout";
import { applyOffline, botRateBp, claimOffline, dockRateBp } from "shared/economy/income";
import { ClaimOffline, EvictBot, PerfReport, SetFadeBots, SetLite } from "shared/net/remotes";
import { ProfileV1 } from "shared/profile/schema";
import { padCountOf } from "shared/training/upgrades";
import { serverClock } from "../serverClock";
import { guidIds } from "../ids";
import { logFunnel, logPerfBucket } from "./Analytics";
import * as Collection from "./Collection";
import * as Docks from "./Docks";
import * as Profile from "./Profile";
import * as RareFeed from "./RareFeed";
import * as Registry from "./Registry";
import { onClientRemote, remoteEvent, setPreconditionCheck } from "./RemoteGuard";
import { REVEAL_REMOTE_NAME } from "shared/collection/reveal";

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

/** Sends the reveal to the player and logs funnel steps 4 (reveal_seen) and 6 (rare_docked). */
function reveal(
	player: Player,
	uid: string,
	roll: BotRoll,
	rateBp: number,
	stored: boolean,
	firstOfModel: boolean,
	muts?: ReadonlyArray<MutationId>,
): void {
	remoteEvent(REVEAL_REMOTE_NAME)?.FireClient(player, buildRevealPayload({ id: uid, roll, rateBp, stored, firstOfModel, muts }));
	reportReveal(
		{
			revealSeen() {
				logFunnel(player, "reveal_seen");
			},
			rareDocked() {
				logFunnel(player, "rare_docked");
			},
		},
		roll,
	);
}

/**
 * A wreck docked: it reboots into the bot rolled when the wreck spawned, the player sees the
 * reveal, and the tow adds beamPowerGain Beam Power (by the wreck's mass band). A wreck with no
 * roll (spawned before Collection started; should not happen) reboots with the placeholder rolls
 * and shows no reveal.
 */
export function onDocked(
	player: Player,
	wreckId: string,
	beamPowerGain: number,
	scripted?: BotRoll,
): RebootResult | undefined {
	const session = Profile.sessionOf(player);
	// Slice 8: the first-session guide's scripted catch replaces the spawn roll (never revealed).
	const spawnRoll = Collection.takeRoll(wreckId);
	const roll = scripted ?? spawnRoll;
	if (!session) return undefined;
	const data = session.data();
	const rolled = roll ? rolledBot(toBotFields(roll)) : placeholderBot(PLACEHOLDER_ROLLS);
	// The Derelict Signal (a daily reward) waits for the next real tow: the first-session guide's
	// scripted catch keeps its scripted rolls. It is spent only when the bot really reboots (a full
	// storage keeps it for the next tow).
	const signal = scripted === undefined && data.daily.signalPending === true;
	const bot = signal ? withSignal(rolled) : rolled;
	const result = rebootBot(data, bot, guidIds, capsOf(data), beamPowerGain);
	if (result.ok && signal) data.daily.signalPending = false;
	if (result.ok) {
		// The Registry records the bot (slice 7); the reveal card shows NEW for a first sighting.
		const firstOfModel = Registry.onBotDocked(player, data, bot)?.firstOfModel === true;
		refresh(player, result.uid);
		// A bot sent to storage earns nothing: the card says so instead of showing a rate.
		const stored = result.placed === "storage";
		if (roll) reveal(player, result.uid, roll, stored ? 0 : botRateBp(bot, ECONOMY), stored, firstOfModel, signal ? countedMutations(bot.muts) : undefined);
		if (roll) RareFeed.onReboot(player, roll);
	}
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

function handleSetFadeBots(player: Player, on: boolean): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	session.data().settings.fadeBots = on;
	player.SetAttribute(PLAYER_ATTR.fadeBots, on);
}

/**
 * Evicts one of the player's docked bots (shared/fleet/evict): the bot is burned through the
 * ledger into the "evict" sink, its pad frees up for the next dock, and the income and the dock
 * redraw. The answer goes back on EVICT_RESULT_EVENT.
 */
function handleEvict(player: Player, uid: string): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	pruneDocked(data, capsOf(data));
	const result = evictBot(data, uid);
	if (result.ok) {
		print(`[Haulbeam] evicted ${uid} (${result.bot.model}, ${result.bot.rarity}) from pad ${result.pad + 1} for ${player.UserId}`);
		refresh(player);
	}
	remoteEvent(EVICT_RESULT_EVENT)?.FireClient(player, result.ok, uid, result.ok ? "" : result.reason);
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
	onClientRemote(SetFadeBots, (player, [on]) => handleSetFadeBots(player, on));
	onClientRemote(EvictBot, (player, [uid]) => handleEvict(player, uid));
	onClientRemote(PerfReport, (player, [fps, device]) => logPerfBucket(player, fps, device));
	Players.PlayerRemoving.Connect(detach);
}
