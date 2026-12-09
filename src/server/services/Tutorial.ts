// The first session on the server (shared/tutorial/*): moves the guide's saved step on the
// events the server already sees, runs the scripted beats, and keeps the per-player attributes
// the client draws from. No remotes of its own: the client only reads attributes.
//   - Spawn: every character spawns beside its own dock, facing the dock bay (placeCharacter).
//   - grab/bring: a light wreck hovers in front of the spawn point, held for the new player.
//   - The first dock reboots into the scripted first catch, whatever wreck it was; the Rare
//     reboots into the scripted Rare (catchAtDock). The odds viewer labels both.
//   - rare: a Rare drifts in front of the player, held for them; below its Beam Power wall the
//     beam overloads after a short tow (overloadAfter), and the guide points at the Capacitor.
//   - upgrade: the first Tow Speed level costs exactly the Scrap held when the step starts; the
//     price is saved in the profile (tutorialUpgradePrice), so a rejoin keeps it.
//   - Every docked tow counts (towsDocked); the airlockTows-th unseals the airlock (funnel step
//     daily_unsealed) for every player, guided or not.
//   - During a Daily Derelict run (a share-link joiner can be in one before the guide's first
//     step) nothing spawns on the course: the held wrecks wait at the dock, the step stays where
//     it is, and the guide carries on once the player is home (heldWreckAction).
// Each step change logs a tutorial_step custom event.
import { Players } from "@rbxts/services";
import { UPGRADES, UpgradeId } from "shared/content/generated";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { BotRoll } from "shared/collection/roll";
import { DAILY_ATTR } from "shared/daily/contract";
import { ProfileV1, botCount } from "shared/profile/schema";
import { levelOf } from "shared/training/upgrades";
import { FIRST_SESSION_ATTR, airlockState, decommissionBanner } from "shared/tutorial/airlock";
import { FIRST_WRECK_SWAY_STUDS, Pose, firstWreckPosition, rareDriftClear, spawnPose } from "shared/tutorial/layout";
import { keptGuidePrice, tutorialPrice, upgradeCost } from "shared/tutorial/price";
import { dockBeat } from "shared/tutorial/dock";
import { scriptedRoll } from "shared/tutorial/scripted";
import {
	TUTORIAL_ATTR,
	TutorialContext,
	TutorialEvent,
	TutorialStep,
	heldWreckAction,
	isBeforeFirstDock,
	sessionTutorialStep,
	settleTutorialStep,
	stepTutorial,
	wallHoldsClaim,
	wantsRare,
} from "shared/tutorial/steps";
import { vec } from "shared/tow/vec";
import { logFunnel, logTutorialStep } from "./Analytics";
import * as Fleet from "./Fleet";
import { flag } from "./Flags";
import * as Profile from "./Profile";
import * as Spawn from "./Spawn";

/** What the server keeps per player for the guide (not saved: rebuilt after a rejoin). */
interface GuideState {
	/** The held first wreck, while the guide is before the first dock. */
	firstWreck?: string;
	/** The held Rare, while the guide is at the Rare. */
	rareWreck?: string;
	/** Bumped on every reset, so a pending reveal timer from before it does nothing. */
	epoch: number;
	/**
	 * The character placeCharacter has finished placing. Until the current character is placed,
	 * the upkeep spawns held wrecks from the dock's spawn point, not from where the character
	 * stands (the world SpawnLocation, for a moment).
	 */
	placed?: Model;
}

const states = new Map<number, GuideState>();
/** Seconds between the guide's upkeep passes (scripted wrecks, flag-driven attributes). */
const UPKEEP_SECONDS = 1;
/** Longest wait for a new character's parent and root before placing it at its dock. */
const PLACE_WAIT_SECONDS = 10;
/** A placed character this close to its spawn spot counts as placed. */
const PLACE_TOLERANCE_STUDS = 4;

function stateOf(player: Player): GuideState {
	let s = states.get(player.UserId);
	if (!s) {
		s = { epoch: 0 };
		states.set(player.UserId, s);
	}
	return s;
}

function dataOf(player: Player): ProfileV1 | undefined {
	return Profile.sessionOf(player)?.data();
}

