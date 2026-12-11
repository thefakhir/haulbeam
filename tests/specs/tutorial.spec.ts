// First-time guide steps: the state machine (with the skip-ahead paths), loading old saves, and
// the prompt wording.
import { ONBOARDING } from "shared/content/generatedOnboarding";
import {
	FIRST_STEP,
	LANDED_PROMPT,
	NO_CONTEXT,
	TUTORIAL_STEPS,
	TutorialContext,
	TutorialEvent,
	TutorialStep,
	firstCatchLine,
	isGuiding,
	normalizeTutorialStep,
	sessionTutorialStep,
	settleTutorialStep,
	stepTutorial,
	tutorialPrompt,
} from "shared/tutorial/steps";
import { newProfile } from "shared/profile/schema";
import { describe, expect } from "./harness";

function run(events: TutorialEvent[], from: TutorialStep = FIRST_STEP, ctx: TutorialContext = NO_CONTEXT): TutorialStep {
	let step = from;
	for (const e of events) step = stepTutorial(step, e, ctx);
	return step;
}

function ctx(over: Partial<TutorialContext>): TutorialContext {
	return { ...NO_CONTEXT, ...over };
}

const WALL = ONBOARDING.rare.minBeamPower;
const RARE = ctx({ rare: true, beamPower: 1, towsDocked: 1 });

function has(text: string | undefined, part: string): boolean {
	return (text ?? "").find(part, 1, true)[0] !== undefined;
}

describe("stepTutorial: first dock", (it) => {
	it("starts at grab and moves to bring on a lock", () => {
		expect(FIRST_STEP).toBe("grab");
		expect(run(["locked"])).toBe("bring");
	});
	it("goes back to grab when the wreck is dropped or overloads mid-tow", () => {
		expect(run(["locked", "dropped"])).toBe("grab");
		expect(run(["locked", "overloaded"])).toBe("grab");
	});
	it("shows the first catch at the first dock, then the Rare when the reveal ends", () => {
		expect(run(["locked", "docked"])).toBe("first_catch");
		expect(run(["locked", "docked", "revealed"])).toBe("rare");
	});
	it("a drop with nothing towed keeps grab", () => {
		expect(run(["dropped"])).toBe("grab");
	});
	it("nothing after the first dock sends the player back before it", () => {
		const events: TutorialEvent[] = ["locked", "dropped", "overloaded", "docked", "charged", "upgraded"];
		for (const from of ["first_catch", "rare", "capacitor", "rare_tow", "upgrade", "tows"] as TutorialStep[]) {
			for (const e of events) {
				const after = stepTutorial(from, e, RARE);
				expect(after !== "grab" && after !== "bring").toBe(true);
			}
		}
	});
	it("lists the steps in order", () => {
		expect(TUTORIAL_STEPS.join(",")).toBe("grab,bring,first_catch,rare,capacitor,rare_tow,upgrade,tows,done");
		expect(isGuiding("grab") && isGuiding("tows") && !isGuiding("done")).toBe(true);
	});
});

describe("stepTutorial: the Rare and the Capacitor", (it) => {
	it("an overload on the Rare below its wall points at the Capacitor", () => {
		expect(stepTutorial("rare", "overloaded", RARE)).toBe("capacitor");
	});
	it("an overload on some other wreck changes nothing", () => {
		expect(stepTutorial("rare", "overloaded", ctx({ beamPower: 1 }))).toBe("rare");
	});
	it("a charge that reaches the wall sends the player back to the Rare", () => {
		expect(stepTutorial("capacitor", "charged", ctx({ beamPower: WALL }))).toBe("rare_tow");
	});
	it("a charge below the wall keeps the Capacitor step", () => {
		expect(stepTutorial("capacitor", "charged", ctx({ beamPower: WALL - 1 }))).toBe("capacitor");
	});
	it("charging early (before any overload) skips the Capacitor step", () => {
		expect(stepTutorial("rare", "charged", ctx({ beamPower: WALL }))).toBe("rare_tow");
	});
	it("docking the Rare without an overload skips to the upgrade", () => {
		expect(stepTutorial("rare", "docked", RARE)).toBe("upgrade");
		expect(stepTutorial("capacitor", "docked", RARE)).toBe("upgrade");
		expect(stepTutorial("rare_tow", "docked", RARE)).toBe("upgrade");
	});
	it("docking some other wreck during the Rare steps changes nothing", () => {
		expect(stepTutorial("rare_tow", "docked", ctx({ beamPower: WALL, towsDocked: 2 }))).toBe("rare_tow");
	});
});

describe("stepTutorial: upgrade, tows and done", (it) => {
	it("the first upgrade leads to the tows step", () => {
		expect(stepTutorial("upgrade", "upgraded", ctx({ upgraded: true, towsDocked: 2 }))).toBe("tows");
	});
	it("a player who upgraded early skips the upgrade step", () => {
		expect(stepTutorial("rare_tow", "docked", { ...RARE, upgraded: true })).toBe("tows");
	});
	it("ends on the tow that unseals the airlock", () => {
		expect(stepTutorial("tows", "docked", ctx({ towsDocked: ONBOARDING.airlockTows - 1 }))).toBe("tows");
		expect(stepTutorial("tows", "docked", ctx({ towsDocked: ONBOARDING.airlockTows }))).toBe("done");
	});
	it("a player already past the airlock skips straight to done", () => {
		expect(stepTutorial("rare", "docked", { ...RARE, upgraded: true, towsDocked: 9 })).toBe("done");
		expect(settleTutorialStep("tows", ctx({ towsDocked: 9 }))).toBe("done");
	});
	it("never comes back once done", () => {
		for (const e of ["locked", "dropped", "overloaded", "docked", "revealed", "charged", "upgraded"] as TutorialEvent[]) {
			expect(stepTutorial("done", e, RARE)).toBe("done");
		}
	});
});

