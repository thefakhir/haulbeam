// The space backdrop around the zones, beyond the painted sky: a far black hole with a slowly
// turning accretion disk, occasional streaking stars and slow far debris. Pure data and maths:
// SpaceBackdrop (client) builds and moves the instances. Lite mode shows the sky faces only.
//
// Directions use the same axes as the sky painter (art/src/environment/backdrop.py): azimuth 0
// is +Z (the side the wrecks drift in from), +90 is +X; elevation is up from the horizon.
// Colours come from art/design/palette.json: the black hole is the Void Edge violet and white
// (it foreshadows that zone), streaks are star white leaning to the zone key. Nothing here uses
// the beam cyan or the gold of the Meteor Shower weather, so neither signal gets a look-alike.

import type { ZoneId } from "./zoneLook";
import { ZONE_COLOURS, mixHex } from "./zoneLook";

export interface Dir {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/** A unit direction from azimuth and elevation in degrees (see the axes above). */
export function skyDirection(azDeg: number, elDeg: number): Dir {
	const a = math.rad(azDeg);
	const e = math.rad(elDeg);
	return { x: math.sin(a) * math.cos(e), y: math.sin(e), z: math.cos(a) * math.cos(e) };
}

/** The diameter in studs that looks `deg` degrees wide from `distance` studs away. */
export function studsForAngle(deg: number, distance: number): number {
	return 2 * distance * math.tan(math.rad(deg) / 2);
}

/** Palette colours the backdrop uses (palette.json). */
export const BACKDROP_COLOURS = {
	star: "#EAF2FF",
	voidKey: "#B79CFF",
	voidAccent: "#F2ECFF",
	white: "#FFFFFF",
} as const;

export interface BlackHoleLook {
	readonly azDeg: number;
	readonly elDeg: number;
	/** Angular diameter of the disk sprite. */
	readonly sizeDeg: number;
	/** How far the disk plane leans toward the viewer (0 = edge on). */
	readonly tiltDeg: number;
	/** Roll of the disk around the view line. */
	readonly rollDeg: number;
	/** Disk spin, degrees per second. Slow: it is far away. */
	readonly spinDegPerSec: number;
	/** Multiplies the sprites (ImageColor3); white keeps the rendered colours. */
	readonly tintHex: string;
}

export interface StreakLook {
	readonly colourHex: string;
	/** Mean seconds between streaks; the gap is drawn from an exponential and clamped. */
	readonly meanGapSec: number;
	readonly minGapSec: number;
	readonly maxGapSec: number;
	/** At most this many on screen at once; also the pool size. */
	readonly maxActive: number;
}

export interface DebrisSpot {
	/** World position of the piece's pivot. */
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly scale: number;
	/** Tumble speed, degrees per second, and the bob amplitude in studs. */
	readonly spinDegPerSec: number;
	readonly bob: number;
	/** Phase offset so pieces do not move in step. */
	readonly phase: number;
}

export interface BackdropLook {
	readonly blackHole: BlackHoleLook | undefined;
	readonly streaks: StreakLook | undefined;
}

/** Where the black hole sits: camera-anchored this far out, so it never shows parallax. */
export const BLACK_HOLE_DISTANCE = 900;
/** Streaks run on a sphere this far from the camera. */
export const STREAK_DISTANCE = 850;
/** Debris pieces, all zones together (pool size and budget). */
export const DEBRIS_MAX = 18;

const BLACK_HOLE: Omit<BlackHoleLook, "tintHex"> = {
	azDeg: 32,
	elDeg: 21,
	sizeDeg: 13,
	tiltDeg: 16,
	rollDeg: -14,
	spinDegPerSec: 4,
};

/**
 * The backdrop for a zone. The black hole is one far object, so every zone sees it in the same
 * place; only its tint leans to the zone's key light, so each zone keeps its colour. Lite mode
 * returns nothing: the sky faces alone.
 */
export function backdropLook(zone: ZoneId, lite: boolean): BackdropLook {
	if (lite) return { blackHole: undefined, streaks: undefined };
	const key = ZONE_COLOURS[zone].key;
	return {
		blackHole: { ...BLACK_HOLE, tintHex: zone === "dockRing" ? BACKDROP_COLOURS.white : mixHex("#FFFFFF", key, 0.45) },
		streaks: {
			colourHex: mixHex(BACKDROP_COLOURS.star, key, 0.25),
			meanGapSec: 6,
			minGapSec: 2.5,
			maxGapSec: 16,
			maxActive: 2,
		},
	};
}

/** Disk rotation in degrees after `t` seconds, kept in [0, 360). */
export function diskAngle(t: number, spinDegPerSec: number): number {
	const a = (t * spinDegPerSec) % 360;
	return a < 0 ? a + 360 : a;
}

/** Seconds to the next streak from a uniform draw u in [0, 1): exponential, then clamped. */
export function nextStreakGap(u: number, look: StreakLook): number {
	const safe = math.clamp(u, 0, 0.999999);
	const gap = -look.meanGapSec * math.log(1 - safe);
	return math.clamp(gap, look.minGapSec, look.maxGapSec);
}

/** May one more streak start? Never above the cap. */
export function canStartStreak(active: number, look: StreakLook | undefined): boolean {
	return look !== undefined && active < look.maxActive;
}

export interface StreakPath {
	readonly from: Dir;
	readonly to: Dir;
	readonly durationSec: number;
	/** Length of the bright streak, in studs at STREAK_DISTANCE. */
	readonly lengthStuds: number;
}

/**
 * A streak from four uniform draws: it starts high in the sky (elevation 25 to 70 degrees) and
 * falls 18 to 30 degrees at a slant, so it never crosses the deck or the dock at eye level.
 */
export function streakPath(u1: number, u2: number, u3: number, u4: number): StreakPath {
	const az = u1 * 360;
	const el = 25 + u2 * 45;
	const sweep = 18 + u3 * 12;
	const side = u4 < 0.5 ? -1 : 1;
	const toEl = math.max(el - sweep * 0.5, 12);
	const toAz = az + side * sweep * 0.87;
	return {
		from: skyDirection(az, el),
		to: skyDirection(toAz, toEl),
		durationSec: 0.8 + u3 * 0.7,
		lengthStuds: 26 + u2 * 20,
	};
}

/** Normalised linear blend of two unit directions (good enough for arcs under 40 degrees). */
export function blendDir(a: Dir, b: Dir, t: number): Dir {
	const x = a.x + (b.x - a.x) * t;
	const y = a.y + (b.y - a.y) * t;
	const z = a.z + (b.z - a.z) * t;
	const m = math.sqrt(x * x + y * y + z * z);
	return m > 0 ? { x: x / m, y: y / m, z: z / m } : a;
}

/** Opacity over a streak's life: fades in and out, brightest in the middle (0 = invisible). */
export function streakAlpha(t: number): number {
	if (t <= 0 || t >= 1) return 0;
	return math.sin(t * math.pi) ** 0.6;
}

/** One zone's strip of far debris: the zone's own model keys and the z range of its stretch. */
export interface DebrisBand {
	readonly zone: ZoneId;
	readonly keys: ReadonlyArray<string>;
	readonly zMin: number;
	readonly zMax: number;
}

/** Zone boxes span x in [-200, 200]; debris keeps at least 120 studs outside them. */
export const DEBRIS_MIN_SIDE = 320;
export const DEBRIS_MAX_SIDE = 560;

/** A small deterministic generator (an LCG), so every client places the debris the same way. */
export function lcg(seed: number): () => number {
	let s = seed % 2147483647;
	if (s <= 0) s += 2147483646;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

/**
 * Debris spots for the bands: `perBand` pieces each, alternating sides, out beyond the zone boxes
 * (|x| from DEBRIS_MIN_SIDE to DEBRIS_MAX_SIDE), from 100 below to 160 above the deck. The total
 * never exceeds DEBRIS_MAX.
 */
export function debrisSpots(bands: ReadonlyArray<DebrisBand>, perBand: number, seed: number): Array<DebrisSpot & { key: string; zone: ZoneId }> {
	const rand = lcg(seed);
	const out = new Array<DebrisSpot & { key: string; zone: ZoneId }>();
	for (const band of bands) {
		for (let i = 0; i < perBand; i++) {
			if (out.size() >= DEBRIS_MAX) return out;
			const side = i % 2 === 0 ? -1 : 1;
			const dist = DEBRIS_MIN_SIDE + rand() * (DEBRIS_MAX_SIDE - DEBRIS_MIN_SIDE);
			const zSpan = band.zMax - band.zMin;
			out.push({
				key: band.keys[i % band.keys.size()],
				zone: band.zone,
				x: side * dist,
				y: -100 + rand() * 260,
				z: band.zMin + ((i + rand()) / perBand) * zSpan,
				scale: 3 + rand() * 3,
				spinDegPerSec: 1 + rand() * 2.5,
				bob: 2 + rand() * 4,
				phase: rand() * math.pi * 2,
			});
		}
	}
	return out;
}
