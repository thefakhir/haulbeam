// Salvage Drive: the meter's target and fill rate against the player count, the storm window, the
// contributor list, and the Bonus Storm on mutation roll tables (bp sums stay at 10,000).
// Run: scripts/test-file.sh tests/specs/salvageDrive.spec.ts
import { DRIVE } from "shared/content/generatedDrive";
import { beaconText, decodeNames, encodeNames, meterText } from "shared/drive/contract";
import { Contributor, DriveMeter, DriveRules, Payee, drivePayouts, driveReward, driveTarget } from "shared/drive/meter";
import { OddsRow, stormTable, tableSum } from "shared/drive/storm";
import { STORM_FIXTURES } from "./fixtures/stormTables";
import { describe, expect } from "./harness";

const RULES: DriveRules = DRIVE;
/** The solo tow rate content/drive.json5 assumes: 3 tows a minute. */
const TOWS_PER_MINUTE = 3;

function check(ok: boolean, what: string): void {
	if (!ok) error(what, 2);
}

/** Minutes to fill when every player tows at the assumed solo rate, simulated tow by tow. */
function simulatedMinutes(players: number): number {
	const meter = new DriveMeter(RULES);
	meter.setPlayers(players, 0);
	const step = 60 / (TOWS_PER_MINUTE * players);
	let t = 0;
	for (let i = 0; i < 10000; i++) {
		t += step;
		const r = meter.addTow(i % players, `P${i % players}`, t);
		if (r.fill) return t / 60;
	}
	return math.huge;
}

/** A meter at fill-1 points for one player. */
function nearlyFull(): DriveMeter {
	const meter = new DriveMeter(RULES);
	for (let i = 0; i < meter.target() - 1; i++) meter.addTow(1, "Ada", i);
	return meter;
}

const BASE: Array<OddsRow> = [
	{ id: "none", weight: 9300 },
	{ id: "frosted", weight: 250 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 60 },
];
const CRYO: Array<OddsRow> = [
	{ id: "none", weight: 8800 },
	{ id: "frosted", weight: 750 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 60 },
];

describe("fill rate vs player count", (it) => {
	it("fills in about 8 minutes solo", () => {
		const m = simulatedMinutes(1);
		check(m >= 7.5 && m <= 8.5, `solo took ${m} min`);
		expect(driveTarget(RULES, 1)).toBe(24);
	});
	it("needs more tows but less time with each extra player", () => {
		let lastTarget = driveTarget(RULES, 1);
		let lastMinutes = simulatedMinutes(1);
		for (let n = 2; n <= 8; n++) {
			const target = driveTarget(RULES, n);
			const minutes = simulatedMinutes(n);
			check(target > lastTarget, `target did not rise at ${n}`);
			check(target < lastTarget + driveTarget(RULES, 1), `target rose by a full solo target at ${n}`);
			check(minutes < lastMinutes, `${n} players were not faster`);
			lastTarget = target;
			lastMinutes = minutes;
		}
		expect(driveTarget(RULES, 2)).toBe(39);
	});
	it("treats zero players as one", () => {
		expect(driveTarget(RULES, 0)).toBe(driveTarget(RULES, 1));
	});
	it("fills at once when a leaver drops the target below the points", () => {
		const meter = new DriveMeter(RULES);
		meter.setPlayers(2, 0);
		for (let i = 0; i < 30; i++) expect(meter.addTow(1, "Ada", i).fill).toBe(undefined);
		const fill = meter.setPlayers(1, 31);
		check(fill !== undefined, "no fill after the target dropped");
		expect(meter.stormActive(31)).toBe(true);
	});
});

