// The look of a zone: Lighting, Atmosphere, Bloom, ColorCorrection and Sky values from the
// art bible (2.5 zone colours, 5.1 three-light rule, 5.2 fog, bloom and grade), with the Lite form.
// Pure data: ZoneLook (client) applies it to the Roblox instances. Slice 5 adds the Ice Belt and
// Rust Moon colours and the sky faces; every zone shares the same light rig, only the colours
// and the sky change, so the Dock Ring look is the same as in slice 1b.
//
// How the three lights map onto Roblox Lighting:
//   key      the sun direction (ClockTime, GeographicLatitude: upper front-left) tinted by
//            ColorShift_Top, which colours surfaces facing the sun;
//   rim      ColorShift_Bottom, which colours surfaces facing away from the sun (the bible puts
//            the rim behind and to the right), plus coloured lights near neon (in the models);
//   ambient  Ambient and OutdoorAmbient: the zone ambient lifted toward the key (READABILITY), so
//            shadows stay coloured and readable on a small, dim phone screen, never black.
// The visibility pass measured the game too dark to read (average frame luma 26-79 of 255) and
// lifted ambient and exposure, thinned the fog and firmed up the grade. The visibility polish then
// moved light from the key to the ambient (key 1.8 -> 1.5, ambient lift 0.6 -> 0.75, diffuse
// 0.6 -> 0.8, exposure 0.7 -> 0.85) and softened the grade contrast (0.16 -> 0.08): the mean
// rises while faces turned to the key no longer clip. With the paint ceiling (shared/art/style
// PAINT_CEILING) the normal Studio views measure about 80-100 mean luma at full quality, with
// under 0.3% of pixels at 250 or above (the home dock rim and helmets clipped 1-3% before).
// READABILITY holds the numbers; the PR that changed them has the before/after table.

import type { ZoneLookId } from "shared/content/generatedZones";
import type { ArtImageKey } from "shared/generated/art";

/** A zone's look id (camelCase, as in palette.json and zones.json5 `look`). */
export type ZoneId = ZoneLookId;

/** The six sky faces, as Roblox Sky property suffixes. */
export const SKY_FACES = ["Bk", "Dn", "Ft", "Lf", "Rt", "Up"] as const;
export type SkyFace = (typeof SKY_FACES)[number];

/** The uploaded image key of each sky face of a zone (art.json5 names them sky_<look>_<face>). */
export function skyFaceKeys(zone: ZoneId): { readonly [F in SkyFace]: ArtImageKey } {
	return {
		Bk: `sky_${zone}_Bk` as ArtImageKey,
		Dn: `sky_${zone}_Dn` as ArtImageKey,
		Ft: `sky_${zone}_Ft` as ArtImageKey,
		Lf: `sky_${zone}_Lf` as ArtImageKey,
		Rt: `sky_${zone}_Rt` as ArtImageKey,
		Up: `sky_${zone}_Up` as ArtImageKey,
	};
}

export interface ZoneColours {
	readonly key: string;
	readonly rim: string;
	readonly ambient: string;
	readonly fog: string;
	readonly accent: string;
	readonly skyTop: string;
	readonly skyHorizon: string;
}

/** Copied from art/design/palette.json zones (palette.json wins on conflict; a spec checks a few). */
export const ZONE_COLOURS: { readonly [K in ZoneId]: ZoneColours } = {
	dockRing: {
		key: "#C9B8FF",
		rim: "#3FF0FF",
		ambient: "#2A1D5E",
		fog: "#1C1045",
		accent: "#FFB02E",
		skyTop: "#05030D",
		skyHorizon: "#34186B",
	},
	iceBelt: {
		key: "#CFEBFF",
		rim: "#8FD8FF",
		ambient: "#16304F",
		fog: "#12304F",
		accent: "#BFEFFF",
		skyTop: "#030A14",
		skyHorizon: "#1B4A73",
	},
	rustMoon: {
		key: "#FFC9A0",
		rim: "#FF7A1A",
		ambient: "#3B1D1A",
		fog: "#3A1A14",
		accent: "#D9703A",
		skyTop: "#0D0507",
		skyHorizon: "#6B2A1C",
	},
};

export interface ZoneLookValues {
	readonly lighting: {
		readonly ambientHex: string;
		readonly outdoorAmbientHex: string;
		readonly colorShiftTopHex: string;
		readonly colorShiftBottomHex: string;
		readonly brightness: number;
		/** Lighting.ExposureCompensation (stops). */
		readonly exposureCompensation: number;
		readonly clockTime: number;
		readonly geographicLatitude: number;
		readonly environmentDiffuseScale: number;
		readonly environmentSpecularScale: number;
		readonly globalShadows: boolean;
	};
	readonly atmosphere: {
		readonly colorHex: string;
		readonly decayHex: string;
		readonly density: number;
		readonly offset: number;
		readonly glare: number;
		readonly haze: number;
	};
	readonly bloom: { readonly enabled: boolean; readonly intensity: number; readonly size: number; readonly threshold: number };
	readonly colorCorrection: {
		readonly enabled: boolean;
		readonly brightness: number;
		readonly contrast: number;
		readonly saturation: number;
		readonly tintHex: string;
	};
	readonly sky: { readonly starCount: number; readonly celestialBodiesShown: boolean };
	/** Glass parts in Lite mode become this flat colour (bible 3.3). */
	readonly liteGlassHex: string;
}

