// The first-time guide: what to do and how, one step at a time. Pure: no Roblox APIs, so it
// runs in Lune specs.
//
//   grab  -> "Press E / click / tap BEAM to grab the nearest wreck" (the nearest wreck glows)
//   bring -> "Bring it to your dock" (a beacon marks the player's own dock bay), "press again
//            to let go"
//   done  -> after the first dock: "Landed! ..." shows once, then the guide is gone for good.
//
// The server owns the step: it moves it on the tow events it already sees (lock, drop, dock),
// saves it in the profile (tutorialStep) and mirrors it to the player attribute TutorialStep;
// the client only draws it. Dropping a wreck mid-tow goes back to grab. Later guide steps
// extend TutorialStep and TutorialEvent here.

/** Player attribute mirroring the saved step. */
export const TUTORIAL_ATTR = "TutorialStep";

export type TutorialStep = "grab" | "bring" | "done";

/** Steps in order. */
export const TUTORIAL_STEPS: ReadonlyArray<TutorialStep> = ["grab", "bring", "done"];

/** What the server saw: a lock, a drop (any drop that is not a dock) or a dock. */
export type TutorialEvent = "locked" | "dropped" | "docked";

/** A new profile starts here. */
export const FIRST_STEP: TutorialStep = "grab";

export function isTutorialStep(value: unknown): value is TutorialStep {
	return value === "grab" || value === "bring" || value === "done";
}

/** The step after `event`. Once done, the guide never comes back (until a profile reset). */
export function stepTutorial(step: TutorialStep, event: TutorialEvent): TutorialStep {
	if (step === "done") return step;
	switch (event) {
		case "locked":
			return "bring";
		case "dropped":
			return "grab";
		case "docked":
			return "done";
	}
}

/**
 * The step to use for a loaded save. Saves from before the guide get the template's default
 * from Reconcile, or hold an unknown value: those and any player who already has bots are
 * returning players, who skip the guide. A save from a later build with a step this build does
 * not know also counts as done.
 */
export function normalizeTutorialStep(value: unknown, botCount: number): TutorialStep {
	if (botCount > 0) return "done";
	return isTutorialStep(value) ? value : value === undefined ? FIRST_STEP : "done";
}

/** True while the guide shows a prompt (grab or bring). */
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

/** The text after the first dock. */
export const LANDED_PROMPT: TutorialPrompt = {
	title: "Landed!",
	hint: "Your bots earn Scrap while you play and while you're away.",
};

/** The prompt for a step, worded for the input kind; undefined when done. */
export function tutorialPrompt(step: TutorialStep, input: InputKind): TutorialPrompt | undefined {
	switch (step) {
		case "grab":
			return {
				title:
					input === "touch"
						? "Tap BEAM to grab the nearest wreck"
						: "Press E or click to grab the nearest wreck",
				hint: "The glowing wreck is the one you will grab.",
			};
		case "bring":
			return {
				title: "Bring it to your dock",
				hint: input === "touch" ? "Follow the beacon. Tap DROP to let go." : "Follow the beacon. Press E or click again to let go.",
			};
		case "done":
			return undefined;
	}
}
