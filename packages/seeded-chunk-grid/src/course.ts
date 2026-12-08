// The self-contained course spec: what daily-publish.sh writes to DailyCourses_v1/<yyyymmdd>,
// what the fallback course stores, and what game servers build. Every chunk is fully resolved
// (after its transform and variant), so retiring a template never changes a published date.
// Pure: no Roblox services.
import { hash32 } from "@haulbeam/rng";
import {
	Grid,
	LaserSpec,
	MAX_CHUNK_HEIGHT,
	MAX_CHUNK_WIDTH,
	OBJECT_MECHANICS,
	ObjectKind,
	ObjectMechanic,
	POOL_CLASSES,
	PoolClass,
	cellX,
	findGlyph,
	kindOf,
} from "./grid";
import { Action, HELD, PuzzleState, makeBoard, parseRoute, startState, step } from "./rules";
import { TransformId, isTransformId } from "./transform";

export const COURSE_SPEC_VERSION = 1;
/** Course width in cells. Chunks shift east-west so each entry meets the previous exit. */
export const COURSE_WIDTH = 24;

export interface ChunkSpec {
	readonly id: string;
	readonly transform: TransformId;
	readonly variant: number;
	/** Stage 1 to 4. */
	readonly stage: number;
	readonly pool: PoolClass;
	/** Course cell of the chunk's south-west corner. */
	readonly x0: number;
	readonly y0: number;
	readonly w: number;
	readonly h: number;
	/** Row strings, south row first (grid glyphs; objects are listed apart). */
	readonly rows: ReadonlyArray<string>;
	readonly objects: ReadonlyArray<{ readonly kind: ObjectKind; readonly cell: number }>;
	readonly lasers: ReadonlyArray<{ readonly glyph: string; readonly period: number; readonly on: number; readonly phase: number }>;
	/** Mechanic events the runner must make here before the exit counts. */
	readonly required: ReadonlyArray<ObjectMechanic>;
	/** Solver par in steps (an action counts 2). */
	readonly par: number;
	/** Shortest walk from entry to exit with everything open, in steps: the anti-cheat floor. */
	readonly floor: number;
	/** The solver's route (rules.actionToken text): BOLT-9 walks it. */
	readonly route: string;
}

export interface CourseSpec {
	readonly v: number;
	readonly date: string;
	/** True for the stored fallback course: no leaderboard, no streak loss. */
	readonly practice: boolean;
	/** Total par in steps. */
	readonly par: number;
	readonly chunks: ReadonlyArray<ChunkSpec>;
	/** 8 hex digits: hash32 of the canonical text (canonicalText). */
	readonly courseHash: string;
}

/** The chunk as a grid the rules can run. */
export function chunkGrid(c: ChunkSpec): Grid {
	const cells = new Array<string>();
	for (const row of c.rows) {
		for (let x = 1; x <= row.size(); x++) cells.push(row.sub(x, x));
	}
	const lasers = c.lasers.map((l) => ({ glyph: l.glyph, spec: { period: l.period, on: l.on, phase: l.phase } as LaserSpec }));
	return { width: c.w, height: c.h, cells, lasers, objects: c.objects };
}

function joinNumbers(list: ReadonlyArray<number>): string {
	return list.map((n) => tostring(n)).join(",");
}

/** The fixed text a course hash is taken over. Written by hand so field order never varies. */
export function canonicalText(spec: Omit<CourseSpec, "courseHash">): string {
	const parts = new Array<string>();
	parts.push(`v${spec.v}`, spec.date, spec.practice ? "practice" : "daily", tostring(spec.par));
	for (const c of spec.chunks) {
		const objects = c.objects.map((o) => `${o.kind}@${o.cell}`).join(";");
		const lasers = c.lasers.map((l) => `${l.glyph}:${joinNumbers([l.period, l.on, l.phase])}`).join(";");
		parts.push(
			[
				c.id,
				c.transform,
				tostring(c.variant),
				tostring(c.stage),
				c.pool,
				joinNumbers([c.x0, c.y0, c.w, c.h]),
				c.rows.join("/"),
				objects,
				lasers,
				c.required.join("+"),
				joinNumbers([c.par, c.floor]),
				c.route,
			].join("|"),
		);
	}
	return parts.join("\n");
}

