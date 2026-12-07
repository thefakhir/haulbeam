// Proves the generated content module compiles with roblox-ts and loads in Lune.
// The validation rules themselves are specced in Node: tests/node/content.test.ts.
import { TOW, WRECK_TYPE_IDS, WRECK_TYPES } from "shared/content/generated";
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
