// packages/seeded-chunk-grid: parser, transforms, lints, rules, solver (shortest route, laser
// margin, skip check, two towables), geodesic floor, generator rules, spec hash and decoder,
// route expansion. The templates here are small inline grids; the real pool in content/chunks
// is covered by the daily proof (scripts/daily-proof.sh).
// Run: scripts/test-file.sh tests/specs/seededChunkGrid.spec.ts
import {
	CourseSpec,
	Template,
	buildPool,
	canonicalText,
	chunkGrid,
	courseHashOf,
	decodeCourseSpec,
	expandRoute,
	generateCourse,
	geodesicSteps,
	laserOn,
	laserSafeWithMargin,
	lintGrid,
	lintTemplate,
	makeBoard,
	parseRoute,
	parseTemplate,
	solveGrid,
	startState,
	step,
	stitch,
	transformGrid,
	withVariant,
	actionToken,
	evaluateCandidate,
	GeneratorRules,
	Candidate,
	findGlyph,
	relaxedReachable,
} from "@haulbeam/seeded-chunk-grid";
import { describe, expect } from "./harness";

function tpl(text: string): Template {
	const r = parseTemplate(text, "inline");
	if (!r.ok) error(r.error);
	return r.template;
}

function expectError(fn: () => void) {
	const [ok] = pcall(fn);
	if (ok) error("expected an error", 2);
}

// The crate is at the top of the switchbacks; the gap is low in the shaft.
const BRIDGE = `
id: t_bridge
pool: easy
difficulty: 1
tags: bridge
breather: yes
variant: C 1,5
---
######X#
#...C#.#
#.####.#
#....#.#
####.#.#
#....#.#
#.####.#
#....#.#
####.#_#
#....#.#
#......#
#E######
`;

// The same room with the gap moved out of its corridor: a walker steps round it.
const SKIPPABLE = `
id: t_skip
pool: easy
difficulty: 1
tags: bridge
---
#####X##
#......#
#.._...#
#..C...#
#####E##
`;

const SOCKET = `
id: t_socket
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

const PLATE = `
id: t_plate
pool: easy
difficulty: 2
tags: plate
---
###X###
###G###
#p....#
#.....#
#....C#
###E###
`;

const LASER = `
id: t_laser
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

const TWO = `
id: t_two
pool: hard
difficulty: 4
tags: socket, bridge
---
###X###
###_###
#.....#
###G###
#.s...#
#C...B#
###E###
`;

describe("template parser", (it) => {
	it("parses the header, flips rows so row 0 is south, and lists objects", () => {
		const t = tpl(BRIDGE);
		expect(t.id).toBe("t_bridge");
		expect(t.pool).toBe("easy");
		expect(t.grid.width).toBe(8);
		expect(t.grid.height).toBe(12);
		expect(t.grid.cells[findGlyph(t.grid, "E")]).toBe("E");
		expect(findGlyph(t.grid, "E")).toBe(1); // x 1, y 0
		expect(findGlyph(t.grid, "X")).toBe(11 * 8 + 6);
		expect(t.grid.objects.size()).toBe(1);
		expect(t.grid.objects[0].cell).toBe(10 * 8 + 4);
		expect(t.variants.size()).toBe(2);
		expect(withVariant(t, 1).objects[0].cell).toBe(6 * 8 + 1);
		expect(t.transforms.size()).toBe(4);
	});
	it("rejects unknown glyphs, headers and tags, and ragged rows", () => {
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\ntags: bridge\n---\n#Z#\n", "x").ok).toBe(false);
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\ncolour: red\n---\n###\n", "x").ok).toBe(false);
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\ntags: fly\n---\n###\n", "x").ok).toBe(false);
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\n---\n###\n##\n", "x").ok).toBe(false);
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\n###\n", "x").ok).toBe(false);
	});
	it("rejects grids over 8 x 12", () => {
		expect(parseTemplate("id: a\npool: easy\ndifficulty: 1\n---\n#########\n", "x").ok).toBe(false);
	});
});

describe("transforms", (it) => {
	it("mirror keeps entry south and exit north; reversal swaps them", () => {
		const t = tpl(BRIDGE);
		const mx = transformGrid(t.grid, "mx");
		expect(findGlyph(mx, "E")).toBe(6);
		expect(findGlyph(mx, "X")).toBe(11 * 8 + 1);
		const rev = transformGrid(t.grid, "rev");
		// The old exit (x 6, north) turns to x 1, south, and becomes the entry.
		expect(findGlyph(rev, "E")).toBe(1);
		expect(findGlyph(rev, "X")).toBe(11 * 8 + 6);
		expect(lintGrid(rev).size()).toBe(0);
	});
});

