// "Beat my time" share links (slice 16b): the launch data {d, t} round-trips and anything else is
// refused; a join for today shows the time, an older link lands without it, a future one is not
// a share join; a share join lands at the airlock, inside the door prompt's reach; the share
// buttons are hidden while the gate is false or pending; the server decides a finish's share
// offer (today's course only, no Practice Day, a time only for a counted run's saved best) and
// writes the launch data from that offer only; DailyShare takes one kind only, and a flood is
// dropped without strikes.
// Run: scripts/test-file.sh tests/specs/dailyShare.spec.ts
import { DAILY_SHARE_REMOTE } from "shared/daily/contract";
import {
	ARRIVAL_STUDS,
	MAX_SHARE_MS,
	airlockArrivalPose,
	challengeOf,
	challengeSign,
	encodeShareLaunch,
	launchFor,
	linkSeconds,
	parseShareLaunch,
	shareAllowed,
	shareArrival,
	shareButtons,
	ShareFinish,
	shareOffer,
	sharePreview,
	shareRefusalText,
} from "shared/daily/share";
import { RemoteGuardState } from "shared/net/guard";
import { CLIENT_REMOTES, DailyShare } from "shared/net/remotes";
import { AIRLOCK_FACING, AIRLOCK_POSITION, airlockSign } from "shared/tutorial/airlock";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const TODAY = "20261209";
const USER = 1616;

describe("share launch data", (it) => {
	it("encodes {d} and {d, t} as JSON text", () => {
		expect(encodeShareLaunch({ date: TODAY })).toBe(`{"d":"20261209"}`);
		expect(encodeShareLaunch({ date: TODAY, timeMs: 185000 })).toBe(`{"d":"20261209","t":185000}`);
	});
	it("refuses to encode a bad date or time", () => {
		expect(encodeShareLaunch({ date: "2026129" })).toBe(undefined);
		expect(encodeShareLaunch({ date: "20261340" })).toBe(undefined);
		expect(encodeShareLaunch({ date: TODAY, timeMs: 1.5 })).toBe(undefined);
		expect(encodeShareLaunch({ date: TODAY, timeMs: 0 })).toBe(undefined);
		expect(encodeShareLaunch({ date: TODAY, timeMs: MAX_SHARE_MS + 1 })).toBe(undefined);
	});
	it("parses what it encodes (decoded tables, as JSONDecode gives them)", () => {
		const a = parseShareLaunch({ d: TODAY, t: 185000 });
		expect(a?.date).toBe(TODAY);
		expect(a?.timeMs).toBe(185000);
		const b = parseShareLaunch({ d: TODAY });
		expect(b?.date).toBe(TODAY);
		expect(b?.timeMs).toBe(undefined);
		expect(parseShareLaunch({ d: 20261209 })?.date).toBe(TODAY);
	});
	it("anything else is not a share link", () => {
		const bad: Array<unknown> = [
			undefined,
			"20261209",
			5,
			{},
			{ photo: 1 },
			{ d: "2026-12-09" },
			{ d: "20260230" },
			{ d: 2026120.9 },
			{ d: TODAY, t: "185000" },
			{ d: TODAY, t: -5 },
			{ d: TODAY, t: 12.5 },
			{ d: TODAY, t: MAX_SHARE_MS * 2 },
			{ d: TODAY, t: 0 / 0 },
		];
		for (const v of bad) expect(parseShareLaunch(v)).toBe(undefined);
	});
});

