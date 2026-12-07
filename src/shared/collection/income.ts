// The collection's income terms: size and variant, as basis-point multipliers. The income formula
// itself (rarity base x size x variant, rounding order, 2^53 bound) is shared/economy/income.ts.
// Pure integer math.
import type { SizeId } from "shared/content/generatedCollection";
import { VARIANTS } from "shared/content/generatedCollection";
import { sizeOf } from "./catalog";

/** 10,000 bp = 1.0x. */
export const BP_ONE = 10000;

/** The size term in bp (6,000 for Tiny 0.6x ... 22,000 for Colossal 2.2x). */
export function sizeTermBp(size: SizeId): number {
	return sizeOf(size).multiplierBp;
}

/**
 * The variant term in bp (10,000 Standard, 11,000 Chrome, 12,000 Inverted, 20,000 Prototype).
 * Takes the stored string: a save from a later build may name a variant this build does not
 * know, and that bot earns as Standard rather than stopping the income tick.
 */
export function variantTermBp(variant: string): number {
	for (const v of VARIANTS) if (v.id === variant) return v.multiplierBp;
	return BP_ONE;
}

/** size x variant in bp, floored. Exact for the content's values (all are multiples of 100 bp). */
export function collectionTermsBp(roll: { readonly size: SizeId; readonly variant: string }): number {
	return math.floor((sizeTermBp(roll.size) * variantTermBp(roll.variant)) / BP_ONE);
}
