// A "Beat my time" link takes its joiner straight into today's run: only a link for today, read
// on the server's today, with daily.enabled on and contentSharing allowed; anything else stays
// in the normal flow with a short toast. The guide waits at the dock during the run (nothing
// spawns on the course, nothing is cleared) and its step is the same afterwards: a run grants
// no tutorial progress, and its daily reward is paid once, as for any runner.
// Run: scripts/test-file.sh tests/specs/shareJoin.spec.ts
import { dateKeyOfDay, dayOfDateKey } from "shared/daily/date";
import { settleFinish } from "shared/daily/rewards";
import { PolicyAnswer, ShareArrival, ShareEntryFacts, shareArrival, shareEntry, shareEntryWaits, shareJoinText, parseShareLaunch } from "shared/daily/share";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { botCount, newProfile } from "shared/profile/schema";
import { levelOf } from "shared/training/upgrades";
import { TUTORIAL_STEPS, heldWreckAction, isBeforeFirstDock, sessionTutorialStep, settleTutorialStep, wantsRare } from "shared/tutorial/steps";
import { describe, expect } from "./harness";

const TODAY = "20261209";
const DAY = dayOfDateKey(TODAY)!;
const YESTERDAY = dateKeyOfDay(DAY - 1);
const TOMORROW = dateKeyOfDay(DAY + 1);

/** The join a link makes on the server's `joinedOn` (as Share.readJoin reads it). */
function joinOf(data: unknown, joinedOn = TODAY): ShareArrival | undefined | "none" {
	const launch = parseShareLaunch(data);
	if (launch === undefined) return "none";
	return shareArrival(launch, joinedOn);
}

function facts(arrival: ShareArrival | undefined, over: Partial<{ joinedOn: string; today: string; dailyEnabled: boolean; policy: PolicyAnswer }> = {}): ShareEntryFacts {
	return {
		arrival,
		joinedOn: over.joinedOn ?? TODAY,
		today: over.today ?? TODAY,
		dailyEnabled: over.dailyEnabled ?? true,
		policy: over.policy ?? "allowed",
	};
}

describe("share-link entry", (it) => {
	it("today's link goes straight into the run, with a time or without", () => {
		const timed = joinOf({ d: TODAY, t: 185000 });
		const plain = joinOf({ d: TODAY });
		expect(timed !== "none" && timed !== undefined && shareEntry(facts(timed)) === "enter").toBe(true);
		expect(plain !== "none" && plain !== undefined && shareEntry(facts(plain)) === "enter").toBe(true);
	});
	it("an earlier day's link stays in the normal flow (stale)", () => {
		const a = joinOf({ d: YESTERDAY, t: 185000 });
		expect(a !== "none" && a !== undefined && a.source === "stale").toBe(true);
		expect(shareEntry(facts(a as ShareArrival))).toBe("stale");
	});
	it("a link dated after today is a wrong date, never an entry", () => {
		const a = joinOf({ d: TOMORROW });
		expect(a).toBe(undefined);
		expect(shareEntry(facts(undefined))).toBe("wrong_date");
	});
	it("the date is the server's: a rollover between the join and the try makes it stale", () => {
		const a = joinOf({ d: TODAY }) as ShareArrival;
		expect(shareEntry(facts(a, { today: TOMORROW }))).toBe("stale");
		expect(shareEntry(facts(a, { today: "junk" }))).toBe("stale");
	});
	it("daily.enabled off keeps the normal flow", () => {
		const a = joinOf({ d: TODAY }) as ShareArrival;
		expect(shareEntry(facts(a, { dailyEnabled: false }))).toBe("daily_off");
	});
	it("the policy gate must allow contentSharing; denied or still pending is refused", () => {
		const a = joinOf({ d: TODAY }) as ShareArrival;
		expect(shareEntry(facts(a, { policy: "denied" }))).toBe("policy");
		expect(shareEntry(facts(a, { policy: "pending" }))).toBe("policy");
	});
	it("an old date is told before the flag or the policy (the link itself is the problem)", () => {
		const stale = joinOf({ d: YESTERDAY }) as ShareArrival;
		expect(shareEntry(facts(stale, { dailyEnabled: false, policy: "denied" }))).toBe("stale");
		expect(shareEntry(facts(undefined, { dailyEnabled: false, policy: "denied" }))).toBe("wrong_date");
	});
	it("waits for the first live config read before it tells daily_off (the flag's default is off)", () => {
		expect(shareEntryWaits("daily_off", "pending", false)).toBe(true);
		expect(shareEntryWaits("daily_off", "allowed", false)).toBe(true);
		expect(shareEntryWaits("daily_off", "pending", true)).toBe(false);
	});
	it("waits for a pending policy answer, and for nothing else", () => {
		expect(shareEntryWaits("policy", "pending", true)).toBe(true);
		expect(shareEntryWaits("policy", "denied", true)).toBe(false);
		expect(shareEntryWaits("policy", "denied", false)).toBe(false);
		expect(shareEntryWaits("stale", "pending", false)).toBe(false);
		expect(shareEntryWaits("wrong_date", "pending", false)).toBe(false);
		expect(shareEntryWaits("enter", "allowed", false)).toBe(false);
	});
	it("junk and the photo stage's launch data are not share joins at all", () => {
		expect(joinOf({ photo: 1 })).toBe("none");
		expect(joinOf(undefined)).toBe("none");
		expect(joinOf({ d: TODAY, t: "fast" })).toBe("none");
	});
});

