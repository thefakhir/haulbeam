// The first-time guide: what to do and how, one step at a time. Pure: no Roblox APIs, so it
// runs in Lune specs.
//
//   grab        -> "Press E / click / tap BEAM to grab the nearest wreck" (a light wreck hovers
//                  in front of the spawn point and glows)
//   bring       -> "Bring it to your dock" (a beacon marks the player's own dock bay), "press
//                  again to let go"
//   first_catch -> after the first dock: the scripted first catch ("Rust Scuttler · Common ·
//                  Small · Frosted!", a Tutorial bonus) shows for a few seconds
//   rare        -> a Rare drifts in and glows: "A Rare! Grab it". It needs more Beam Power than
//                  the player has, so the beam overloads...
//   capacitor   -> ...and an arrow points at the Capacitor: one good charge clears the wall
//   rare_tow    -> "Now bring the Rare home"
//   upgrade     -> "Buy your first upgrade": the first Tow Speed level costs the Scrap you hold
//   tows        -> "Tow N more wrecks to unseal the airlock"
//   done        -> the guide is gone for good (until a profile reset)
//
// The server owns the step: it moves it on events it already sees (lock, drop, overload, dock,
// a Capacitor gain, an upgrade bought, the reveal timer), saves it in the profile (tutorialStep)
// and mirrors it to the player attribute TutorialStep; the client only draws it. A player who
// gets ahead of the guide (docks the Rare without an overload, trained or upgraded early, towed
// many wrecks) skips the steps already done; nothing ever sends a player back past the first
// dock. The airlock is not a guide step: it unseals on the 5th tow for every player
// (shared/tutorial/airlock).

import { rarityOf, sizeOf, modelOf } from "shared/collection/catalog";
import { ONBOARDING } from "shared/content/generatedOnboarding";

/** Player attribute mirroring the saved step. */
export const TUTORIAL_ATTR = "TutorialStep";

export type TutorialStep =
	| "grab"
	| "bring"
	| "first_catch"
	| "rare"
	| "capacitor"
	| "rare_tow"
	| "upgrade"
	| "tows"
	| "done";

/** Steps in order. */
export const TUTORIAL_STEPS: ReadonlyArray<TutorialStep> = [
	"grab",
	"bring",
	"first_catch",
	"rare",
	"capacitor",
	"rare_tow",
	"upgrade",
	"tows",
	"done",
];

/**
 * What the server saw: a lock, a drop (any drop that is not a dock or an overload), an overload,
 * a dock, the first catch's reveal time running out, a Capacitor gain, or an upgrade bought.
 */
export type TutorialEvent = "locked" | "dropped" | "overloaded" | "docked" | "revealed" | "charged" | "upgraded";

/** What the step machine needs to know about the player besides the event. */
export interface TutorialContext {
	/** The event concerns the guide's scripted Rare (its lock, drop, overload or dock). */
	readonly rare: boolean;
	/** Beam Power after the event. */
	readonly beamPower: number;
	/** True when the player already owns a level of the guide's first upgrade. */
	readonly upgraded: boolean;
	/** Wrecks docked over the profile's life, after the event. */
	readonly towsDocked: number;
}

/** A context for events that need none (a fresh player). */
export const NO_CONTEXT: TutorialContext = { rare: false, beamPower: 0, upgraded: false, towsDocked: 0 };

/** A new profile starts here. */
export const FIRST_STEP: TutorialStep = "grab";

export function isTutorialStep(value: unknown): value is TutorialStep {
	return typeIs(value, "string") && TUTORIAL_STEPS.includes(value as TutorialStep);
}

/** The steps before the first dock. */
export function isBeforeFirstDock(step: TutorialStep): boolean {
	return step === "grab" || step === "bring";
}

/** The steps that keep the scripted Rare in the world for the player. */
export function wantsRare(step: TutorialStep): boolean {
	return step === "rare" || step === "capacitor" || step === "rare_tow";
}

/** What the guide's upkeep does with one of its held wrecks (the first wreck or the Rare). */
export type HeldWreckAction = "spawn" | "keep" | "clear";