export function courseHashOf(spec: Omit<CourseSpec, "courseHash">): string {
	return string.format("%08x", hash32(canonicalText(spec)));
}

/** Course cell of a chunk's entry or exit. */
export function portCell(c: ChunkSpec, which: "E" | "X"): { x: number; y: number } {
	const idx = findGlyph(chunkGrid(c), which);
	return { x: c.x0 + cellX(c.w, idx), y: c.y0 + (which === "E" ? 0 : c.h - 1) };
}

/** Replays a route with the server's rules (no laser margin); returns the end state or a reason. */
export function replayRoute(
	grid: Grid,
	actions: ReadonlyArray<Action>,
): { ok: true; end: PuzzleState; events: Array<ObjectMechanic> } | { ok: false; reason: string } {
	const board = makeBoard(grid);
	let state = startState(board);
	const events = new Array<ObjectMechanic>();
	for (const a of actions) {
		const r = step(board, state, a, { laserMargin: false });
		if (!r.ok) return { ok: false, reason: r.reason };
		state = r.state;
		if (r.event !== undefined && !events.includes(r.event)) events.push(r.event);
	}
	if (state.player !== board.exit) return { ok: false, reason: "route does not end on the exit" };
	return { ok: true, end: state, events };
}

// ---- Decoding an untrusted spec (read from the DataStore) -------------------------------------

function isInt(v: unknown, lo: number, hi: number): v is number {
	return typeIs(v, "number") && v % 1 === 0 && v >= lo && v <= hi;
}

function isStr(v: unknown, maxLen: number): v is string {
	return typeIs(v, "string") && v.size() <= maxLen;
}

function field(t: object, key: string): unknown {
	return (t as Record<string, unknown>)[key];
}

function decodeChunk(raw: unknown): ChunkSpec | string {
	if (!typeIs(raw, "table")) return "chunk is not a table";
	const id = field(raw, "id");
	const transform = field(raw, "transform");
	const variant = field(raw, "variant");
	const stage = field(raw, "stage");
	const pool = field(raw, "pool");
	const x0 = field(raw, "x0");
	const y0 = field(raw, "y0");
	const w = field(raw, "w");
	const h = field(raw, "h");
	const rows = field(raw, "rows");
	const objects = field(raw, "objects");
	const lasers = field(raw, "lasers");
	const required = field(raw, "required");
	const par = field(raw, "par");
	const floor = field(raw, "floor");
	const route = field(raw, "route");
	if (!isStr(id, 24) || id.match("^[%w_]+$")[0] === undefined) return "bad id";
	if (!isTransformId(transform)) return "bad transform";
	if (!isInt(variant, 0, 9) || !isInt(stage, 1, 4)) return "bad variant or stage";
	if (!typeIs(pool, "string") || !(POOL_CLASSES as ReadonlyArray<string>).includes(pool)) return "bad pool";
	if (!isInt(w, 3, MAX_CHUNK_WIDTH) || !isInt(h, 3, MAX_CHUNK_HEIGHT)) return "bad size";
	if (!isInt(x0, 0, COURSE_WIDTH - w) || !isInt(y0, 0, 100000)) return "bad offset";
	if (!typeIs(rows, "table") || (rows as Array<unknown>).size() !== h) return "bad rows";
	const rowList = new Array<string>();
	for (const r of rows as Array<unknown>) {
		if (!isStr(r, w) || r.size() !== w) return "bad row";
		for (let x = 1; x <= r.size(); x++) if (kindOf(r.sub(x, x)) === undefined) return "bad glyph";
		rowList.push(r);
	}
	if (!typeIs(objects, "table")) return "bad objects";
	const objectList = new Array<{ kind: ObjectKind; cell: number }>();
	for (const o of objects as Array<unknown>) {
		if (!typeIs(o, "table")) return "bad object";
		const kind = field(o, "kind");
		const cell = field(o, "cell");
		if ((kind !== "crate" && kind !== "battery") || !isInt(cell, 0, w * h - 1)) return "bad object";
		objectList.push({ kind, cell });
	}
	if (objectList.size() > 2) return "too many objects";
	if (!typeIs(lasers, "table")) return "bad lasers";
	const laserList = new Array<{ glyph: string; period: number; on: number; phase: number }>();
	for (const l of lasers as Array<unknown>) {
		if (!typeIs(l, "table")) return "bad laser";
		const glyph = field(l, "glyph");
		const period = field(l, "period");
		const on = field(l, "on");
		const phase = field(l, "phase");
		if ((glyph !== "L" && glyph !== "M") || !isInt(period, 2, 48) || !isInt(on, 1, 47) || !isInt(phase, 0, 47)) return "bad laser";
		laserList.push({ glyph, period, on, phase });
	}
	if (!typeIs(required, "table")) return "bad required";
	const requiredList = new Array<ObjectMechanic>();
	for (const m of required as Array<unknown>) {
		if (!typeIs(m, "string") || !(OBJECT_MECHANICS as ReadonlyArray<string>).includes(m)) return "bad required";
		requiredList.push(m as ObjectMechanic);
	}
	if (!isInt(par, 1, 100000) || !isInt(floor, 1, 100000) || floor > par) return "bad par or floor";
	if (!isStr(route, 4000)) return "bad route";
	return {
		id,
		transform,
		variant,
		stage,
		pool: pool as PoolClass,
		x0,
		y0,
		w,
		h,
		rows: rowList,
		objects: objectList,
		lasers: laserList,
		required: requiredList,
		par,
		floor,
		route,
	};
}

