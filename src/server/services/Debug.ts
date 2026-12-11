// Debug chat commands for testing (flag debug.*): /resetme starts the player's profile over
// (the first-time guide too: a new profile starts at its first step),
// /grant N adds N Scrap through the ledger (source "debug_grant"). They run only in a universe
// listed in content/flags.json5 (the TEST experience) or in Studio on an unpublished place, never
// in Studio on the PROD place, and only for the experience's owner; see shared/fleet/debugGate. Slice 11a: /passgrant <pass key> grants a shop pass as a
// purchase would, even while its id is 0, behind the debug.grant flag and the same gate.
import { Players, RunService, TextChatService } from "@rbxts/services";
import { mintScrap } from "@haulbeam/ledger";
import { DEBUG_GRANT_MAX, DEBUG_UNIVERSE_IDS, FlagName } from "shared/content/generated";
import { debugAllowed, debugUniverseAllowed, parseGrant } from "shared/fleet/debugGate";
import { SOURCE_DEBUG } from "shared/economy/income";
import { newProfile } from "shared/profile/schema";
import { parsePassGrant } from "shared/shop/passes";
import * as Fleet from "./Fleet";
import { flag } from "./Flags";
import * as Income from "./Income";
import * as Profile from "./Profile";
import * as Registry from "./Registry";
import * as Shop from "./Shop";
import * as Tutorial from "./Tutorial";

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
	Tutorial.reset(player);
	Fleet.refresh(player);
	Registry.attach(player, Fleet.plotOf(player));
	Shop.reapply(player);
	print(`[Haulbeam] debug: profile reset for ${player.UserId}`);
}

function grant(player: Player, text: string): void {
	if (!allowed(player, "debug.grant")) return;
	const amount = parseGrant(text, DEBUG_GRANT_MAX);
	const session = Profile.sessionOf(player);
	if (amount === undefined || !session) return;
	if (mintScrap(session.data(), SOURCE_DEBUG, amount)) Fleet.refresh(player);
}

function passGrant(player: Player, text: string): void {
	if (!allowed(player, "debug.grant")) return;
	const key = parsePassGrant(text);
	if (key === undefined) return;
	Shop.debugGrant(player, key);
	print(`[Haulbeam] debug: pass ${key} granted to ${player.UserId}`);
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
	return debugUniverseAllowed(RunService.IsStudio(), game.GameId, DEBUG_UNIVERSE_IDS);
}

export function start(): void {
	if (!anyUniverseAllowed()) return;
	command("HaulbeamResetMe", "/resetme", (player) => resetMe(player));
	command("HaulbeamGrant", "/grant", grant);
	command("HaulbeamPassGrant", "/passgrant", passGrant);
}