/**
 * spawn: the step wants the wreck, so a missing one is spawned in front of the character.
 * keep: the step wants it but the player is in a Daily Derelict run (a share-link joiner goes
 * there before the guide's first step): the character stands on the course, far from the dock,
 * so nothing new spawns and the held wreck stays where it is; the guide resumes, with its step
 * unchanged, once the player is back at the dock.
 * clear: the step no longer wants it.
 */
export function heldWreckAction(wanted: boolean, inDailyRun: boolean): HeldWreckAction {
	if (!wanted) return "clear";
	return inDailyRun ? "keep" : "spawn";
}

/**
 * Skips steps the player has already done: the upgrade step once they own the upgrade, the tows
 * step once they have towed enough to unseal the airlock.
 */
export function settleTutorialStep(step: TutorialStep, ctx: TutorialContext): TutorialStep {
	if (step === "upgrade" && ctx.upgraded) step = "tows";
	if (step === "tows" && ctx.towsDocked >= ONBOARDING.airlockTows) step = "done";
	return step;
}

/**
 * True while a dock claim on the guide's Rare must wait: it is towed below its Beam Power wall,
 * so the tow has to overload first (the guide's Capacitor beat), wherever the wreck is.
 */
export function wallHoldsClaim(isGuideRare: boolean, beamPower: number): boolean {
	return isGuideRare && !(beamPower >= ONBOARDING.rare.minBeamPower);
}

/** The step the Rare's wall leads to: the Capacitor while below it, the tow once past it. */
function rareWall(ctx: TutorialContext): TutorialStep {
	return ctx.beamPower >= ONBOARDING.rare.minBeamPower ? "rare_tow" : "capacitor";
}

/** The step after `event`. Once done, the guide never comes back (until a profile reset). */
export function stepTutorial(step: TutorialStep, event: TutorialEvent, ctx: TutorialContext = NO_CONTEXT): TutorialStep {
	switch (step) {
		case "done":
			return step;
		case "grab":
		case "bring":
			if (event === "locked") return "bring";
			if (event === "dropped" || event === "overloaded") return "grab";
			if (event === "docked") return "first_catch";
			return step;
		case "first_catch":
			return event === "revealed" ? "rare" : step;
		case "rare":
		case "capacitor":
		case "rare_tow":
			if (event === "docked" && ctx.rare) return settleTutorialStep("upgrade", ctx);
			if (event === "overloaded" && ctx.rare) return rareWall(ctx);
			if (event === "charged" && step !== "rare_tow" && ctx.beamPower >= ONBOARDING.rare.minBeamPower) {
				return "rare_tow";
			}
			return step;
		case "upgrade":
			return event === "upgraded" ? settleTutorialStep("tows", ctx) : settleTutorialStep(step, ctx);
		case "tows":
			return settleTutorialStep(step, ctx);
	}
}

/**
 * The step to use for a loaded save. Saves from before the guide get the template's default from
 * Reconcile, or hold an unknown value: those and any player who already has bots while the save
 * says the guide has not reached the first dock are returning players, who skip the guide. A
 * save from a later build with a step this build does not know also counts as done. A save in
 * first_catch (the player left during the reveal) goes on to the Rare.
 */
export function normalizeTutorialStep(value: unknown, botCount: number): TutorialStep {
	if (value === undefined) return botCount > 0 ? "done" : FIRST_STEP;
	if (!isTutorialStep(value)) return "done";
	if (isBeforeFirstDock(value) && botCount > 0) return "done";
	if (value === "first_catch") return "rare";
	return value;
}

/**
 * The step during a session. The load already normalized the save (normalizeTutorialStep), so a
 * known step is used as it is (first_catch included); anything else is normalized again.
 */
export function sessionTutorialStep(value: unknown, botCount: number): TutorialStep {
	return isTutorialStep(value) ? value : normalizeTutorialStep(value, botCount);
}

/** True while the guide shows a prompt (every step but done). */
export function isGuiding(step: TutorialStep): boolean {
	return step !== "done";
}