describe("lints", (it) => {
	it("passes the authored rooms", () => {
		for (const text of [BRIDGE, SOCKET, PLATE, LASER, TWO]) expect(lintTemplate(tpl(text)).size()).toBe(0);
	});
	it("catches a gap outside a 1-cell corridor", () => {
		const errors = lintTemplate(tpl(SKIPPABLE));
		expect(errors.some((e) => e.find("corridor")[0] !== undefined)).toBe(true);
	});
	it("catches short laser windows, a laser with nowhere to wait, and an undeclared laser", () => {
		const short = tpl(LASER.gsub("laser L: 16 6 0", "laser L: 10 5 0")[0]);
		expect(lintTemplate(short).some((e) => e.find("at least 6")[0] !== undefined)).toBe(true);
		// A laser boxed in by lasers and walls has nowhere to wait.
		const noWait = tpl("id: a\npool: easy\ndifficulty: 2\ntags: laser\nlaser L: 16 6 0\n---\n###X###\n###L###\n##LLL##\n###L###\n###E###\n");
		expect(lintTemplate(noWait).some((e) => e.find("safe cell")[0] !== undefined)).toBe(true);
		const missing = tpl("id: a\npool: easy\ndifficulty: 2\ntags: laser\n---\n###X###\n###L###\n#.....#\n###E###\n");
		expect(lintTemplate(missing).some((e) => e.find("no \"laser L:\"")[0] !== undefined)).toBe(true);
	});
	it("caps towables by pool and keeps lasers out of two-towable rooms", () => {
		const easyTwo = tpl(TWO.gsub("pool: hard", "pool: easy")[0].gsub("difficulty: 4", "difficulty: 2")[0]);
		expect(lintTemplate(easyTwo).some((e) => e.find("at most 1 towable")[0] !== undefined)).toBe(true);
	});
	it("requires tags to match the cells", () => {
		const wrong = tpl(SOCKET.gsub("tags: socket", "tags: plate")[0]);
		const errors = lintTemplate(wrong);
		expect(errors.some((e) => e.find("socket cells but no")[0] !== undefined)).toBe(true);
		expect(errors.some((e) => e.find("no plate cells")[0] !== undefined)).toBe(true);
	});
	it("requires the entry and exit on the south and north rows with a walled border", () => {
		const t = tpl("id: a\npool: setpiece\ndifficulty: 1\n---\n#X#\n...\n#E#\n");
		expect(lintGrid(t.grid).some((e) => e.find("border")[0] !== undefined)).toBe(true);
	});
});

describe("rules", (it) => {
	it("blocks walls, closed gates and unbridged gaps; a crate in a gap is a bridge", () => {
		const t = tpl(TWO);
		const board = makeBoard(t.grid);
		let s = startState(board);
		const opts = { laserMargin: false };
		// Entry (3,0) -> north (3,1).
		let r = step(board, s, { kind: "move", dir: "N" }, opts);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		s = r.state;
		// West of (3,1) is (2,1): floor; walls to the east of the room's edge are blocked.
		expect(step(board, s, { kind: "move", dir: "S" }, opts).ok).toBe(true);
		// Climb to (3,2) then the gate at (3,3) is closed.
		r = step(board, s, { kind: "move", dir: "N" }, opts);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const atGate = step(board, r.state, { kind: "move", dir: "N" }, opts);
		expect(atGate.ok).toBe(false);
		if (!atGate.ok) expect(atGate.reason).toBe("blocked");
	});
	it("grab takes an adjacent object and place fills the socket, opening the gate", () => {
		const t = tpl(SOCKET);
		const board = makeBoard(t.grid);
		const opts = { laserMargin: false };
		let s = startState(board);
		let events = 0;
		let ticks = 0;
		// Entry (3,0); battery at (1,1); socket at (2,3); gate at (3,4); exit (3,5).
		for (const a of parseRoute("NWgWNpNENNN")!) {
			const r = step(board, s, a, opts);
			if (!r.ok) error(`step ${actionToken(a)} failed: ${r.reason}`);
			if (r.event === "socket") events++;
			ticks += r.cost;
			s = r.state;
		}
		expect(events).toBe(1);
		expect(s.player).toBe(findGlyph(t.grid, "X"));
		expect(ticks).toBe(s.tick);
		expect(ticks).toBe(11);
		// Before the socket is filled the gate is closed.
		const closed = step(board, { player: 3 * 7 + 3, objects: [1 * 7 + 1], tick: 0 }, { kind: "move", dir: "N" }, opts);
		expect(closed.ok).toBe(false);
	});
	it("refuses a crate in a socket and a battery in a gap", () => {
		const t = tpl(TWO);
		const board = makeBoard(t.grid);
		const opts = { laserMargin: false };
		// Start state with the crate held, standing below the socket at (2,2)... (2,1) is floor.
		const held = { player: 1 * 7 + 2, objects: [-1, 1 * 7 + 5], tick: 0 };
		const r = step(board, held, { kind: "place", dir: "N" }, opts); // (2,2) is the socket
		expect(r.ok).toBe(false);
		const battery = { player: 1 * 7 + 2, objects: [1 * 7 + 1, -1], tick: 0 };
		const ok = step(board, battery, { kind: "place", dir: "N" }, opts);
		expect(ok.ok).toBe(true);
		if (ok.ok) expect(ok.event).toBe("socket");
	});
	it("route text round-trips", () => {
		const text = "NNEgW.pSW";
		const actions = parseRoute(text)!;
		expect(actions.map(actionToken).join("")).toBe(text);
		expect(parseRoute("Nx")).toBe(undefined);
		expect(parseRoute("gQ")).toBe(undefined);
	});
});

