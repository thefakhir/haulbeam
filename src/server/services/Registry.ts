// The Registry on the server (slice 7). The rules are in shared/registry (pure); this file wires
// them to profiles, players, remotes and the dock plots.
// - attach (Boot, after the plot is attached and before the character loads): repairs the saved
//   values, records every bot the save already holds (saves from before the Registry), grants the
//   rewards owed, and publishes the player attributes the client reads.
// - onBotDocked (Fleet): records the new bot, says whether it is the first of its model (the
//   reveal card's NEW), grants rewards and tells the client about each new one.
// - EquipCosmetic(slot, id | ""): wear an owned cosmetic or take a slot off. RegistryOpened():
//   funnel step 8. Neither moves value, so neither takes the economy mutex.
// - The dock banner: built on the player's plot while they wear it, removed otherwise.
// - Slice 11a: the shop's pass cosmetics share the owned list and EquipCosmetic. A worn dock theme
//   recolours the player's plot; Shop calls refreshCosmetics after it grants a pass.
import { Players } from "@rbxts/services";
import { CosmeticId } from "shared/content/generatedRegistry";
import { EquipCosmetic, RegistryOpened } from "shared/net/remotes";
import { ProfileV1 } from "shared/profile/schema";
import {
	RecordResult,
	SeenBot,
	WearSlot,
	WearableId,
	encodeBook,
	encodeOwned,
	equip,
	equippedIn,
	isCosmeticId,
	normalizeBook,
	normalizeCosmetics,
	progressOf,
	recordSeen,
	settleBook,
	syncRewards,
} from "shared/registry/book";
import { REGISTRY_ATTR, REGISTRY_REMOTES } from "shared/registry/contract";
import { logFunnel } from "./Analytics";
import { removeBanner, renderBanner } from "./DockBanner";
import * as Docks from "./Docks";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** userId -> the plot index the player's banner goes on (set by attach). */
const plots = new Map<number, number>();

/** Makes the saved Registry values safe to use: a table of table entries and a clean cosmetics value. */
function repair(data: ProfileV1): void {
	data.registry = normalizeBook(data.registry);
	data.cosmetics = normalizeCosmetics(data.cosmetics);
}

/** Copies the Registry state into the player's attributes (the client reads only these). */
function publish(player: Player, data: ProfileV1): void {
	player.SetAttribute(REGISTRY_ATTR.book, encodeBook(data.registry));
	player.SetAttribute(REGISTRY_ATTR.owned, encodeOwned(data.cosmetics));
	player.SetAttribute(REGISTRY_ATTR.beam, equippedIn(data.cosmetics, "beam")?.id ?? "");
	player.SetAttribute(REGISTRY_ATTR.banner, equippedIn(data.cosmetics, "banner")?.id ?? "");
	player.SetAttribute(REGISTRY_ATTR.dock, equippedIn(data.cosmetics, "dock")?.id ?? "");
}

/** Paints the player's plot in the dock theme they wear, or the default look. */
function refreshDockTheme(player: Player, data: ProfileV1): void {
	const index = plots.get(player.UserId);
	if (index === undefined) return;
	const theme = equippedIn(data.cosmetics, "dock");
	Docks.setDockTheme(index, theme?.mainHex, theme?.glowHex);
}

/** Shows or removes the player's banner to match what they wear. */
function refreshBanner(player: Player, data: ProfileV1): void {
	const index = plots.get(player.UserId);
	if (index === undefined) return;
	const p = progressOf(data.registry);
	const worn = equippedIn(data.cosmetics, "banner")?.id;
	renderBanner(index, isCosmeticId(worn) ? worn : undefined, p.seen, p.total);
}

function tellRewards(player: Player, granted: ReadonlyArray<CosmeticId>): void {
	const ev = remoteEvent(REGISTRY_REMOTES.reward);
	for (const id of granted) ev?.FireClient(player, id);
}

/**
 * After the profile loads and the plot is attached, before the character: repair, backfill from
 * the bots the save holds, grant what is owed (no popup: the player earned it earlier), publish.
 */
export function attach(player: Player, plotIndex: number | undefined): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	if (plotIndex !== undefined) plots.set(player.UserId, plotIndex);
	const data = session.data();
	// A Registry fault must never fail the join: the player keeps playing without it.
	const [ok, err] = pcall(() => {
		repair(data);
		settleBook(data.registry, data.cosmetics, data.bots);
		publish(player, data);
		refreshBanner(player, data);
		refreshDockTheme(player, data);
	});
	if (!ok) warn(`[Haulbeam] registry attach failed for ${player.UserId}: ${tostring(err)}`);
}

/**
 * Re-reads the player's cosmetics after something outside the Registry changed them (a shop pass
 * grant): repairs, publishes the attributes and redraws the banner and the dock theme.
 */
export function refreshCosmetics(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	const [ok, err] = pcall(() => {
		repair(data);
		publish(player, data);
		refreshBanner(player, data);
		refreshDockTheme(player, data);
	});
	if (!ok) warn(`[Haulbeam] cosmetics refresh failed for ${player.UserId}: ${tostring(err)}`);
}

/**
 * A bot was added to the player's fleet by a dock. Records it and returns whether it is the first
 * of its model (undefined for a model this build does not know). New rewards are granted, worn if
 * their slot is empty, and announced to the client.
 */
export function onBotDocked(player: Player, data: ProfileV1, bot: SeenBot): RecordResult | undefined {
	// The bot is already minted and placed; a Registry fault must not stop its reveal.
	const [ok, outcome] = pcall(() => {
		repair(data);
		const result = recordSeen(data.registry, bot);
		const granted = syncRewards(data.cosmetics, data.registry);
		publish(player, data);
		if (result?.firstOfModel === true || granted.size() > 0) refreshBanner(player, data);
		tellRewards(player, granted);
		return result;
	});
	if (ok) return outcome;
	warn(`[Haulbeam] registry record failed for ${player.UserId}: ${tostring(outcome)}`);
	return undefined;
}

function handleEquip(player: Player, slot: WearSlot, id: WearableId | ""): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	repair(data);
	const result = equip(data.cosmetics, slot, id);
	if (!result.ok || !result.changed) return;
	publish(player, data);
	if (slot === "banner") refreshBanner(player, data);
	if (slot === "dock") refreshDockTheme(player, data);
}

function detach(player: Player): void {
	const index = plots.get(player.UserId);
	plots.delete(player.UserId);
	if (index !== undefined) removeBanner(index);
}

export function start(): void {
	onClientRemote(EquipCosmetic, (player, [slot, id]) => handleEquip(player, slot, id));
	onClientRemote(RegistryOpened, (player) => logFunnel(player, "registry_open"));
	// A ledger freeze may have put back an older copy, possibly from before the join's backfill:
	// backfill and grant again from it, then redraw.
	Profile.onFreeze((player) => {
		const session = Profile.sessionOf(player);
		if (!session) return;
		const data = session.data();
		const [ok, err] = pcall(() => {
			repair(data);
			settleBook(data.registry, data.cosmetics, data.bots);
			publish(player, data);
			refreshBanner(player, data);
			refreshDockTheme(player, data);
		});
		if (!ok) warn(`[Haulbeam] registry re-grant after a freeze failed for ${player.UserId}: ${tostring(err)}`);
	});
	Players.PlayerRemoving.Connect(detach);
}
