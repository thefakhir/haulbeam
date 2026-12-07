// The Daily Derelict runtime pieces: per-runner run state (shared/daily/run) driven by cell
// intents, cell tracking, UTC date keys, the greedy-merged static layout and its part budget,
// run-time text, and the DailyCell remote guard (malformed payloads, floods).
// Run: scripts/test-file.sh tests/specs/dailyRun.spec.ts
import {
	COURSE_WIDTH,
	Candidate,
	CourseSpec,
	evaluateCandidate,
	parseRoute,
	parseTemplate,
	stitch,
	Template,
} from "@haulbeam/seeded-chunk-grid";
import { FLAG_DEFAULTS } from "shared/content/generated";
import { utcDateKey } from "shared/daily/date";
import { formatRunTime } from "shared/daily/format";
import { COURSE_PART_BUDGET, courseGrid, greedyRects, staticBlocks, staticPartCount } from "shared/daily/layout";
import { DailyRun } from "shared/daily/run";
import { orthogonalSteps, predictedCell, reconcileMoves, snapFacing, trackCell } from "shared/daily/track";
import { RemoteGuardState } from "shared/net/guard";
import { DailyCell } from "shared/net/remotes";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

function tpl(text: string): Template {
	const r = parseTemplate(text, "inline");
	if (!r.ok) error(r.error);
	return r.template;
}

const BRIDGE = `
id: r_bridge
pool: easy
difficulty: 1
tags: bridge
---
#####X#
#####.#
#####_#
#.....#
#C....#
###E###
`;

const LASER = `
id: r_laser
pool: easy
difficulty: 2
tags: laser
laser L: 16 6 0
---
###X###
###L###
#.....#
###E###
`;

const SOCKET = `
id: r_socket
pool: easy
difficulty: 1
tags: socket
---
###X###
###G###
#.s...#
#.....#
#B....#
###E###
`;

function course(): CourseSpec {
	const picks = [BRIDGE, LASER, SOCKET].map((t) => evaluateCandidate(tpl(t), "id", 0) as Candidate);
	return stitch(picks, "20270101", false);
}

/** Plays a chunk's stored route as intents; returns the last outcome. */
function playChunk(run: DailyRun, spec: CourseSpec, k: number, t0: number): { t: number; effect: string } {
	const c = spec.chunks[k];
	let t = t0;
	let effect = "";
	for (const a of parseRoute(c.route)!) {
		const here = run.cell();
		const d = a.kind === "wait" ? { x: 0, y: 0 } : a.dir === "N" ? { x: 0, y: 1 } : a.dir === "S" ? { x: 0, y: -1 } : a.dir === "E" ? { x: 1, y: 0 } : { x: -1, y: 0 };
		t += a.kind === "move" || a.kind === "wait" ? 0.25 : 0.5;
		if (a.kind === "wait") continue;
		const out = run.intent(a.kind, here.x + d.x, here.y + d.y, t);
		if (!out.ok) error(`chunk ${c.id}: ${a.kind} refused: ${out.reason}`);
		effect = out.effect;
	}
	return { t, effect };
}

