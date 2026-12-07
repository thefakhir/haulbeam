// Collection analytics: funnel step 4 (reveal_seen) and step 6 (rare_docked).
// Pure: Fleet.onDocked passes a CollectionAnalytics that logs through the Analytics service.
import type { RarityId } from "shared/content/generatedCollection";
import { rarityRank } from "./catalog";
import { BotRoll } from "./roll";

/** SEAM: where collection events go. The default drops them. */
export interface CollectionAnalytics {
	revealSeen(roll: BotRoll): void;
	rareDocked(roll: BotRoll): void;
}

export const NO_COLLECTION_ANALYTICS: CollectionAnalytics = {
	revealSeen() {},
	rareDocked() {},
};

/** "Rare docked" means Rare or better (ASSUMED reading of funnel step 6). */
export function isRareOrBetter(rarity: RarityId): boolean {
	return rarityRank(rarity) >= rarityRank("R");
}

/** Reports one reveal: always reveal_seen, plus rare_docked for Rare and better. */
export function reportReveal(analytics: CollectionAnalytics, roll: BotRoll): void {
	analytics.revealSeen(roll);
	if (isRareOrBetter(roll.rarity)) analytics.rareDocked(roll);
}