describe("normalizeTutorialStep", (it) => {
	it("a new profile starts the guide", () => {
		expect(newProfile().tutorialStep).toBe("grab");
		expect(normalizeTutorialStep(newProfile().tutorialStep, 0)).toBe("grab");
	});
	it("a returning player with bots and a pre-dock step skips the guide", () => {
		expect(normalizeTutorialStep("grab", 3)).toBe("done");
		expect(normalizeTutorialStep("bring", 1)).toBe("done");
		expect(normalizeTutorialStep(undefined, 1)).toBe("done");
	});
	it("keeps the later steps for a player with bots", () => {
		expect(normalizeTutorialStep("rare", 1)).toBe("rare");
		expect(normalizeTutorialStep("capacitor", 1)).toBe("capacitor");
		expect(normalizeTutorialStep("upgrade", 2)).toBe("upgrade");
		expect(normalizeTutorialStep("tows", 3)).toBe("tows");
	});
	it("a player who left during the reveal goes on to the Rare", () => {
		expect(normalizeTutorialStep("first_catch", 1)).toBe("rare");
	});
	it("keeps a known step for a player with no bots yet", () => {
		expect(normalizeTutorialStep("bring", 0)).toBe("bring");
		expect(normalizeTutorialStep(undefined, 0)).toBe("grab");
	});
	it("treats a step from a later build as done", () => {
		expect(normalizeTutorialStep("some_later_step", 0)).toBe("done");
		expect(normalizeTutorialStep(7, 0)).toBe("done");
	});
	it("in a session the reveal step stays as it is", () => {
		expect(sessionTutorialStep("first_catch", 1)).toBe("first_catch");
		expect(sessionTutorialStep("nonsense", 1)).toBe("done");
	});
});

describe("tutorialPrompt", (it) => {
	it("words the grab step for keyboard and mouse or touch", () => {
		expect(tutorialPrompt("grab", "keyboard")?.title).toBe("Press E or click to grab the nearest wreck");
		expect(tutorialPrompt("grab", "touch")?.title).toBe("Tap BEAM to grab the nearest wreck");
	});
	it("tells how to let go in the bring step", () => {
		expect(tutorialPrompt("bring", "keyboard")?.title).toBe("Bring it to your dock");
		expect(has(tutorialPrompt("bring", "keyboard")?.hint, "again to let go")).toBe(true);
		expect(has(tutorialPrompt("bring", "touch")?.hint, "Tap DROP")).toBe(true);
	});
	it("names the first catch as a Tutorial bonus", () => {
		expect(firstCatchLine()).toBe("Rust Scuttler · Common · Small · Frosted!");
		const p = tutorialPrompt("first_catch", "keyboard");
		expect(p?.title).toBe("Landed! Rust Scuttler · Common · Small · Frosted!");
		expect(has(p?.hint, "Tutorial bonus")).toBe(true);
		expect(has(p?.hint, "away")).toBe(true);
	});
	it("tells a towing player to walk slowly on the Rare", () => {
		expect(tutorialPrompt("rare", "keyboard", { towing: true, beamPower: 1, towsDocked: 1 })?.title).toBe("Heavy! Walk slowly");
		expect(has(tutorialPrompt("rare", "touch")?.hint, "Tap BEAM")).toBe(true);
	});
	it("points at the highlighted wreck, never at a colour the Rare's body does not have", () => {
		const idle = { towing: false, beamPower: WALL, towsDocked: 1 };
		for (const step of ["rare", "rare_tow"] as TutorialStep[]) {
			for (const input of ["keyboard", "touch"] as const) {
				const hint = tutorialPrompt(step, input, idle)?.hint;
				expect(has(hint, "near the glowing wreck")).toBe(true);
				expect(has(hint, "purple")).toBe(false);
				expect(has(hint, input === "touch" ? "Tap BEAM" : "Press E or click")).toBe(true);
			}
		}
	});
	it("shows the Beam Power toward the wall at the Capacitor", () => {
		const p = tutorialPrompt("capacitor", "keyboard", { towing: false, beamPower: 3, towsDocked: 1 });
		expect(has(p?.hint, `Beam Power 3/${WALL}`)).toBe(true);
		expect(has(p?.hint, "Hold F")).toBe(true);
		expect(has(tutorialPrompt("capacitor", "touch")?.hint, "Hold CHARGE")).toBe(true);
	});
	it("shows the guide's price in the upgrade step", () => {
		expect(has(tutorialPrompt("upgrade", "keyboard", { towing: false, beamPower: 6, towsDocked: 2, upgradeCost: 17 })?.hint, "17 Scrap")).toBe(true);
	});
	it("counts the tows left to the airlock", () => {
		expect(tutorialPrompt("tows", "keyboard", { towing: false, beamPower: 6, towsDocked: 2 })?.title).toBe(
			`Tow ${ONBOARDING.airlockTows - 2} more wrecks to unseal the airlock`,
		);
		expect(tutorialPrompt("tows", "keyboard", { towing: false, beamPower: 6, towsDocked: ONBOARDING.airlockTows - 1 })?.title).toBe(
			"Tow 1 more wreck to unseal the airlock",
		);
	});
	it("shows nothing once done, and the landed text says bots earn while away", () => {
		expect(tutorialPrompt("done", "keyboard")).toBe(undefined);
		expect(LANDED_PROMPT.title).toBe("Landed!");
		expect(LANDED_PROMPT.hint).toBe("Your bots earn Scrap while you play and while you're away.");
	});
});
