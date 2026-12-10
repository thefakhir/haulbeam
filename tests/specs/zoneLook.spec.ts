// The zone look values and the Lite form (shared/look/zoneLook.ts), checked against the bible.
import { ZONE_IDS, ZONES } from "shared/content/generatedZones";
import { ART_IMAGES } from "shared/generated/art";
import { BLOOM_THRESHOLD, INTERIOR, liftedAmbient, mixHex, READABILITY, scaleHex, SKY_FACES, skyFaceKeys, withInterior, ZONE_COLOURS, zoneLook } from "shared/look/zoneLook";
import { lookForZoneAttribute, zoneAttributeAt } from "shared/zones/contract";
import { arrivalPoint, canEnter } from "shared/zones/layout";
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
	it("matches palette.json for the Ice Belt and the Rust Moon", () => {
		expect(ZONE_COLOURS.iceBelt.key).toBe("#CFEBFF");
		expect(ZONE_COLOURS.iceBelt.rim).toBe("#8FD8FF");
		expect(ZONE_COLOURS.iceBelt.fog).toBe("#12304F");
		expect(ZONE_COLOURS.rustMoon.key).toBe("#FFC9A0");
		expect(ZONE_COLOURS.rustMoon.rim).toBe("#FF7A1A");
		expect(ZONE_COLOURS.rustMoon.fog).toBe("#3A1A14");
	});
});

