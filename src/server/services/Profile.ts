// Player profiles in ProfileStore (Profiles_v1, key P_<userId>, session-locked), opened through
// shared/profile/session: forward-schema refusal, migrations, Reconcile, AddUserId, a new session
// nonce and the ledger audit on every save. Profiles load before the character (Boot.ts).
import ProfileStore from "@rbxts/profile-store";
import { Players } from "@rbxts/services";
import { DOCK, TOW, UPGRADE_IDS } from "shared/content/generated";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { FEED_ATTR } from "shared/feed/contract";
import { TRAINING_ATTR, upgradeAttr } from "shared/training/contract";
import { beamLengthOf, levelOf, padCountOf, toleranceOf } from "shared/training/upgrades";
import { ProfileSession, openProfile } from "shared/profile/session";
import { ProfileV1, botCount, newProfile } from "shared/profile/schema";
import { SUIT_ATTR, suitOn } from "shared/suit/setting";
import { TUTORIAL_ATTR, normalizeTutorialStep } from "shared/tutorial/steps";
import { ZONE_ATTR, encodeZoneList } from "shared/zones/contract";
import { normalizeRelayList, normalizeZoneList } from "shared/zones/state";
import { guidIds } from "../ids";
import { logLedgerViolation } from "./Analytics";
import { applyDataStoreLimits } from "./DataStoreLimits";

export const STORE_NAME = "Profiles_v1";
const UPDATE_MESSAGE = "Update available, please rejoin";
const LOAD_FAILED_MESSAGE = "Your data could not be loaded. Please rejoin.";
const SESSION_ENDED_MESSAGE = "Your data was opened in another server. Please rejoin.";

const store = ProfileStore.New<ProfileV1>(STORE_NAME, newProfile());
const sessions = new Map<number, ProfileSession>();
/**
 * Players whose profile load is running. Keyed by the Player object, not the user id: a player who
 * leaves and rejoins during a slow load is a new Player, and must reach StartSessionAsync so
 * ProfileStore hands the load over to the new call.
 */
const loading = new Set<Player>();
/** User ids whose session this server ended on purpose (leave or a failed join), so no kick. */
const endingHere = new Set<number>();

export function profileKey(userId: number): string {
	return `P_${userId}`;
}

export function nowUnix(): number {
	return os.time();
}

const freezeHandlers = new Array<(player: Player) => void>();

/** Calls `handler` after an audit freezes a player's profile (and may have restored older data). */
export function onFreeze(handler: (player: Player) => void): void {
	freezeHandlers.push(handler);
}

const loadHandlers = new Array<(player: Player) => void>();

/** Calls `handler` after a player's profile has loaded and opened, before their character loads. */
export function onLoad(handler: (player: Player) => void): void {
	loadHandlers.push(handler);
}

export function sessionOf(player: Player): ProfileSession | undefined {
	return sessions.get(player.UserId);
}

/** Copies the HUD numbers into player attributes. */
export function publishAttributes(player: Player): void {
	const session = sessions.get(player.UserId);
	if (!session) return;
	const data = session.data();
	player.SetAttribute(PLAYER_ATTR.scrap, data.scrap);
	player.SetAttribute(PLAYER_ATTR.beamPower, data.beamPower);
	player.SetAttribute(PLAYER_ATTR.offlinePending, data.offlinePending);
	player.SetAttribute(PLAYER_ATTR.lite, data.settings.lite);
	player.SetAttribute(SUIT_ATTR, suitOn(data.settings));
	player.SetAttribute(PLAYER_ATTR.fadeBots, data.settings.fadeBots !== false);
	player.SetAttribute(FEED_ATTR.optOut, data.settings.feedOptOut === true);
	player.SetAttribute(PLAYER_ATTR.frozen, session.frozen());
	player.SetAttribute(TRAINING_ATTR.beamLength, beamLengthOf(data, TOW));
	player.SetAttribute(TRAINING_ATTR.tolerance, toleranceOf(data, TOW));
	player.SetAttribute(TRAINING_ATTR.pads, padCountOf(data, DOCK));
	for (const id of UPGRADE_IDS) player.SetAttribute(upgradeAttr(id), levelOf(data, id));
	player.SetAttribute(ZONE_ATTR.zones, encodeZoneList(normalizeZoneList(data.zones ?? [])));
	player.SetAttribute(ZONE_ATTR.relays, encodeZoneList(normalizeRelayList(data.relays ?? [])));
	player.SetAttribute(TUTORIAL_ATTR, normalizeTutorialStep(data.tutorialStep, botCount(data)));
}

