// The "Wear space suit" setting on the server. The setting is the wearer's own and every other
// player sees it: SetSuit (RemoteGuard: one boolean, rate limited, profile loaded) saves it in the
// profile and in the player's WearSuit attribute (Profile.publishAttributes also sets it on load,
// after /resetme and after a freeze restore), and the server puts the suit on or takes it off that
// player's live character at once, without a respawn. A new character (spawn, respawn) is dressed
// as the setting says once its own appearance has loaded. SuitBuilder builds the look.
import { Players } from "@rbxts/services";
import { SetSuit } from "shared/net/remotes";
import { SUIT_ATTR, SuitAction, SuitSync } from "shared/suit/setting";
import { EMITTER_MODEL_NAME, attachEmitter } from "./Emitter";
import * as Profile from "./Profile";
import { onClientRemote } from "./RemoteGuard";
import { ownDescription, removeSuitPieces, suitTemplate, takeOffSuit, wearSuit } from "./SuitBuilder";

/** Longest wait for a new character's own appearance before it is dressed anyway. */
const APPEARANCE_WAIT_SECONDS = 10;

interface Dressing {
	readonly sync: SuitSync;
	/** The character's own description, taken before its first wear. */
	own?: HumanoidDescription;
	running: boolean;
}

const dressings = new Map<Model, Dressing>();
const watched = new Set<Player>();

function savedSetting(player: Player): boolean | undefined {
	const v = player.GetAttribute(SUIT_ATTR);
	return typeIs(v, "boolean") ? v : undefined;
}

function current(player: Player, character: Model): boolean {
	return player.Parent === Players && player.Character === character && character.Parent !== undefined;
}

/**
 * Waits for a new character's own appearance. CharacterAdded fires just before the character is
 * parented to the Workspace, so it first waits for the parent too.
 */
function waitAppearance(player: Player, character: Model): void {
	const deadline = os.clock() + APPEARANCE_WAIT_SECONDS;
	while (character.Parent === undefined && player.Character === character && os.clock() < deadline) task.wait(0.1);
	while (os.clock() < deadline && current(player, character)) {
		if (player.HasAppearanceLoaded() && character.FindFirstChildOfClass("Humanoid") !== undefined) return;
		task.wait(0.2);
	}
}

/**
 * The suit keeps the body parts, so the held beam emitter stays welded to the hand. Should a look
 * change ever replace the hand, the emitter is welded again (BeamFx starts the beam on it).
 */
function keepEmitter(character: Model): void {
	const emitter = character.FindFirstChild(EMITTER_MODEL_NAME);
	if (emitter === undefined) return; // not attached yet; Emitter is still waiting for its art
	const weld = emitter.FindFirstChildWhichIsA("WeldConstraint", true);
	const hand = weld?.Part0;
	if (hand !== undefined && hand.IsDescendantOf(character)) return;
	emitter.Destroy();
	attachEmitter(character);
}

function run(action: SuitAction, player: Player, character: Model, d: Dressing): void {
	if (action === "wear") {
		d.own = d.own ?? ownDescription(character);
		const template = suitTemplate();
		if (!current(player, character)) error("the character is gone");
		wearSuit(character, d.own, template);
		return;
	}
	if (d.own !== undefined) takeOffSuit(character, d.own);
	else removeSuitPieces(character);
}

/** Runs the actions the setting asks for on this character, one at a time, until it matches. */
function drive(player: Player, character: Model): void {
	const d = dressings.get(character);
	if (d === undefined || d.running) return;
	const wanted = savedSetting(player);
	if (wanted !== undefined) d.sync.want(wanted);
	if (d.sync.next() === undefined) return;
	d.running = true;
	task.spawn(() => {
		waitAppearance(player, character);
		for (;;) {
			if (!current(player, character)) break;
			const now = savedSetting(player);
			if (now !== undefined) d.sync.want(now);
			const action = d.sync.next();
			if (action === undefined) break;
			d.sync.begin(action);
			const [ok, err] = pcall(() => run(action, player, character, d));
			if (!ok) {
				warn(`[Haulbeam] suit ${action} failed for ${player.UserId}: ${tostring(err)}`);
				// A half-worn suit goes back to the player's own look.
				if (action === "wear") {
					const own = d.own;
					pcall(() => (own !== undefined ? takeOffSuit(character, own) : removeSuitPieces(character)));
				}
			}
			d.sync.finish(ok);
			if (current(player, character)) keepEmitter(character);
		}
		d.running = false;
	});
}

function onCharacter(player: Player, character: Model): void {
	if (dressings.has(character)) return;
	dressings.set(character, { sync: new SuitSync(), running: false });
	drive(player, character);
}

function watch(player: Player): void {
	if (watched.has(player)) return;
	watched.add(player);
	player.CharacterAdded.Connect((character) => onCharacter(player, character));
	player.CharacterRemoving.Connect((character) => dressings.delete(character));
	player.GetAttributeChangedSignal(SUIT_ATTR).Connect(() => {
		const character = player.Character;
		if (character !== undefined) drive(player, character);
	});
	if (player.Character !== undefined) onCharacter(player, player.Character);
}

function handleSetSuit(player: Player, on: boolean): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	session.data().settings.suit = on;
	player.SetAttribute(SUIT_ATTR, on);
}

export function start(): void {
	onClientRemote(SetSuit, (player, [on]) => handleSetSuit(player, on));
	Players.PlayerAdded.Connect(watch);
	Players.PlayerRemoving.Connect((player) => {
		watched.delete(player);
		if (player.Character !== undefined) dressings.delete(player.Character);
	});
	for (const player of Players.GetPlayers()) watch(player);
}