export type DecodeResult = { readonly ok: true; readonly spec: CourseSpec } | { readonly ok: false; readonly reason: string };

/**
 * Checks an untrusted spec all the way: shape, glyphs, ports meeting end to end, the hash, and
 * every chunk's route replayed to its exit making its required events. No search runs here.
 */
export function decodeCourseSpec(raw: unknown, expectDate?: string): DecodeResult {
	if (!typeIs(raw, "table")) return { ok: false, reason: "not a table" };
	const v = field(raw, "v");
	const date = field(raw, "date");
	const practice = field(raw, "practice");
	const par = field(raw, "par");
	const chunks = field(raw, "chunks");
	const courseHash = field(raw, "courseHash");
	if (v !== COURSE_SPEC_VERSION) return { ok: false, reason: "unknown version" };
	if (!isStr(date, 8) || date.match("^%d%d%d%d%d%d%d%d$")[0] === undefined) return { ok: false, reason: "bad date" };
	if (expectDate !== undefined && date !== expectDate) return { ok: false, reason: "wrong date" };
	if (!typeIs(practice, "boolean") || !isInt(par, 1, 1000000) || !isStr(courseHash, 8)) return { ok: false, reason: "bad header" };
	if (!typeIs(chunks, "table") || (chunks as Array<unknown>).size() < 1 || (chunks as Array<unknown>).size() > 20) {
		return { ok: false, reason: "bad chunk list" };
	}
	const list = new Array<ChunkSpec>();
	let sum = 0;
	for (const rawChunk of chunks as Array<unknown>) {
		const c = decodeChunk(rawChunk);
		if (typeIs(c, "string")) return { ok: false, reason: `chunk ${list.size() + 1}: ${c}` };
		const grid = chunkGrid(c);
		const actions = parseRoute(c.route);
		if (actions === undefined) return { ok: false, reason: `chunk ${c.id}: bad route text` };
		const replay = replayRoute(grid, actions);
		if (!replay.ok) return { ok: false, reason: `chunk ${c.id}: route ${replay.reason}` };
		for (const m of c.required) {
			if (!replay.events.includes(m)) return { ok: false, reason: `chunk ${c.id}: route skips ${m}` };
		}
		if (list.size() > 0) {
			const prev = list[list.size() - 1];
			const out = portCell(prev, "X");
			const into = portCell(c, "E");
			if (out.x !== into.x || out.y + 1 !== into.y) return { ok: false, reason: `chunk ${c.id}: entry does not meet the exit before it` };
		}
		sum += c.par;
		list.push(c);
	}
	if (sum !== par) return { ok: false, reason: "par does not add up" };
	const spec: CourseSpec = { v, date, practice, par, chunks: list, courseHash };
	if (courseHashOf(spec) !== courseHash) return { ok: false, reason: "courseHash mismatch" };
	return { ok: true, spec };
}

/** Course cell (x, y) of a chunk-local cell index. */
export function courseCell(c: ChunkSpec, index: number): { x: number; y: number } {
	return { x: c.x0 + (index % c.w), y: c.y0 + math.floor(index / c.w) };
}

/** HELD, re-exported for game code that reads object positions. */
export { HELD };