/** How the player plays, for the prompt wording. */
export type InputKind = "keyboard" | "touch";

export interface TutorialPrompt {
	/** The main line. */
	readonly title: string;
	/** The smaller second line, or "" for none. */
	readonly hint: string;
}

/** What the client knows besides the step, for the wording. */
export interface TutorialView {
	/** The player is towing a wreck now. */
	readonly towing: boolean;
	readonly beamPower: number;
	readonly towsDocked: number;
	/** The guide's price for the first upgrade, when the server has set one. */
	readonly upgradeCost?: number;
}

const NO_VIEW: TutorialView = { towing: false, beamPower: 0, towsDocked: 0 };

/** The old text after the first dock (kept for the reveal step's second line). */
export const LANDED_PROMPT: TutorialPrompt = {
	title: "Landed!",
	hint: "Your bots earn Scrap while you play and while you're away.",
};

/** "Rust Scuttler · Common · Small · Frosted!": the scripted first catch, in the reveal card's form. */
export function firstCatchLine(): string {
	const c = ONBOARDING.firstCatch;
	const model = modelOf(c.model);
	const parts = [model.displayName, rarityOf(model.rarity).displayName, sizeOf(c.size).displayName];
	for (const m of c.mutations) parts.push(m.displayName);
	return `${parts.join(" · ")}!`;
}

/** The prompt for a step, worded for the input kind; undefined when done. */
export function tutorialPrompt(step: TutorialStep, input: InputKind, view: TutorialView = NO_VIEW): TutorialPrompt | undefined {
	const press = input === "touch" ? "Tap BEAM" : "Press E or click";
	switch (step) {
		case "grab":
			return {
				title: input === "touch" ? "Tap BEAM to grab the nearest wreck" : "Press E or click to grab the nearest wreck",
				hint: "The glowing wreck is the one you will grab.",
			};
		case "bring":
			return {
				title: "Bring it to your dock",
				hint: input === "touch" ? "Follow the beacon. Tap DROP to let go." : "Follow the beacon. Press E or click again to let go.",
			};
		case "first_catch": {
			const mutation = ONBOARDING.firstCatch.mutations[0];
			return {
				title: `Landed! ${firstCatchLine()}`,
				hint:
					mutation !== undefined
						? `Tutorial bonus: your first catch is ${mutation.displayName}, a mutation that earns more. Bots earn Scrap even while you're away.`
						: LANDED_PROMPT.hint,
			};
		}
		case "rare":
			return view.towing
				? { title: "Heavy! Walk slowly", hint: "Watch the beam: amber means it strains, red means it will drop." }
				: { title: "A Rare drifts in! Grab it", hint: `${press} near the glowing wreck. Rare bots earn more.` };
		case "capacitor":
			return {
				title: "Too heavy: charge your beam at the Capacitor",
				hint: `Follow the arrow. ${input === "touch" ? "Hold CHARGE" : "Hold F"} and let go in the zone. Beam Power ${view.beamPower}/${ONBOARDING.rare.minBeamPower}`,
			};
		case "rare_tow":
			return view.towing
				? { title: "Bring the Rare to your dock", hint: "Follow the beacon. Stop if the beam turns red." }
				: { title: `Beam Power ${view.beamPower}! Grab the Rare again`, hint: `${press} near the glowing wreck.` };
		case "upgrade":
			return {
				title: "Buy your first upgrade",
				hint:
					view.upgradeCost !== undefined
						? `Open UPGRADES: your first Tow Speed costs ${view.upgradeCost} Scrap.`
						: "Open UPGRADES and buy Tow Speed.",
			};
		case "tows": {
			const left = math.max(0, ONBOARDING.airlockTows - view.towsDocked);
			return {
				title: `Tow ${left} more ${left === 1 ? "wreck" : "wrecks"} to unseal the airlock`,
				hint: "The airlock is at the far end of the deck, past the central dock.",
			};
		}
		case "done":
			return undefined;
	}
}
