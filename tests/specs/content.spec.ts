// Proves the generated content module compiles with roblox-ts and loads in Lune.
// The validation rules themselves are specced in Node: tests/node/content.test.ts.
import { modelOf, rarityOf } from "shared/collection/catalog";
import { PLACEHOLDER_ROLLS, RARITIES } from "shared/content/generatedCollection";
import {
	CAPACITOR,
	DOCK,
	ECONOMY,
	FLAG_DEFAULTS,
	TOW,
	TRAINING,
	UPGRADES,
	UPGRADE_IDS,
	WRECK_TYPE_IDS,
	WRECK_TYPES,
} from "shared/content/generated";
import { describe, expect } from "./harness";

describe("generated content", (it) => {
	it("has the tow constants", () => {
		expect(TOW.beamLengthStuds > 0).toBe(true);
		expect(TOW.dockMaxCharacterDistanceStuds).toBe(24);
		expect(TOW.minElapsedTimeFactor).toBe(0.9);
	});
	it("has the slice-1 wreck type first, then the slice-3 medium and heavy ones", () => {
		expect(WRECK_TYPE_IDS.size()).toBe(3);
		const wreck = WRECK_TYPES[WRECK_TYPE_IDS[0]];
		expect(wreck.id).toBe("hull_fragment");
		expect(wreck.sizeStuds.x > 0).toBe(true);
		expect(WRECK_TYPES.debris_tank_cracked.mass > WRECK_TYPES.hull_fragment.mass).toBe(true);
	});
	it("has wreck spawn weights that sum to 10000 basis points", () => {
		let total = 0;
		for (const id of WRECK_TYPE_IDS) total += WRECK_TYPES[id].spawnWeightBp;
		expect(total).toBe(10000);
	});
	it("keeps wreck mass inside the tow clamp", () => {
		for (const id of WRECK_TYPE_IDS) {
			const mass = WRECK_TYPES[id].mass;
			expect(mass >= TOW.minWreckMass && mass <= TOW.maxWreckMass).toBe(true);
		}
	});
});

describe("generated fleet content", (it) => {
	it("has the placeholder bot and its model row", () => {
		expect(PLACEHOLDER_ROLLS.model).toBe("scuttler_rustback");
		expect(modelOf(PLACEHOLDER_ROLLS.model).family).toBe("scuttlers");
		expect(rarityOf(PLACEHOLDER_ROLLS.rarity).displayName).toBe("Common");
	});
	it("has a base rate above 0 for every rarity", () => {
		expect(RARITIES.size()).toBe(5);
		for (const r of RARITIES) expect(ECONOMY.baseByRarity[r.id] > 0).toBe(true);
	});
	it("has 6 pads, storage for 300 and offline 50% for 8 h", () => {
		expect(DOCK.padCount).toBe(6);
		expect(DOCK.storageCap).toBe(300);
		expect(ECONOMY.offlineRateBp).toBe(5000);
		expect(ECONOMY.offlineCapSeconds).toBe(28800);
	});
	it("has the debug flags and the rare feed flag", () => {
		expect(typeIs(FLAG_DEFAULTS["debug.grant"], "boolean")).toBe(true);
		expect(typeIs(FLAG_DEFAULTS["debug.resetme"], "boolean")).toBe(true);
		expect(typeIs(FLAG_DEFAULTS["rareFeed.enabled"], "boolean")).toBe(true);
	});
});

describe("generated training content", (it) => {
	it("has the three mass bands, lightest first", () => {
		expect(TRAINING.massBands.size()).toBe(3);
		expect(TRAINING.massBands[0].id).toBe("light");
		expect(TRAINING.massBands[2].id).toBe("heavy");
	});
	it("has the speed curve, the Capacitor and the tension numbers", () => {
		expect(TRAINING.speedCurve[0].pull).toBe(0);
		expect(CAPACITOR.perMinuteCap >= CAPACITOR.perfectGain).toBe(true);
		expect(TOW.overloadTension).toBe(1);
		expect(TOW.overloadSeconds).toBe(1.5);
		expect(TOW.overloadWindowSeconds).toBe(2);
	});
	it("has the four upgrades, with Dock Pads ending at 12", () => {
		expect(UPGRADE_IDS.size()).toBe(4);
		const pads = UPGRADES.pad_slots.levels;
		expect(pads[pads.size() - 1].value).toBe(12);
	});
});