function currentStep(data: ProfileV1): TutorialStep {
	return sessionTutorialStep(data.tutorialStep, botCount(data));
}

function contextOf(data: ProfileV1, rare: boolean): TutorialContext {
	return {
		rare,
		beamPower: data.beamPower,
		upgraded: levelOf(data, ONBOARDING.firstUpgrade.upgrade) > 0,
		towsDocked: data.towsDocked ?? 0,
	};
}

/** The step the player is at now, or undefined without a profile. */
export function stepOf(player: Player): TutorialStep | undefined {
	const data = dataOf(player);
	return data ? currentStep(data) : undefined;
}

/** Copies the guide's numbers into player attributes (step, tows, airlock, price, banner). */
export function publish(player: Player): void {
	const data = dataOf(player);
	if (!data) return;
	const step = currentStep(data);
	player.SetAttribute(TUTORIAL_ATTR, step);
	player.SetAttribute(FIRST_SESSION_ATTR.towsDocked, data.towsDocked ?? 0);
	player.SetAttribute(FIRST_SESSION_ATTR.airlock, airlockState(data.towsDocked ?? 0, flag("daily.enabled")));
	player.SetAttribute(FIRST_SESSION_ATTR.upgradeCost, step === "upgrade" ? data.tutorialUpgradePrice : undefined);
	// Decommissions do not exist yet (week 1): every player is before their first.
	player.SetAttribute(
		FIRST_SESSION_ATTR.decommissionBanner,
		decommissionBanner(data.scrap, 0, flag("decommission.enabled")) !== undefined,
	);
}

/** Removes a held wreck unless someone is towing it now (its drop or dock handles that one). */
function clearWreck(id: string | undefined): void {
	if (id === undefined || !Spawn.exists(id) || Spawn.isTowed(id)) return;
	Spawn.removeWreck(id);
}

/** Side effects of entering a step. */
function onEnter(player: Player, data: ProfileV1, before: TutorialStep, after: TutorialStep): void {
	const s = stateOf(player);
	if (isBeforeFirstDock(before) && !isBeforeFirstDock(after)) {
		clearWreck(s.firstWreck);
		s.firstWreck = undefined;
	}
	if (wantsRare(before) && !wantsRare(after)) {
		clearWreck(s.rareWreck);
		s.rareWreck = undefined;
	}
	if (after === "first_catch") {
		const epoch = s.epoch;
		task.delay(ONBOARDING.revealSeconds, () => {
			if (player.Parent === Players && stateOf(player).epoch === epoch) advance(player, "revealed");
		});
	}
	if (after === "upgrade") {
		const id = ONBOARDING.firstUpgrade.upgrade;
		data.tutorialUpgradePrice = tutorialPrice(data.scrap, UPGRADES[id].levels[0].cost);
	} else {
		data.tutorialUpgradePrice = undefined;
	}
}

/** Moves the player's guide on after an event. `wreckId` names the wreck a tow event was about. */
export function advance(player: Player, event: TutorialEvent, wreckId?: string): void {
	const data = dataOf(player);
	if (!data) return;
	const s = stateOf(player);
	const before = currentStep(data);
	const rare = wreckId !== undefined && wreckId === s.rareWreck;
	const after = stepTutorial(before, event, contextOf(data, rare));
	if (after === before && data.tutorialStep === before) return;
	data.tutorialStep = after;
	if (after !== before) {
		onEnter(player, data, before, after);
		logTutorialStep(player, after);
	}
	publish(player);
}

/**
 * Called once per accepted dock, before the guide's step moves (shared/tutorial/dock): logs
 * funnel step 3 (first_dock), counts the tow, logs funnel step 9 (daily_unsealed) on the tow that
 * unseals the airlock, and returns the guide's scripted roll when this dock is a scripted catch
 * (the first dock of a new player, or the guide's Rare).
 */
