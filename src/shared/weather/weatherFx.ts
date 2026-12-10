// What each weather shows on screen (art bible 5.4) and how much of it, per graphics tier. Pure
// data and maths: client/controllers/WeatherFx.ts builds it. Weather used to be invisible in
// play (meteors 160 studs above the camera, a faint tint on one edge), so every weather now has
// a signature that reads on a small phone screen:
//   Cryo Drift     ice motes in front of the camera and a frost glow at the top and bottom edges
//   Ion Storm      blue arcs in view every 1-2.5 s, each held about 0.6 s and fading out (so a
//                  still frame catches them), with a quick blue screen flash
//   Meteor Shower  gold meteors with trails crossing the view at 30 degrees, a faint gold glow up top
//   Solar Flare    a warm wash over the whole view, strongest from the upper left (where the key
//                  light comes from), a flare and lens ghosts, a warm grade that pulses slowly
//                  and stronger bloom
//   Void Eclipse   purple motes and a purple glow at the screen edges
// Tiers: "full", "low" (the player's saved graphics quality is 1-3, or a phone on Automatic
// quality: fewer meteors and motes), and
// "lite" (Lite mode: no particles, no arcs; the screen overlays and at most two meteors remain,
// since they cost one frame and a few anchored parts). Nothing here changes gameplay.
// Pure: no Roblox services.
import type { WeatherId } from "shared/content/generatedWeather";

export type FxTier = "full" | "low" | "lite";

/** Saved graphics quality at or below this (1..10; 0 is Automatic) counts as low. */
export const LOW_QUALITY_MAX = 3;

/**
 * Picks the tier: Lite wins, then a low saved graphics quality. Automatic (0) counts as full, except
 * on a phone: Roblox does not tell a script the level Automatic picked, and phones run it low, so a
 * phone on Automatic gets the low tier (before this it only scaled down through Lite's automatic
 * switch). A phone with a saved quality above LOW_QUALITY_MAX keeps the full tier.
 */
export function fxTier(lite: boolean, savedQuality: number, phone = false): FxTier {
	if (lite) return "lite";
	if (savedQuality >= 1 && savedQuality <= LOW_QUALITY_MAX) return "low";
	if (savedQuality === 0 && phone) return "low";
	return "full";
}

export type OverlayKind = "flare" | "frost" | "vignette" | "topGlow";

export interface WeatherFxPlan {
	/** Meteors in view: at most `maxActive` at once, a new one every gapMin..gapMax seconds. */
	readonly meteors?: { readonly maxActive: number; readonly gapMin: number; readonly gapMax: number };
	/** Motes in a box in front of the camera (particles a second, size in studs). */
	readonly motes?: { readonly rate: number; readonly size: number; readonly speed: number };
	/** Arcs in view: a burst of `perBurst` arcs every gapMin..gapMax seconds, with a screen flash. */
	readonly arcs?: { readonly perBurst: number; readonly gapMin: number; readonly gapMax: number; readonly width: number };
	/** The screen overlay: its kind and how strong it is at its strongest (0..1 opacity). */
	readonly overlay?: { readonly kind: OverlayKind; readonly strength: number };
	/** Ion Storm's flash on each burst (0..1 opacity at its peak). */
	readonly flash?: number;
}

/** Hard caps on one client, whatever the tier (a spec checks every plan against them). */
export const FX_BUDGET = {
	meteors: 5,
	moteRate: 40,
	arcsPerBurst: 2,
	overlayStrength: 0.6,
} as const;

const PLANS: { readonly [W in WeatherId]: { readonly [T in FxTier]: WeatherFxPlan } } = {
	clear: { full: {}, low: {}, lite: {} },
	cryo_drift: {
		full: { motes: { rate: 36, size: 0.8, speed: 2.5 }, overlay: { kind: "frost", strength: 0.45 } },
		low: { motes: { rate: 16, size: 0.9, speed: 2.5 }, overlay: { kind: "frost", strength: 0.45 } },
		lite: { overlay: { kind: "frost", strength: 0.45 } },
	},
	ion_storm: {
		full: { arcs: { perBurst: 2, gapMin: 1, gapMax: 2.5, width: 1.6 }, flash: 0.22, overlay: { kind: "vignette", strength: 0.25 } },
		low: { arcs: { perBurst: 1, gapMin: 1.5, gapMax: 3, width: 1.6 }, flash: 0.22, overlay: { kind: "vignette", strength: 0.25 } },
		lite: { flash: 0.18, overlay: { kind: "vignette", strength: 0.25 } },
	},
	meteor_shower: {
		full: { meteors: { maxActive: 5, gapMin: 0.35, gapMax: 0.9 }, overlay: { kind: "topGlow", strength: 0.3 } },
		low: { meteors: { maxActive: 3, gapMin: 0.6, gapMax: 1.3 }, overlay: { kind: "topGlow", strength: 0.3 } },
		lite: { meteors: { maxActive: 2, gapMin: 0.9, gapMax: 1.8 }, overlay: { kind: "topGlow", strength: 0.3 } },
	},
	solar_flare: {
		full: { overlay: { kind: "flare", strength: 0.6 } },
		low: { overlay: { kind: "flare", strength: 0.6 } },
		lite: { overlay: { kind: "flare", strength: 0.55 } },
	},
	void_eclipse: {
		full: { motes: { rate: 18, size: 0.7, speed: 1 }, overlay: { kind: "vignette", strength: 0.45 } },
		low: { motes: { rate: 8, size: 0.8, speed: 1 }, overlay: { kind: "vignette", strength: 0.45 } },
		lite: { overlay: { kind: "vignette", strength: 0.45 } },
	},
};

