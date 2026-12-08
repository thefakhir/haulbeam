// The space suit: the saved setting (default on, older saves, /resetme), the SetSuit remote
// through RemoteGuard (one boolean only, rate limited, needs a loaded profile), the order in
// which the server puts the suit on and off a character, the Settings button, and the fitting
// maths that sizes each piece to a body part (R15, scaled R15 and R6).
// Run: scripts/test-file.sh tests/specs/suit.spec.ts
import { CountingIds } from "shared/ids";
import { RemoteGuardState } from "shared/net/guard";
import { CLIENT_REMOTES, SetSuit } from "shared/net/remotes";
import { ProfileV1, deepCopy, newProfile } from "shared/profile/schema";
import { SessionDeps, openProfile } from "shared/profile/session";
import { anchorPartName, anchorRegion, fitPiece, MIN_PIECE_SIZE } from "shared/suit/fit";
import { SUIT_PIECES, SUIT_RIG, Vec3 } from "shared/suit/rig";
import {
	SUIT_MAX_FAILURES,
	SUIT_REMOTE,
	SUIT_SAVE_TIMEOUT,
	SuitSync,
	SuitToggle,
	parseSuitArgs,
	suitOn,
} from "shared/suit/setting";
import { FakeClock } from "./fakes/fakeClock";
import { ProfileStoreFake } from "./fakes/profileStoreFake";
import { PROFILE_V1_FIXTURE } from "./fixtures/profileV1";
import { describe, expect } from "./harness";

const USER = 4242;

function close(a: number, b: number): boolean {
	return math.abs(a - b) < 1e-6;
}

function closeVec(a: Vec3, b: Vec3): boolean {
	return close(a[0], b[0]) && close(a[1], b[1]) && close(a[2], b[2]);
}

function deps(): SessionDeps {
	return { ids: new CountingIds("n"), nowUnix: () => 1_800_000_000, onViolation: () => {} };
}

describe("suit setting", (it) => {
	it("is on in a new profile", () => {
		expect(newProfile().settings.suit).toBe(true);
		expect(suitOn(newProfile().settings)).toBe(true);
	});
	it("reads a missing or broken value as on, and a saved false as off", () => {
		expect(suitOn(undefined)).toBe(true);
		expect(suitOn({})).toBe(true);
		expect(suitOn({ suit: false })).toBe(false);
		expect(suitOn({ suit: true })).toBe(true);
		expect(suitOn({ suit: "no" } as unknown as { suit?: boolean })).toBe(true);
	});
	it("fills the setting into an older save with Reconcile and keeps its other settings", () => {
		const s = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
		const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as { settings: { lite: string; suit?: boolean } };
		old.settings = { lite: "on" };
		s.seed("P_7", old);
		const p = s.StartSessionAsync("P_7")!;
		expect(openProfile(p, 7, deps()).ok).toBe(true);
		expect(p.Data.settings.suit).toBe(true);
		expect(p.Data.settings.lite).toBe("on");
	});
	it("keeps a saved off through Reconcile", () => {
		const s = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
		const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as { settings: { lite: string; suit?: boolean } };
		old.settings = { lite: "auto", suit: false };
		s.seed("P_8", old);
		const p = s.StartSessionAsync("P_8")!;
		expect(openProfile(p, 8, deps()).ok).toBe(true);
		expect(p.Data.settings.suit).toBe(false);
	});
	it("goes back to on with /resetme (a fresh profile)", () => {
		const s = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
		const p = s.StartSessionAsync("P_9")!;
		const opened = openProfile(p, 9, deps());
		expect(opened.ok).toBe(true);
		if (!opened.ok) return;
		opened.session.data().settings.suit = false;
		opened.session.replaceData(newProfile());
		expect(suitOn(opened.session.data().settings)).toBe(true);
	});
});

