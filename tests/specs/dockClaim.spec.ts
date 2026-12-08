// Dock claim and tow lock validation: accept and reject cases.
import { BayVolume, SERVER_TOW_RULES, dockBay } from "shared/towserver/rules";
import {
	OVERSPEED_GRACE_SECONDS,
	OverspeedMonitor,
	TowTrack,
	dropPosition,
	effectiveTowSpeed,
	isSoftReject,
	maxLockDistance,
	validateDockClaim,
	validateTowLock,
} from "shared/towserver/validation";
import { TOW, TRAINING, TowConstants, UPGRADES, WRECK_TYPES } from "shared/content/generated";
import { newProfile } from "shared/profile/schema";
import { towParamsFor, towRulesFor } from "shared/training/upgrades";
import { Vec3, vec } from "shared/tow/vec";
import { describe, expect } from "./harness";

// Fixed numbers, so the spec does not move when content is tuned. The real content values
// are checked once at the end.
const RULES: TowConstants = {
	...TOW,
	beamLengthStuds: 25,
	lockSlackStuds: 4,
	lockDriftToleranceStuds: 3,
	towSpeedStudsPerSecond: 20,
	dockMaxCharacterDistanceStuds: 20,
	minElapsedTimeFactor: 0.9,
	maxPathStepFactor: 1.5,
};
const BAY: BayVolume = { centre: vec(0, 6, -60), halfSize: vec(10, 6, 10) };
const SPEED = RULES.towSpeedStudsPerSecond;

/** A straight tow from `from` to `to` at `speed`, sampled at 10 Hz, starting at time 0. */
function straightTow(from: Vec3, to: Vec3, speed: number): [TowTrack, number] {
	const track = new TowTrack(0, from, RULES, SERVER_TOW_RULES);
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const dz = to.z - from.z;
	const dist = math.sqrt(dx * dx + dy * dy + dz * dz);
	const duration = dist / speed;
	const steps = math.max(1, math.ceil(duration * 10));
	for (let i = 1; i <= steps; i++) {
		const k = i / steps;
		track.add(vec(from.x + dx * k, from.y + dy * k, from.z + dz * k), duration * k);
	}
	return [track, duration];
}

function reasonOf(v: { ok: true } | { ok: false; reason: string }): string {
	return v.ok ? "ok" : v.reason;
}

const START = vec(0, 6, 40);
const IN_BAY = vec(0, 6, -60);
const NEAR_BAY = vec(0, 3, -48);