describe("share join", (it) => {
	it("today's link with a time shows it; without, it is a plain today link", () => {
		const a = shareArrival({ date: TODAY, timeMs: 185000 }, TODAY)!;
		expect(a.source).toBe("time");
		expect(challengeOf(a)).toBe(185000);
		const b = shareArrival({ date: TODAY }, TODAY)!;
		expect(b.source).toBe("today");
		expect(challengeOf(b)).toBe(0);
	});
	it("a link from an earlier date lands without the time; a future link is refused", () => {
		const a = shareArrival({ date: "20261208", timeMs: 185000 }, TODAY)!;
		expect(a.source).toBe("stale");
		expect(a.timeMs).toBe(undefined);
		expect(challengeOf(a)).toBe(undefined);
		expect(shareArrival({ date: "20261210" }, TODAY)).toBe(undefined);
		expect(challengeOf(undefined)).toBe(undefined);
	});
	it("lands at the airlock: in front of its face, on the deck, facing the door, inside the prompt's reach", () => {
		const pose = airlockArrivalPose();
		const dx = pose.position.x - AIRLOCK_POSITION.x;
		const dz = pose.position.z - AIRLOCK_POSITION.z;
		const dist = math.sqrt(dx * dx + dz * dz);
		expect(dist).toBe(ARRIVAL_STUDS);
		// The door prompt's MaxActivationDistance is 12 studs.
		expect(dist < 12).toBe(true);
		// In front: on the side the airlock faces.
		expect(dx * AIRLOCK_FACING.x + dz * AIRLOCK_FACING.z > 0).toBe(true);
		// Facing the door.
		expect(pose.facing.x * AIRLOCK_FACING.x + pose.facing.z * AIRLOCK_FACING.z).toBe(-1);
		expect(pose.position.y).toBe(3);
	});
	it("the sign shows the friend's time only for a time, and keeps the seal rule", () => {
		const open = airlockSign("open", 5, 200000);
		expect(challengeSign(open, "open", 185000).line).toBe("A friend cleared today's hull in 3:05.0. Beat it.");
		expect(challengeSign(open, "open", 0).title).toBe("DAILY DERELICT");
		expect(challengeSign(open, "open", undefined)).toBe(open);
		expect(challengeSign(open, "open", "185000")).toBe(open);
		expect(challengeSign(open, "open", -1)).toBe(open);
		const sealed = airlockSign("sealed", 2);
		const s = challengeSign(sealed, "sealed", 185000);
		expect(s.title).toBe("AIRLOCK SEALED");
		expect(s.line).toBe(`${sealed.line}, then beat 3:05.0`);
		const teaser = airlockSign("teaser", 9);
		expect(challengeSign(teaser, "teaser", 185000)).toBe(teaser);
	});
});

describe("share buttons and the gate", (it) => {
	const offer = { date: TODAY, timeMs: 185000 };
	it("hidden while the gate is false, pending (unset) or anything but true", () => {
		for (const attr of [false, undefined, "true", 1]) expect(shareButtons(attr, offer).size()).toBe(0);
		expect(shareButtons(true, undefined).size()).toBe(0);
	});
	it("shown when allowed: today's Derelict and Beat my time, labelled with the offer's time", () => {
		const b = shareButtons(true, offer);
		expect(b.size()).toBe(2);
		expect(b[0].kind).toBe("today");
		expect(b[0].label).toBe("Share today's Derelict");
		expect(b[1].kind).toBe("time");
		expect(b[1].label).toBe("Beat my time 3:05.0");
	});
	it("no Beat my time when the offer has no time; nothing for a junk offer", () => {
		const b = shareButtons(true, { date: TODAY });
		expect(b.size()).toBe(1);
		expect(b[0].kind).toBe("today");
		expect(shareButtons(true, { date: "nope", timeMs: 185000 }).size()).toBe(0);
		expect(shareButtons(true, { date: TODAY, timeMs: 0 }).size()).toBe(0);
		expect(shareButtons(true, "offer").size()).toBe(0);
	});
	it("allowed needs both the gate and daily.enabled", () => {
		expect(shareAllowed(true, true)).toBe(true);
		expect(shareAllowed(false, true)).toBe(false);
		expect(shareAllowed(true, false)).toBe(false);
		expect(shareAllowed(false, false)).toBe(false);
	});
});

describe("the share offer at a finish", (it) => {
	const clean: ShareFinish = {
		date: TODAY,
		today: TODAY,
		practice: false,
		noProfile: false,
		frozen: false,
		speedFlagged: false,
		suspicious: false,
		savedBestMs: 185000,
	};
	it("a counted run on today's course offers today's date and the saved best", () => {
		const o = shareOffer(clean);
		expect(o !== undefined && o.date === TODAY && o.timeMs === 185000).toBe(true);
	});
	it("nothing for yesterday's course finished after the rollover, or a Practice Day", () => {
		expect(shareOffer({ ...clean, date: "20261208" })).toBe(undefined);
		expect(shareOffer({ ...clean, practice: true })).toBe(undefined);
	});
	it("no time when nothing was saved (busy, error, no profile) or the save is not a time", () => {
		for (const saved of [undefined, 0, "185000", 1.5]) {
			const o = shareOffer({ ...clean, savedBestMs: saved });
			expect(o !== undefined && o.date === TODAY && o.timeMs === undefined).toBe(true);
		}
	});
	it("no time for a run the board would not take: no profile, frozen, speed flagged, suspicious", () => {
		for (const f of [{ noProfile: true }, { frozen: true }, { speedFlagged: true }, { suspicious: true }]) {
			const o = shareOffer({ ...clean, ...f });
			expect(o !== undefined && o.timeMs === undefined).toBe(true);
		}
	});
});