describe("share-link join toast", (it) => {
	it("every refusal has a short line; an entry Daily refuses has a generic one", () => {
		for (const reason of ["wrong_date", "stale", "daily_off", "policy", "not_ready", "dead", "no_course", "error", "no_character", "no_entry"]) {
			const text = shareJoinText(reason);
			expect(text !== undefined && text.size() > 0 && text.size() <= 48).toBe(true);
		}
		expect(shareJoinText("stale")).toBe("That Derelict link was for an earlier day");
		expect(shareJoinText("daily_off")).toBe("The Daily Derelict is closed right now");
	});
	it("no toast for a player already in a run, or for an unset attribute", () => {
		expect(shareJoinText("already_running")).toBe(undefined);
		expect(shareJoinText(undefined)).toBe(undefined);
		expect(shareJoinText(5)).toBe(undefined);
	});
});

describe("the guide during a run", (it) => {
	it("a wanted held wreck is kept (not spawned on the course) during a run, and spawned at home", () => {
		expect(heldWreckAction(true, true)).toBe("keep");
		expect(heldWreckAction(true, false)).toBe("spawn");
		expect(heldWreckAction(false, true)).toBe("clear");
		expect(heldWreckAction(false, false)).toBe("clear");
	});
	it("no step spawns a held wreck while the player is in a run", () => {
		for (const step of TUTORIAL_STEPS) {
			expect(heldWreckAction(isBeforeFirstDock(step), true) !== "spawn").toBe(true);
			expect(heldWreckAction(wantsRare(step), true) !== "spawn").toBe(true);
		}
	});
	it("a brand-new player's run leaves the guide at its first step, and pays the daily reward once", () => {
		const data = newProfile();
		const before = sessionTutorialStep(data.tutorialStep, botCount(data));
		expect(before).toBe("grab");
		const first = settleFinish(data, false, TODAY, DAY, 200000);
		expect(first.reward !== undefined).toBe(true);
		const scrap = data.scrap;
		// The guide's upkeep after the run: nothing it reads was moved by the run.
		const ctx = {
			rare: false,
			beamPower: data.beamPower,
			upgraded: levelOf(data, ONBOARDING.firstUpgrade.upgrade) > 0,
			towsDocked: data.towsDocked ?? 0,
		};
		expect(ctx.towsDocked).toBe(0);
		expect(ctx.upgraded).toBe(false);
		expect(settleTutorialStep(sessionTutorialStep(data.tutorialStep, botCount(data)), ctx)).toBe("grab");
		expect(heldWreckAction(isBeforeFirstDock("grab"), false)).toBe("spawn");
		// A second run the same day (a second link, or the airlock later) pays nothing more.
		const again = settleFinish(data, false, TODAY, DAY, 150000);
		expect(again.reward === undefined && again.unpaid === "rewarded").toBe(true);
		expect(data.scrap).toBe(scrap);
	});
});