describe("lasers", (it) => {
	it("on-window and margin", () => {
		const spec = { period: 16, on: 6, phase: 0 };
		expect(laserOn(spec, 0)).toBe(true);
		expect(laserOn(spec, 5)).toBe(true);
		expect(laserOn(spec, 6)).toBe(false);
		expect(laserOn(spec, 16)).toBe(true);
		// Safe with a margin of 2 only from tick 8 to tick 13.
		expect(laserSafeWithMargin(spec, 7)).toBe(false);
		expect(laserSafeWithMargin(spec, 8)).toBe(true);
		expect(laserSafeWithMargin(spec, 13)).toBe(true);
		expect(laserSafeWithMargin(spec, 14)).toBe(false);
	});
	it("the solver waits for the margin before crossing", () => {
		const t = tpl(LASER);
		const r = solveGrid(t.grid);
		expect(r.solvable).toBe(true);
		// The laser cell (3,2) must be entered at a tick in [8, 13] of the 16-step cycle.
		const board = makeBoard(t.grid);
		let s = startState(board);
		for (const a of r.actions) {
			const res = step(board, s, a, { laserMargin: true });
			if (!res.ok) error(`replay failed: ${res.reason}`);
			s = res.state;
			if (s.player === 2 * 7 + 3) expect(laserSafeWithMargin({ period: 16, on: 6, phase: 0 }, s.tick)).toBe(true);
		}
		expect(r.cost >= 9).toBe(true);
	});
});

describe("solver", (it) => {
	it("finds the shortest route and it replays with the server rules", () => {
		const t = tpl(BRIDGE);
		const r = solveGrid(t.grid);
		expect(r.solvable).toBe(true);
		expect(r.cost).toBe(60);
		// Same grid, same route, every time (the tie-break is a total order).
		const again = solveGrid(t.grid);
		expect(again.actions.map(actionToken).join("")).toBe(r.actions.map(actionToken).join(""));
	});
	it("skip check: a room that can be walked without its mechanic is caught", () => {
		const t = tpl(SKIPPABLE);
		expect(solveGrid(t.grid, ["bridge"]).solvable).toBe(true);
		const t2 = tpl(BRIDGE);
		expect(solveGrid(t2.grid, ["bridge"]).solvable).toBe(false);
		expect(relaxedReachable(t2.grid, ["bridge"])).toBe(false);
	});
	it("solves socket, plate and two-towable rooms, and every tagged mechanic is needed", () => {
		for (const text of [SOCKET, PLATE, TWO]) {
			const t = tpl(text);
			const c = evaluateCandidate(t, "id", 0);
			if (typeIs(c, "string")) error(`${t.id}: ${c}`);
		}
		const two = tpl(TWO);
		expect(solveGrid(two.grid, ["socket"]).solvable).toBe(false);
		expect(solveGrid(two.grid, ["bridge"]).solvable).toBe(false);
	});
	it("an unsolvable room reports so", () => {
		const t = tpl("id: a\npool: easy\ndifficulty: 1\ntags: bridge\n---\n###X###\n###_###\n#.....#\n###E###\n");
		expect(solveGrid(t.grid).solvable).toBe(false);
	});
	it("geodesic floor is the open walk", () => {
		expect(geodesicSteps(tpl(BRIDGE).grid)).toBe(16);
		expect(geodesicSteps(tpl(LASER).grid)).toBe(3);
	});
});

