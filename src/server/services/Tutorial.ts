// The first-time guide's server side (shared/tutorial/steps): moves the saved step on the tow
// events the server already sees, and mirrors it to the TutorialStep player attribute, which
// the client's guide draws. Each step change logs a tutorial_step custom event (cheap funnel
// detail between the onboarding funnel's first_lock and first_dock).
import { botCount } from "shared/profile/schema";
import { TUTORIAL_ATTR, TutorialEvent, normalizeTutorialStep, stepTutorial } from "shared/tutorial/steps";
import { logTutorialStep } from "./Analytics";
import * as Profile from "./Profile";

/** Moves the player's guide on after a tow event. Does nothing without a profile or once done. */
export function advance(player: Player, event: TutorialEvent): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	const before = normalizeTutorialStep(data.tutorialStep, botCount(data));
	const after = stepTutorial(before, event);
	if (after === before && data.tutorialStep === before) return;
	data.tutorialStep = after;
	player.SetAttribute(TUTORIAL_ATTR, after);
	if (after !== before) logTutorialStep(player, after);
}
