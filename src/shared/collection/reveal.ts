// The reveal: what the server sends a player when their wreck reboots into a bot, and what the
// client's reveal card shows. The wire payload carries ids and numbers only; display strings and
// colours come from the shared content on the client, so the payload stays small and checkable.
// Pure: no Roblox services.
import type { ModelId, RarityLook, SizeId, VariantId } from "shared/content/generatedCollection";
import type { MutationId } from "shared/content/generatedWeather";
import { countedMutations, isMutationId, mutationOf } from "shared/weather/mutations";
import { familyOf, isModelId, isSizeId, isVariantId, modelOf, rarityOf, sizeOf, variantOf } from "./catalog";
import { BotRoll } from "./roll";

/** Name of the server-to-client RemoteEvent that carries a RevealPayload. */
export const REVEAL_REMOTE_NAME = "BotReveal";
export const REVEAL_PAYLOAD_VERSION = 1;
/** Longest wreck or bot id the payload accepts. */
const MAX_ID_LENGTH = 64;
/** Most mutations a payload may list (content caps a bot at fewer). */
const MAX_PAYLOAD_MUTATIONS = 5;
/** Largest rate the payload accepts: below 2^53. */
const MAX_RATE = 9007199254740991;
/** 10,000 bp = 1 Scrap per second. */
const BP = 10000;
/** The card's rate line for a bot that went to storage (it earns nothing until it gets a pad). */
export const STORED_TEXT = "Stored: no free pad";

export interface RevealPayload {
	readonly v: typeof REVEAL_PAYLOAD_VERSION;
	/** The wreck that rebooted (or the new bot's uid once slice 2 has one). */
	readonly id: string;
	readonly model: ModelId;
	readonly size: SizeId;
	readonly variant: VariantId;
	/** The bot's dock rate from the server's income formula, in bp of Scrap per second. */
	readonly rateBp: number;
	/** First time this player has this model (Registry, slice 7); false until then. */
	readonly firstOfModel: boolean;
	/** True when every pad was full and the bot went to storage, where it earns nothing. */
	readonly stored: boolean;
	/** Slice 6: the bot's mutations, in roll order. Absent or empty = none. */
	readonly muts?: ReadonlyArray<MutationId>;
}

export interface RevealInput {
	readonly id: string;
	readonly roll: BotRoll;
	readonly rateBp: number;
	readonly firstOfModel?: boolean;
	readonly stored?: boolean;
	/** The bot's mutations when they differ from the roll's (the Derelict Signal adds Echo). */
	readonly muts?: ReadonlyArray<MutationId>;
}

export function buildRevealPayload(input: RevealInput): RevealPayload {
	return {
		v: REVEAL_PAYLOAD_VERSION,
		id: input.id,
		model: input.roll.model,
		size: input.roll.size,
		variant: input.roll.variant,
		rateBp: input.rateBp,
		firstOfModel: input.firstOfModel ?? false,
		stored: input.stored ?? false,
		muts:
			input.muts !== undefined
				? input.muts.size() > 0
					? [...input.muts]
					: undefined
				: input.roll.muts !== undefined && input.roll.muts.size() > 0
					? [...input.roll.muts]
					: undefined,
	};
}

const PAYLOAD_KEYS = ["v", "id", "model", "size", "variant", "rateBp", "firstOfModel", "stored", "muts"];

/** The muts field: absent, or a short array of known, distinct mutation ids. Undefined if malformed. */
function parseMuts(value: unknown): { ok: boolean; muts?: Array<MutationId> } {
	if (value === undefined) return { ok: true };
	if (!typeIs(value, "table")) return { ok: false };
	const t = value as { [key: number]: unknown };
	const out = new Array<MutationId>();
	let n = 0;
	for (const [key] of pairs(t)) {
		n += 1;
		if (!typeIs(key, "number") || n > MAX_PAYLOAD_MUTATIONS) return { ok: false };
	}
	for (let i = 1; i <= n; i++) {
		const id = (value as unknown as Map<number, unknown>).get(i);
		if (!isMutationId(id) || out.includes(id)) return { ok: false };
		out.push(id);
	}
	return { ok: true, muts: out };
}