export function onDock(player: Player, wreckId: string): BotRoll | undefined {
	const data = dataOf(player);
	if (!data) {
		logFunnel(player, "first_dock");
		return undefined;
	}
	const s = stateOf(player);
	const beat = dockBeat(currentStep(data), wreckId === s.rareWreck, data.towsDocked ?? 0, (name) => logFunnel(player, name));
	data.towsDocked = beat.towsDocked;
	// The held ids stay until the step moves on (advance reads them to know the Rare docked).
	return beat.scripted !== undefined ? scriptedRoll(beat.scripted, math.random(0, 2147483646)) : undefined;
}

/**
 * Seconds after a lock at which the beam must overload: the guide's Rare towed below its Beam
 * Power wall. Undefined for every other tow.
 */
export function overloadAfter(player: Player, wreckId: string): number | undefined {
	return holdsClaim(player, wreckId) ? ONBOARDING.rare.overloadAfterSeconds : undefined;
}

/**
 * True while a dock claim on this wreck must wait: it is the guide's Rare and the player is below
 * its Beam Power wall. Dock ignores the claim and the tow goes on until its forced overload, so
 * the Rare never docks before the Capacitor beat, even when it drifts or is dragged into a bay.
 */
export function holdsClaim(player: Player, wreckId: string): boolean {
	const data = dataOf(player);
	const s = states.get(player.UserId);
	if (!data || !s || wreckId !== s.rareWreck) return false;
	return wallHoldsClaim(true, data.beamPower);
}

/** The price of the next level of an upgrade for this player (the guide's price, or content's). */
export function costOf(player: Player, id: UpgradeId): number | undefined {
	const data = dataOf(player);
	if (!data) return undefined;
	const level = levelOf(data, id);
	const upcoming = UPGRADES[id].levels[level];
	if (upcoming === undefined) return undefined;
	return upgradeCost(id, level, upcoming.cost, currentStep(data) === "upgrade" ? data.tutorialUpgradePrice : undefined);
}

function poseOf(root: BasePart): Pose {
	const p = root.Position;
	const look = root.CFrame.LookVector;
	return { position: vec(p.X, p.Y, p.Z), facing: vec(look.X, 0, look.Z) };
}

function rootOf(player: Player): BasePart | undefined {
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	return root && root.IsA("BasePart") ? root : undefined;
}

/** Spawns the held first wreck hovering at `at` (scripted path with no glide). */
function spawnFirst(player: Player, pose: Pose): void {
	const at = firstWreckPosition(pose);
	stateOf(player).firstWreck = Spawn.spawnScripted(
		{ from: at, to: at, travelSeconds: 0 },
		ONBOARDING.firstWreck.wreckType,
		ONBOARDING.firstWreck.lifetimeSeconds,
		player.UserId,
		FIRST_WRECK_SWAY_STUDS,
	);
}

function spawnRare(player: Player, pose: Pose): void {
	stateOf(player).rareWreck = Spawn.spawnScripted(
		rareDriftClear(pose),
		ONBOARDING.rare.wreckType,
		ONBOARDING.rare.lifetimeSeconds,
		player.UserId,
	);
}

/**
 * A character spawned: it stands beside the player's own dock, facing the dock bay. A player
 * before their first dock gets the held first wreck in front of that spot (from the spawn
 * point, not the character, so it is right even before the character settles). A share-link
 * joiner's first character stands here too; Share then moves them into today's run.
 */
export function placeCharacter(player: Player, character: Model): void {
	const plot = Fleet.plotOf(player);
	if (plot === undefined) return;
	const pose = spawnPose(plot);
	const p = pose.position;
	const target = CFrame.lookAt(new Vector3(p.x, p.y, p.z), new Vector3(p.x + pose.facing.x, p.y, p.z + pose.facing.z));
	// The first wreck goes in front of the spawn point before the wait below, so the upkeep never
	// places it in front of the character while it still stands on the world SpawnLocation.
	const data = dataOf(player);
	const s = stateOf(player);
	if (data && isBeforeFirstDock(currentStep(data)) && (s.firstWreck === undefined || !Spawn.exists(s.firstWreck))) {
		spawnFirst(player, pose);
	}
	// CharacterAdded fires before the character is parented, and the engine then stands it on the
	// world SpawnLocation, undoing an earlier pivot. Wait for the parent and the root first, and
	// pivot again if the character still ends up away from the spot a moment later.
	const deadline = os.clock() + PLACE_WAIT_SECONDS;
	while (character.Parent === undefined && player.Character === character && os.clock() < deadline) task.wait(0.1);
	if (player.Character === character && character.Parent !== undefined) {
		character.WaitForChild("HumanoidRootPart", PLACE_WAIT_SECONDS);
		for (let attempt = 0; attempt < 2; attempt++) {
			// A Daily Derelict entrant (slice 14) is teleported onto its course by Daily; a late pivot
			// here would pull it back to the dock.
			if (player.GetAttribute(DAILY_ATTR.running) === true) break;
			const [ok, err] = pcall(() => character.PivotTo(target));
			if (!ok) warn(`[Haulbeam] could not place ${player.UserId} at their dock: ${tostring(err)}`);
			task.wait();
			if (character.GetPivot().Position.sub(target.Position).Magnitude < PLACE_TOLERANCE_STUDS) break;
		}
	}
	s.placed = character;
	publish(player);
}

