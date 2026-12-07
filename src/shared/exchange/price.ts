// KZ-4's prices, in whole Scrap with basis-point multipliers, floored after each step in the same
// order as the 2^53 check in content/exchange.ts:
//   ref     = baseRef[rarity] x size x (1 + mutations) x variant
//   order   = ref x premium
//   salvage = ref x salvageBp
// Pure: no Roblox services.
import { BP_ONE, variantTermBp } from "shared/collection/income";
import { EXCHANGE, ExchangeConstants, ExchangeWant } from "shared/content/generatedExchange";
import { Bot } from "shared/profile/schema";

/**
 * The mutation term in bp (1 + the sum of the bot's mutation bonuses). Mutations arrive with the
 * weather slice; until then no bot carries a known mutation and the term is 1.0x.
 */
export function mutationTermBp(_muts: ReadonlyArray<string>): number {
	return BP_ONE;
}

/** The bot's reference price. 0 for a rarity this build does not know. */
export function refScrap(bot: Bot, ex: ExchangeConstants = EXCHANGE): number {
	const base = (ex.baseRef as { readonly [rarity: string]: number | undefined })[bot.rarity];
	if (base === undefined) return 0;
	let ref = math.floor((base * bot.size) / BP_ONE);
	ref = math.floor((ref * mutationTermBp(bot.muts)) / BP_ONE);
	return math.floor((ref * variantTermBp(bot.variant)) / BP_ONE);
}

/** What a buy order pays for the bot. */
export function orderPayout(bot: Bot, want: ExchangeWant, ex: ExchangeConstants = EXCHANGE): number {
	return math.floor((refScrap(bot, ex) * want.premiumBp) / BP_ONE);
}

/** What Salvage pays for the bot before the daily cap. */
export function salvageValue(bot: Bot, ex: ExchangeConstants = EXCHANGE): number {
	return math.floor((refScrap(bot, ex) * ex.salvageBp) / BP_ONE);
}

/** What Salvage pays given what was already paid today: the value, cut to what the cap leaves. */
export function salvagePayout(bot: Bot, paidToday: number, ex: ExchangeConstants = EXCHANGE): number {
	const left = math.max(0, ex.salvageDailyScrapCap - paidToday);
	return math.min(salvageValue(bot, ex), left);
}
