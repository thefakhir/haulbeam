// The guide's first-upgrade price: when the upgrade step starts, the first level of the guide's
// upgrade (Tow Speed) costs exactly the Scrap the player holds then, at least minCost and at
// most the content price. The server takes the snapshot, keeps it for the step and publishes it;
// the shop and the purchase both read it through upgradeCost, so the price on the button is the
// price burned. Pure.
import { UpgradeId } from "shared/content/generated";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { TutorialStep } from "./steps";

/** The guide's price for a first level that lists at `contentCost`, for a player holding `scrap`. */
export function tutorialPrice(scrap: number, contentCost: number): number {
	const held = scrap === scrap ? math.floor(math.max(0, scrap)) : 0;
	return math.clamp(held, math.min(ONBOARDING.firstUpgrade.minCost, contentCost), contentCost);
}

/**
 * What the next level of `id` costs: the guide's price when one is set and this is the first
 * level of the guide's upgrade, otherwise the content price.
 */
export function upgradeCost(id: UpgradeId, ownedLevel: number, contentCost: number, guidePrice: number | undefined): number {
	if (guidePrice === undefined || id !== ONBOARDING.firstUpgrade.upgrade || ownedLevel !== 0) return contentCost;
	return math.clamp(guidePrice, 1, contentCost);
}

/**
 * The guide price to keep for a player at `step`: the saved one while in the upgrade step (taken
 * from the Scrap held only when none is saved, so a rejoin after spending Scrap elsewhere cannot
 * lower it), and none in any other step.
 */
export function keptGuidePrice(step: TutorialStep, saved: number | undefined, scrap: number, contentCost: number): number | undefined {
	if (step !== "upgrade") return undefined;
	return saved ?? tutorialPrice(scrap, contentCost);
}
