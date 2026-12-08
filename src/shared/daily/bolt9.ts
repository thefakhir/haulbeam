// BOLT-9, the ghost rival: his walk along the stored route of every room, his time, the race
// standing against a runner and the lines he says. The server uses his time for the result and
// bolt_result; the client draws him from the same timeline, so both agree. Pure: no Roblox
// services; times are seconds since the run started.
//
// - Pace: a room takes par x parMultiplierBp / 10000 steps of STEP_SECONDS, plus thinkSeconds
//   (by the room's pool) before each grab or place. Stepping through a room's exit into the next
//   room takes one more step.
// - He walks cell by cell: stop, turn, step. Lasers do not touch him (he is a ghost).
import { ChunkSpec, CourseSpec, STEP_SECONDS, expandRoute, portCell } from "@haulbeam/seeded-chunk-grid";
import { BOLT9, Bolt9LineKind } from "shared/content/generatedBolt9";
import { hash32 } from "@haulbeam/rng";

/** One point of his walk: where he stands from time `at` on, and what he does there. */
export interface BoltPoint {
	readonly at: number;
	readonly chunk: number;
	readonly x: number;
	readonly y: number;
	readonly action: "start" | "move" | "wait" | "grab" | "place" | "advance";
}

export interface BoltTimeline {
	readonly points: ReadonlyArray<BoltPoint>;
	/** Seconds from the start at which he enters each room (index = chunk). */
	readonly chunkStarts: ReadonlyArray<number>;
	/** Seconds from the start at which he reaches each room's exit with its work done. */
	readonly chunkEnds: ReadonlyArray<number>;
	/** His finish time in seconds. */
	readonly total: number;
}

/** Seconds of one step at his pace. */
export function boltStepSeconds(): number {
	return (STEP_SECONDS * BOLT9.pace.parMultiplierBp) / 10000;
}

/** His think time before a puzzle action in a room. */
export function thinkSecondsFor(c: ChunkSpec): number {
	return BOLT9.pace.thinkSeconds[c.pool] ?? 0;
}

/** His whole walk over a course. A room whose route does not replay is crossed at par. */
export function boltTimeline(spec: CourseSpec): BoltTimeline {
	const step = boltStepSeconds();
	const points = new Array<BoltPoint>();
	const chunkStarts = new Array<number>();
	const chunkEnds = new Array<number>();
	let t = 0;
	for (let k = 0; k < spec.chunks.size(); k++) {
		const c = spec.chunks[k];
		if (k > 0) t += step; // through the previous exit into this entry
		chunkStarts.push(t);
		const entry = portCell(c, "E");
		points.push({ at: t, chunk: k, x: entry.x, y: entry.y, action: k === 0 ? "start" : "advance" });
		const route = expandRoute(c);
		const think = thinkSecondsFor(c);
		const roomStart = t;
		let thought = 0;
		if (route === undefined) {
			const exit = portCell(c, "X");
			t = roomStart + c.par * step;
			points.push({ at: t, chunk: k, x: exit.x, y: exit.y, action: "move" });
		} else {
			for (const p of route) {
				if (p.action === "grab" || p.action === "place") thought += think;
				points.push({ at: roomStart + thought + p.tick * step, chunk: k, x: p.x, y: p.y, action: p.action });
			}
			const lastTick = route.size() > 0 ? route[route.size() - 1].tick : 0;
			t = roomStart + thought + math.max(lastTick, 0) * step;
		}
		chunkEnds.push(t);
	}
	return { points, chunkStarts, chunkEnds, total: t };
}

/** His total time in whole milliseconds. */
export function boltTimeMs(spec: CourseSpec): number {
	return math.floor(boltTimeline(spec).total * 1000 + 0.5);
}

/**
 * Where he is at `t` seconds: the last point reached, the next one, and how far (0..1) he is
 * between them. Before the start he stands at the first point; after the finish at the last.
 */
