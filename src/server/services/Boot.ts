// Boot order (plan 2.3): build the world and remotes, then for each player load the character,
// then set Ready. Players.CharacterAutoLoads is false (default.project.json), so the server
// also respawns characters after death. Profiles arrive in slice 2, between world and
// LoadCharacter.
import { Players } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { forgetPlayer, logFunnel } from "./Analytics";
import * as Dock from "./Dock";
import { createRemotes } from "./RemoteGuard";
import * as Spawn from "./Spawn";
import * as Tow from "./Tow";
import { CHARACTER_GROUP, buildWorld } from "./World";

const RESPAWN_DELAY = 3;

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
	const humanoid = character.WaitForChild("Humanoid", 10);
	if (humanoid && humanoid.IsA("Humanoid")) {
		humanoid.Died.Connect(() => {
			Tow.dropTow(player);
			task.delay(RESPAWN_DELAY, () => loadCharacter(player));
		});
	}
	if (player.GetAttribute(ATTR_READY) !== true) {
		player.SetAttribute(ATTR_READY, true);
	}
	logFunnel(player, "spawn");
}

function onPlayer(player: Player): void {
	player.CharacterAdded.Connect((character) => onCharacter(player, character));
	loadCharacter(player);
}

export function boot(): void {
	buildWorld();
	createRemotes();
	Spawn.start();
	Tow.start();
	Dock.start();

	Players.PlayerAdded.Connect(onPlayer);
	Players.PlayerRemoving.Connect(forgetPlayer);
	// Players who joined before this script ran.
	for (const player of Players.GetPlayers()) onPlayer(player);
}