describe("SetSuit remote", (it) => {
	it("is a client remote named SetSuit that needs a loaded profile and moves no value", () => {
		expect(SetSuit.name).toBe(SUIT_REMOTE);
		expect(SetSuit.preconditions.includes("profileLoaded")).toBe(true);
		expect(SetSuit.economy === true).toBe(false);
		expect((CLIENT_REMOTES as ReadonlyArray<{ name: string }>).find((r) => r.name === SUIT_REMOTE) !== undefined).toBe(true);
	});
	it("accepts exactly one boolean", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		for (const on of [true, false]) {
			clock.advance(5);
			const r = guard.check(USER, SetSuit, [on]);
			expect(r.verdict).toBe("accept");
			expect(r.verdict === "accept" && r.args[0]).toBe(on);
		}
	});
	it("rejects anything else as a strike", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const bad: Array<Array<unknown>> = [[], ["true"], [1], [0], ["on"], [true, true], [false, "x"], [{ on: true }], [[true]]];
		for (const args of bad) {
			clock.advance(5);
			expect(guard.check(USER, SetSuit, args).verdict).toBe("reject");
		}
		expect(guard.strikeCount(USER)).toBe(bad.size());
		expect(parseSuitArgs([true])?.[0]).toBe(true);
		expect(parseSuitArgs(["false"])).toBe(undefined);
	});
	it("drops a flood silently, without strikes, and lets one through again after a pause", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let dropped = 0;
		for (let i = 0; i < 50; i++) {
			const v = guard.check(USER, SetSuit, [i % 2 === 0]).verdict;
			if (v === "accept") accepted += 1;
			else if (v === "drop") dropped += 1;
		}
		expect(accepted).toBe(SetSuit.burst);
		expect(dropped).toBe(50 - SetSuit.burst);
		expect(guard.strikeCount(USER)).toBe(0);
		clock.advance(1 / SetSuit.ratePerSecond);
		expect(guard.check(USER, SetSuit, [true]).verdict).toBe("accept");
	});
});

describe("suit order on a character", (it) => {
	it("does nothing until the setting is known", () => {
		const s = new SuitSync();
		expect(s.next()).toBe(undefined);
	});
	it("wears the suit when on, and nothing more once worn", () => {
		const s = new SuitSync();
		s.want(true);
		expect(s.next()).toBe("wear");
		s.begin("wear");
		expect(s.next()).toBe(undefined);
		s.finish(true);
		expect(s.isWorn()).toBe(true);
		expect(s.next()).toBe(undefined);
	});
	it("does nothing for a character that starts with the setting off", () => {
		const s = new SuitSync();
		s.want(false);
		expect(s.next()).toBe(undefined);
	});
	it("takes the suit off when the setting turns off, without a respawn", () => {
		const s = new SuitSync();
		s.want(true);
		s.begin(s.next()!);
		s.finish(true);
		s.want(false);
		expect(s.next()).toBe("remove");
		s.begin("remove");
		s.finish(true);
		expect(s.isWorn()).toBe(false);
	});
	it("keeps only the newest wish while an action runs", () => {
		const s = new SuitSync();
		s.want(true);
		s.begin(s.next()!);
		// off, on, off arrive while the wear runs
		s.want(false);
		s.want(true);
		s.want(false);
		expect(s.next()).toBe(undefined);
		s.finish(true);
		expect(s.next()).toBe("remove");
		s.begin("remove");
		s.want(true);
		s.finish(true);
		expect(s.next()).toBe("wear");
	});
	it("ends a toggle that settles back to the worn state with no extra action", () => {
		const s = new SuitSync();
		s.want(true);
		s.begin(s.next()!);
		s.finish(true);
		s.want(false);
		s.want(true);
		expect(s.next()).toBe(undefined);
	});
	it("counts a failed wear as not worn and gives up after a few failures until the setting changes", () => {
		const s = new SuitSync();
		s.want(true);
		for (let i = 0; i < SUIT_MAX_FAILURES; i++) {
			expect(s.next()).toBe("wear");
			s.begin("wear");
			s.finish(false);
			expect(s.isWorn()).toBe(false);
		}
		expect(s.next()).toBe(undefined);
		s.want(true);
		expect(s.next()).toBe(undefined);
		s.want(false);
		s.want(true);
		expect(s.next()).toBe("wear");
	});
	it("counts a failed removal as still worn, so it is tried again", () => {
		const s = new SuitSync();
		s.want(true);
		s.begin(s.next()!);
		s.finish(true);
		s.want(false);
		s.begin(s.next()!);
		s.finish(false);
		expect(s.isWorn()).toBe(true);
		expect(s.next()).toBe("remove");
	});
});

