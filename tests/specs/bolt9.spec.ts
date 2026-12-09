// BOLT-9 and the Daily Derelict anti-cheat: his timeline on the stored routes (pace, think time,
// position between cells), the race standing and its lines, bolt_result buckets, the Echo
// outline split; the anti-cheat thresholds (content defaults, Config_v1 overrides), the room
// floor check in DailyRun, and samples on fixture paths (over an unbridged gap, at a cell edge,
// above the floor, too fast).
// Run: scripts/test-file.sh tests/specs/bolt9.spec.ts
import {
	Candidate,
	CourseSpec,
	STEP_SECONDS,
	evaluateCandidate,
	expandRoute,
	parseRoute,
	parseTemplate,
	portCell,
	stitch,
	Template,
} from "@haulbeam/seeded-chunk-grid";
import { BOLT9 } from "shared/content/generatedBolt9";
import {
	SampleTracker,
	resolveThresholds,
	sampleCell,
	sampleSpeed,
	sampleVerdict,
	segmentVerdict,
} from "shared/daily/anticheat";
import { RaceTracker, boltAt, boltLine, boltResult, boltStepSeconds, boltTimeMs, boltTimeline, standing, streakLine } from "shared/daily/bolt9";
import { echoOutlines } from "shared/daily/echoLook";
import { DailyRun } from "shared/daily/run";
import { airlockSign } from "shared/tutorial/airlock";
import { defaultConfig, parseLiveConfig } from "shared/liveconfig/config";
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