describe("zone looks per zone (slice 5)", (it) => {
	it("has a look for every zone in zones.json5", () => {
		for (const id of ZONE_IDS) expect(ZONE_COLOURS[ZONES[id].look] !== undefined).toBe(true);
	});
	it("gives each zone its own key, rim, ambient and fog", () => {
		const a = zoneLook("dockRing", false);
		const b = zoneLook("iceBelt", false);
		const c = zoneLook("rustMoon", false);
		for (const [x, y] of [
			[a, b],
			[b, c],
			[a, c],
		]) {
			expect(x.lighting.colorShiftTopHex !== y.lighting.colorShiftTopHex).toBe(true);
			expect(x.lighting.colorShiftBottomHex !== y.lighting.colorShiftBottomHex).toBe(true);
			expect(x.lighting.ambientHex !== y.lighting.ambientHex).toBe(true);
			expect(x.atmosphere.colorHex !== y.atmosphere.colorHex).toBe(true);
		}
		expect(c.atmosphere.colorHex).toBe("#3A1A14");
		expect(b.lighting.colorShiftBottomHex).toBe("#8FD8FF");
	});
	it("keeps the Dock Ring rig of slice 1b with the visibility pass lift", () => {
		const a = zoneLook("dockRing", false);
		const ambient = mixHex("#2A1D5E", "#C9B8FF", READABILITY.ambientLift);
		expect(a.lighting.ambientHex).toBe(ambient);
		expect(a.lighting.outdoorAmbientHex).toBe(mixHex(ambient, "#3FF0FF", 0.15));
		expect(a.atmosphere.decayHex).toBe("#34186B");
		expect(a.lighting.brightness).toBe(READABILITY.brightness);
		expect(a.lighting.exposureCompensation).toBe(READABILITY.exposureCompensation);
		expect(a.lighting.clockTime).toBe(14.5);
	});
	it("names six uploaded sky faces for every zone", () => {
		for (const zone of ["dockRing", "iceBelt", "rustMoon"] as const) {
			const keys = skyFaceKeys(zone);
			for (const face of SKY_FACES) expect(ART_IMAGES[keys[face]] !== undefined).toBe(true);
		}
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
	it("fogs with the zone fog colour, thinner than the bible's 0.3 start but still there", () => {
		expect(full.atmosphere.colorHex).toBe("#1C1045");
		expect(full.atmosphere.density).toBe(READABILITY.fogDensity);
		expect(full.atmosphere.density > 0.1 && full.atmosphere.density <= 0.3).toBe(true);
	});
	it("lifts the ambient toward the key in every zone, brighter than painted but still the zone's hue", () => {
		const luma = (hex: string) => {
			const c = [0, 1, 2].map((i) => tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0);
			return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
		};
		for (const zone of ["dockRing", "iceBelt", "rustMoon"] as const) {
			const c = ZONE_COLOURS[zone];
			const lifted = liftedAmbient(zone);
			expect(luma(lifted) > luma(c.ambient)).toBe(true);
			// Below the key, so faces turned to the key still read lighter (the visibility polish
			// moved light from the key to the ambient: 0.75 of the way, under 0.85 of the key's luma).
			expect(luma(lifted) < luma(c.key) * 0.85).toBe(true);
			expect(zoneLook(zone, false).lighting.ambientHex).toBe(lifted);
		}
		expect(READABILITY.exposureCompensation >= 0 && READABILITY.exposureCompensation <= 1).toBe(true);
	});
	it("keeps the key soft, the grade contrast low and exposure under 1, so lit near-white faces do not clip", () => {
		// The visibility polish measured 1-3% clipped pixels at key 1.8 and contrast 0.16 (home dock
		// rim, helmets); these bounds hold the values it shipped.
		expect(READABILITY.brightness <= 1.6).toBe(true);
		expect(READABILITY.gradeContrast <= 0.1).toBe(true);
		expect(READABILITY.exposureCompensation <= 1).toBe(true);
		expect(full.lighting.brightness).toBe(READABILITY.brightness);
		expect(full.lighting.environmentDiffuseScale).toBe(READABILITY.environmentDiffuseScale);
		expect(full.colorCorrection.contrast).toBe(READABILITY.gradeContrast);
	});
	it("blooms only above a threshold just under 1", () => {
		expect(full.bloom.enabled).toBe(true);
		expect(full.bloom.threshold).toBe(BLOOM_THRESHOLD);
		expect(BLOOM_THRESHOLD >= 0.9 && BLOOM_THRESHOLD < 1).toBe(true);
	});
	it("lifts saturation (bible 5.2's +10%, raised to 16% so the brighter look keeps its colour) and contrast", () => {
		expect(full.colorCorrection.saturation).toBe(READABILITY.gradeSaturation);
		expect(full.colorCorrection.saturation >= 0.1 && full.colorCorrection.saturation <= 0.2).toBe(true);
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

describe("Daily Derelict interior lift", (it) => {
	const base = zoneLook("dockRing", false);
	const inside = withInterior(base);
	it("lifts ambient and exposure and thins the fog, and leaves key, rim and bloom alone", () => {
		expect(inside.lighting.ambientHex).toBe(mixHex(base.lighting.ambientHex, INTERIOR.keyHex, INTERIOR.ambientMix));
		expect(inside.lighting.exposureCompensation).toBe(base.lighting.exposureCompensation + INTERIOR.exposureAdd);
		expect(inside.atmosphere.density).toBe(INTERIOR.fogDensity);
		expect(inside.lighting.colorShiftTopHex).toBe(base.lighting.colorShiftTopHex);
		expect(inside.lighting.colorShiftBottomHex).toBe(base.lighting.colorShiftBottomHex);
		expect(inside.bloom.threshold).toBe(BLOOM_THRESHOLD);
		expect(inside.bloom.intensity).toBe(base.bloom.intensity);
	});
	it("leans on ambient more than exposure (+0.25 exposure clipped the crate and helmet)", () => {
		expect(INTERIOR.exposureAdd <= 0.15).toBe(true);
		expect(INTERIOR.ambientMix >= 0.5).toBe(true);
		expect(inside.lighting.exposureCompensation <= 1).toBe(true);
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

describe("zone look swap (Zone attribute, server to client)", (it) => {
	it("sets the attribute to the zone a character stands in, and the client shows its look", () => {
		for (const id of ZONE_IDS) {
			const value = zoneAttributeAt(arrivalPoint(id));
			expect(value).toBe(id);
			expect(lookForZoneAttribute(value)).toBe(ZONES[id].look);
		}
	});
	it("gives each zone its own look through the attribute", () => {
		const seen = new Set<string>();
		for (const id of ZONE_IDS) {
			const look = lookForZoneAttribute(zoneAttributeAt(arrivalPoint(id)));
			expect(look !== undefined && !seen.has(look)).toBe(true);
			if (look !== undefined) seen.add(look);
		}
	});
	it("keeps the current look between zones and for an unknown value", () => {
		expect(zoneAttributeAt({ x: 0, y: 0, z: 5000 })).toBe("");
		expect(lookForZoneAttribute("")).toBe(undefined);
		expect(lookForZoneAttribute("future_zone")).toBe(undefined);
		expect(lookForZoneAttribute(undefined)).toBe(undefined);
		expect(lookForZoneAttribute(3)).toBe(undefined);
	});
	it("shows the zone a refused player is sent back to", () => {
		const back = canEnter((zone) => zone === "dock_ring", arrivalPoint("ice_belt"));
		expect(back.ok).toBe(false);
		if (!back.ok) expect(lookForZoneAttribute(zoneAttributeAt(back.sendTo))).toBe(ZONES.dock_ring.look);
	});
});
