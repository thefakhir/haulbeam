// Proves the generated content module compiles with roblox-ts and loads in Lune.
// The validation rules themselves are specced in Node: tests/node/content.test.ts.
import {
	BOT_MODELS,
	DOCK,
	ECONOMY,
	FLAG_DEFAULTS,
	PLACEHOLDER_ROLLS,
	RARITIES,
	RARITY_IDS,
	TOW,
	WRECK_TYPE_IDS,
	WRECK_TYPES,
} from "shared/content/generated";
import { describe, expect } from "./harness";

describe("generated content", (it) => {
	it("has the tow constants", () => {
		expect(TOW.beamLengthStuds > 0).toBe(true);
		expect(TOW.dockMaxCharacterDistanceStuds).toBe(20);
		expect(TOW.minElapsedTimeFactor).toBe(0.9);
	});
	it("has one wreck type, looked up by id", () => {
		expect(WRECK_TYPE_IDS.size()).toBe(1);
		const wreck = WRECK_TYPES[WRECK_TYPE_IDS[0]];
		expect(wreck.id).toBe("hull_fragment");
		expect(wreck.sizeStuds.x > 0).toBe(true);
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
		expect(BOT_MODELS[PLACEHOLDER_ROLLS.model].family).toBe("scuttlers");
		expect(RARITIES[PLACEHOLDER_ROLLS.rarity].name).toBe("Common");
	});
	it("has a base rate for every rarity", () => {
		expect(RARITY_IDS.size()).toBe(5);
		for (const id of RARITY_IDS) expect(ECONOMY.baseByRarity[id] >= 0).toBe(true);
	});
	it("has 6 pads, storage for 300 and offline 50% for 8 h", () => {
		expect(DOCK.padCount).toBe(6);
		expect(DOCK.storageCap).toBe(300);
		expect(ECONOMY.offlineRateBp).toBe(5000);
		expect(ECONOMY.offlineCapSeconds).toBe(28800);
	});
	it("has the debug flags", () => {
		expect(typeIs(FLAG_DEFAULTS["debug.grant"], "boolean")).toBe(true);
		expect(typeIs(FLAG_DEFAULTS["debug.resetme"], "boolean")).toBe(true);
	});
});
