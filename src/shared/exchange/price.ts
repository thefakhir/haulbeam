// KZ-4's prices, in whole Scrap with basis-point multipliers, floored after each step in the same
// order as the 2^53 check in content/exchange.ts:
//   ref     = baseRef[rarity] x size x (1 + mutations) x variant
//   order   = ref x premium
//   salvage = ref x salvageBp
// Pure: no Roblox services.
import { BP_ONE, variantTermBp } from "shared/collection/income";
import { EXCHANGE, ExchangeConstants, ExchangeWant } from "shared/content/generatedExchange";
import { Bot } from "shared/profile/schema";

/** The mutation bonus cap: +300% (the term is at most 4.0x). */
export const MUTATION_CAP_BP = 30000;

/**
 * Mutation bonuses in bp by mutation id. Empty until the weather slice adds the mutation table;
 * then this reads it, and a bot's ref rises with its mutations like its income does.
 */
const MUTATION_BONUS_BP: ReadonlyMap<string, number> = new Map<string, number>();

/** The mutation term in bp: 1 + the sum of the bot's known mutation bonuses, capped at +300%. */
export function mutationTermBp(muts: ReadonlyArray<string>): number {
	let sum = 0;
	for (const id of muts) sum += MUTATION_BONUS_BP.get(id) ?? 0;
	return BP_ONE + math.min(sum, MUTATION_CAP_BP);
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
