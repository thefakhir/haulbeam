// Deterministic wreck drift path. Pure: no Roblox APIs, so it runs in Lune specs.
//
// The server keeps a logical table of wrecks and never moves a drifting wreck frame by frame.
// Each client animates the drift itself from the same spec and Workspace:GetServerTimeNow(),
// and the server calls the same function to know where a wreck is when a player locks it.
//
// Path: the wreck glides from `from` to `to` over `travelSeconds` with an ease-out, then keeps
// hovering at `to` (with `from` equal to `to` it just sways around its spawn point). On top of
// that it sways on three axes. The sway's amplitudes, periods and phases come from the seed
// within the spec's amplitude and period, and its size grows with the ease, so the wreck
// starts exactly at `from`.

import { add, lerp, Vec3 } from "./vec";

export interface DriftSpec {
	/** Integer seed for this wreck (any integer; reduced to 32 bits). */
	readonly seed: number;
	/** Server time (seconds, Workspace:GetServerTimeNow()) when the wreck spawned. */
	readonly spawnTime: number;
	/** Where the wreck enters. */
	readonly from: Vec3;
	/** Where it comes to rest and hovers. */
	readonly to: Vec3;
	/** Seconds to glide from `from` to `to`. Zero or less means it starts at `to`. */
	readonly travelSeconds: number;
	/** Largest sway amplitude in studs on any axis. Defaults to DRIFT_DEFAULT_AMPLITUDE. */
	readonly amplitude?: number;
	/** Base sway period in seconds. Defaults to DRIFT_DEFAULT_PERIOD. */
	readonly period?: number;
}

/** Wobble parameters derived from the seed. Exposed for specs and server tolerances. */
export interface DriftWobble {
	readonly amp: Vec3;
	readonly period: Vec3;
	readonly phase: Vec3;
}

/** Default sway amplitude (studs) when the spec gives none. */
export const DRIFT_DEFAULT_AMPLITUDE = 1.4;
/** Default sway period (seconds) when the spec gives none. */
export const DRIFT_DEFAULT_PERIOD = 6.5;

// Per axis, the seed picks a share of the amplitude (the vertical bob gets half as much) and a
// period within +-25% of the base period. Each axis moves at most 2 * amplitude from the glide
// line, because the wave is shifted to start at zero.
const AMP_SHARE_MIN = 0.45;
const PERIOD_SPREAD = 0.25;

const TWO_POW_32 = 4294967296;

/** Reduce any integer (negative or above 2^32) to an unsigned 32-bit value. */
function toU32(n: number): number {
	const whole = math.floor(n) % TWO_POW_32;
	return whole < 0 ? whole + TWO_POW_32 : whole;
}

/**
 * A tiny xorshift32 stream used only to spread one seed into a few drift parameters.
 * Kept local so this module does not depend on the shared RNG package's API.
 */
function stream(seed: number): () => number {
	// Mix the seed so nearby seeds give unrelated streams, and never start at zero.
	let state = bit32.bxor(toU32(seed), 0x9e3779b9);
	state = bit32.bxor(state, bit32.rshift(state, 16));
	if (state === 0) state = 0x6d2b79f5;
	return () => {
		state = bit32.bxor(state, bit32.lshift(state, 13));
		state = bit32.bxor(state, bit32.rshift(state, 17));
		state = bit32.bxor(state, bit32.lshift(state, 5));
		return state / TWO_POW_32;
	};
}

function between(r: () => number, lo: number, hi: number): number {
	return lo + (hi - lo) * r();
}

export function driftWobble(spec: DriftSpec): DriftWobble {
	const r = stream(spec.seed);
	const a = math.max(0, spec.amplitude ?? DRIFT_DEFAULT_AMPLITUDE);
	const p = math.max(0.5, spec.period ?? DRIFT_DEFAULT_PERIOD);
	const amp = {
		x: a * between(r, AMP_SHARE_MIN, 1),
		y: a * 0.5 * between(r, AMP_SHARE_MIN, 1),
		z: a * between(r, AMP_SHARE_MIN, 1),
	};
	const period = {
		x: p * between(r, 1 - PERIOD_SPREAD, 1 + PERIOD_SPREAD),
		y: p * between(r, 1 - PERIOD_SPREAD, 1 + PERIOD_SPREAD),
		z: p * between(r, 1 - PERIOD_SPREAD, 1 + PERIOD_SPREAD),
	};
	const phase = {
		x: between(r, 0, 2 * math.pi),
		y: between(r, 0, 2 * math.pi),
		z: between(r, 0, 2 * math.pi),
	};
	return { amp, period, phase };
}

/** Ease-out cubic progress along the glide, 0 at spawn and 1 on arrival. */
export function driftProgress(spec: DriftSpec, now: number): number {
	if (spec.travelSeconds <= 0) return 1;
	const t = math.clamp((now - spec.spawnTime) / spec.travelSeconds, 0, 1);
	const inv = 1 - t;
	return 1 - inv * inv * inv;
}

function wave(amp: number, period: number, phase: number, elapsed: number): number {
	// sin(phase) is subtracted so the wobble starts at zero offset.
	return amp * (math.sin((2 * math.pi * elapsed) / period + phase) - math.sin(phase));
}

/**
 * Position of the wreck at server time `now`. Before the spawn time it is at `from`.
 * Deterministic: the same spec and time give the same position on server and client.
 */
export function sampleDrift(spec: DriftSpec, now: number, wobble: DriftWobble = driftWobble(spec)): Vec3 {
	const elapsed = math.max(0, now - spec.spawnTime);
	const e = driftProgress(spec, now);
	const base = lerp(spec.from, spec.to, e);
	const offset = {
		x: e * wave(wobble.amp.x, wobble.period.x, wobble.phase.x, elapsed),
		y: e * wave(wobble.amp.y, wobble.period.y, wobble.phase.y, elapsed),
		z: e * wave(wobble.amp.z, wobble.period.z, wobble.phase.z, elapsed),
	};
	return add(base, offset);
}
