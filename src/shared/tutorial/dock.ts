// What the first session does on every accepted dock, in order: funnel step 3 (first_dock), the
// tow counted (the airlockTows-th logs funnel step 9, daily_unsealed) and the scripted catch, if
// any, that the dock reboots into. Pure: the server's Dock service runs it through
// Tutorial.onDock with the real analytics logger, and the first-session spec with a recorder,
// so both see the same order. The reveal's steps 4 and 6 come after it (Fleet.onDocked).
import { unsealsNow } from "./airlock";
import { ScriptedCatch, scriptedCatchFor } from "./scripted";
import { TutorialStep } from "./steps";

/** The funnel steps a dock can log. */
export type DockFunnelStep = "first_dock" | "daily_unsealed";

export interface DockBeat {
	/** The scripted catch this dock reboots into, or undefined for the wreck's own roll. */
	readonly scripted: ScriptedCatch | undefined;
	/** Wrecks docked over the profile's life, this one included. */
	readonly towsDocked: number;
}

/**
 * One accepted dock at guide step `step` (before the step moves on). `isGuideRare` is true when
 * the wreck is the guide's held Rare; `towsBefore` is the profile's docked count before this one.
 */
export function dockBeat(
	step: TutorialStep,
	isGuideRare: boolean,
	towsBefore: number,
	log: (name: DockFunnelStep) => void,
): DockBeat {
	log("first_dock");
	const towsDocked = towsBefore + 1;
	if (unsealsNow(towsBefore, towsDocked)) log("daily_unsealed");
	return { scripted: scriptedCatchFor(step, isGuideRare), towsDocked };
}
