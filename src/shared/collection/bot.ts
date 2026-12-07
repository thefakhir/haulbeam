// Turns a spawn roll into the profile's Bot fields: model, size in bp, muts, variant.
// Pure. Slice 2's reboot path uses this in place of its fixed placeholder rolls.
import type { ModelId, VariantId } from "shared/content/generatedCollection";
import { modelOf, sizeIdFromBp, sizeOf } from "./catalog";
import { BotRoll } from "./roll";

/** The roll-decided part of the profile's Bot. Mutations stay empty until slice 6. */
export interface BotRollFields {
	readonly model: ModelId;
	/** Size multiplier in bp, as the profile stores it. */
	readonly size: number;
	readonly muts: ReadonlyArray<string>;
	readonly variant: VariantId;
}

export function toBotFields(roll: BotRoll): BotRollFields {
	return { model: roll.model, size: sizeOf(roll.size).multiplierBp, muts: [], variant: roll.variant };
}

/** Back from stored Bot fields to a roll (rarity from the model). Undefined if the size bp is unknown. */
export function fromBotFields(fields: { readonly model: ModelId; readonly size: number; readonly variant: VariantId }): BotRoll | undefined {
	const size = sizeIdFromBp(fields.size);
	if (size === undefined) return undefined;
	return { model: fields.model, rarity: modelOf(fields.model).rarity, size, variant: fields.variant };
}
