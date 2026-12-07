// The collection's income terms: size and variant, as basis-point multipliers, for slice 2's
// formula (PLAN 1.3): rate = baseByRarity x size x (1 + mutations) x variantMult x (1 + 0.15 x shards).
// Pure integer math. Slice 2 owns the formula's rounding order and the 2^53 economy sim; these
// helpers floor once, at the end, and refuse any product a double cannot hold exactly.
import type { RarityId, SizeId, VariantId } from "shared/content/generatedCollection";
import { sizeOf, variantOf } from "./catalog";

/** 10,000 bp = 1.0x. */
export const BP_ONE = 10000;
/** 2^53: the largest integer a double holds exactly. */
export const MAX_EXACT = 9007199254740992;

function assertInteger(n: number, what: string): void {
	if (n !== n || n % 1 !== 0 || n < 0) error(`collection: ${what} must be a non-negative integer, got ${tostring(n)}`, 3);
}

/** The size term in bp (6,000 for Tiny 0.6x ... 22,000 for Colossal 2.2x). */
export function sizeTermBp(size: SizeId): number {
	return sizeOf(size).multiplierBp;
}

/** The variant term in bp (10,000 Standard, 11,000 Chrome, 12,000 Inverted, 20,000 Prototype). */
export function variantTermBp(variant: VariantId): number {
	return variantOf(variant).multiplierBp;
}

/** size x variant in bp, floored. Exact for the content's values (all are multiples of 100 bp). */
export function collectionTermsBp(roll: { readonly size: SizeId; readonly variant: VariantId }): number {
	return math.floor((sizeTermBp(roll.size) * variantTermBp(roll.variant)) / BP_ONE);
}

/** floor(amount x bp / 10,000). Errors if amount x bp could not be held exactly in a double. */
export function applyBp(amount: number, bp: number): number {
	assertInteger(amount, "amount");
	assertInteger(bp, "bp");
	if (amount * bp >= MAX_EXACT) error(`collection: ${amount} x ${bp} bp exceeds 2^53`, 2);
	return math.floor((amount * bp) / BP_ONE);
}

/**
 * SEAM: base Scrap per second by rarity. Slice 2 owns baseByRarity (content/economy.json5) and
 * supplies the real source; the placeholder exists so reveal previews work before then.
 */
export interface BaseRateSource {
	baseRateFor(rarity: RarityId): number;
}

/** PLACEHOLDER base rates (ASSUMED, not tuned): replaced by slice 2's economy content. */
export const PLACEHOLDER_BASE_RATES: BaseRateSource = {
	baseRateFor(rarity) {
		switch (rarity) {
			case "common":
				return 10;
			case "uncommon":
				return 25;
			case "rare":
				return 60;
			case "epic":
				return 150;
			case "legendary":
				return 400;
		}
	},
};

/** Scrap per second from base, size and variant only (no mutations, no Core Shards yet). */
export function collectionRate(
	roll: { readonly rarity: RarityId; readonly size: SizeId; readonly variant: VariantId },
	base: BaseRateSource,
): number {
	return applyBp(base.baseRateFor(roll.rarity), collectionTermsBp(roll));
}