export function boltAt(tl: BoltTimeline, t: number): { from: BoltPoint; to: BoltPoint; alpha: number; index: number } {
	const pts = tl.points;
	if (pts.size() === 0) error("BOLT-9 has no route");
	if (t <= pts[0].at) return { from: pts[0], to: pts[0], alpha: 0, index: 0 };
	// Binary search for the last point with at <= t.
	let lo = 0;
	let hi = pts.size() - 1;
	while (lo < hi) {
		const mid = math.floor((lo + hi + 1) / 2);
		if (pts[mid].at <= t) lo = mid;
		else hi = mid - 1;
	}
	const from = pts[lo];
	const to = pts[math.min(lo + 1, pts.size() - 1)];
	if (to === from || to.at <= from.at) return { from, to: from, alpha: 0, index: lo };
	// A move (or advance) slides between cells; anything else holds still until the next point.
	const moving = (to.action === "move" || to.action === "advance") && (to.x !== from.x || to.y !== from.y);
	if (!moving) return { from, to: from, alpha: 0, index: lo };
	// He stops, turns, then steps: the step itself takes the last part of the interval.
	const stepTime = math.min(to.at - from.at, boltStepSeconds());
	const start = to.at - stepTime;
	const alpha = t <= start ? 0 : math.min(1, (t - start) / stepTime);
	return { from, to, alpha, index: lo };
}

/** The room he is in at `t` (the last room once he has finished). */
export function boltChunkAt(tl: BoltTimeline, t: number): number {
	let k = 0;
	for (let i = 0; i < tl.chunkStarts.size(); i++) if (tl.chunkStarts[i] <= t) k = i;
	return k;
}

/** -1: the runner is behind him, 0: level, 1: ahead. Judged by rooms: who has reached further. */
export function standing(tl: BoltTimeline, runnerChunk: number, runnerFinished: boolean, t: number): -1 | 0 | 1 {
	const boltDone = t >= tl.total;
	if (runnerFinished && boltDone) return 0;
	if (runnerFinished) return 1;
	if (boltDone) return -1;
	const k = boltChunkAt(tl, t);
	return runnerChunk > k ? 1 : runnerChunk < k ? -1 : 0;
}

/**
 * Tracks the standing and says when a line is due: "overtake" when he passes the runner (who
 * was ahead), "overtaken" when the runner passes him (who was ahead). Level does not count as a
 * change, so being level a moment never triggers a line by itself.
 */
export class RaceTracker {
	private lead: -1 | 1 | undefined;
	update(now: -1 | 0 | 1): "overtake" | "overtaken" | undefined {
		if (now === 0) return undefined;
		const before = this.lead;
		this.lead = now;
		if (before === undefined || before === now) return undefined;
		return now === 1 ? "overtaken" : "overtake";
	}
}

/** The line of a kind for a date: the same for everyone that day. */
export function boltLine(kind: Bolt9LineKind, date: string, salt = 0): string {
	const lines = BOLT9.lines[kind];
	return lines[(hash32(`bolt9:${kind}:${date}:${salt}`) % lines.size())];
}

/** His line for a newly earned streak stamp, if the content has one. */
export function streakLine(days: number): string | undefined {
	for (const s of BOLT9.streakLines) if (s.days === days) return s.line;
	return undefined;
}

/** The bolt_result fields: whether the runner won, and the gap in a coarse bucket. */
export function boltResult(timeMs: number, boltMs: number): { win: boolean; deltaBucket: string } {
	const win = timeMs < boltMs;
	const delta = (timeMs - boltMs) / 1000; // seconds; negative = the runner was faster
	const a = math.abs(delta);
	const size = a < 10 ? "0-10" : a < 30 ? "10-30" : a < 60 ? "30-60" : a < 120 ? "60-120" : "120+";
	return { win, deltaBucket: `${win ? "-" : "+"}${size}` };
}
