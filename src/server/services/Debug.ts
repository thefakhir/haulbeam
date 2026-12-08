// Debug chat commands for testing (flag debug.*): /resetme starts the player's profile over
// (the first-time guide too: a new profile starts at its first step),
// /grant N adds N Scrap through the ledger (source "debug_grant"). They run only in Studio or a
// universe listed in content/flags.json5 (the TEST experience), and only for the experience's
// owner; see shared/fleet/debugGate.
import { Players, RunService, TextChatService } from "@rbxts/services";
import { mintScrap } from "@haulbeam/ledger";
import { DEBUG_GRANT_MAX, DEBUG_UNIVERSE_IDS, FlagName } from "shared/content/generated";
import { debugAllowed, parseGrant } from "shared/fleet/debugGate";
import { SOURCE_DEBUG } from "shared/economy/income";
import { newProfile } from "shared/profile/schema";
import * as Fleet from "./Fleet";
import { flag } from "./Flags";
import * as Income from "./Income";
import * as Profile from "./Profile";
import * as Registry from "./Registry";

function allowed(player: Player, name: FlagName): boolean {
	return debugAllowed({
		flagOn: flag(name),
		universeId: game.GameId,
		allowedUniverseIds: DEBUG_UNIVERSE_IDS,
		isStudio: RunService.IsStudio(),
		creatorIsUser: game.CreatorType === Enum.CreatorType.User,
		creatorId: game.CreatorId,
		userId: player.UserId,
	});
}

function resetMe(player: Player): void {
	if (!allowed(player, "debug.resetme")) return;
	const session = Profile.sessionOf(player);
	if (!session) return;
	session.replaceData(newProfile());
	Income.reset(player);
	Fleet.refresh(player);
	Registry.attach(player, Fleet.plotOf(player));
	print(`[Haulbeam] debug: profile reset for ${player.UserId}`);
}

function grant(player: Player, text: string): void {
	if (!allowed(player, "debug.grant")) return;
	const amount = parseGrant(text, DEBUG_GRANT_MAX);
	const session = Profile.sessionOf(player);
	if (amount === undefined || !session) return;
	if (mintScrap(session.data(), SOURCE_DEBUG, amount)) Fleet.refresh(player);
}

function command(name: string, alias: string, run: (player: Player, text: string) => void): void {
	const cmd = new Instance("TextChatCommand");
	cmd.Name = name;
	cmd.PrimaryAlias = alias;
	cmd.Triggered.Connect((source, text) => {
		const player = Players.GetPlayerByUserId(source.UserId);
		if (player) run(player, text);
	});
	cmd.Parent = TextChatService;
}

/** Whether this server could ever allow debug commands (saves creating them in PROD). */
function anyUniverseAllowed(): boolean {
	return RunService.IsStudio() || DEBUG_UNIVERSE_IDS.includes(game.GameId);
}

export function start(): void {
	if (!anyUniverseAllowed()) return;
	command("HaulbeamResetMe", "/resetme", (player) => resetMe(player));
	command("HaulbeamGrant", "/grant", grant);
}
