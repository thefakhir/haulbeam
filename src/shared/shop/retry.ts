// When the shop asks Roblox again: the purchase confirmation on the server and the price read on
// the client. Pure: the Roblox calls, the waits and the player checks are passed in, so a Lune
// spec can drive every path (tests/specs/shop.spec.ts).
import { PriceInfo } from "./view";

/**
 * The waits (seconds) before each re-check of a purchase that Roblox has not confirmed yet: at
 * 5, 20, 50 and 110 seconds after the first check. After the last one the next join checks again.
 */
export const PURCHASE_RECHECK_WAITS: ReadonlyArray<number> = [5, 15, 30, 60];

export interface PurchaseConfirmDeps {
	/** Asks Roblox whether the player owns the pass (yields). undefined when Roblox gave no answer. */
	readonly owns: () => boolean | undefined;
	/** Waits this many seconds (yields). */
	readonly wait: (seconds: number) => void;
	/** True while the player is still in this server. */
	readonly present: () => boolean;
	/** True when the pass was already confirmed this session another way (the join check). */
	readonly alreadyConfirmed: () => boolean;
	/** Grants the pass and remembers it for the session. Called at most once. */
	readonly grant: () => void;
}

export type PurchaseConfirmOutcome = "granted" | "already" | "left" | "unconfirmed";

/**
 * Confirms a purchase before granting it: asks Roblox, and on false or no answer asks again after
 * each wait. Grants once, only when Roblox answered true, and only while the player is here. It
 * never takes anything away: "unconfirmed" just stops asking until the next join.
 */
export function confirmPurchase(
	deps: PurchaseConfirmDeps,
	waits: ReadonlyArray<number> = PURCHASE_RECHECK_WAITS,
): PurchaseConfirmOutcome {
	for (let attempt = 0; attempt <= waits.size(); attempt++) {
		if (attempt > 0) deps.wait(waits[attempt - 1]);
		if (!deps.present()) return "left";
		if (deps.alreadyConfirmed()) return "already";
		const owns = deps.owns();
		// The check yields: the player may have left or been confirmed by the join check meanwhile.
		if (!deps.present()) return "left";
		if (deps.alreadyConfirmed()) return "already";
		if (owns === true) {
			deps.grant();
			return "granted";
		}
	}
	return "unconfirmed";
}

/**
 * The waits (seconds) before each new try at a price read that failed. After the last one the
 * price is read again only when the shop is opened.
 */
export const PRICE_RETRY_WAITS: ReadonlyArray<number> = [2, 5, 15, 30, 60];

export interface PriceReadDeps {
	/** Reads the price (yields). undefined when the read failed. */
	readonly read: () => PriceInfo;
	/** Waits this many seconds (yields). */
	readonly wait: (seconds: number) => void;
	/** True once a price is known (another read got it), so this one stops. */
	readonly known: () => boolean;
}

/**
 * Reads a price, trying again after each wait while the read fails. Returns the first price read,
 * or undefined when every try failed or another read already got it (the caller then keeps
 * showing "..." rather than OFF SALE).
 */
export function readPriceWithRetry(deps: PriceReadDeps, waits: ReadonlyArray<number> = PRICE_RETRY_WAITS): PriceInfo {
	for (let attempt = 0; attempt <= waits.size(); attempt++) {
		if (attempt > 0) deps.wait(waits[attempt - 1]);
		if (deps.known()) return undefined;
		const price = deps.read();
		if (price !== undefined) return price;
	}
	return undefined;
}
