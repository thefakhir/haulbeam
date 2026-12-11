// What the shop screen shows (slice 11a), worked out from plain values so specs can check it:
// one row per pass with its buy button state, and one swatch per cosmetic with its wear button.
// Pure: no Roblox services. client/ui/ShopPanel lays it out.
import { GamePass, PASSES, PassKey, ShopCosmeticId } from "shared/content/generatedShop";
import { isPassLive, ownsPassCosmetics, shopCosmeticOf } from "./passes";

/**
 * The live price of a pass as the client read it: undefined until a read succeeds (the button
 * shows "..."; a failed read is tried again), "offsale" when Roblox reports the pass is not for
 * sale or its answer is malformed, else the price in Robux.
 */
export type PriceInfo = number | "offsale" | undefined;

export type BuyState = "unavailable" | "loading" | "offsale" | "buy" | "owned";

export interface SwatchView {
	readonly id: ShopCosmeticId;
	readonly name: string;
	readonly slot: "beam" | "dock";
	readonly mainHex: string;
	readonly glowHex: string;
	readonly owned: boolean;
	readonly worn: boolean;
	/** Text of the swatch's button; empty when the cosmetic is not owned (no button). */
	readonly actionText: string;
}

export interface PassRowView {
	readonly key: PassKey;
	readonly title: string;
	readonly description: string;
	readonly buy: BuyState;
	readonly buyText: string;
	/** True only when pressing the button should prompt a purchase. */
	readonly canPrompt: boolean;
	readonly swatches: ReadonlyArray<SwatchView>;
}

export interface WornLooks {
	/** The worn beam and dock cosmetic ids, or "". */
	readonly beam: string;
	readonly dock: string;
}

/** Shown under the passes. Private servers are rented from the experience page, not in game. */
export const PRIVATE_SERVER_TEXT = "Private servers: rent one from the Servers tab on the Haulbeam page.";

/** "R$ 99", with thousands separated: "R$ 1,250". */
export function robuxText(price: number): string {
	const whole = math.max(0, math.floor(price));
	let digits = tostring(whole);
	let out = "";
	while (digits.size() > 3) {
		out = `,${digits.sub(-3)}${out}`;
		digits = digits.sub(1, -4);
	}
	return `R$ ${digits}${out}`;
}

/**
 * The buy button for a pass. A pass whose id is 0 is never sold, whatever else is known.
 * `passes` defaults to the content list; specs pass their own list to test a real id.
 */
export function buyStateOf(
	key: PassKey,
	owned: ReadonlyArray<string>,
	price: PriceInfo,
	passes: ReadonlyArray<GamePass> = PASSES,
): BuyState {
	const pass = passes.find((p) => p.key === key);
	if (pass === undefined || !isPassLive(pass)) return "unavailable";
	if (ownsPassCosmetics(owned, key)) return "owned";
	if (price === undefined) return "loading";
	if (price === "offsale") return "offsale";
	return "buy";
}

function buyTextOf(state: BuyState, price: PriceInfo): string {
	if (state === "unavailable") return "COMING SOON";
	if (state === "owned") return "OWNED";
	if (state === "loading") return "...";
	if (state === "offsale") return "OFF SALE";
	return typeIs(price, "number") ? robuxText(price) : "BUY";
}

/** Every pass row, in content order. `passes` defaults to the content list (specs pass their own). */
export function shopRows(
	owned: ReadonlyArray<string>,
	worn: WornLooks,
	prices: ReadonlyMap<PassKey, PriceInfo>,
	passes: ReadonlyArray<GamePass> = PASSES,
): Array<PassRowView> {
	return passes.map((pass) => {
		const price = prices.get(pass.key);
		const buy = buyStateOf(pass.key, owned, price, passes);
		const swatches = pass.cosmetics.map((id): SwatchView => {
			const c = shopCosmeticOf(id);
			const has = owned.includes(id);
			const isWorn = has && (c.slot === "beam" ? worn.beam === id : worn.dock === id);
			return {
				id,
				name: c.displayName,
				slot: c.slot,
				mainHex: c.mainHex,
				glowHex: c.glowHex,
				owned: has,
				worn: isWorn,
				actionText: !has ? "" : isWorn ? "TAKE OFF" : "WEAR",
			};
		});
		return {
			key: pass.key,
			title: pass.displayName,
			description: pass.description,
			buy,
			buyText: buyTextOf(buy, price),
			canPrompt: buy === "buy",
			swatches,
		};
	});
}

/**
 * Reads the price from what MarketplaceService.GetProductInfoAsync returned for a game pass (a
 * plain table): the Robux price when the pass is for sale, else "offsale". Anything malformed
 * reads as "offsale", so the button never offers a purchase it cannot describe.
 */
export function priceFromInfo(info: unknown): PriceInfo {
	if (!typeIs(info, "table")) return "offsale";
	const t = info as { IsForSale?: unknown; PriceInRobux?: unknown };
	if (t.IsForSale !== true) return "offsale";
	const price = t.PriceInRobux;
	if (!typeIs(price, "number") || price !== price || price < 0 || price % 1 !== 0) return "offsale";
	return price;
}
