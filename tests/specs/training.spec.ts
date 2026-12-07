// Weight and upgrades (slice 3): mass bands and Beam Power gains, the tow speed curve, buying
// upgrades through the ledger (sink "upgrade"), what each upgrade changes, and per-player pads.
// Run: scripts/test-file.sh tests/specs/training.spec.ts
import { audit, mintScrap } from "@haulbeam/ledger";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { DOCK, TOW, TRAINING, UPGRADES, UPGRADE_IDS, WRECK_TYPES } from "shared/content/generated";
import { fillPads, placeholderBot, pruneDocked, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { botCount, newProfile } from "shared/profile/schema";
import {
	SINK_UPGRADE,
	beamLengthOf,
	buyUpgrade,
	levelOf,
	maxPadCount,
	padCountOf,
	toleranceOf,
	towParamsFor,
	towRulesFor,
	upgradeValue,
} from "shared/training/upgrades";
import { beamPowerGain, massBandOf, pullOf, speedFactorBp, towSpeedFor } from "shared/training/weight";
import { maxLockDistance, minTowTime } from "shared/towserver/validation";
import { describe, expect } from "./harness";

/** Roblox's default character walk speed. */
const WALK_SPEED = 16;

const LIGHT = WRECK_TYPES.hull_fragment.mass;
const MEDIUM = WRECK_TYPES.debris_pipe_elbow.mass;
const HEAVY = WRECK_TYPES.debris_tank_cracked.mass;

function funded(scrap: number) {
	const data = newProfile();
	mintScrap(data, "debug_grant", scrap);
	return data;
}

describe("mass bands", (it) => {
	it("puts each wreck type in its band", () => {
		expect(massBandOf(LIGHT, TRAINING).id).toBe("light");
		expect(massBandOf(MEDIUM, TRAINING).id).toBe("medium");
		expect(massBandOf(HEAVY, TRAINING).id).toBe("heavy");
		expect(massBandOf(TRAINING.massBands[0].maxMass, TRAINING).id).toBe("light");
		expect(massBandOf(TOW.maxWreckMass + 100, TRAINING).id).toBe("heavy");
	});
	it("heavier bands give more Beam Power per tow", () => {
		expect(beamPowerGain(LIGHT, TRAINING)).toBe(1);
		expect(beamPowerGain(MEDIUM, TRAINING) > beamPowerGain(LIGHT, TRAINING)).toBe(true);
		expect(beamPowerGain(HEAVY, TRAINING) > beamPowerGain(MEDIUM, TRAINING)).toBe(true);
	});
	it("a docked tow adds its band's Beam Power", () => {
		const data = newProfile();
		rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), new CountingIds("b"), { padCount: 6, storageCap: 300 }, beamPowerGain(HEAVY, TRAINING));
		expect(data.beamPower).toBe(beamPowerGain(HEAVY, TRAINING));
	});
});

describe("tow speed curve", (it) => {
	it("reads the curve with straight lines between points and flat past the ends", () => {
		const curve = TRAINING.speedCurve;
		expect(speedFactorBp(0, curve)).toBe(curve[0].factorBp);
		expect(speedFactorBp(-5, curve)).toBe(curve[0].factorBp);
		expect(speedFactorBp(1000, curve)).toBe(curve[curve.size() - 1].factorBp);
		const a = curve[1];
		const b = curve[2];
		expect(speedFactorBp((a.pull + b.pull) / 2, curve)).toBe(math.floor((a.factorBp + b.factorBp) / 2));
	});
	it("a fresh player pulls a light wreck faster than walking, so it follows without strain", () => {
		expect(towSpeedFor(LIGHT, 0, 0, TOW, TRAINING) > WALK_SPEED).toBe(true);
	});
	it("a fresh player pulls a heavy wreck at under half walking speed, so it strains", () => {
		expect(towSpeedFor(HEAVY, 0, 0, TOW, TRAINING) < WALK_SPEED / 2).toBe(true);
	});
	it("training Beam Power makes a heavy wreck haulable at walking speed", () => {
		let power = 0;
		while (towSpeedFor(HEAVY, power, 0, TOW, TRAINING) < WALK_SPEED && power < 1000) power += 1;
		expect(power > 0 && power < 1000).toBe(true);
		// The Tow Speed upgrade lowers the Beam Power needed.
		let withUpgrade = 0;
		const bonus = UPGRADES.tow_speed.levels[UPGRADES.tow_speed.levels.size() - 1].value;
		while (towSpeedFor(HEAVY, withUpgrade, bonus, TOW, TRAINING) < WALK_SPEED) withUpgrade += 1;
		expect(withUpgrade < power).toBe(true);
	});
	it("more Beam Power never slows a tow, and no tow passes the overspeed clamp", () => {
		for (const mass of [TOW.minWreckMass, LIGHT, MEDIUM, HEAVY, TOW.maxWreckMass]) {
			let last = 0;
			for (let power = 0; power <= 2000; power += 25) {
				const speed = towSpeedFor(mass, power, 5000, TOW, TRAINING);
				expect(speed >= last).toBe(true);
				expect(speed <= TOW.maxWreckSpeedStudsPerSecond).toBe(true);
				last = speed;
			}
		}
	});
	it("treats a broken mass or Beam Power as the weakest pull", () => {
		expect(pullOf(0 / 0, LIGHT, TRAINING)).toBe(TRAINING.basePower / LIGHT);
		expect(pullOf(10, 0, TRAINING)).toBe(0);
		expect(pullOf(10, -3, TRAINING)).toBe(0);
	});
});