describe("suit Settings button", (it) => {
	it("sends the opposite of the saved value and shows saving until the server agrees", () => {
		const t = new SuitToggle();
		expect(t.label(true, 0)).toBe("on");
		expect(t.tap(true, 1)).toBe(false);
		expect(t.label(true, 1.1)).toBe("saving");
		expect(t.label(false, 1.2)).toBe("off");
	});
	it("shows the saved value again when the server never answers", () => {
		const t = new SuitToggle();
		t.tap(false, 10);
		expect(t.label(false, 10 + SUIT_SAVE_TIMEOUT - 0.1)).toBe("saving");
		expect(t.label(false, 10 + SUIT_SAVE_TIMEOUT + 0.1)).toBe("off");
	});
	it("a second tap while saving sends the first value back", () => {
		const t = new SuitToggle();
		expect(t.tap(true, 0)).toBe(false);
		expect(t.tap(true, 0.2)).toBe(true);
		expect(t.label(true, 0.3)).toBe("on");
	});
});

describe("suit fitting", (it) => {
	it("puts a piece back where it was modelled on a reference-sized R15 part", () => {
		for (const piece of SUIT_PIECES) {
			const ref = SUIT_RIG[piece.anchor];
			const centre: Vec3 = [ref.centre[0] + 0.3, ref.centre[1] - 0.2, ref.centre[2] + 0.1];
			const fit = fitPiece(ref, anchorRegion(piece.anchor, "R15", ref.size), centre, [0.5, 0.4, 0.3]);
			expect(closeVec(fit.offset, [0.3, -0.2, 0.1])).toBe(true);
			expect(closeVec(fit.size, [0.5, 0.4, 0.3])).toBe(true);
		}
	});
	it("scales offset and size with a bigger or smaller body part, per axis", () => {
		const ref = SUIT_RIG.torso;
		// The pack sits behind the torso: 0.8 studs back of its centre on the reference body.
		const pack: Vec3 = [0, 3.92, 0.8];
		const fit = fitPiece(ref, anchorRegion("torso", "R15", [3, 1.6, 2]), pack, [1.5, 1.36, 0.56]);
		expect(closeVec(fit.offset, [0, 0.02, 1.6])).toBe(true);
		expect(closeVec(fit.size, [2.25, 1.36, 1.12])).toBe(true);
	});
	it("keeps the helmet around the head for a scaled head", () => {
		const ref = SUIT_RIG.head;
		const helmetSize: Vec3 = [1.74, 1.68, 1.76];
		const head: Vec3 = [1.5, 1.4, 1.3];
		const fit = fitPiece(ref, anchorRegion("head", "R15", head), [0, 5.36, 0.02], helmetSize);
		for (const i of [0, 1, 2]) expect(fit.size[i] > head[i]).toBe(true);
	});
	it("uses regions of the bigger R6 parts", () => {
		expect(anchorPartName("torso", "R6")).toBe("Torso");
		expect(anchorPartName("waist", "R6")).toBe("Torso");
		expect(anchorPartName("rightForearm", "R6")).toBe("Right Arm");
		expect(anchorPartName("leftFoot", "R6")).toBe("Left Leg");
		expect(anchorPartName("torso", "R15")).toBe("UpperTorso");
		const torso = anchorRegion("torso", "R6", [2, 2, 1]);
		expect(closeVec(torso.centre, [0, 0.2, 0])).toBe(true);
		expect(closeVec(torso.size, [2, 1.6, 1])).toBe(true);
		const head = anchorRegion("head", "R6", [2, 1, 1]);
		expect(closeVec(head.size, [1.25, 1.25, 1.25])).toBe(true);
		// The boot on an R6 leg sits at the leg's foot end.
		const foot = anchorRegion("leftFoot", "R6", [1, 2, 1]);
		expect(close(foot.centre[1] - foot.size[1] / 2, -1)).toBe(true);
	});
	it("never gives a zero size for a broken body part", () => {
		const fit = fitPiece(SUIT_RIG.waist, { centre: [0, 0, 0], size: [0, 0, 0] }, [0, 2.9, 0], [0.01, 0.01, 0.01]);
		for (const i of [0, 1, 2]) expect(fit.size[i] >= MIN_PIECE_SIZE).toBe(true);
	});
	it("has one piece per mesh object and a body part for each, on both rigs", () => {
		const seen = new Set<string>();
		for (const piece of SUIT_PIECES) {
			expect(seen.has(piece.name)).toBe(false);
			seen.add(piece.name);
			expect(anchorPartName(piece.anchor, "R15").size() > 0).toBe(true);
			expect(anchorPartName(piece.anchor, "R6").size() > 0).toBe(true);
		}
		expect(seen.size()).toBe(13);
	});
});