/**
 * Starts the player's session and opens it. Returns undefined (and kicks) when the profile cannot
 * be loaded, is held elsewhere and could not be taken, or has a newer schema than this build.
 * Yields while ProfileStore loads.
 */
export function load(player: Player): { session: ProfileSession; lastSeenBefore: number } | undefined {
	if (loading.has(player) || sessions.has(player.UserId)) {
		warn(`[Haulbeam] profile for ${player.UserId} is already loading for this player; second load ignored`);
		return undefined;
	}
	loading.add(player);
	const [ok, result] = pcall(() => loadOnce(player));
	loading.delete(player);
	if (!ok) throw result;
	return result;
}

function loadOnce(player: Player): { session: ProfileSession; lastSeenBefore: number } | undefined {
	const profile = store.StartSessionAsync(profileKey(player.UserId), {
		Cancel: () => player.Parent !== Players,
	}) as ProfileStore.Profile<ProfileV1> | undefined;
	if (profile === undefined) {
		if (player.Parent === Players) player.Kick(LOAD_FAILED_MESSAGE);
		return undefined;
	}
	if (player.Parent !== Players) {
		profile.EndSession();
		return undefined;
	}
	const [openOk, openedOrError] = pcall(() =>
		openProfile(profile, player.UserId, {
			ids: guidIds,
			nowUnix,
			onViolation: (response) => {
				logLedgerViolation(player, response);
				publishAttributes(player);
				// A freeze may have put back an older copy (fewer bots, another rate): let the dock
				// redraw from it, after the save that triggered the audit.
				if (response === "freeze") for (const handler of freezeHandlers) task.defer(handler, player);
			},
		}),
	);
	if (!openOk) {
		// Never leave a started session behind: a rejoin to this server would find it still open.
		profile.EndSession();
		throw openedOrError;
	}
	const opened = openedOrError;
	if (!opened.ok) {
		warn(`[Haulbeam] profile for ${player.UserId} refused: ${opened.reason} (${opened.detail})`);
		// Nothing was changed, so ending the session leaves the newer save as it was.
		profile.EndSession();
		player.Kick(opened.reason === "future_schema" ? UPDATE_MESSAGE : LOAD_FAILED_MESSAGE);
		return undefined;
	}
	profile.OnSessionEnd.Connect(() => {
		sessions.delete(player.UserId);
		// Ended by this server (leave or failed join): that path already chose the message.
		if (endingHere.delete(player.UserId)) return;
		if (player.Parent === Players) player.Kick(SESSION_ENDED_MESSAGE);
	});
	sessions.set(player.UserId, opened.session);
	player.SetAttribute(PLAYER_ATTR.profileLoaded, true);
	publishAttributes(player);
	for (const handler of loadHandlers) {
		const [handled, handlerErr] = pcall(handler, player);
		if (!handled) warn(`[Haulbeam] profile load handler failed for ${player.UserId}: ${tostring(handlerErr)}`);
	}
	return { session: opened.session, lastSeenBefore: opened.lastSeenBefore };
}

/** Ends the player's session (it saves first). Safe for a player who has none. */
export function release(player: Player): void {
	const session = sessions.get(player.UserId);
	if (!session) return;
	sessions.delete(player.UserId);
	endingHere.add(player.UserId);
	session.profile.EndSession();
}

export function start(): void {
	applyDataStoreLimits();
	Players.PlayerRemoving.Connect(release);
}