/** Scales a #RRGGBB colour by f (0..1), rounding each channel. */
export function scaleHex(hex: string, f: number): string {
	const out = new Array<string>();
	for (let i = 0; i < 3; i++) {
		const v = tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
		const c = math.clamp(math.floor(v * f + 0.5), 0, 255);
		out.push(string.format("%02X", c));
	}
	return "#" + out.join("");
}

/** Mixes two #RRGGBB colours: t = 0 gives a, t = 1 gives b. */
export function mixHex(a: string, b: string, t: number): string {
	const out = new Array<string>();
	for (let i = 0; i < 3; i++) {
		const va = tonumber(a.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
		const vb = tonumber(b.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
		const c = math.clamp(math.floor(va + (vb - va) * t + 0.5), 0, 255);
		out.push(string.format("%02X", c));
	}
	return "#" + out.join("");
}

/**
 * The readability lift of the visibility pass (bible 5.1 and 5.2). `ambientLift` moves the
 * ambient toward the key colour (0 = the zone ambient as painted); the rest are Lighting,
 * Atmosphere and ColorCorrection values. Bloom keeps its threshold, so painted surfaces still
 * never bloom.
 */
export const READABILITY = {
	ambientLift: 0.75,
	// The key (Lighting.Brightness) is kept low: near-white hull facing the key clipped once
	// exposure rose. The lift comes from ambient, environment diffuse and exposure instead.
	brightness: 1.5,
	exposureCompensation: 0.85,
	environmentDiffuseScale: 0.8,
	fogDensity: 0.24,
	haze: 0.8,
	gradeBrightness: 0.02,
	// Soft: a firmer contrast pushed lit near-white faces over the top.
	gradeContrast: 0.08,
	gradeSaturation: 0.16,
} as const;

/** The zone ambient after the readability lift. */
export function liftedAmbient(zone: ZoneId): string {
	const c = ZONE_COLOURS[zone];
	return mixHex(c.ambient, c.key, READABILITY.ambientLift);
}

/** Bloom threshold just under 1, so painted surfaces never bloom and Glow and the beam do (bible 5.2). */
export const BLOOM_THRESHOLD = 0.95;

export function zoneLook(zone: ZoneId, lite: boolean): ZoneLookValues {
	const c = ZONE_COLOURS[zone];
	const ambient = liftedAmbient(zone);
	const r = READABILITY;
	return {
		lighting: {
			// Ambient never black: the lifted zone ambient, and outdoor ambient leaning to the rim.
			ambientHex: ambient,
			outdoorAmbientHex: mixHex(ambient, c.rim, 0.15),
			colorShiftTopHex: c.key,
			colorShiftBottomHex: c.rim,
			brightness: r.brightness,
			exposureCompensation: r.exposureCompensation,
			// Permanent night with the sun (the key) up front-left at about 45 degrees.
			clockTime: 14.5,
			geographicLatitude: 40,
			environmentDiffuseScale: r.environmentDiffuseScale,
			environmentSpecularScale: 0.6,
			// Lite drops the costliest light work; shadows also switch off below quality 4 anyway.
			globalShadows: !lite,
		},
		atmosphere: {
			colorHex: c.fog,
			decayHex: c.skyHorizon,
			// Bible 5.2 started at 0.3; thinned so the dark fog does not swallow the mid distance.
			density: r.fogDensity,
			offset: 0.1,
			glare: lite ? 0 : 0.2,
			haze: r.haze,
		},
		bloom: { enabled: !lite, intensity: 0.6, size: 24, threshold: BLOOM_THRESHOLD },
		colorCorrection: { enabled: true, brightness: r.gradeBrightness, contrast: r.gradeContrast, saturation: r.gradeSaturation, tintHex: "#FFFFFF" },
		sky: { starCount: 3000, celestialBodiesShown: false },
		liteGlassHex: "#0E0824",
	};
}

/**
 * The Daily Derelict course is an open-topped hull interior far from the zones, with 12-stud
 * walls that put most of the floor in shade. While a run is on, this client lifts the look:
 * ambient toward the Derelict Hull key (bible 2.5, #9FB4C8), a little more exposure, and almost
 * no fog, so every room reads on a phone. Bloom and its threshold do not change. The lift leans on
 * ambient rather than exposure: +0.25 exposure clipped the crate's top and the runner's helmet.
 */
export const INTERIOR = {
	keyHex: "#9FB4C8",
	ambientMix: 0.6,
	exposureAdd: 0.1,
	fogDensity: 0.05,
} as const;

/** A zone look with the Daily Derelict interior lift on top. */
export function withInterior(values: ZoneLookValues): ZoneLookValues {
	const l = values.lighting;
	return {
		...values,
		lighting: {
			...l,
			ambientHex: mixHex(l.ambientHex, INTERIOR.keyHex, INTERIOR.ambientMix),
			outdoorAmbientHex: mixHex(l.outdoorAmbientHex, INTERIOR.keyHex, INTERIOR.ambientMix),
			exposureCompensation: l.exposureCompensation + INTERIOR.exposureAdd,
		},
		atmosphere: { ...values.atmosphere, density: math.min(values.atmosphere.density, INTERIOR.fogDensity) },
	};
}