const SOCKET = `
id: r_socket
pool: hard
difficulty: 4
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
	const picks = [BRIDGE, SOCKET].map((t) => evaluateCandidate(tpl(t), "id", 0) as Candidate);
	return stitch(picks, "20270101", false);
}

/** Plays a chunk's stored route as intents with `stepSeconds` per step; returns the time after. */
function playChunk(run: DailyRun, spec: CourseSpec, k: number, t0: number, stepSeconds = 0.25): number {
	let t = t0;
	for (const a of parseRoute(spec.chunks[k].route)!) {
		const here = run.cell();
		const d = a.kind === "wait" ? { x: 0, y: 0 } : a.dir === "N" ? { x: 0, y: 1 } : a.dir === "S" ? { x: 0, y: -1 } : a.dir === "E" ? { x: 1, y: 0 } : { x: -1, y: 0 };
		t += a.kind === "move" || a.kind === "wait" ? stepSeconds : stepSeconds * 2;
		if (a.kind === "wait") continue;
		const out = run.intent(a.kind, here.x + d.x, here.y + d.y, t);
		if (!out.ok) error(`chunk ${k}: ${a.kind} refused: ${out.reason}`);
	}
	return t;
}

describe("BOLT-9's timeline", (it) => {
	it("takes par x 1.15 plus think time per grab or place in each room, plus a step between rooms", () => {
		const spec = course();
		const tl = boltTimeline(spec);
		const step = boltStepSeconds();
		expect(math.abs(step - STEP_SECONDS * 1.15) < 1e-9).toBe(true);
		let want = 0;
		spec.chunks.forEach((c, k) => {
			const route = expandRoute(c)!;
			let actions = 0;
			for (const p of route) if (p.action === "grab" || p.action === "place") actions++;
			const think = BOLT9.pace.thinkSeconds[c.pool];
			const room = route[route.size() - 1].tick * step + actions * think;
			if (k > 0) want += step;
			expect(math.abs(tl.chunkStarts[k] - want) < 1e-9).toBe(true);
			want += room;
			expect(math.abs(tl.chunkEnds[k] - want) < 1e-9).toBe(true);
		});
		expect(math.abs(tl.total - want) < 1e-9).toBe(true);
		expect(boltTimeMs(spec)).toBe(math.floor(want * 1000 + 0.5));
	});
	it("is always slower than the room floors and starts on the first entry", () => {
		const spec = course();
		const tl = boltTimeline(spec);
		let floor = 0;
		for (const c of spec.chunks) floor += c.floor * STEP_SECONDS;
		expect(tl.total > floor).toBe(true);
		const e = portCell(spec.chunks[0], "E");
		expect(tl.points[0].x).toBe(e.x);
		expect(tl.points[0].y).toBe(e.y);
	});
	it("stands, then steps: between two cells only in the last step of an interval", () => {
		const tl = boltTimeline(course());
		const before = boltAt(tl, -5);
		expect(before.alpha).toBe(0);
		expect(before.from).toBe(tl.points[0]);
		const last = boltAt(tl, tl.total + 10);
		expect(last.from).toBe(tl.points[tl.points.size() - 1]);
		// Find a move after a think pause: the point before is a grab or place.
		for (let i = 1; i < tl.points.size(); i++) {
			const p = tl.points[i];
			const prev = tl.points[i - 1];
			if (p.action !== "move" || p.at - prev.at <= boltStepSeconds() + 1e-6) continue;
			expect(boltAt(tl, prev.at + 0.01).alpha).toBe(0);
			const mid = boltAt(tl, p.at - boltStepSeconds() / 2);
			expect(math.abs(mid.alpha - 0.5) < 1e-6).toBe(true);
			return;
		}
	});
});

describe("the race", (it) => {
	it("judges the standing by rooms reached, and the tracker says a line only on a change", () => {
		const tl = boltTimeline(course());
		const inRoom1 = tl.chunkStarts[1] + 0.1;
		expect(standing(tl, 0, false, 0.1)).toBe(0);
		expect(standing(tl, 0, false, inRoom1)).toBe(-1);
		expect(standing(tl, 1, false, 0.1)).toBe(1);
		expect(standing(tl, 1, true, inRoom1)).toBe(1);
		expect(standing(tl, 1, false, tl.total + 1)).toBe(-1);
		const r = new RaceTracker();
		expect(r.update(1) === undefined).toBe(true);
		expect(r.update(0) === undefined).toBe(true);
		expect(r.update(1) === undefined).toBe(true);
		expect(r.update(-1)).toBe("overtake");
		expect(r.update(1)).toBe("overtaken");
	});
	it("lines are fixed strings from content, the same for everyone on a date", () => {
		const a = boltLine("start", "20270101");
		expect(a).toBe(boltLine("start", "20270101"));
		expect(BOLT9.lines.start.includes(a)).toBe(true);
		expect(BOLT9.lines.win.includes(boltLine("win", "20270102"))).toBe(true);
		for (const t of BOLT9.streakTiers) expect(streakLine(t.days) !== undefined).toBe(true);
		expect(streakLine(2) === undefined).toBe(true);
	});
	it("bolt_result: win when faster, and a coarse gap bucket", () => {
		expect(boltResult(100000, 105000).win).toBe(true);
		expect(boltResult(100000, 105000).deltaBucket).toBe("-0-10");
		expect(boltResult(150000, 100000).deltaBucket).toBe("+30-60");
		expect(boltResult(100000, 100000).win).toBe(false);
		expect(boltResult(400000, 100000).deltaBucket).toBe("+120+");
	});
	it("the airlock sign quotes his time once it is known", () => {
		expect(airlockSign("open", 9, 200000).line).toBe("BOLT-9 cleared today's hull in 3:20.0. Beat him.");
		expect(airlockSign("open", 9).line).toBe("Airlock open. Enter to race BOLT-9");
		expect(airlockSign("teaser", 9, 200000).line).toBe("Derelict opens Saturday");
	});
});

describe("Echo outlines", (it) => {
	it("give Highlights to the nearest few and SelectionBoxes to the rest; Lite uses boxes only", () => {
		const out = echoOutlines([50, 10, 30, 70, 20, 5], 4, false);
		expect(out.filter((o) => o === "highlight").size()).toBe(4);
		expect(out[3]).toBe("box");
		expect(out[0]).toBe("box");
		expect(out[5]).toBe("highlight");
		expect(echoOutlines([1, 2], 4, true).every((o) => o === "box")).toBe(true);
	});
});

describe("anti-cheat thresholds", (it) => {
	it("use the content defaults, with valid Config_v1 overrides on top", () => {
		const d = resolveThresholds(undefined);
		expect(d.floorRejectBp).toBe(BOLT9.antiCheat.floorRejectBp);
		const o = resolveThresholds({ floorRejectBp: 9000, speedFlagStuds: 5, graceSamples: 2 });
		expect(o.floorRejectBp).toBe(9000);
		expect(o.speedFlagStuds).toBe(BOLT9.antiCheat.speedFlagStuds); // out of range: default kept
		expect(o.graceSamples).toBe(2);
		expect(resolveThresholds({ speedRejectStuds: 30 }).speedRejectStuds).toBe(30);
		expect(resolveThresholds({ speedRejectStuds: 10 }).speedRejectStuds).toBe(BOLT9.antiCheat.speedRejectStuds);
		// Suspicious never below reject.
		expect(resolveThresholds({ floorRejectBp: 10000, floorSuspiciousBp: 2000 }).floorSuspiciousBp).toBe(10000);
	});
	it("Config_v1 antiCheat: valid values are read, bad ones keep the previous value, unknown keys are ignored", () => {
		const first = parseLiveConfig({ antiCheat: { floorRejectBp: 9000, heightStuds: 6, nope: 1 } })!;
		expect(first.config.antiCheat.floorRejectBp).toBe(9000);
		expect(first.config.antiCheat.heightStuds).toBe(6);
		expect(first.warnings.size()).toBe(1);
		const second = parseLiveConfig({ antiCheat: { floorRejectBp: 1.5, heightStuds: 7 } }, first.config)!;
		expect(second.config.antiCheat.floorRejectBp).toBe(9000);
		expect(second.config.antiCheat.heightStuds).toBe(7);
		const broken = parseLiveConfig({ antiCheat: "off" }, first.config)!;
		expect(broken.config.antiCheat.floorRejectBp).toBe(9000);
		expect(parseLiveConfig({}, first.config)!.config.antiCheat.floorRejectBp === undefined).toBe(true);
		expect(defaultConfig().antiCheat.floorRejectBp === undefined).toBe(true);
	});
});

describe("room floors", (it) => {
	const th = resolveThresholds(undefined);
	it("segmentVerdict: below 0.85 x floor refuses, below 1.0 x floor is suspicious", () => {
		expect(segmentVerdict(8, 10, th)).toBe("reject");
		expect(segmentVerdict(8.6, 10, th)).toBe("suspicious");
		expect(segmentVerdict(10, 10, th)).toBe("ok");
		expect(segmentVerdict(1, 0, th)).toBe("ok");
	});
	it("the stored route at walking pace passes every room", () => {
		const spec = course();
		const run = new DailyRun(spec, 0, th);
		let t = playChunk(run, spec, 0, 0);
		const here = run.cell();
		expect(run.intent("move", here.x, here.y + 1, t).ok).toBe(true);
		t = playChunk(run, spec, 1, t + 0.25);
		expect(run.isFinished()).toBe(true);
		expect(run.tooFast).toBe(0);
		expect(run.suspicious.size()).toBe(0);
	});
	it("a room cleared too fast (a teleporting client) is refused and resets to its checkpoint", () => {
		const spec = course();
		const run = new DailyRun(spec, 0, th);
		// The same intents, but 0.05 s per step: far under the floor.
		const t = playChunk(run, spec, 0, 0, 0.05);
		const here = run.cell();
		const out = run.intent("move", here.x, here.y + 1, t);
		expect(out.ok).toBe(false);
		if (!out.ok) {
			expect(out.reason).toBe("too_fast");
			expect(out.reset).toBe(true);
		}
		expect(run.chunk).toBe(0);
		const cp = run.checkpoint();
		expect(run.cell().x).toBe(cp.x);
		expect(run.cell().y).toBe(cp.y);
		expect(run.tooFast).toBe(1);
	});
	it("just under the floor is let through but noted as suspicious", () => {
		const spec = course();
		const c = spec.chunks[0];
		const run = new DailyRun(spec, 0, th);
		const t = playChunk(run, spec, 0, 0, 0.0001);
		const here = run.cell();
		// Leave at 0.9 x the floor.
		const out = run.intent("move", here.x, here.y + 1, math.max(t, c.floor * STEP_SECONDS * 0.9));
		expect(out.ok).toBe(true);
		expect(run.suspicious.size()).toBe(1);
	});
	it("without thresholds (specs, tools) no room time is checked", () => {
		const spec = course();
		const run = new DailyRun(spec, 0);
		const t = playChunk(run, spec, 0, 0, 0.01);
		const here = run.cell();
		expect(run.intent("move", here.x, here.y + 1, t).ok).toBe(true);
	});
});

describe("samples", (it) => {
	const th = resolveThresholds(undefined);
	it("a path over the unbridged gap is refused after graceSamples samples; at the cell edge it is not", () => {
		const spec = course();
		const run = new DailyRun(spec, 0, th);
		const c = spec.chunks[0];
		// The gap cell of the bridge room: row 3 from the south ("#####_#"), column 5.
		const gap = { x: c.x0 + 5, y: c.y0 + 3 };
		expect(run.standable(gap.x, gap.y)).toBe(false);
		const tracker = new SampleTracker();
		let rejected: string | undefined;
		for (let i = 0; i < th.graceSamples; i++) {
			const v = sampleVerdict(gap.x + 0.5, gap.y + 0.5, 3, (x, y) => run.standable(x, y), th);
			expect(v).toBe("wall");
			const seen = tracker.observe(v, 0, 0, i * 0.1, th);
			if (i < th.graceSamples - 1) expect(seen.reject === undefined).toBe(true);
			else rejected = seen.reject;
		}
		expect(rejected).toBe("wall");
		// Just inside the gap cell's edge (lag at the lip) does not count.
		expect(sampleVerdict(gap.x + 0.05, gap.y + 0.5, 3, (x, y) => run.standable(x, y), th)).toBe("ok");
		expect(sampleCell(gap.x + 0.05, gap.y + 0.5, th).deep).toBe(false);
	});
	it("after the bridge is placed the gap cell is standable for this runner", () => {
		const spec = course();
		const run = new DailyRun(spec, 0, th);
		playChunk(run, spec, 0, 0);
		const c = spec.chunks[0];
		expect(run.standable(c.x0 + 5, c.y0 + 3)).toBe(true);
	});
	it("the next room's entry counts while the runner stands on the exit", () => {
		const spec = course();
		const run = new DailyRun(spec, 0, th);
		playChunk(run, spec, 0, 0);
		const here = run.cell();
		expect(run.standable(here.x, here.y + 1)).toBe(true);
		expect(run.standable(here.x + 1, here.y + 1)).toBe(false);
	});
	it("a root above the floor is refused; a good sample clears the count", () => {
		const ok = () => true;
		expect(sampleVerdict(1.5, 1.5, th.heightStuds + 1, ok, th)).toBe("high");
		expect(sampleVerdict(1.5, 1.5, 3, ok, th)).toBe("ok");
		const tracker = new SampleTracker();
		tracker.observe("high", 0, 0, 0, th);
		tracker.observe("ok", 0, 0, 0.1, th);
		for (let i = 0; i < th.graceSamples - 1; i++) expect(tracker.observe("high", 0, 0, 0.2 + i * 0.1, th).reject === undefined).toBe(true);
	});
	it("flags an average speed above speedFlagStuds over the window, never one fast sample pair; a server teleport is not flagged", () => {
		expect(sampleSpeed(0, 0, 0, 3, 4, 0.1)).toBe(50);
		expect(sampleSpeed(0, 0, 0, 1, 0, 0)).toBe(0);
		// An honest walk at 16 whose samples arrive unevenly: 2.6 and 0.6 studs per 0.1 s in turn
		// (26 and 6 studs/s between two samples; Studio play tests showed such pairs every run).
		const jitter = new SampleTracker();
		let x = 0;
		let flagged = false;
		for (let i = 0; i <= 50; i++) {
			if (i > 0) x += i % 2 === 1 ? 2.6 : 0.6;
			flagged = jitter.observe("ok", x, 0, i * 0.1, th).speedFlag || flagged;
		}
		expect(flagged).toBe(false);
		// A small raise (20 studs/s, under speedRejectStuds) is flagged once the window is full, not before.
		expect(20 > th.speedFlagStuds && 20 < th.speedRejectStuds).toBe(true);
		const raised = new SampleTracker();
		const flags = new Array<boolean>();
		for (let i = 0; i <= 30; i++) flags.push(raised.observe("ok", 2 * i, 0, i * 0.1, th).speedFlag);
		expect(flags[5]).toBe(false);
		expect(flags[30]).toBe(true);
		// The server's own teleport counts nothing.
		const moved = new SampleTracker();
		let movedFlag = false;
		for (let i = 0; i <= 30; i++) {
			if (i === 15) moved.reset(i * 0.1);
			const at = i < 15 ? 1.6 * i : 500 + 1.6 * (i - 15);
			movedFlag = moved.observe("ok", at, 0, i * 0.1, th).speedFlag || movedFlag;
		}
		expect(movedFlag).toBe(false);
	});
	it("a short put back (under gapStuds) during an honest walk does not flag the run", () => {
		const tracker = new SampleTracker();
		let flagged = false;
		let x = 0;
		for (let i = 1; i <= 60; i++) {
			const t = i * 0.1;
			if (i === 25) {
				// A laser or a fall: the server teleports the runner 8 studs back to the checkpoint.
				tracker.reset(t);
				x -= 8;
			} else {
				x += 1.6;
			}
			flagged = tracker.observe("ok", x, 0, t, th).speedFlag || flagged;
		}
		expect(8 < th.gapStuds).toBe(true);
		expect(flagged).toBe(false);
	});
	it("puts back a runner whose speed stays above speedRejectStuds over the window", () => {
		const window = th.speedWindowTenths / 10;
		const walk = (tracker: SampleTracker, speed: number, seconds: number) => {
			let reject: string | undefined;
			for (let i = 0; i * 0.1 <= seconds + 1e-9 && reject === undefined; i++) {
				reject = tracker.observe("ok", speed * i * 0.1, 0, i * 0.1, th).reject;
			}
			return reject;
		};
		// WalkSpeed 16, and just under the limit: never refused, however long.
		expect(walk(new SampleTracker(), 16, 10) === undefined).toBe(true);
		expect(walk(new SampleTracker(), th.speedRejectStuds - 1, 10) === undefined).toBe(true);
		// A raised WalkSpeed of 32 is refused once the window is full, not before.
		const early = new SampleTracker();
		for (let i = 0; i * 0.1 < window - 0.05; i++) expect(early.observe("ok", 32 * i * 0.1, 0, i * 0.1, th).reject === undefined).toBe(true);
		expect(walk(new SampleTracker(), 32, window + 0.2)).toBe("speed");
	});
	it("a put back every 1.5 s does not keep the window short", () => {
		const tracker = new SampleTracker();
		let reject: string | undefined;
		for (let i = 1; i <= 60 && reject === undefined; i++) {
			const t = i * 0.1;
			// A refused move puts the runner back on their own cell: no jump, the window runs on.
			if (i % 15 === 0) tracker.reset(t);
			reject = tracker.observe("ok", 32 * t, 0, t, th).reject;
		}
		expect(reject).toBe("speed");
	});
	it("a hop back of more than gapStuds every 1.5 s does not keep the window short", () => {
		const tracker = new SampleTracker();
		let reject: string | undefined;
		let x = 0;
		for (let i = 1; i <= 60 && reject === undefined; i++) {
			x += i % 15 === 0 ? -(th.gapStuds + 2) : 3.2;
			reject = tracker.observe("ok", x, 0, i * 0.1, th).reject;
		}
		expect(reject).toBe("speed");
	});
	it("turns count: a fast runner zig-zagging through a corridor is still refused", () => {
		const tracker = new SampleTracker();
		let reject: string | undefined;
		// 3.2 studs per 0.1 s (32 studs/s), turning 90 degrees every step: little net progress.
		for (let i = 1; i <= 40 && reject === undefined; i++) {
			const x = math.floor(i / 2) * 3.2;
			const z = math.floor((i + 1) / 2) * 3.2;
			reject = tracker.observe("ok", x, z, i * 0.1, th).reject;
		}
		expect(reject).toBe("speed");
	});
	it("catching up after a stall counts as gapStuds, not as a sprint; a teleport counts nothing", () => {
		const tracker = new SampleTracker();
		let reject: string | undefined;
		// Walking at 16, frozen for a second, then the client catches up 16 studs in one sample.
		for (let i = 0; i <= 10; i++) reject = reject ?? tracker.observe("ok", 1.6 * i, 0, i * 0.1, th).reject;
		for (let i = 11; i <= 20; i++) reject = reject ?? tracker.observe("ok", 16, 0, i * 0.1, th).reject;
		expect(16 > th.gapStuds).toBe(true);
		for (let i = 21; i <= 50; i++) reject = reject ?? tracker.observe("ok", 32 + 1.6 * (i - 21), 0, i * 0.1, th).reject;
		expect(reject === undefined).toBe(true);
		// The server's own teleport, however far, counts nothing.
		const moved = new SampleTracker();
		let after: string | undefined;
		for (let i = 0; i <= 10; i++) after = after ?? moved.observe("ok", 1.6 * i, 0, i * 0.1, th).reject;
		moved.reset(1.05);
		for (let i = 11; i <= 40; i++) after = after ?? moved.observe("ok", 500 + 1.6 * (i - 11), 0, i * 0.1, th).reject;
		expect(after === undefined).toBe(true);
	});
	it("after a server teleport, samples are not judged for settleTenths", () => {
		const tracker = new SampleTracker();
		tracker.reset(10); // put back at t = 10
		const settle = th.settleTenths / 10;
		// A client still reporting its old position, off the runner's cells, is not refused...
		for (let i = 0; i * 0.1 < settle - 0.05; i++) {
			const seen = tracker.observe("wall", 0, 0, 10 + i * 0.1, th);
			expect(seen.reject === undefined && !seen.speedFlag).toBe(true);
		}
		// ...but once settled, graceSamples wall samples in a row are.
		let reject: string | undefined;
		for (let i = 0; i < th.graceSamples; i++) reject = tracker.observe("wall", 0, 0, 10 + settle + i * 0.1, th).reject;
		expect(reject).toBe("wall");
	});
});
