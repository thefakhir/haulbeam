// How a weather changes the zone look (art bible 5.4): it tints the rim and the fog only, and
// never moves the key colour by more than 20%, so bot colours stay readable. A pure modifier of
// the zone look values (shared/look/zoneLook.ts); ZoneLook applies the result, so a zone change or
// a Lite toggle during a weather keeps the tint. The particle effects (ice motes, ion arcs,
// meteor streaks, the flare wash) are client/controllers/WeatherFx.ts, off in Lite.
//
// Void Eclipse: the bible asks for the key to drop to 40%, but the 20% rule wins (it protects
// the bot colours); the eclipse dims the key by exactly the 20% allowed and leans on a strong
// purple rim and fog instead.
// Pure: no Roblox services.
import type { WeatherId } from "shared/content/generatedWeather";
import { ZoneLookValues, mixHex, scaleHex } from "shared/look/zoneLook";
import { weatherOf } from "./schedule";

/** The most a weather may change any channel of the key colour, as a share of its value. */
export const MAX_KEY_CHANGE = 0.2;

export interface WeatherTint {
	/** How far the rim moves toward the weather colour (0..1). */
	readonly rimMix: number;
	/** How far the fog moves toward the weather colour (0..1). */
	readonly fogMix: number;
	/** Fog brightness factor after the mix (Cryo Drift brightens it 10%). */
	readonly fogScale: number;
	/** Key colour factor (1 = unchanged); kept within 1 +- MAX_KEY_CHANGE. */
	readonly keyScale: number;
}

const NO_TINT: WeatherTint = { rimMix: 0, fogMix: 0, fogScale: 1, keyScale: 1 };

/** The tint of each weather. Starting values, to tune by eye in the Windows play test. */
const TINTS: { readonly [K in WeatherId]: WeatherTint } = {
	clear: NO_TINT,
	cryo_drift: { rimMix: 0.35, fogMix: 0.15, fogScale: 1.1, keyScale: 1 },
	ion_storm: { rimMix: 0.45, fogMix: 0.15, fogScale: 1, keyScale: 1 },
	meteor_shower: { rimMix: 0.35, fogMix: 0.12, fogScale: 1, keyScale: 1 },
	solar_flare: { rimMix: 0.5, fogMix: 0.2, fogScale: 1.05, keyScale: 1 },
	void_eclipse: { rimMix: 0.6, fogMix: 0.3, fogScale: 0.9, keyScale: 1 - MAX_KEY_CHANGE },
};

export function weatherTint(weather: WeatherId): WeatherTint {
	return TINTS[weather];
}

/** The zone look under a weather: rim and fog tinted, the key at most 20% darker. Clear returns it unchanged. */
export function withWeather(values: ZoneLookValues, weather: WeatherId): ZoneLookValues {
	const color = weatherOf(weather).colorHex;
	const tint = TINTS[weather];
	if (color === undefined || tint === NO_TINT) return values;
	const keyScale = math.clamp(tint.keyScale, 1 - MAX_KEY_CHANGE, 1 + MAX_KEY_CHANGE);
	return {
		...values,
		lighting: {
			...values.lighting,
			colorShiftTopHex: scaleHex(values.lighting.colorShiftTopHex, keyScale),
			colorShiftBottomHex: mixHex(values.lighting.colorShiftBottomHex, color, tint.rimMix),
		},
		atmosphere: {
			...values.atmosphere,
			colorHex: scaleHex(mixHex(values.atmosphere.colorHex, color, tint.fogMix), tint.fogScale),
		},
	};
}
