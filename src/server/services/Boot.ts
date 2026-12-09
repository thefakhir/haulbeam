// Boot order: build the world and remotes, then for each player load the profile and their
// dock, then load the character, then set Ready. Players.CharacterAutoLoads is false
// (default.project.json), so the server also respawns characters after death. A player whose
// profile cannot load is kicked and never gets a character.
import { Players } from "@rbxts/services";
import { RETIRE_MESSAGE } from "shared/liveconfig/retire";
import { ATTR_READY } from "shared/tow/contract";
import { flushAssetFallbacks, forgetPlayer, logFunnel } from "./Analytics";
import { loadAll } from "./AssetLoader";
import { CAPACITOR_RIG_ASSET, hasSourceTemplate } from "./BotBuilder";
import * as Collection from "./Collection";
import * as Debug from "./Debug";
import { dressDockRing, dressSurfaces } from "./DockRingArt";
import { refreshHomes } from "./DockHome";
import { attachEmitter } from "./Emitter";
import * as Dock from "./Dock";
import * as Docks from "./Docks";
import * as Exchange from "./Exchange";
import * as Fleet from "./Fleet";
import * as Flags from "./Flags";
import * as Income from "./Income";
import * as PhotoStage from "./PhotoStage";
import * as Profile from "./Profile";
import * as Registry from "./Registry";
import * as Shop from "./Shop";
import { buildRegistryTerminal } from "./RegistryTerminal";
import * as PolicyGate from "./PolicyGate";
import * as RareFeed from "./RareFeed";
import * as Share from "./Share";
import { createRemotes } from "./RemoteGuard";
import * as Spawn from "./Spawn";
import * as Suit from "./Suit";
import * as Tow from "./Tow";
import * as Weather from "./Weather";
import * as Training from "./Training";
import * as Tutorial from "./Tutorial";
import { buildAirlock } from "./Airlock";
import { CHARACTER_GROUP, buildCapacitorRig, buildWorld } from "./World";
import * as Zone from "./Zone";
import { buildZoneWorld, dressZoneSurfaces, dressZones } from "./ZoneArt";
import * as Drive from "./Drive";
import { BEACON_ASSET } from "shared/drive/contract";
import * as Daily from "./Daily";

const RESPAWN_DELAY = 3;
const JOIN_FAILED_MESSAGE = "Something went wrong while joining. Please rejoin.";

function setCharacterGroup(character: Model): void {
	for (const d of character.GetDescendants()) {
		if (d.IsA("BasePart")) d.CollisionGroup = CHARACTER_GROUP;
	}
	character.DescendantAdded.Connect((d) => {
		if (d.IsA("BasePart")) d.CollisionGroup = CHARACTER_GROUP;
	});
}

function loadCharacter(player: Player): void {
	if (player.Parent !== Players) return;
	const [ok, err] = pcall(() => player.LoadCharacter());
	if (!ok) warn(`[Haulbeam] LoadCharacter failed for ${player.UserId}: ${tostring(err)}`);
}

function onCharacter(player: Player, character: Model): void {
	setCharacterGroup(character);
	attachEmitter(character);
	const humanoid = character.WaitForChild("Humanoid", 10);
	if (humanoid && humanoid.IsA("Humanoid")) {
		humanoid.Died.Connect(() => {
			Tow.dropTow(player);
			task.delay(RESPAWN_DELAY, () => loadCharacter(player));
		});
	}
	// Slice 8: beside the player's own dock, facing the bay (and the first wreck for a new player).
	Tutorial.placeCharacter(player, character);
	if (player.GetAttribute(ATTR_READY) !== true) {
		player.SetAttribute(ATTR_READY, true);
		// A "Beat my time" joiner goes into today's run now (once; it waits for the policy check).
		Share.onReady(player);
	}
	logFunnel(player, "spawn");
}

// Players whose join has started. With deferred signals, PlayerAdded can still fire for a player
// that the GetPlayers() loop in boot() already handled (the first player starts the server, so
// they are often in the list while the server boots). A second join would load the profile a
// second time, and its failure path would end the first, good session.
const joined = new Set<Player>();