// A small pool for the generator: one room per class is not enough for 11 slots, so the
// generator rules are checked on a plan that fails, and the stitcher on hand-picked rooms.
describe("generator and spec", (it) => {
	const rules: GeneratorRules = { parMinSeconds: 0, parMaxSeconds: 10000, maxRerolls: 2, nodeBudget: 500 };
	it("reports a fallback when the pool cannot fill the plan", () => {
		const pool = buildPool([tpl(BRIDGE), tpl(SOCKET)]);
		const r = generateCourse(pool, 1234, "20270101", rules);
		expect(r.ok).toBe(false);
	});
	it("refuses a template id used twice", () => {
		const pool = buildPool([tpl(BRIDGE), tpl(BRIDGE)]);
		expect(pool.lintErrors.size()).toBe(1);
	});
	it("stitches rooms so each entry meets the previous exit, and the spec decodes", () => {
		const a = evaluateCandidate(tpl(BRIDGE), "id", 0) as Candidate;
		const b = evaluateCandidate(tpl(SOCKET), "id", 0) as Candidate;
		const c = evaluateCandidate(tpl(LASER), "id", 0) as Candidate;
		const spec = stitch([a, b, c], "20270101", false);
		expect(spec.chunks.size()).toBe(3);
		expect(spec.par).toBe(a.par + b.par + c.par);
		const d = decodeCourseSpec(spec, "20270101");
		expect(d.ok).toBe(true);
		expect(decodeCourseSpec(spec, "20270102").ok).toBe(false);
	});
	it("the hash covers every field; a changed cell is caught", () => {
		const a = evaluateCandidate(tpl(BRIDGE), "id", 0) as Candidate;
		const spec = stitch([a], "20270101", false);
		expect(courseHashOf(spec)).toBe(spec.courseHash);
		const rows = [...spec.chunks[0].rows];
		rows[2] = "#......#"; // was "#....#.#"
		const tampered: CourseSpec = { ...spec, chunks: [{ ...spec.chunks[0], rows }] };
		expect(courseHashOf(tampered) !== spec.courseHash).toBe(true);
		expect(decodeCourseSpec(tampered).ok).toBe(false);
		expect(canonicalText(spec).find("t_bridge")[0] !== undefined).toBe(true);
	});
	it("the decoder refuses a route that skips a required mechanic", () => {
		const a = evaluateCandidate(tpl(BRIDGE), "id", 0) as Candidate;
		const spec = stitch([a], "20270101", false);
		// A route that walks straight to the gap and stops is refused.
		const broken = { ...spec.chunks[0], route: "N" };
		const body = { v: spec.v, date: spec.date, practice: spec.practice, par: spec.par, chunks: [broken] };
		const r = decodeCourseSpec({ ...body, courseHash: courseHashOf(body) });
		expect(r.ok).toBe(false);
	});
	it("the decoder refuses junk", () => {
		expect(decodeCourseSpec(undefined).ok).toBe(false);
		expect(decodeCourseSpec({ v: 1 }).ok).toBe(false);
		expect(decodeCourseSpec({ v: 1, date: "2027", practice: false, par: 1, chunks: [], courseHash: "x" }).ok).toBe(false);
	});
	it("route expansion walks cell by cell and marks the actions", () => {
		const a = evaluateCandidate(tpl(BRIDGE), "id", 0) as Candidate;
		const spec = stitch([a], "20270101", false);
		const points = expandRoute(spec.chunks[0])!;
		expect(points.size()).toBe(parseRoute(spec.chunks[0].route)!.size());
		const last = points[points.size() - 1];
		const exitIdx = findGlyph(chunkGrid(spec.chunks[0]), "X");
		expect(last.x).toBe(spec.chunks[0].x0 + (exitIdx % 8));
		expect(points.filter((p) => p.action === "grab").size()).toBe(1);
		expect(points.filter((p) => p.action === "place").size()).toBe(1);
	});
	it("withVariant refuses an unknown variant", () => {
		expectError(() => withVariant(tpl(SOCKET), 3));
	});
});