export function weatherFxPlan(weather: WeatherId, tier: FxTier): WeatherFxPlan {
	return PLANS[weather][tier];
}

// ---- Solar Flare wash -----------------------------------------------------------------------

/**
 * The Solar Flare's screen wash and grade pulse. The wash is a gradient from the upper left (the
 * key side) that keeps a floor across the far corner, so the whole view reads warm, not only one
 * corner. Opacity at each stop is a share of the overlay strength. The grade pulse is a warm tint
 * on a camera ColorCorrection, between tintMin and tintMax of the way from white to the flare
 * colour, once per periodSeconds; with the static grade of weatherLook (gradeMix) it stays within
 * MAX_GRADE_MIX (a spec checks), so bot colours stay readable.
 */
export const FLARE_WASH = {
	/** [position 0..1 along the gradient, share of the strength] */
	stops: [
		[0, 1],
		[0.45, 0.5],
		[1, 0.25],
	] as ReadonlyArray<readonly [number, number]>,
	tintMin: 0,
	tintMax: 0.06,
	brightnessMax: 0.02,
	periodSeconds: 3,
} as const;

/** The wash gradient's transparency keypoints for an overlay strength (0 opaque, 1 clear). */
export function flareWashKeypoints(strength: number): Array<[number, number]> {
	return FLARE_WASH.stops.map(([t, share]) => [t, 1 - strength * share] as [number, number]);
}

/** The grade pulse at a time: tint share (0..1 from white to the flare colour) and brightness. */
export function flarePulse(seconds: number): { tint: number; brightness: number } {
	const k = 0.5 + 0.5 * math.sin((seconds * 2 * math.pi) / FLARE_WASH.periodSeconds);
	return { tint: FLARE_WASH.tintMin + (FLARE_WASH.tintMax - FLARE_WASH.tintMin) * k, brightness: FLARE_WASH.brightnessMax * k };
}

// ---- Ion Storm arcs -------------------------------------------------------------------------

/**
 * How an arc burst plays (seconds): it flickers in two shapes, holds, then fades out. About 0.6 s
 * on screen in all, so a still frame or a phone glance catches it (0.35 s with no fade read as
 * nothing in stills).
 */
export const ARC_TIMING = { flicker: 0.08, settle: 0.12, hold: 0.15, fade: 0.25 } as const;

// ---- Meteor paths ---------------------------------------------------------------------------

/** A meteor's flight in camera space (x right, y up, z toward the viewer; the view looks along -z). */
export interface MeteorPath {
	readonly start: { readonly x: number; readonly y: number; readonly z: number };
	/** Studs a second. */
	readonly velocity: { readonly x: number; readonly y: number; readonly z: number };
	readonly seconds: number;
}

/** Meteors fly at this distance from the camera (studs): past the player, before the fog thickens. */
export const METEOR_NEAR = 90;
export const METEOR_FAR = 150;
/** Angle below horizontal, on screen (bible 5.4: "crossing the sky at 30 degrees"). */
export const METEOR_ANGLE_DEG = 30;

/**
 * One meteor's path from four uniform numbers in [0, 1): distance, where it crosses, how long it
 * takes, and which way it goes. The whole streak stays inside the view (vertical field of view
 * `fovYDeg`, width over height `aspect`), in its upper part, so it crosses the sky above the
 * player rather than the HUD at the bottom.
 */
export function meteorPath(u1: number, u2: number, u3: number, u4: number, fovYDeg: number, aspect: number): MeteorPath {
	const d = METEOR_NEAR + (METEOR_FAR - METEOR_NEAR) * u1;
	const hy = d * math.tan(math.rad(fovYDeg) / 2);
	const hx = hy * aspect;
	const a = math.rad(METEOR_ANGLE_DEG);
	const side = u4 < 0.5 ? 1 : -1;
	const dx = math.cos(a) * side;
	const dy = -math.sin(a);
	// The streak's length on screen: most of the view's width, but short enough to fit its height band.
	const length = math.min(hx * 1.1, (hy * 0.8) / math.sin(a));
	// Its midpoint: across the middle of the view, in the upper part of it.
	const midX = (u2 - 0.5) * (2 * hx - math.abs(dx) * length) * 0.9;
	const midY = hy * 0.4;
	const seconds = 0.9 + 0.5 * u3;
	const speed = length / seconds;
	return {
		start: { x: midX - (dx * length) / 2, y: midY - (dy * length) / 2, z: -d },
		velocity: { x: dx * speed, y: dy * speed, z: 0 },
		seconds,
	};
}

/** Whether a camera-space point is inside the view (with a margin of `margin` of each half-size). */
export function inView(p: { x: number; y: number; z: number }, fovYDeg: number, aspect: number, margin = 0): boolean {
	if (p.z >= 0) return false;
	const hy = -p.z * math.tan(math.rad(fovYDeg) / 2) * (1 - margin);
	const hx = hy * aspect;
	return math.abs(p.x) <= hx && math.abs(p.y) <= hy;
}