describe("dock claim accepts", (it) => {
	it("a smooth tow at top speed into the bay with the character close", () => {
		const [track, t] = straightTow(START, IN_BAY, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("a slow tow", () => {
		const [track, t] = straightTow(START, IN_BAY, SPEED / 4);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: t + 5 },
			RULES,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("a wreck at the edge of the bay", () => {
		const edge = vec(10, 0, -50);
		const [track, t] = straightTow(START, edge, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: edge, characterPosition: NEAR_BAY, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("ok");
	});
});

describe("dock claim rejects", (it) => {
	it("when the player is not towing", () => {
		const v = validateDockClaim(
			{ track: undefined, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: 10 },
			RULES,
		);
		expect(reasonOf(v)).toBe("not_towing");
	});
	it("a wreck outside the bay", () => {
		const outside = vec(0, 6, -35);
		const [track, t] = straightTow(START, outside, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: outside, characterPosition: NEAR_BAY, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("not_in_bay");
	});
	it("a wreck at a NaN position (counts as a jump, so the wreck resets)", () => {
		const [track, t] = straightTow(START, IN_BAY, SPEED);
		const nan = 0 / 0;
		const v = validateDockClaim(
			{ track, wreckPosition: vec(nan, nan, nan), characterPosition: NEAR_BAY, bay: BAY, now: t + 1 },
			RULES,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("a character more than 20 studs from the bay", () => {
		const [track, t] = straightTow(START, IN_BAY, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: vec(0, 3, -39), bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("too_far_from_bay");
	});
	it("a dead or missing character", () => {
		const [track, t] = straightTow(START, IN_BAY, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: undefined, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("no_character");
	});
	it("a tow that arrived too soon for its path", () => {
		// 100 studs at the effective speed (tow + walk, 36) takes 2.8 s; the minimum is 2.5 s.
		// Covered in 2 s (inside the path window's allowance), claimed at 2 s.
		expect(effectiveTowSpeed(RULES)).toBe(RULES.towSpeedStudsPerSecond + SERVER_TOW_RULES.characterSpeed);
		const track = new TowTrack(0, START, RULES, SERVER_TOW_RULES);
		for (let i = 1; i <= 20; i++) {
			track.add(vec(0, 6, 40 - 5 * i), i / 10);
		}
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: 2 },
			RULES,
		);
		expect(reasonOf(v)).toBe("too_fast");
	});
	it("a path with a teleport in the middle", () => {
		const track = new TowTrack(0, START, RULES, SERVER_TOW_RULES);
		track.add(vec(0, 6, 38), 0.1);
		track.add(vec(0, 6, -55), 0.2); // 93 studs in 0.1 s
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: 60 },
			RULES,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("a last-moment teleport into the bay at claim time", () => {
		const outside = vec(0, 6, 20);
		const [track, t] = straightTow(START, outside, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: t + 0.1 },
			RULES,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
});

describe("tow lock", (it) => {
	const wreck = vec(0, 8, 0);
	it("accepts a wreck within beam length + 4 + drift tolerance", () => {
		const reach = maxLockDistance(RULES);
		const v = validateTowLock(
			{ wreckPosition: wreck, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: vec(0, 8, reach) },
			RULES,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("rejects a wreck just out of reach", () => {
		const reach = maxLockDistance(RULES);
		const v = validateTowLock(
			{
				wreckPosition: wreck,
				wreckClaimed: false,
				playerAlreadyTowing: false,
				characterPosition: vec(0, 8, reach + 0.01),
			},
			RULES,
		);
		expect(reasonOf(v)).toBe("out_of_range");
	});
	it("rejects an unknown wreck, a claimed wreck and a second tow", () => {
		const near = vec(0, 8, 5);
		expect(
			reasonOf(
				validateTowLock(
					{ wreckPosition: undefined, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: near },
					RULES,
				),
			),
		).toBe("no_wreck");
		expect(
			reasonOf(
				validateTowLock(
					{ wreckPosition: wreck, wreckClaimed: true, playerAlreadyTowing: false, characterPosition: near },
					RULES,
				),
			),
		).toBe("claimed");
		expect(
			reasonOf(
				validateTowLock(
					{ wreckPosition: wreck, wreckClaimed: false, playerAlreadyTowing: true, characterPosition: near },
					RULES,
				),
			),
		).toBe("already_towing");
	});
});

describe("soft and hard rejects", (it) => {
	it("keeps the tow for lag- and timing-shaped refusals only", () => {
		expect(isSoftReject("not_in_bay")).toBe(true);
		expect(isSoftReject("too_far_from_bay")).toBe(true);
		expect(isSoftReject("path_jump")).toBe(false);
		expect(isSoftReject("too_fast")).toBe(true);
		expect(isSoftReject("no_character")).toBe(false);
	});
});

describe("content tow constants", (it) => {
	it("give a lock reach of beam length + 4 + drift tolerance", () => {
		expect(maxLockDistance(TOW)).toBe(TOW.beamLengthStuds + 4 + TOW.lockDriftToleranceStuds);
	});
	it("accept a smooth tow at the content tow speed", () => {
		const track = new TowTrack(0, START, TOW, SERVER_TOW_RULES);
		const speed = TOW.towSpeedStudsPerSecond;
		const t = 100 / speed;
		for (let i = 1; i <= 100; i++) track.add(vec(0, 6, 40 - i), i / speed);
		const v = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: NEAR_BAY, bay: BAY, now: t },
			TOW,
		);
		expect(reasonOf(v)).toBe("ok");
	});
});

describe("sliding speed window (content tow constants)", (it) => {
	// The real bay and real constants, so these cases follow content tuning.
	const realBay = dockBay(TOW.dockBayRadiusStuds);
	const bayCentre = realBay.centre;
	const from = vec(bayCentre.x, bayCentre.y, bayCentre.z + 80);
	const nearBay = vec(bayCentre.x, bayCentre.y - 3, bayCentre.z + 10);

	/** Holds still for `idleSeconds`, then moves 80 studs towards the bay at `speed`. */
	function idleThenTow(speed: number, idleSeconds: number): [TowTrack, number] {
		const track = new TowTrack(0, from, TOW, SERVER_TOW_RULES);
		let t = 0;
		for (let i = 0; i < idleSeconds * 10; i++) {
			t += 0.1;
			track.add(from, t);
		}
		let z = from.z;
		while (z > bayCentre.z) {
			t += 0.1;
			z = math.max(bayCentre.z, z - speed * 0.1);
			track.add(vec(from.x, from.y, z), t);
		}
		return [track, t];
	}

	it("rejects idle time spent on a sprint (3 s still, then about 2x the effective speed)", () => {
		const [track, t] = idleThenTow(effectiveTowSpeed(TOW) * 2.1, 3);
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 },
			TOW,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("still rejects the sprint after waiting in the bay for more than a window", () => {
		const [track, t] = idleThenTow(effectiveTowSpeed(TOW) * 2.1, 3);
		for (let i = 1; i <= 20; i++) track.add(bayCentre, t + i * 0.1);
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 2.05 },
			TOW,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("accepts an honest tow at tow speed after idling", () => {
		const [track, t] = idleThenTow(TOW.towSpeedStudsPerSecond, 3);
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 },
			TOW,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("accepts an honest tow where two samples saw a stale position and the third caught up", () => {
		const speed = TOW.towSpeedStudsPerSecond;
		const track = new TowTrack(0, from, TOW, SERVER_TOW_RULES);
		const steps = math.ceil(80 / (speed * 0.1));
		let z = from.z;
		let t = 0;
		for (let i = 1; i <= steps; i++) {
			t = i * 0.1;
			const trueZ = math.max(bayCentre.z, from.z - speed * t);
			// Samples 20 and 21 see the old position; sample 22 sees the caught-up one.
			if (i !== 20 && i !== 21) z = trueZ;
			track.add(vec(from.x, from.y, z), t);
		}
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 },
			TOW,
		);
		expect(reasonOf(v)).toBe("ok");
	});
});

describe("per-tow rules (slice 3: mass against Beam Power)", (it) => {
	const realBay = dockBay(TOW.dockBayRadiusStuds);
	const bayCentre = realBay.centre;
	const from = vec(bayCentre.x, bayCentre.y, bayCentre.z + 60);
	const nearBay = vec(bayCentre.x, bayCentre.y - 3, bayCentre.z + 10);

	/** A straight 60-stud tow at `speed` under `rules`; claims at the end. */
	function towAt(rules: TowConstants, speed: number): string {
		const track = new TowTrack(0, from, rules, SERVER_TOW_RULES);
		let t = 0;
		let z = from.z;
		while (z > bayCentre.z) {
			t += 0.1;
			z = math.max(bayCentre.z, z - speed * 0.1);
			track.add(vec(from.x, from.y, z), t);
		}
		return reasonOf(
			validateDockClaim({ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 }, rules),
		);
	}

	it("a heavy wreck towed at its own slow speed docks", () => {
		const params = towParamsFor(newProfile(), WRECK_TYPES.debris_tank_cracked.mass, TOW, TRAINING);
		expect(towAt(towRulesFor(params, TOW), params.speed)).toBe("ok");
	});
	it("a heavy wreck may keep up with a walking character, but not move at twice its effective speed", () => {
		const heavy = towRulesFor(towParamsFor(newProfile(), WRECK_TYPES.debris_tank_cracked.mass, TOW, TRAINING), TOW);
		expect(towAt(heavy, SERVER_TOW_RULES.characterSpeed)).toBe("ok");
		expect(towAt(heavy, effectiveTowSpeed(heavy) * 2)).toBe("path_jump");
	});
	it("a light wreck with the top Tow Speed level docks at its full speed", () => {
		const data = newProfile();
		data.upgrades.tow_speed = UPGRADES.tow_speed.levels.size();
		const params = towParamsFor(data, WRECK_TYPES.hull_fragment.mass, TOW, TRAINING);
		expect(params.speed > TOW.towSpeedStudsPerSecond * TOW.maxPathStepFactor).toBe(true);
		expect(towAt(towRulesFor(params, TOW), params.speed)).toBe("ok");
		// Twice its own effective speed is still a jump.
		expect(towAt(towRulesFor(params, TOW), effectiveTowSpeed(towRulesFor(params, TOW)) * 2)).toBe("path_jump");
	});
	it("Beam Length widens the lock reach for that tow only", () => {
		const data = newProfile();
		data.upgrades.beam_length = 2;
		const rules = towRulesFor(towParamsFor(data, 5, TOW, TRAINING), TOW);
		expect(maxLockDistance(rules)).toBe(maxLockDistance(TOW) + UPGRADES.beam_length.levels[1].value);
		const at = vec(0, 0, maxLockDistance(TOW) + 1);
		const input = { wreckPosition: at, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: vec(0, 0, 0) };
		expect(reasonOf(validateTowLock(input, TOW))).toBe("out_of_range");
		expect(reasonOf(validateTowLock(input, rules))).toBe("ok");
	});
});

describe("where a dropped wreck stays", (it) => {
	function near(a: Vec3, b: Vec3): boolean {
		return math.abs(a.x - b.x) < 1e-9 && math.abs(a.y - b.y) < 1e-9 && math.abs(a.z - b.z) < 1e-9;
	}
	it("stays where it was dropped after an honest tow", () => {
		const [track, t] = straightTow(START, vec(0, 6, 0), SPEED);
		const at = dropPosition(track, vec(0, 6, -1), t + 0.1);
		expect(near(at, vec(0, 6, -1))).toBe(true);
	});
	it("stays at the lock position when dropped at once", () => {
		const track = new TowTrack(0, START, RULES, SERVER_TOW_RULES);
		expect(near(dropPosition(track, START, 0.05), START)).toBe(true);
	});
	it("ignores a last-moment teleport and keeps the last trusted sample", () => {
		const [track, t] = straightTow(START, vec(0, 6, 0), SPEED);
		const at = dropPosition(track, IN_BAY, t + 0.1);
		expect(near(at, vec(0, 6, 0))).toBe(true);
		expect(track.hasJump()).toBe(true);
	});
	it("keeps the sample before an earlier jump, even after a later smooth path", () => {
		const track = new TowTrack(0, START, RULES, SERVER_TOW_RULES);
		track.add(vec(0, 6, 38), 0.1);
		track.add(vec(0, 6, -100), 0.2);
		track.add(vec(0, 6, -101), 0.3);
		expect(near(dropPosition(track, vec(0, 6, -102), 0.4), vec(0, 6, 38))).toBe(true);
	});
	it("does not believe the current position on an overspeed or path_jump drop", () => {
		const [track, t] = straightTow(START, vec(0, 6, 0), SPEED);
		expect(near(dropPosition(track, vec(0, 6, -1), t + 0.1, "overspeed"), vec(0, 6, 0))).toBe(true);
		expect(near(dropPosition(track, vec(0, 6, -1), t + 0.2, "path_jump"), vec(0, 6, 0))).toBe(true);
	});
	it("uses the current position on an overload drop", () => {
		const [track, t] = straightTow(START, vec(0, 6, 0), SPEED);
		expect(near(dropPosition(track, vec(0, 6, -1), t + 0.1, "overload"), vec(0, 6, -1))).toBe(true);
	});
	it("falls back to the last trusted sample when the part is gone or not finite", () => {
		const [track, t] = straightTow(START, vec(0, 6, 0), SPEED);
		expect(near(dropPosition(track, undefined, t + 0.1), vec(0, 6, 0))).toBe(true);
		expect(near(dropPosition(track, vec(0 / 0, 6, 0), t + 0.2), vec(0, 6, 0))).toBe(true);
	});
});

describe("overspeed clamp", (it) => {
	it("ignores a short swing past the limit (a sharp turn or a jump)", () => {
		const m = new OverspeedMonitor(40);
		let dropped = false;
		for (let i = 0; i < 3; i++) if (m.add(48, i * 0.1)) dropped = true;
		if (m.add(20, 0.3)) dropped = true;
		for (let i = 0; i < 3; i++) if (m.add(45, 0.4 + i * 0.1)) dropped = true;
		expect(dropped).toBe(false);
	});
	it("drops a wreck that stays too fast for the grace", () => {
		const m = new OverspeedMonitor(40);
		let at: number | undefined;
		for (let i = 0; i <= 10 && at === undefined; i++) if (m.add(60, i * 0.1)) at = i * 0.1;
		expect(at !== undefined && at >= OVERSPEED_GRACE_SECONDS - 1e-9 && at <= OVERSPEED_GRACE_SECONDS + 0.1 + 1e-9).toBe(true);
	});
	it("drops a non-finite speed at once", () => {
		expect(new OverspeedMonitor(40).add(0 / 0, 0)).toBe(true);
	});
});

describe("slow tows keep up with a walking character", (it) => {
	const realBay = dockBay(TOW.dockBayRadiusStuds);
	const bayCentre = realBay.centre;
	const nearBay = vec(bayCentre.x, bayCentre.y - 3, bayCentre.z + 8);
	const slow: TowConstants = { ...TOW, towSpeedStudsPerSecond: 6 };

	it("accepts a slow (heavy) tow walked to the bay at walk speed", () => {
		const from = vec(bayCentre.x, bayCentre.y, bayCentre.z + 100);
		const track = new TowTrack(0, from, slow, SERVER_TOW_RULES);
		let t = 0;
		let z = from.z;
		while (z > bayCentre.z) {
			t += 0.1;
			z = math.max(bayCentre.z, z - SERVER_TOW_RULES.characterSpeed * 0.1);
			track.add(vec(from.x, from.y, z), t);
		}
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 },
			slow,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("still rejects a slow tow sprinted at twice its effective speed", () => {
		const from = vec(bayCentre.x, bayCentre.y, bayCentre.z + 100);
		const track = new TowTrack(0, from, slow, SERVER_TOW_RULES);
		let t = 0;
		let z = from.z;
		while (z > bayCentre.z) {
			t += 0.1;
			z = math.max(bayCentre.z, z - effectiveTowSpeed(slow) * 2 * 0.1);
			track.add(vec(from.x, from.y, z), t);
		}
		const v = validateDockClaim(
			{ track, wreckPosition: bayCentre, characterPosition: nearBay, bay: realBay, now: t + 0.05 },
			slow,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
});

// The instant dock: a player towing a wreck who steps into the bay docks at once, with the wreck
// still trailing behind outside it. BAY is centred on (0, 6, -60) with half size (10, 6, 10).
describe("dock claim with the character in the bay", (it) => {
	// The character walks in along -z; the wreck trails 8 studs behind it, outside the bay.
	const CHAR_IN = vec(0, 3, -52);
	const WRECK_BEHIND = vec(0, 6, -44);
	it("accepts at once, before the trailing wreck is in the bay", () => {
		const [track, t] = straightTow(START, WRECK_BEHIND, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: WRECK_BEHIND, characterPosition: CHAR_IN, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("ok");
	});
	it("refuses a wreck left far from the character (not on the beam)", () => {
		const far = vec(0, 6, -20);
		const [track, t] = straightTow(START, far, SPEED);
		const v = validateDockClaim({ track, wreckPosition: far, characterPosition: CHAR_IN, bay: BAY, now: t }, RULES);
		expect(reasonOf(v)).toBe("too_far_from_bay");
		expect(isSoftReject("too_far_from_bay")).toBe(true);
	});
	it("still refuses a jump in the wreck's path", () => {
		const track = new TowTrack(0, START, RULES, SERVER_TOW_RULES);
		track.add(vec(0, 6, 30), 0.1);
		// 74 studs in a tenth of a second.
		track.add(WRECK_BEHIND, 0.2);
		const v = validateDockClaim(
			{ track, wreckPosition: WRECK_BEHIND, characterPosition: CHAR_IN, bay: BAY, now: 10 },
			RULES,
		);
		expect(reasonOf(v)).toBe("path_jump");
	});
	it("still refuses a tow that has not been on the beam long enough for its path", () => {
		// The path is real (sampled smoothly) but the claim comes before the time it needs.
		const [track, t] = straightTow(START, WRECK_BEHIND, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: WRECK_BEHIND, characterPosition: CHAR_IN, bay: BAY, now: t * 0.3 },
			RULES,
		);
		expect(reasonOf(v)).toBe("too_fast");
	});
	it("refuses with neither the character nor the wreck in the bay", () => {
		const [track, t] = straightTow(START, vec(0, 6, -30), SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: vec(0, 6, -30), characterPosition: vec(0, 3, -38), bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("not_in_bay");
	});
	it("refuses when the player is not towing, wherever they stand", () => {
		const v = validateDockClaim(
			{ track: undefined, wreckPosition: WRECK_BEHIND, characterPosition: CHAR_IN, bay: BAY, now: 10 },
			RULES,
		);
		expect(reasonOf(v)).toBe("not_towing");
	});
	it("treats a missing character as no_character, not as standing in the bay", () => {
		const [track, t] = straightTow(START, WRECK_BEHIND, SPEED);
		const v = validateDockClaim(
			{ track, wreckPosition: WRECK_BEHIND, characterPosition: undefined, bay: BAY, now: t },
			RULES,
		);
		expect(reasonOf(v)).toBe("not_in_bay");
		const nan = 0 / 0;
		const v2 = validateDockClaim(
			{ track, wreckPosition: IN_BAY, characterPosition: vec(nan, nan, nan), bay: BAY, now: t + 2 },
			RULES,
		);
		expect(reasonOf(v2)).toBe("no_character");
	});
});
