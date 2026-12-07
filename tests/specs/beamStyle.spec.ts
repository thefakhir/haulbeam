// The restyled beam (shared/look/beamStyle.ts): bible colours and widths, chevrons toward the
// player, the motes cap and the Lite form.
import { BEAM_HEX, beamStyle, CHEVRON_TILES_PER_SECOND, MAX_MOTES_PER_SECOND } from "shared/look/beamStyle";
import { describe, expect } from "./harness";

describe("beamStyle", (it) => {
	const calm = beamStyle(0, false);
	it("uses the bible's core, main and halo colours when calm", () => {
		expect(calm.coreHex).toBe("#E8FEFF");
		expect(calm.mainHex).toBe("#3FF0FF");
		expect(calm.haloHex).toBe("#18B8D8");
	});
	it("is 1.2 studs wide at the emitter and 0.8 at the wreck", () => {
		expect(calm.widthEmitter).toBe(1.2);
		expect(calm.widthWreck).toBe(0.8);
	});
	it("shows the halo at 40% opacity and the core as the inner 30%", () => {
		expect(math.abs(calm.haloTransparency - 0.6) < 1e-9).toBe(true);
		expect(calm.coreScale).toBe(0.3);
	});
	it("scrolls the chevrons toward the player at 2 tiles per second", () => {
		expect(CHEVRON_TILES_PER_SECOND).toBe(2);
		expect(calm.textureSpeed).toBe(-2);
	});
	it("caps the motes at 30 per second and turns them off in Lite mode", () => {
		expect(MAX_MOTES_PER_SECOND).toBe(30);
		expect(calm.motesPerSecond <= 30).toBe(true);
		expect(beamStyle(0, true).motesPerSecond).toBe(0);
	});
	it("turns amber from tension 0.7 and red above 1.0, with width jitter", () => {
		expect(beamStyle(0.69, false).mainHex).toBe(BEAM_HEX.main);
		expect(beamStyle(0.7, false).mainHex).toBe(BEAM_HEX.strain);
		expect(beamStyle(1, false).mainHex).toBe(BEAM_HEX.strain);
		expect(beamStyle(1.01, false).mainHex).toBe(BEAM_HEX.overload);
		expect(beamStyle(0.8, false).widthJitter).toBe(0.15);
		expect(calm.widthJitter).toBe(0);
	});
});