/** Client-side guard: the payload, or undefined if anything is missing, extra or out of range. */
export function parseRevealPayload(value: unknown): RevealPayload | undefined {
	if (!typeIs(value, "table")) return undefined;
	const t = value as { [key: string]: unknown };
	for (const [key] of pairs(t)) {
		if (!typeIs(key, "string") || !PAYLOAD_KEYS.includes(key)) return undefined;
	}
	const { v, id, model, size, variant, rateBp, firstOfModel, stored, muts } = t;
	if (v !== REVEAL_PAYLOAD_VERSION) return undefined;
	if (!typeIs(id, "string") || id.size() === 0 || id.size() > MAX_ID_LENGTH) return undefined;
	if (!isModelId(model) || !isSizeId(size) || !isVariantId(variant)) return undefined;
	if (!typeIs(rateBp, "number") || rateBp % 1 !== 0 || rateBp < 0 || rateBp > MAX_RATE) {
		return undefined;
	}
	if (!typeIs(firstOfModel, "boolean") || !typeIs(stored, "boolean")) return undefined;
	const parsedMuts = parseMuts(muts);
	if (!parsedMuts.ok) return undefined;
	return { v, id, model, size, variant, rateBp, firstOfModel, stored, muts: parsedMuts.muts };
}

/** One mutation chip on the reveal card: name, aura colour and a glyph (colour is never the only signal). */
export interface MutationChip {
	readonly id: MutationId;
	readonly name: string;
	readonly colorHex: string;
	readonly glyph: string;
}

/** Everything the reveal card draws, already resolved to strings and #RRGGBB colours. */
export interface RevealCardView {
	/** "Rust Scuttler" */
	readonly title: string;
	/** "Common · Small · Chrome" (Standard variant left out). */
	readonly subtitle: string;
	readonly familyName: string;
	readonly rarityName: string;
	readonly rarityLetter: string;
	readonly rarityColorHex: string;
	readonly look: RarityLook;
	readonly sizeName: string;
	readonly variantName: string;
	/** "+12 Scrap/s", "+0.6 Scrap/s", or "Stored: no free pad" for a bot sent to storage. */
	readonly rateText: string;
	readonly isNew: boolean;
	/** The bot's paint after the variant (bible 2.7), for a portrait or preview. */
	readonly primaryHex: string;
	readonly secondaryHex: string;
	/** Slice 6: the bot's mutations, in roll order (empty for none). */
	readonly mutations: ReadonlyArray<MutationChip>;
}

/** Resolves a paint slot value ("#RRGGBB", "model.primary" or "model.secondary") for a model. */
export function resolvePaint(slot: string, model: ModelId): string {
	const m = modelOf(model);
	if (slot === "model.primary") return m.primaryHex;
	if (slot === "model.secondary") return m.secondaryHex;
	return slot;
}

/** A rate in bp of Scrap per second as text: whole numbers plain, otherwise up to two decimals. */
export function formatRate(rateBp: number): string {
	const whole = math.floor(rateBp / BP);
	const rest = rateBp - whole * BP;
	if (rest === 0) return tostring(whole);
	// Two decimals, then drop trailing zeros ("0.60" -> "0.6").
	let text = string.format("%d.%02d", whole, math.floor(rest / 100));
	while (text.sub(-1) === "0") text = text.sub(1, -2);
	if (text.sub(-1) === ".") text = text.sub(1, -2);
	return text;
}

export function revealCardView(payload: RevealPayload): RevealCardView {
	const model = modelOf(payload.model);
	const rarity = rarityOf(model.rarity);
	const size = sizeOf(payload.size);
	const variant = variantOf(payload.variant);
	const parts = [rarity.displayName, size.displayName];
	if (variant.multiplierBp !== 10000) parts.push(variant.displayName);
	const mutations = countedMutations(payload.muts ?? []).map((m) => {
		const row = mutationOf(m);
		return { id: m, name: row.displayName, colorHex: row.auraHex, glyph: row.glyph };
	});
	// "Common · Small · Frosted!": each mutation joins the line.
	for (const m of mutations) parts.push(`${m.name}!`);
	return {
		title: model.displayName,
		subtitle: parts.join(" · "),
		familyName: familyOf(model.family).displayName,
		rarityName: rarity.displayName,
		rarityLetter: rarity.id,
		rarityColorHex: rarity.colorHex,
		look: rarity.look,
		sizeName: size.displayName,
		variantName: variant.displayName,
		rateText: payload.stored ? STORED_TEXT : `+${formatRate(payload.rateBp)} Scrap/s`,
		isNew: payload.firstOfModel,
		primaryHex: resolvePaint(variant.paint.primary, payload.model),
		secondaryHex: resolvePaint(variant.paint.secondary, payload.model),
		mutations,
	};
}
