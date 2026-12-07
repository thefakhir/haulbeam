// The guide's scripted catches: the first catch (whatever wreck the player docks first) and the
// glowing Rare. Each is rolled from roll tables whose every entry carries all 10,000 basis
// points, so the ordinary roller gives exactly the scripted bot, and the odds viewer can show
// those same tables under a "Tutorial bonus" label: the displayed odds stay truthful. Pure.
import { modelOf, rarityOf, sizeOf } from "shared/collection/catalog";
import { OddsRow, OddsSection, OddsViewerData, PARTS_TOTAL, formatPercent } from "shared/collection/odds";
import { BotRoll, rollBot } from "shared/collection/roll";
import { RollTables } from "shared/collection/tables";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import type { ModelId, SizeId, VariantId } from "shared/content/generatedCollection";
import type { SpawnMutationId } from "shared/content/generatedWeather";
import { isMutationId, mutationOf } from "shared/weather/mutations";
import { TutorialStep, isBeforeFirstDock, wantsRare } from "./steps";

export type ScriptedCatch = "first" | "rare";

/** The label over scripted odds in the odds viewer and on the guide. */
export const TUTORIAL_BONUS = "Tutorial bonus";

const ALL_BP = 10000;

/** Roll tables that can give only this model, size and variant: every entry is 10,000 bp. */
export function fixedTables(model: ModelId, size: SizeId, variant: VariantId): RollTables {
	const rarity = modelOf(model).rarity;
	return {
		rarity: [{ id: rarity, weight: ALL_BP }],
		models: { [rarity]: [{ id: model, weight: ALL_BP }] },
		sizes: [{ id: size, weight: ALL_BP }],
		variants: [{ id: variant, weight: ALL_BP }],
		label: TUTORIAL_BONUS,
	};
}

/** The tables of a scripted catch. */
export function scriptedTables(kind: ScriptedCatch): RollTables {
	const def = kind === "first" ? ONBOARDING.firstCatch : ONBOARDING.rare;
	return fixedTables(def.model, def.size, def.variant);
}

/** A mutation id that a spawn roll can give (content validation checks the scripted ones exist). */
function isSpawnMutation(id: string): id is SpawnMutationId {
	return isMutationId(id) && mutationOf(id).spawnable;
}

/** The scripted mutations of a catch (only the first catch carries any). */
export function scriptedMutations(kind: ScriptedCatch): ReadonlyArray<SpawnMutationId> {
	if (kind !== "first") return [];
	const out = new Array<SpawnMutationId>();
	for (const m of ONBOARDING.firstCatch.mutations) if (isSpawnMutation(m.id)) out.push(m.id);
	return out;
}

/** The roll of a scripted catch, made by the ordinary roller from its fixed tables (any seed). */
export function scriptedRoll(kind: ScriptedCatch, seed: number): BotRoll {
	const roll = rollBot(seed, scriptedTables(kind));
	const muts = scriptedMutations(kind);
	return muts.size() > 0 ? { ...roll, muts } : roll;
}

/**
 * Which scripted catch a dock gets: the first catch for any dock before the guide's first dock;
 * the Rare only for the guide's own Rare wreck; otherwise none (the wreck's spawn roll stands).
 */
export function scriptedCatchFor(step: TutorialStep, isRareWreck: boolean): ScriptedCatch | undefined {
	if (isBeforeFirstDock(step)) return "first";
	if (isRareWreck && wantsRare(step)) return "rare";
	return undefined;
}

/** "Rust Scuttler · Small · Frosted" for an odds row. */
function catchLabel(kind: ScriptedCatch): string {
	const def = kind === "first" ? ONBOARDING.firstCatch : ONBOARDING.rare;
	const parts = [modelOf(def.model).displayName, sizeOf(def.size).displayName];
	if (kind === "first") for (const m of ONBOARDING.firstCatch.mutations) parts.push(m.displayName);
	return parts.join(" · ");
}

/**
 * The odds viewer for a player in the guide: while a scripted catch is still ahead, a "Tutorial
 * bonus" label and a section with that catch at 100% go above the zone's own tables, which every
 * other wreck still rolls from. Otherwise the base data unchanged.
 */
export function tutorialOdds(step: TutorialStep, base: OddsViewerData): OddsViewerData {
	let kind: ScriptedCatch | undefined;
	let note: string;
	if (isBeforeFirstDock(step)) {
		kind = "first";
		note = `${TUTORIAL_BONUS}: your first catch is set by the guide, not rolled.`;
	} else if (wantsRare(step)) {
		kind = "rare";
		note = `${TUTORIAL_BONUS}: the guide's glowing Rare is set, not rolled.`;
	} else {
		return base;
	}
	const def = kind === "first" ? ONBOARDING.firstCatch : ONBOARDING.rare;
	const rarity = rarityOf(modelOf(def.model).rarity);
	const row: OddsRow = {
		id: `tutorial_${kind}`,
		label: catchLabel(kind),
		parts: PARTS_TOTAL,
		percentText: formatPercent(PARTS_TOTAL),
		detail: rarity.displayName,
		colorHex: rarity.colorHex,
	};
	const section: OddsSection = { title: TUTORIAL_BONUS, rows: [row] };
	return { label: note, sections: [section, ...base.sections] };
}