describe("the server writes the launch data", (it) => {
	const offer = { date: TODAY, timeMs: 185000 };
	it("today: today's date only", () => {
		const r = launchFor("today", TODAY, offer);
		expect(r.ok && r.launch.date === TODAY && r.launch.timeMs === undefined).toBe(true);
	});
	it("time: today's date and the offer's time", () => {
		const r = launchFor("time", TODAY, offer);
		expect(r.ok && r.launch.timeMs === 185000).toBe(true);
	});
	it("time without a time in the offer is refused", () => {
		const r = launchFor("time", TODAY, { date: TODAY });
		expect(!r.ok && r.reason === "no_time").toBe(true);
		const bad = launchFor("today", "garbage", offer);
		expect(!bad.ok && bad.reason === "bad_date").toBe(true);
	});
	it("no offer, or an offer from before the rollover, is refused for both kinds", () => {
		for (const kind of ["today", "time"] as const) {
			const none = launchFor(kind, TODAY, undefined);
			expect(!none.ok && none.reason === "no_offer").toBe(true);
			const old = launchFor(kind, "20261210", offer);
			expect(!old.ok && old.reason === "stale").toBe(true);
		}
	});
	it("every refusal has a message for the pressed button", () => {
		for (const why of ["not_allowed", "busy", "no_offer", "stale", "no_time", "encode", undefined]) {
			expect(shareRefusalText(why).size() > 0).toBe(true);
		}
		expect(shareRefusalText("no_time")).toBe("No saved time to share");
	});
	it("links live to the rollover, at least an hour and at most a day", () => {
		const midnight = 20431 * 86400;
		expect(linkSeconds(midnight)).toBe(86400);
		expect(linkSeconds(midnight + 3600)).toBe(82800);
		expect(linkSeconds(midnight + 86400 - 60)).toBe(3600);
	});
	it("previews quote the time when there is one", () => {
		expect(sharePreview({ date: TODAY, timeMs: 185000 }).title).toBe("Beat my time: 3:05.0");
		expect(sharePreview({ date: TODAY }).title).toBe("Today's Daily Derelict");
	});
});

describe("DailyShare remote", (it) => {
	it("is declared, with ready and profileLoaded, and moves no value", () => {
		expect(DailyShare.name).toBe(DAILY_SHARE_REMOTE);
		expect(CLIENT_REMOTES.includes(DailyShare)).toBe(true);
		expect(DailyShare.preconditions.includes("ready")).toBe(true);
		expect(DailyShare.preconditions.includes("profileLoaded")).toBe(true);
		expect(DailyShare.economy === true).toBe(false);
	});
	it("takes exactly one kind; malformed payloads are rejected and counted", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const kind of ["today", "time"]) {
			clock.advance(10);
			const r = guard.check(USER, DailyShare, [kind]);
			expect(r.verdict).toBe("accept");
		}
		const bad: Array<Array<unknown>> = [[], ["TIME"], [185000], [{ d: TODAY, t: 1 }], ["time", 185000], [true], [string.rep("a", 40)]];
		// 5 s apart: one token each time (0.2/s), and every strike inside the 60 s window.
		for (const args of bad) {
			clock.advance(5);
			expect(guard.check(USER, DailyShare, args).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("a flood is dropped silently: no strikes, no kick", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		for (let i = 0; i < 200; i++) {
			const v = guard.check(USER, DailyShare, ["today"]).verdict;
			if (v === "accept") accepted += 1;
			else expect(v).toBe("drop");
			clock.advance(0.01);
		}
		expect(guard.strikeCount(USER)).toBe(0);
		// Two seconds of flood: the burst of 2 and no refill to speak of at 0.2/s.
		expect(accepted <= 3).toBe(true);
	});
});