describe("buying upgrades through the ledger", (it) => {
	it("burns the cost into the 'upgrade' sink and raises the level, and the audit holds", () => {
		const data = funded(1000);
		const cost = UPGRADES.tow_speed.levels[0].cost;
		const r = buyUpgrade(data, "tow_speed");
		expect(r.ok).toBe(true);
		expect(data.scrap).toBe(1000 - cost);
		expect(data.ledger.burned[SINK_UPGRADE]).toBe(cost);
		expect(levelOf(data, "tow_speed")).toBe(1);
		expect(audit(data, botCount(data)).ok).toBe(true);
	});
	it("burns a server-given price in place of the list price (slice 8: the guide's first upgrade)", () => {
		const data = funded(9);
		const r = buyUpgrade(data, "tow_speed", 9);
		expect(r.ok && r.cost).toBe(9);
		expect(data.scrap).toBe(0);
		expect(data.ledger.burned[SINK_UPGRADE]).toBe(9);
		expect(levelOf(data, "tow_speed")).toBe(1);
		expect(audit(data, botCount(data)).ok).toBe(true);
		const broke = funded(3);
		const refused = buyUpgrade(broke, "tow_speed", 9);
		expect(refused.ok === false && refused.reason).toBe("not_enough_scrap");
		expect(broke.scrap).toBe(3);
	});
	it("refuses without enough Scrap and changes nothing", () => {
		const data = funded(UPGRADES.pad_slots.levels[0].cost - 1);
		const before = data.scrap;
		const r = buyUpgrade(data, "pad_slots");
		expect(r.ok === false && r.reason).toBe("not_enough_scrap");
		expect(data.scrap).toBe(before);
		expect(levelOf(data, "pad_slots")).toBe(0);
		expect(data.ledger.burned[SINK_UPGRADE] === undefined).toBe(true);
	});
	it("buys every level in order, then refuses at the top", () => {
		for (const id of UPGRADE_IDS) {
			const data = funded(1_000_000);
			let spent = 0;
			for (const level of UPGRADES[id].levels) {
				expect(buyUpgrade(data, id).ok).toBe(true);
				spent += level.cost;
			}
			const r = buyUpgrade(data, id);
			expect(r.ok === false && r.reason).toBe("max_level");
			expect(data.scrap).toBe(1_000_000 - spent);
			expect(audit(data, botCount(data)).ok).toBe(true);
		}
	});
	it("reads a missing or broken saved level as 0 and never past the top", () => {
		const data = newProfile();
		(data.upgrades as unknown as Record<string, unknown>).beam_length = undefined;
		expect(levelOf(data, "beam_length")).toBe(0);
		data.upgrades.tow_speed = 0 / 0;
		expect(levelOf(data, "tow_speed")).toBe(0);
		data.upgrades.tension_tolerance = 999;
		expect(levelOf(data, "tension_tolerance")).toBe(UPGRADES.tension_tolerance.levels.size());
		data.upgrades.pad_slots = -2;
		expect(levelOf(data, "pad_slots")).toBe(0);
	});
});

