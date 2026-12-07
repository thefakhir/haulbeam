// The cosmetic shop's rules (slice 11a): which passes exist, which can be checked or sold, and
// granting a pass's cosmetics. Pure: no Roblox services, so Lune specs drive it directly.
//
// A pass only ever adds cosmetic ids to the owned list and may wear one of them. Everything here
// takes the cosmetics state, never the whole profile, so a pass cannot reach Scrap, the ledger,
// Beam Power, upgrades, bots, rolls or the Registry book. A pass whose id is 0 does not exist yet:
// nothing is checked, sold or granted for it.
import { PASSES, GamePass, PassKey, SHOP_COSMETICS, ShopCosmetic, ShopCosmeticId } from "shared/content/generatedShop";
import type { CosmeticsState } from "shared/profile/schema";

const passByKey = new Map<string, GamePass>();
for (const p of PASSES) passByKey.set(p.key, p);

const shopCosmeticById = new Map<string, ShopCosmetic>();
for (const c of SHOP_COSMETICS) shopCosmeticById.set(c.id, c);

export function isPassKey(value: unknown): value is PassKey {
	return typeIs(value, "string") && passByKey.has(value);
}

export function passOf(key: PassKey): GamePass {
	const p = passByKey.get(key);
	if (p === undefined) error(`shop: unknown pass ${key}`, 2);
	return p;
}

export function shopCosmeticOf(id: ShopCosmeticId): ShopCosmetic {
	const c = shopCosmeticById.get(id);
	if (c === undefined) error(`shop: unknown cosmetic ${id}`, 2);
	return c;
}

/** True when the pass exists on Roblox (its id is not 0), so it can be checked and sold. */
export function isPassLive(pass: GamePass): boolean {
	return pass.passId > 0;
}

/**
 * The passes that exist on Roblox, in content order. Only these are ever checked or prompted.
 * `passes` defaults to the content list; specs pass their own list to test real ids.
 */
export function livePasses(passes: ReadonlyArray<GamePass> = PASSES): ReadonlyArray<GamePass> {
	return passes.filter((p) => isPassLive(p));
}

/**
 * The pass with this Roblox id, or undefined. Id 0 (not created yet), a negative, fractional or
 * non-number id, and an id no pass in content has, all give undefined.
 */
export function passById(id: unknown, passes: ReadonlyArray<GamePass> = PASSES): GamePass | undefined {
	if (!typeIs(id, "number") || id !== id || id <= 0 || id % 1 !== 0) return undefined;
	return passes.find((p) => p.passId === id);
}

/** True when the player owns every cosmetic the pass unlocks. */
export function ownsPassCosmetics(owned: ReadonlyArray<string>, key: PassKey): boolean {
	for (const id of passOf(key).cosmetics) if (!owned.includes(id)) return false;
	return true;
}

/**
 * How a grant treats the slots:
 * - "join": the pass was found at join (or re-applied); a cosmetic is worn only if its slot is
 *   empty, like a Registry reward, so a player's chosen look is never changed behind their back.
 * - "purchase": the player just bought the pass in game; its first cosmetic is worn at once so
 *   they see what they bought.
 */
export type GrantMode = "join" | "purchase";

/**
 * Adds every cosmetic of the pass the player does not own yet. Idempotent. Returns the ids added
 * now. Grants nothing for a pass that does not exist yet (id 0) unless `allowUnreleased` is set,
 * which only the TEST debug command does. Cosmetics are never taken away here. `passes` defaults
 * to the content list; specs pass their own list to test a pass with a real id.
 */
export function grantPass(
	state: CosmeticsState,
	key: PassKey,
	mode: GrantMode,
	allowUnreleased = false,
	passes: ReadonlyArray<GamePass> = PASSES,
): Array<ShopCosmeticId> {
	const pass = passes.find((p) => p.key === key);
	if (pass === undefined) error(`shop: unknown pass ${key}`, 2);
	if (!isPassLive(pass) && !allowUnreleased) return [];
	const granted = new Array<ShopCosmeticId>();
	for (const id of pass.cosmetics) {
		if (state.owned.includes(id)) continue;
		state.owned.push(id);
		granted.push(id);
		const slot = shopCosmeticOf(id).slot;
		if (mode === "join" && state.equipped[slot] === undefined) state.equipped[slot] = id;
	}
	if (mode === "purchase") {
		const first = pass.cosmetics[0];
		if (first !== undefined) state.equipped[shopCosmeticOf(first).slot] = first;
	}
	return granted;
}

/** Grants each pass in `keys` (join mode). Returns every id added now. */
export function grantPasses(state: CosmeticsState, keys: ReadonlyArray<PassKey>): Array<ShopCosmeticId> {
	const out = new Array<ShopCosmeticId>();
	for (const key of keys) for (const id of grantPass(state, key, "join")) out.push(id);
	return out;
}

/** The pass of the TEST debug command "/passgrant <key>", or undefined. */
export function parsePassGrant(text: string): PassKey | undefined {
	const [key] = string.match(text, "^%s*/passgrant%s+([%w_]+)%s*$");
	return isPassKey(key) ? key : undefined;
}
