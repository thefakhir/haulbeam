// The zone look values and the Lite form (shared/look/zoneLook.ts), checked against the bible.
import { BLOOM_THRESHOLD, mixHex, scaleHex, ZONE_COLOURS, zoneLook } from "shared/look/zoneLook";
import { describe, expect } from "./harness";

describe("ZONE_COLOURS", (it) => {
	it("matches palette.json for the Dock Ring", () => {
		const c = ZONE_COLOURS.dockRing;
		expect(c.key).toBe("#C9B8FF");
		expect(c.rim).toBe("#3FF0FF");
		expect(c.ambient).toBe("#2A1D5E");
		expect(c.fog).toBe("#1C1045");
		expect(c.skyHorizon).toBe("#34186B");
	});
});

describe("zoneLook", (it) => {
	const full = zoneLook("dockRing", false);
	const lite = zoneLook("dockRing", true);
	it("tints sun-facing surfaces with the key and the far side with the rim (three-light rule)", () => {
		expect(full.lighting.colorShiftTopHex).toBe("#C9B8FF");
		expect(full.lighting.colorShiftBottomHex).toBe("#3FF0FF");
	});
	it("never uses a black ambient", () => {
		expect(full.lighting.ambientHex !== "#000000").toBe(true);
		expect(full.lighting.outdoorAmbientHex !== "#000000").toBe(true);
	});
	it("fogs with the zone fog colour at about 0.3 density", () => {
		expect(full.atmosphere.colorHex).toBe("#1C1045");
		expect(math.abs(full.atmosphere.density - 0.3) < 1e-9).toBe(true);
	});
	it("blooms only above a threshold just under 1", () => {
		expect(full.bloom.enabled).toBe(true);
		expect(full.bloom.threshold).toBe(BLOOM_THRESHOLD);
		expect(BLOOM_THRESHOLD >= 0.9 && BLOOM_THRESHOLD < 1).toBe(true);
	});
	it("lifts saturation by 10% and contrast slightly (bible 5.2)", () => {
		expect(math.abs(full.colorCorrection.saturation - 0.1) < 1e-9).toBe(true);
		expect(full.colorCorrection.contrast > 0).toBe(true);
	});
	it("hides the sun and moon: the planet is the visual sun", () => {
		expect(full.sky.celestialBodiesShown).toBe(false);
	});
	it("drops Bloom in Lite mode and keeps the colours", () => {
		expect(lite.bloom.enabled).toBe(false);
		expect(lite.lighting.colorShiftTopHex).toBe(full.lighting.colorShiftTopHex);
		expect(lite.atmosphere.colorHex).toBe(full.atmosphere.colorHex);
	});
	it("gives Lite a flat dark glass colour", () => {
		expect(lite.liteGlassHex).toBe("#0E0824");
	});
});

describe("hex helpers", (it) => {
	it("scales a colour", () => {
		expect(scaleHex("#C9B8FF", 0.25)).toBe("#322E40");
		expect(scaleHex("#C9B8FF", 1)).toBe("#C9B8FF");
		expect(scaleHex("#808080", 0)).toBe("#000000");
	});
	it("mixes two colours", () => {
		expect(mixHex("#000000", "#FFFFFF", 0.5)).toBe("#808080");
		expect(mixHex("#2A1D5E", "#3FF0FF", 0)).toBe("#2A1D5E");
		expect(mixHex("#2A1D5E", "#3FF0FF", 1)).toBe("#3FF0FF");
	});
});