/** Runs the join steps once per player, however many times it is called. */
export function onPlayer(player: Player): void {
	if (joined.has(player)) return;
	joined.add(player);
	// A server that retired for a newer content version takes no one new (live config).
	if (Flags.refusesJoins()) {
		player.Kick(RETIRE_MESSAGE);
		return;
	}
	flushAssetFallbacks(player);
	player.CharacterAdded.Connect((character) => onCharacter(player, character));
	task.spawn(() => {
		// The plot first: a full server kicks before the profile load stamps lastSeen.
		if (!Fleet.reserve(player)) return;
		const [ok, err] = pcall(() => {
			const loaded = Profile.load(player);
			if (!loaded) {
				Fleet.unreserve(player);
				return;
			}
			// A loaded profile with no plot (left mid-load, or the plot was lost): fail the join
			// so the session is ended and the player sees why, instead of waiting with no character.
			if (!Fleet.attach(player, loaded.lastSeenBefore)) error("the profile loaded but the plot could not be attached");
			Registry.attach(player, Fleet.plotOf(player));
			// Asks Roblox about game passes in its own thread; never delays the character.
			Shop.attach(player);
			loadCharacter(player);
		});
		if (ok) return;
		// Never leave a player with an open session, no character and no kick: kick first (so
		// they see this message), then end the session (it saves through the audit) and free the
		// plot. PlayerRemoving does the same; both are safe to run twice.
		warn(`[Haulbeam] join failed for ${player.UserId}: ${tostring(err)}`);
		if (player.Parent === Players) player.Kick(JOIN_FAILED_MESSAGE);
		Profile.release(player);
		const [freed, freeErr] = pcall(() => Fleet.unreserve(player));
		if (!freed) warn(`[Haulbeam] freeing the plot failed for ${player.UserId}: ${tostring(freeErr)}`);
	});
}

let artStarted = false;

/**
 * Loads the art, dresses the Dock Ring (slice 1b) and the other zones (slice 5) and moves the docks onto the meshes. It yields while models load, so it runs in
 * its own thread: the primitive world from buildWorld is playable meanwhile, and every piece of
 * art has a fallback. Safe to call more than once.
 */
export function startArt(): void {
	if (artStarted) return;
	artStarted = true;
	task.spawn(() => {
		dressSurfaces();
		dressZoneSurfaces();
		loadAll();
		dressDockRing();
		dressZones();
		buildRegistryTerminal();
		// Plots and bots built while the art was loading switch to the meshes now.
		Docks.refreshPads();
		refreshHomes();
		Fleet.refreshAll();
		if (hasSourceTemplate(CAPACITOR_RIG_ASSET)) buildCapacitorRig();
		Exchange.buildStall();
		if (hasSourceTemplate(BEACON_ASSET)) Drive.buildBeacon();
		for (const player of Players.GetPlayers()) flushAssetFallbacks(player);
	});
}

export function boot(): void {
	buildWorld();
	buildZoneWorld();
	buildRegistryTerminal();
	startArt();
	createRemotes();
	Profile.start();
	Flags.start();
	Zone.start();
	// A player sent back out of a zone they have not opened lets go of their wreck.
	Zone.setOnSentBack((player) => Tow.dropTow(player, "zone_locked"));
	Fleet.start();
	Registry.start();
	Shop.start();
	Income.start();
	Debug.start();
	Collection.start();
	Weather.start();
	Spawn.start();
	Tow.start();
	Dock.start();
	Training.start();
	Suit.start();
	Exchange.start();
	Drive.start();
	PolicyGate.start();
	RareFeed.start();
	Share.start();
	PhotoStage.start();
	buildAirlock();
	Tutorial.start();
	Daily.start();

	Players.PlayerAdded.Connect(onPlayer);
	Players.PlayerRemoving.Connect((player) => {
		joined.delete(player);
		forgetPlayer(player);
	});
	// Players who joined before this script ran.
	for (const player of Players.GetPlayers()) onPlayer(player);
}
