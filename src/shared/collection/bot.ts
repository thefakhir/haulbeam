// Turns a spawn roll into the profile's Bot fields: model, rarity, size in bp, muts, variant.
// Pure. Fleet's reboot path uses this in place of the placeholder rolls.
import type { ModelId, RarityId, VariantId } from "shared/content/generatedCollection";
import { modelOf, sizeIdFromBp, sizeOf } from "./catalog";
import { BotRoll } from "./roll";

/** The roll-decided part of the profile's Bot. Mutations stay empty until slice 6. */
export interface BotRollFields {
	readonly model: ModelId;
	/** The model's tier, stored with the bot (the profile's Bot keeps it for income). */
	readonly rarity: RarityId;
	/** Size multiplier in bp, as the profile stores it. */
	readonly size: number;
	readonly muts: ReadonlyArray<string>;
	readonly variant: VariantId;
}

export function toBotFields(roll: BotRoll): BotRollFields {
	return { model: roll.model, rarity: roll.rarity, size: sizeOf(roll.size).multiplierBp, muts: [], variant: roll.variant };
}

/** Back from stored Bot fields to a roll (rarity from the model). Undefined if the size bp is unknown. */
export function fromBotFields(fields: { readonly model: ModelId; readonly size: number; readonly variant: VariantId }): BotRoll | undefined {
	const size = sizeIdFromBp(fields.size);
	if (size === undefined) return undefined;
	return { model: fields.model, rarity: modelOf(fields.model).rarity, size, variant: fields.variant };
}
