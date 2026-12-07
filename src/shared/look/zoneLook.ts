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
//   ambient  Ambient and OutdoorAmbient at about 0.25x the key, never black.
// The values below are starting points from the bible; the final tuning happens by eye in the
// Windows play test against the mockup (bible 5.2 says the same).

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

/** Bloom threshold just under 1, so painted surfaces never bloom and Glow and the beam do (bible 5.2). */
export const BLOOM_THRESHOLD = 0.95;

export function zoneLook(zone: ZoneId, lite: boolean): ZoneLookValues {
	const c = ZONE_COLOURS[zone];
	return {
		lighting: {
			// Ambient never black: the zone ambient itself, and outdoor ambient leaning to the rim.
			ambientHex: c.ambient,
			outdoorAmbientHex: mixHex(c.ambient, c.rim, 0.15),
			colorShiftTopHex: c.key,
			colorShiftBottomHex: c.rim,
			brightness: 2,
			// Permanent night with the sun (the key) up front-left at about 45 degrees.
			clockTime: 14.5,
			geographicLatitude: 40,
			environmentDiffuseScale: 0.4,
			environmentSpecularScale: 0.6,
			// Lite drops the costliest light work; shadows also switch off below quality 4 anyway.
			globalShadows: !lite,
		},
		atmosphere: {
			colorHex: c.fog,
			decayHex: c.skyHorizon,
			// Bible 5.2: about 0.3, so things 300 studs away are well fogged. Tune in engine.
			density: 0.3,
			offset: 0.1,
			glare: lite ? 0 : 0.2,
			haze: 1.2,
		},
		bloom: { enabled: !lite, intensity: 0.6, size: 24, threshold: BLOOM_THRESHOLD },
		colorCorrection: { enabled: true, brightness: 0, contrast: 0.06, saturation: 0.1, tintHex: "#FFFFFF" },
		sky: { starCount: 3000, celestialBodiesShown: false },
		liteGlassHex: "#0E0824",
	};
}