/** Keeps the held wrecks the current step needs, and drops the ones it no longer does. */
function upkeep(player: Player): void {
	const data = dataOf(player);
	if (!data) return;
	const s = stateOf(player);
	// A save loaded into a step the player is already past (upgraded, or towed enough) moves on.
	const before = currentStep(data);
	const step = settleTutorialStep(before, contextOf(data, false));
	if (step !== before) {
		data.tutorialStep = step;
		onEnter(player, data, before, step);
		logTutorialStep(player, step);
	}
	// The price is saved when the upgrade step starts and kept over a rejoin, so spending Scrap
	// elsewhere and rejoining cannot lower it. Only a save in this step without one takes it now.
	const listPrice = UPGRADES[ONBOARDING.firstUpgrade.upgrade].levels[0].cost;
	data.tutorialUpgradePrice = keptGuidePrice(step, data.tutorialUpgradePrice, data.scrap, listPrice);
	const root = rootOf(player);
	const plot = Fleet.plotOf(player);
	// Before placeCharacter is done with this character, it may still stand on the world spawn.
	const pose = root && (s.placed === player.Character || plot === undefined) ? poseOf(root) : plot !== undefined ? spawnPose(plot) : undefined;
	// In a Daily Derelict run the character stands on the course: nothing spawns there, and the
	// guide waits at the dock for the player to come back (heldWreckAction).
	const inRun = player.GetAttribute(DAILY_ATTR.running) === true;
	const first = heldWreckAction(isBeforeFirstDock(step), inRun);
	if (first === "spawn") {
		if (pose && root && (s.firstWreck === undefined || !Spawn.exists(s.firstWreck))) spawnFirst(player, pose);
	} else if (first === "clear" && s.firstWreck !== undefined) {
		clearWreck(s.firstWreck);
		s.firstWreck = undefined;
	}
	const rare = heldWreckAction(wantsRare(step), inRun);
	if (rare === "spawn") {
		if (pose && root && (s.rareWreck === undefined || !Spawn.exists(s.rareWreck))) spawnRare(player, pose);
	} else if (rare === "clear" && s.rareWreck !== undefined) {
		clearWreck(s.rareWreck);
		s.rareWreck = undefined;
	}
	publish(player);
}

/** After /resetme: forget the held wrecks and timers; the next upkeep starts the guide over. */
export function reset(player: Player): void {
	const s = stateOf(player);
	clearWreck(s.firstWreck);
	clearWreck(s.rareWreck);
	states.set(player.UserId, { epoch: s.epoch + 1, placed: s.placed });
	publish(player);
}

function forget(player: Player): void {
	const s = states.get(player.UserId);
	if (!s) return;
	clearWreck(s.firstWreck);
	clearWreck(s.rareWreck);
	states.delete(player.UserId);
}

export function start(): void {
	Players.PlayerRemoving.Connect(forget);
	task.spawn(() => {
		for (;;) {
			task.wait(UPKEEP_SECONDS);
			for (const player of Players.GetPlayers()) {
				const [ok, err] = pcall(() => upkeep(player));
				if (!ok) warn(`[Haulbeam] guide upkeep failed for ${player.UserId}: ${tostring(err)}`);
			}
		}
	});
}