describe("storm window", (it) => {
	it("starts a 5-minute storm on the filling tow", () => {
		const meter = nearlyFull();
		const r = meter.addTow(2, "Bo", 100);
		check(r.fill !== undefined, "no fill");
		expect(r.fill!.stormEndsAt).toBe(100 + DRIVE.storm.durationSeconds);
		expect(DRIVE.storm.durationSeconds).toBe(300);
		expect(meter.stormActive(399)).toBe(true);
		expect(meter.stormActive(400)).toBe(false);
		expect(meter.mutationOddsBp(200)).toBe(20000);
		expect(meter.mutationOddsBp(400)).toBe(10000);
	});
	it("locks the meter during the storm, then starts again from zero", () => {
		const meter = nearlyFull();
		meter.addTow(1, "Ada", 100);
		const during = meter.addTow(1, "Ada", 150);
		expect(during.counted).toBe(false);
		expect(meter.points()).toBe(meter.target());
		expect(meter.update(399)).toBe(false);
		expect(meter.update(400)).toBe(true);
		expect(meter.points()).toBe(0);
		expect(meter.towsOf(1)).toBe(0);
		expect(meter.addTow(1, "Ada", 401).counted).toBe(true);
		expect(meter.points()).toBe(1);
	});
	it("fills again after a storm, with the server tick running between tows", () => {
		const meter = nearlyFull();
		meter.addTow(1, "Ada", 100);
		const firstEnd = meter.stormEndsAt();
		let t = firstEnd + 1;
		let fill = undefined as ReturnType<DriveMeter["addTow"]>["fill"];
		for (let i = 0; i < meter.target() && fill === undefined; i++) {
			meter.update(t);
			fill = meter.addTow(2, "Bo", t).fill;
			meter.update(t + 0.5);
			if (i === 2) expect(meter.points()).toBe(3);
			t += 20;
		}
		check(fill !== undefined, "no second fill");
		check(fill!.stormEndsAt > firstEnd, "the second storm is not later");
		expect(meter.beaconNames().join(",")).toBe("Bo");
	});
	it("does not refill when the player count changes after a storm ends", () => {
		const meter = nearlyFull();
		meter.addTow(1, "Ada", 100);
		expect(meter.setPlayers(1, 500)).toBe(undefined);
		expect(meter.points()).toBe(0);
	});
	it("never fills an empty meter", () => {
		const meter = new DriveMeter(RULES);
		expect(meter.setPlayers(1, 0)).toBe(undefined);
		expect(meter.stormActive(0)).toBe(false);
	});
});

describe("contributors", (it) => {
	it("lists everyone who towed, most tows first, first tow breaks ties", () => {
		const meter = new DriveMeter(RULES);
		meter.setPlayers(3, 0);
		meter.addTow(3, "Cy", 1);
		meter.addTow(1, "Ada", 2);
		meter.addTow(2, "Bo", 3);
		meter.addTow(1, "Ada", 4);
		let fill = undefined as ReturnType<DriveMeter["addTow"]>["fill"];
		for (let i = 0; i < 100 && fill === undefined; i++) fill = meter.addTow(2, "Bo", 10 + i).fill;
		check(fill !== undefined, "no fill");
		const names = fill!.contributors.map((c) => c.name);
		expect(names.join(",")).toBe("Bo,Ada,Cy");
		expect(meter.beaconNames().join(",")).toBe("Bo,Ada,Cy");
	});
	it("keeps a rejoining player's tows under one entry", () => {
		const meter = new DriveMeter(RULES);
		meter.addTow(7, "Old", 1);
		meter.addTow(7, "New", 2);
		expect(meter.towsOf(7)).toBe(2);
	});
	it("caps the beacon at maxBeaconNames", () => {
		const meter = new DriveMeter({ ...RULES, maxBeaconNames: 3 });
		meter.setPlayers(8, 0);
		let filled = false;
		for (let i = 0; i < 500 && !filled; i++) filled = meter.addTow(i % 8, `P${i % 8}`, i).fill !== undefined;
		check(filled, "no fill");
		expect(meter.beaconNames().size()).toBe(3);
	});
	it("encodes names through the attribute and back", () => {
		expect(decodeNames(encodeNames(["Ada", "Bo Bo"])).join("|")).toBe("Ada|Bo Bo");
		expect(decodeNames("").size()).toBe(0);
		expect(decodeNames(5).size()).toBe(0);
		check(beaconText([]).size() > 0, "empty beacon text");
	});
	it("shows the meter, then the storm countdown", () => {
		expect(meterText(3, 24, 0)).toBe("SALVAGE DRIVE 3/24");
		expect(meterText(24, 24, 61.2)).toBe("BONUS STORM 1:02");
	});
});