describe("what the upgrades change", (it) => {
	it("Beam Length lengthens the lock range", () => {
		const data = funded(1000);
		const before = maxLockDistance(towRulesFor(towParamsFor(data, LIGHT, TOW, TRAINING), TOW));
		buyUpgrade(data, "beam_length");
		const after = maxLockDistance(towRulesFor(towParamsFor(data, LIGHT, TOW, TRAINING), TOW));
		expect(after - before).toBe(UPGRADES.beam_length.levels[0].value);
		expect(beamLengthOf(data, TOW)).toBe(TOW.beamLengthStuds + UPGRADES.beam_length.levels[0].value);
	});
	it("Tow Speed raises the tow's speed, and the dock checks use that speed", () => {
		const data = funded(1000);
		const slow = towRulesFor(towParamsFor(data, MEDIUM, TOW, TRAINING), TOW);
		buyUpgrade(data, "tow_speed");
		const fast = towRulesFor(towParamsFor(data, MEDIUM, TOW, TRAINING), TOW);
		expect(fast.towSpeedStudsPerSecond > slow.towSpeedStudsPerSecond).toBe(true);
		// The time check never asks for less speed than walking (SERVER_TOW_RULES.characterSpeed),
		// so a faster tow never needs more time, and needs less once it is above walk speed.
		expect(minTowTime(60, fast) <= minTowTime(60, slow)).toBe(true);
		expect(minTowTime(60, { ...fast, towSpeedStudsPerSecond: 30 }) < minTowTime(60, slow)).toBe(true);
	});
	it("a heavy, slow tow needs more time before it may dock", () => {
		const data = newProfile();
		const light = towRulesFor(towParamsFor(data, LIGHT, TOW, TRAINING), TOW);
		const heavy = towRulesFor(towParamsFor(data, HEAVY, TOW, TRAINING), TOW);
		expect(minTowTime(60, heavy) > minTowTime(60, light)).toBe(true);
	});
	it("Tension Tolerance widens the tolerance", () => {
		const data = funded(1000);
		buyUpgrade(data, "tension_tolerance");
		expect(toleranceOf(data, TOW)).toBe(TOW.tensionToleranceStuds + upgradeValue(data, "tension_tolerance"));
		expect(towParamsFor(data, LIGHT, TOW, TRAINING).tolerance).toBe(toleranceOf(data, TOW));
	});
	it("Dock Pads goes from 6 to 12 pads", () => {
		const data = funded(1_000_000);
		expect(padCountOf(data, DOCK)).toBe(DOCK.padCount);
		for (let i = 0; i < UPGRADES.pad_slots.levels.size(); i++) buyUpgrade(data, "pad_slots");
		expect(padCountOf(data, DOCK)).toBe(12);
		expect(maxPadCount(DOCK)).toBe(12);
	});
});

describe("per-player pads", (it) => {
	it("a new pad takes a stored bot, and pruning keeps bots on the upgraded pads", () => {
		const data = funded(1000);
		const ids = new CountingIds("b");
		for (let i = 0; i < 8; i++) {
			rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, { padCount: padCountOf(data, DOCK), storageCap: 300 });
		}
		expect(data.docked.size()).toBe(6);
		buyUpgrade(data, "pad_slots");
		const caps = { padCount: padCountOf(data, DOCK), storageCap: 300 };
		expect(fillPads(data, caps)).toBe(1);
		expect(data.docked.size()).toBe(7);
		pruneDocked(data, caps);
		expect(data.docked.size()).toBe(7);
		// The next reboot lands in storage: all 7 pads are full.
		const r = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, caps);
		expect(r.ok && r.placed).toBe("storage");
	});
	it("fillPads takes stored bots in uid order and stops at the pad count", () => {
		const data = newProfile();
		const ids = new CountingIds("z");
		for (let i = 0; i < 5; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, { padCount: 1, storageCap: 300 });
		expect(data.docked.size()).toBe(1);
		expect(fillPads(data, { padCount: 3, storageCap: 300 })).toBe(2);
		expect(data.docked[1]).toBe("z2");
		expect(data.docked[2]).toBe("z3");
		expect(fillPads(data, { padCount: 3, storageCap: 300 })).toBe(0);
	});
});
