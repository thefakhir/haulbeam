// Lookups over the generated collection tables (shared/content/generatedCollection).
// Pure: no Roblox services. Specs load it in Lune.
import {
	BOT_MODELS,
	BotModel,
	FAMILIES,
	Family,
	FamilyId,
	ModelId,
	RARITIES,
	Rarity,
	RarityId,
	SIZES,
	Size,
	SizeId,
	VARIANTS,
	Variant,
	VariantId,
} from "shared/content/generatedCollection";

function indexById<K extends string, T extends { readonly id: K }>(rows: ReadonlyArray<T>): ReadonlyMap<K, T> {
	const out = new Map<K, T>();
	for (const row of rows) out.set(row.id, row);
	return out;
}

function positionById<K extends string>(rows: ReadonlyArray<{ readonly id: K }>): ReadonlyMap<K, number> {
	const out = new Map<K, number>();
	rows.forEach((row, i) => out.set(row.id, i));
	return out;
}

const rarityById = indexById<RarityId, Rarity>(RARITIES);
const sizeById = indexById<SizeId, Size>(SIZES);
const variantById = indexById<VariantId, Variant>(VARIANTS);
const familyById = indexById<FamilyId, Family>(FAMILIES);
const modelById = indexById<ModelId, BotModel>(BOT_MODELS);
const rarityPosition = positionById<RarityId>(RARITIES);
const sizePosition = positionById<SizeId>(SIZES);
const variantPosition = positionById<VariantId>(VARIANTS);

function must<T>(value: T | undefined, what: string): T {
	if (value === undefined) error(`collection: unknown ${what}`, 3);
	return value;
}

export function rarityOf(id: RarityId): Rarity {
	return must(rarityById.get(id), `rarity ${id}`);
}
export function sizeOf(id: SizeId): Size {
	return must(sizeById.get(id), `size ${id}`);
}
export function variantOf(id: VariantId): Variant {
	return must(variantById.get(id), `variant ${id}`);
}
export function familyOf(id: FamilyId): Family {
	return must(familyById.get(id), `family ${id}`);
}
export function modelOf(id: ModelId): BotModel {
	return must(modelById.get(id), `model ${id}`);
}

/** 0 for the first tier (Common), rising with rarity. */
export function rarityRank(id: RarityId): number {
	return must(rarityPosition.get(id), `rarity ${id}`);
}
/** The size's bit in a Registry sizes bitmask (bit i = the i-th size in content). */
export function sizeBit(id: SizeId): number {
	return must(sizePosition.get(id), `size ${id}`);
}
/** The variant's bit in a Registry variants bitmask. */
export function variantBit(id: VariantId): number {
	return must(variantPosition.get(id), `variant ${id}`);
}

/** The size whose multiplier is `bp`, as stored in a profile's Bot.size; undefined if none. */
export function sizeIdFromBp(bp: number): SizeId | undefined {
	for (const s of SIZES) if (s.multiplierBp === bp) return s.id;
	return undefined;
}

export function isRarityId(value: unknown): value is RarityId {
	return typeIs(value, "string") && rarityById.has(value as RarityId);
}
export function isSizeId(value: unknown): value is SizeId {
	return typeIs(value, "string") && sizeById.has(value as SizeId);
}
export function isVariantId(value: unknown): value is VariantId {
	return typeIs(value, "string") && variantById.has(value as VariantId);
}
export function isModelId(value: unknown): value is ModelId {
	return typeIs(value, "string") && modelById.has(value as ModelId);
}