describe("drive reward", (it) => {
	it("pays the dock seconds of income, never less than the minimum", () => {
		expect(driveReward(0, 60, 25)).toBe(25);
		// 12 Scrap/s for 60 s.
		expect(driveReward(12 * 10000, 60, 25)).toBe(720);
		expect(driveReward(5000, 60, 25)).toBe(30);
	});
});

describe("drive payouts", (it) => {
	const C = (userId: number, tows: number): Contributor => ({ userId, name: `P${userId}`, tows });
	const pay = (contributors: Array<Contributor>, states: Map<number, Payee>) =>
		drivePayouts(contributors, (id) => states.get(id) ?? { state: "absent", dockRateBp: 0 }, 60, 25);
	it("pays each present contributor from their own dock rate", () => {
		const out = pay([C(1, 5), C(2, 3)], new Map([[1, { state: "present", dockRateBp: 12 * 10000 }], [2, { state: "present", dockRateBp: 0 }]]));
		expect(out.size()).toBe(2);
		expect(out[0].userId).toBe(1);
		expect(out[0].amount).toBe(720);
		expect(out[1].userId).toBe(2);
		expect(out[1].amount).toBe(25);
	});
	it("pays nobody who left, is leaving or is frozen", () => {
		const states = new Map<number, Payee>([
			[1, { state: "leaving", dockRateBp: 50000 }],
			[2, { state: "frozen", dockRateBp: 50000 }],
			[3, { state: "absent", dockRateBp: 50000 }],
			[4, { state: "present", dockRateBp: 0 }],
		]);
		const out = pay([C(1, 9), C(2, 8), C(3, 7), C(4, 1), C(5, 1)], states);
		expect(out.size()).toBe(1);
		expect(out[0].userId).toBe(4);
		expect(out[0].amount).toBe(25);
	});
	it("pays a userId once, and nothing with no contributors", () => {
		const states = new Map<number, Payee>([[1, { state: "present", dockRateBp: 0 }]]);
		expect(pay([C(1, 2), C(1, 3)], states).size()).toBe(1);
		expect(pay([], states).size()).toBe(0);
	});
});

describe("Bonus Storm bp sums", (it) => {
	it("doubles every mutation row and keeps 10,000 on the base table", () => {
		const out = stormTable(BASE, 20000);
		expect(tableSum(out)).toBe(10000);
		expect(out[0].weight).toBe(8600);
		for (let i = 1; i < BASE.size(); i++) expect(out[i].weight).toBe(BASE[i].weight * 2);
	});
	it("stacks on a weather-boosted table and keeps 10,000", () => {
		const out = stormTable(CRYO, 20000);
		expect(tableSum(out)).toBe(10000);
		expect(out[1].weight).toBe(1500);
		expect(out[0].weight).toBe(10000 - 2 * (10000 - 8800));
	});
	it("matches the content check on the shared fixtures", () => {
		for (const f of STORM_FIXTURES) {
			const out = stormTable(f.rows, f.multiplierBp);
			expect(out.size()).toBe(f.expected.size());
			for (let i = 0; i < out.size(); i++) check(out[i].weight === f.expected[i], `${f.name}: row ${i} is ${out[i].weight}, not ${f.expected[i]}`);
			expect(tableSum(out)).toBe(10000);
		}
	});
	it("leaves a table alone at x1", () => {
		const out = stormTable(BASE, 10000);
		for (let i = 0; i < BASE.size(); i++) expect(out[i].weight).toBe(BASE[i].weight);
	});
	it("rounds odd weights down and gives the rest to none", () => {
		const out = stormTable([{ id: "none", weight: 9999 }, { id: "a", weight: 1 }], 15000);
		expect(out[1].weight).toBe(1);
		expect(tableSum(out)).toBe(10000);
	});
	it("scales a table that would pass 10,000 back to exactly 10,000", () => {
		const out = stormTable([{ id: "none", weight: 3000 }, { id: "a", weight: 4000 }, { id: "b", weight: 3000 }], 20000);
		expect(tableSum(out)).toBe(10000);
		expect(out[0].weight).toBe(0);
		check(out[1].weight > out[2].weight, "order lost");
	});
});
