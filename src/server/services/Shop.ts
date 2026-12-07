// The cosmetic shop on the server (slice 11a). The rules are in shared/shop (pure); this file
// wires them to MarketplaceService, profiles and players.
//
// - Join: after the Registry has attached (Boot), a separate thread asks Roblox whether the player
//   owns each pass that exists (id above 0): UserOwnsGamePassAsync in a pcall, three tries with a
//   back-off. It never delays or fails the join. A confirmed pass is cached for the session and
//   its cosmetics are granted (join mode: worn only into an empty slot). A failed check grants
//   nothing and takes nothing away; cosmetics granted in an earlier session stay owned.
// - Purchase in game: the client prompts the purchase itself (MarketplaceService, no remote of
//   ours). Roblox fires PromptGamePassPurchaseFinished on the server; when it reports a purchase
//   of a pass in content (never id 0), the pass is cached and granted, and its first cosmetic is
//   worn. Decision: the server's copy of this event is taken as proof of purchase, on the
//   assumption that Roblox raises it on the server from its own purchase flow and a client cannot
//   forge it (not verified here; check it in the play test). UserOwnsGamePassAsync is not asked
//   again because it can stay false for a while after a purchase. If the assumption were wrong, a
//   forged event would grant the pack for good, since grants are never taken back.
// - The cache is re-applied after a ledger freeze (which may put back data from before the grant)
//   and after the TEST /resetme.
// - Passes only ever touch the profile's cosmetics. Nothing here reads or writes Scrap, the
//   ledger, Beam Power, upgrades, bots, rolls or the Registry book (tests/node/shop.test.ts checks
//   the imports; tests/specs/shop.spec.ts checks a whole profile around every grant).
// - The TEST debug command /passgrant <beam_pack|dock_pack> grants a pass that does not exist
//   yet, behind the same owner and universe gate as /grant (see Debug.ts), so the shop's wear
//   path can be play-tested before the passes are created. A debug grant is not cached, so
//   /resetme clears it for good.
import { MarketplaceService, Players } from "@rbxts/services";
import { PassKey } from "shared/content/generatedShop";
import { GrantMode, grantPass, isPassLive, livePasses, passById } from "shared/shop/passes";
import * as Profile from "./Profile";
import * as Registry from "./Registry";

/** Tries per ownership check, and the wait before each retry (seconds). */
const OWNERSHIP_TRIES = 3;
const RETRY_BACKOFF = [1, 3];

/** userId -> passes confirmed this session (by the ownership check or a purchase). */
const confirmed = new Map<number, Set<PassKey>>();
/** Players whose join check has started, so it runs once per session. */
const checking = new Set<number>();

/**
 * Asks Roblox whether a user owns a pass. True or false when Roblox answered; undefined when every
 * try failed (the caller then grants nothing and takes nothing away). Yields.
 */
export function ownsPassAsync(userId: number, passId: number): boolean | undefined {
	if (passId <= 0) return undefined;
	for (let attempt = 0; attempt < OWNERSHIP_TRIES; attempt++) {
		// The engine takes the plain number UserId here (Creator Hub docs); @rbxts/types names the
		// parameter with its nominal User type, which a number is not, so the cast only renames it.
		const [ok, owns] = pcall(() => MarketplaceService.UserOwnsGamePassAsync(userId as unknown as User, passId));
		if (ok && typeIs(owns, "boolean")) return owns;
		warn(`[Haulbeam] game pass check failed for ${userId} (pass ${passId}, try ${attempt + 1}): ${tostring(owns)}`);
		const wait = RETRY_BACKOFF[attempt];
		if (wait !== undefined) task.wait(wait);
	}
	return undefined;
}

function remember(player: Player, key: PassKey): void {
	let set = confirmed.get(player.UserId);
	if (set === undefined) {
		set = new Set();
		confirmed.set(player.UserId, set);
	}
	set.add(key);
}

/**
 * Grants a pass to a player who is still in the game with an open session, then republishes their
 * cosmetics. The session is read fresh here, never held across a yield.
 */
function apply(player: Player, key: PassKey, mode: GrantMode, allowUnreleased = false): void {
	if (player.Parent !== Players) return;
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	const [ok, err] = pcall(() => grantPass(data.cosmetics, key, mode, allowUnreleased));
	if (!ok) {
		warn(`[Haulbeam] pass grant failed for ${player.UserId} (${key}): ${tostring(err)}`);
		return;
	}
	Registry.refreshCosmetics(player);
}

/** Grants every pass confirmed this session again (join mode). After a freeze or /resetme. */
export function reapply(player: Player): void {
	const set = confirmed.get(player.UserId);
	if (set === undefined) return;
	for (const key of set) apply(player, key, "join");
}

/**
 * Starts the join check in its own thread: asks about each live pass and grants the owned ones.
 * Call after Registry.attach. Never yields the caller and never fails the join.
 */
export function attach(player: Player): void {
	if (checking.has(player.UserId)) return;
	checking.add(player.UserId);
	task.spawn(() => {
		for (const pass of livePasses()) {
			if (player.Parent !== Players) return;
			const owns = ownsPassAsync(player.UserId, pass.passId);
			// The check yields: a player who left meanwhile must not leave a cache entry behind.
			if (owns !== true || player.Parent !== Players) continue;
			remember(player, pass.key);
			apply(player, pass.key, "join");
		}
		// A purchase that finished before the profile loaded is in the cache but was not granted.
		reapply(player);
	});
}

/** Roblox's purchase result. Ignores id 0, unknown ids and prompts that ended without a purchase. */
function onPurchaseFinished(player: Player, passId: number, purchased: boolean): void {
	if (!purchased) return;
	const pass = passById(passId);
	if (pass === undefined || !isPassLive(pass)) return;
	remember(player, pass.key);
	apply(player, pass.key, "purchase");
}

/**
 * TEST only (Debug.ts gates it): grants a pass even while its id is 0, as a purchase would. Not
 * cached, so /resetme (which re-applies the cache) clears it.
 */
export function debugGrant(player: Player, key: PassKey): void {
	apply(player, key, "purchase", true);
}

function forget(player: Player): void {
	confirmed.delete(player.UserId);
	checking.delete(player.UserId);
}

export function start(): void {
	MarketplaceService.PromptGamePassPurchaseFinished.Connect((player, passId, purchased) =>
		onPurchaseFinished(player, passId, purchased),
	);
	// Registry's freeze handler runs first (it started first) and puts the restored data right;
	// this one puts back the passes confirmed this session.
	Profile.onFreeze((player) => reapply(player));
	Players.PlayerRemoving.Connect(forget);
}
