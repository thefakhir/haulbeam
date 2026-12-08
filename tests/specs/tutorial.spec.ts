// First-time guide steps: the state machine, loading old saves, and the prompt wording.
import {
	FIRST_STEP,
	LANDED_PROMPT,
	TUTORIAL_STEPS,
	TutorialEvent,
	TutorialStep,
	isGuiding,
	normalizeTutorialStep,
	stepTutorial,
	tutorialPrompt,
} from "shared/tutorial/steps";
import { newProfile } from "shared/profile/schema";
import { describe, expect } from "./harness";

function run(events: TutorialEvent[], from: TutorialStep = FIRST_STEP): TutorialStep {
	let step = from;
	for (const e of events) step = stepTutorial(step, e);
	return step;
}

describe("stepTutorial", (it) => {
	it("starts at grab and moves to bring on a lock", () => {
		expect(FIRST_STEP).toBe("grab");
		expect(run(["locked"])).toBe("bring");
	});
	it("goes back to grab when the wreck is dropped mid-tow", () => {
		expect(run(["locked", "dropped"])).toBe("grab");
	});
	it("ends at the first dock", () => {
		expect(run(["locked", "docked"])).toBe("done");
	});
	it("never comes back once done", () => {
		expect(run(["locked", "docked", "locked", "dropped"])).toBe("done");
	});
	it("a drop with nothing towed keeps grab", () => {
		expect(run(["dropped"])).toBe("grab");
	});
	it("lists the steps in order", () => {
		expect(TUTORIAL_STEPS.join(",")).toBe("grab,bring,done");
		expect(isGuiding("grab") && isGuiding("bring") && !isGuiding("done")).toBe(true);
	});
});

describe("normalizeTutorialStep", (it) => {
	it("a new profile starts the guide", () => {
		expect(newProfile().tutorialStep).toBe("grab");
		expect(normalizeTutorialStep(newProfile().tutorialStep, 0)).toBe("grab");
	});
	it("a returning player with bots skips the guide", () => {
		expect(normalizeTutorialStep("grab", 3)).toBe("done");
		expect(normalizeTutorialStep(undefined, 1)).toBe("done");
	});
	it("keeps a known step for a player with no bots yet", () => {
		expect(normalizeTutorialStep("bring", 0)).toBe("bring");
		expect(normalizeTutorialStep(undefined, 0)).toBe("grab");
	});
	it("treats a step from a later build as done", () => {
		expect(normalizeTutorialStep("some_later_step", 0)).toBe("done");
		expect(normalizeTutorialStep(7, 0)).toBe("done");
	});
});

describe("tutorialPrompt", (it) => {
	it("words the grab step for keyboard and mouse or touch", () => {
		expect(tutorialPrompt("grab", "keyboard")?.title).toBe("Press E or click to grab the nearest wreck");
		expect(tutorialPrompt("grab", "touch")?.title).toBe("Tap BEAM to grab the nearest wreck");
	});
	it("tells how to let go in the bring step", () => {
		expect(tutorialPrompt("bring", "keyboard")?.title).toBe("Bring it to your dock");
		expect((tutorialPrompt("bring", "keyboard")?.hint ?? "").find("again to let go")[0] !== undefined).toBe(true);
		expect((tutorialPrompt("bring", "touch")?.hint ?? "").find("Tap DROP")[0] !== undefined).toBe(true);
	});
	it("shows nothing once done, and the landed text says bots earn while away", () => {
		expect(tutorialPrompt("done", "keyboard")).toBe(undefined);
		expect(LANDED_PROMPT.title).toBe("Landed!");
		expect(LANDED_PROMPT.hint).toBe("Your bots earn Scrap while you play and while you're away.");
	});
});
