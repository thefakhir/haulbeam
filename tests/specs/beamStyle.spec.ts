// The restyled beam (shared/look/beamStyle.ts): bible colours and widths, chevrons toward the
// player, the motes cap and the Lite form.
import { TOW } from "shared/content/generated";
import {
	BEAM_HEX,
	DEFAULT_CALM,
	beamStyle,
	CHEVRON_TILES_PER_SECOND,
	MAX_MOTES_PER_SECOND,
	OVERLOAD_ABOVE,
	STRAIN_FROM,
} from "shared/look/beamStyle";
import { beamCosmeticColours } from "shared/registry/book";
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
	it("takes its tension thresholds from content/tow.json5", () => {
		expect(STRAIN_FROM).toBe(TOW.strainTension);
		expect(OVERLOAD_ABOVE).toBe(TOW.overloadTension);
	});
	it("flickers only above overload, and Lite drops the flicker and the jitter but keeps the colour", () => {
		expect(beamStyle(1, false).flicker).toBe(false);
		expect(beamStyle(1.2, false).flicker).toBe(true);
		const lite = beamStyle(1.2, true);
		expect(lite.flicker).toBe(false);
		expect(lite.widthJitter).toBe(0);
		expect(lite.mainHex).toBe(BEAM_HEX.overload);
	});
	it("wears a Registry beam colour while calm; strain and overload still win (slice 7)", () => {
		const worn = beamCosmeticColours("beam_driftlings")!;
		expect(worn.mainHex).toBe("#FF5CE6");
		const calmWorn = beamStyle(0, false, worn);
		expect(calmWorn.mainHex).toBe("#FF5CE6");
		expect(calmWorn.haloHex).toBe(worn.glowHex);
		expect(calmWorn.coreHex).toBe(BEAM_HEX.core);
		expect(beamStyle(0.8, false, worn).mainHex).toBe(BEAM_HEX.strain);
		expect(beamStyle(1.2, true, worn).mainHex).toBe(BEAM_HEX.overload);
		expect(beamStyle(0, false, DEFAULT_CALM).mainHex).toBe(BEAM_HEX.main);
	});
	it("only a known beam cosmetic changes the colour", () => {
		expect(beamCosmeticColours("banner_registry") === undefined).toBe(true);
		expect(beamCosmeticColours("") === undefined).toBe(true);
		expect(beamCosmeticColours(undefined) === undefined).toBe(true);
	});
});