describe("DailyRun", (it) => {
	it("plays the stored route of every chunk through to the finish", () => {
		const spec = course();
		const run = new DailyRun(spec, 1000);
		let t = 1000;
		for (let k = 0; k < spec.chunks.size(); k++) {
			const r = playChunk(run, spec, k, t);
			t = r.t;
			if (k < spec.chunks.size() - 1) {
				// Step through the exit into the next chunk's entry.
				const here = run.cell();
				const out = run.intent("move", here.x, here.y + 1, t);
				expect(out.ok && out.effect === "advanced").toBe(true);
				expect(run.chunk).toBe(k + 1);
			} else {
				expect(r.effect).toBe("finished");
			}
		}
		expect(run.isFinished()).toBe(true);
		expect(run.timeMs()! > 0).toBe(true);
		expect(run.intent("move", 0, 0, t + 1).ok).toBe(false);
	});
	it("refuses the exit until the room's mechanic happened", () => {
		const base = course();
		// The same course, but the first room also asks for a plate it never uses.
		const spec: CourseSpec = { ...base, chunks: [{ ...base.chunks[0], required: ["bridge", "plate"] }, ...base.chunks.filter((_, i) => i > 0)] };
		const run = new DailyRun(spec, 0);
		const t = playChunk(run, spec, 0, 0).t;
		const here = run.cell();
		const out = run.intent("move", here.x, here.y + 1, t);
		expect(out.ok).toBe(false);
		if (!out.ok) expect(out.reason).toBe("mechanic_missing");
		expect(run.chunk).toBe(0);
	});
	it("refuses moves that are not orthogonally adjacent, and moves into walls", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		const here = run.cell();
		const diag = run.intent("move", here.x + 1, here.y + 1, 0.1);
		expect(diag.ok).toBe(false);
		if (!diag.ok) expect(diag.reason).toBe("not_adjacent");
		const wall = run.intent("move", here.x + 1, here.y, 0.2); // the entry row is walled
		expect(wall.ok).toBe(false);
		const far = run.intent("move", here.x, here.y + 5, 0.3);
		expect(far.ok).toBe(false);
	});
	it("refuses walking back through a passed exit", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		let t = playChunk(run, spec, 0, 0).t;
		const here = run.cell();
		expect(run.intent("move", here.x, here.y + 1, t).ok).toBe(true);
		t += 0.25;
		const back = run.intent("move", here.x, here.y, t);
		expect(back.ok).toBe(false);
	});
	it("a laser that is on resets the room to its checkpoint", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		let t = playChunk(run, spec, 0, 0).t;
		let here = run.cell();
		run.intent("move", here.x, here.y + 1, t); // into the laser room at chunk tick 0
		const start = t;
		here = run.cell();
		// North to the cell below the laser, then into the laser while it is on (ticks 0-5).
		expect(run.intent("move", here.x, here.y + 1, start + 0.25).ok).toBe(true);
		here = run.cell();
		const zap = run.intent("move", here.x, here.y + 1, start + 0.5);
		expect(zap.ok).toBe(false);
		if (!zap.ok) {
			expect(zap.reason).toBe("laser");
			expect(zap.reset).toBe(true);
		}
		const cp = run.checkpoint();
		expect(run.cell().x).toBe(cp.x);
		expect(run.cell().y).toBe(cp.y);
		expect(run.fails).toBe(1);
		// Off at ticks 6-15 of the room's own clock (it restarted at start + 0.5).
		const t2 = start + 0.5 + 0.25 * 8;
		expect(run.intent("move", cp.x, cp.y + 1, t2).ok).toBe(true);
		expect(run.intent("move", cp.x, cp.y + 2, t2 + 0.25).ok).toBe(true);
		// Standing in the laser when it switches back on is caught by the poll.
		expect(run.pollLasers(t2 + 0.25 * 8)).toBe(true);
		t = t2;
	});
	it("reset restarts the room and puts objects back", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		const startObjects = [...run.state.objects];
		const out = run.intent("reset", 0, 0, 5);
		expect(out.ok).toBe(true);
		expect(run.state.objects[0]).toBe(startObjects[0]);
		expect(run.chunkStartedAt).toBe(5);
		expect(run.intent("leave", 0, 0, 6).ok).toBe(false);
	});
	it("snapshot lists course cells and the held flag", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		const s = run.snapshot();
		expect(s.chunk).toBe(0);
		expect(s.objects.size()).toBe(1);
		expect(s.objects[0].held).toBe(false);
		expect(s.objects[0].x >= spec.chunks[0].x0).toBe(true);
	});
});

describe("cell tracking", (it) => {
	it("holds the cell near an edge and changes past the hysteresis", () => {
		const c = { x: 3, y: 4 };
		expect(trackCell(c, 3.99, 4.5)).toBe(c);
		expect(trackCell(c, 4.1, 4.5)).toBe(c); // 0.4 studs past the edge: still cell 3
		const moved = trackCell(c, 4.2, 4.5);
		expect(moved.x).toBe(4);
		expect(moved.y).toBe(4);
	});
	it("splits a jump into orthogonal steps", () => {
		const steps = orthogonalSteps({ x: 0, y: 0 }, { x: 2, y: 1 });
		expect(steps.size()).toBe(3);
		expect(steps[0].x).toBe(1);
		expect(steps[2].y).toBe(1);
		const yFirst = orthogonalSteps({ x: 0, y: 0 }, { x: 1, y: 1 }, true);
		expect(yFirst[0].y).toBe(1);
		expect(yFirst[0].x).toBe(0);
	});
	it("snaps facing to four directions (world -Z is north)", () => {
		expect(snapFacing(0, -1).dy).toBe(1);
		expect(snapFacing(0.9, -0.2).dx).toBe(1);
		expect(snapFacing(-0.9, 0.2).dx).toBe(-1);
		expect(snapFacing(0, 1).dy).toBe(-1);
	});
	it("keeps moves in flight when a snapshot answers an earlier one", () => {
		const a = { x: 0, y: 0 };
		const b = { x: 1, y: 0 };
		const c = { x: 2, y: 0 };
		const d = { x: 3, y: 0 };
		// In order: B answered, C and D still in flight.
		let r = reconcileMoves({ confirmed: a, pending: [b, c, d] }, b, true);
		expect(r.resynced).toBe(false);
		expect(r.moves.confirmed.x).toBe(1);
		expect(r.moves.pending.size()).toBe(2);
		expect(predictedCell(r.moves).x).toBe(3);
		// A late answer for C skips B's: everything up to C is confirmed, D stays.
		r = reconcileMoves({ confirmed: a, pending: [b, c, d] }, c, true);
		expect(r.resynced).toBe(false);
		expect(r.moves.pending.size()).toBe(1);
		expect(predictedCell(r.moves).x).toBe(3);
		// The last one answered: nothing in flight, the prediction is the server's cell.
		r = reconcileMoves(r.moves, d, true);
		expect(r.moves.pending.size()).toBe(0);
		expect(predictedCell(r.moves).x).toBe(3);
	});
	it("ignores a grab or place answer at the confirmed cell while moves are in flight", () => {
		const a = { x: 0, y: 0 };
		const b = { x: 1, y: 0 };
		// Walking back to A: the answer at A is the grab's, not the move back.
		const r = reconcileMoves({ confirmed: a, pending: [b, a] }, a, true);
		expect(r.resynced).toBe(false);
		expect(r.moves.pending.size()).toBe(2);
	});
	it("resyncs on a refusal, a reset or a teleport", () => {
		const a = { x: 0, y: 0 };
		const b = { x: 1, y: 0 };
		const c = { x: 2, y: 0 };
		// Refused: the server's cell wins even when it is one of the pending cells.
		let r = reconcileMoves({ confirmed: a, pending: [b, c] }, b, false);
		expect(r.resynced).toBe(true);
		expect(r.moves.pending.size()).toBe(0);
		expect(predictedCell(r.moves).x).toBe(1);
		// A room reset (laser, fall, R) lands on the checkpoint, a cell the client never asked for.
		r = reconcileMoves({ confirmed: a, pending: [b, c] }, { x: 5, y: 2 }, true);
		expect(r.resynced).toBe(true);
		expect(predictedCell(r.moves).x).toBe(5);
		expect(predictedCell(r.moves).y).toBe(2);
		// A laser or fall reported by the server's own check carries a reason: also a resync.
		r = reconcileMoves({ confirmed: a, pending: [] }, a, false);
		expect(r.resynced).toBe(true);
	});
});

describe("dates, text and layout", (it) => {
	it("UTC date keys roll over at 00:00 UTC", () => {
		expect(utcDateKey(0)).toBe("19700101");
		expect(utcDateKey(1798761599)).toBe("20261231");
		expect(utcDateKey(1798761600)).toBe("20270101");
		expect(utcDateKey(1709164800)).toBe("20240229");
	});
	it("formats run times", () => {
		expect(formatRunTime(0)).toBe("0:00.0");
		expect(formatRunTime(61234)).toBe("1:01.2");
		expect(formatRunTime(185999)).toBe("3:05.9");
	});
	it("greedy merge covers every wanted cell exactly once", () => {
		const w = 6;
		const h = 5;
		const want = (x: number, y: number) => (x + y) % 3 !== 0 || x === 2;
		const rects = greedyRects(w, h, want);
		const seen = new Array<number>(w * h, 0);
		for (const r of rects) for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) seen[(r.y + j) * w + r.x + i] += 1;
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(seen[y * w + x]).toBe(want(x, y) ? 1 : 0);
		expect(greedyRects(4, 4, () => true).size()).toBe(1);
	});
	it("a course stays inside the part budget", () => {
		const grid = courseGrid(course(), COURSE_WIDTH);
		const count = staticPartCount(staticBlocks(grid));
		expect(count > 0 && count <= COURSE_PART_BUDGET).toBe(true);
	});
});

describe("DailyCell remote", (it) => {
	it("accepts kind and whole course cells; rejects the rest and counts each", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(7, DailyCell, ["move", 3, 4]).verdict).toBe("accept");
		const bad: Array<Array<unknown>> = [[], ["move", 1], ["fly", 1, 1], ["move", 1.5, 1], ["move", -1, 2], ["move", 1, 5000], ["move", "1", 1], [1, 2, 3]];
		let rejects = 0;
		for (const args of bad) {
			clock.advance(1);
			if (guard.check(7, DailyCell, args).verdict === "reject") rejects++;
		}
		expect(rejects).toBe(bad.size());
		expect(guard.strikeCount(7)).toBe(bad.size());
	});
	it("drops a flood silently at 12 per second, with no strikes", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		for (let i = 0; i < 500; i++) {
			const r = guard.check(8, DailyCell, ["move", 1, 1]);
			if (r.verdict === "accept") accepted++;
			else expect(r.verdict).toBe("drop");
		}
		expect(accepted).toBe(12);
		clock.advance(1);
		expect(guard.check(8, DailyCell, ["move", 1, 1]).verdict).toBe("accept");
		expect(guard.strikeCount(8)).toBe(0);
	});
});

describe("flags", (it) => {
	it("daily.enabled is off by default; debug.daily exists for the TEST entry", () => {
		expect(FLAG_DEFAULTS["daily.enabled"]).toBe(false);
		expect(typeIs(FLAG_DEFAULTS["debug.daily"], "boolean")).toBe(true);
	});
});
