// The course generator: seed -> stage plan -> candidate rooms -> stitched, self-contained spec.
// Pure: no Roblox services. Runs in Lune (check.sh's daily proof, daily-publish.sh), never on
// game servers, which only read the published spec.
//
// - Plan: 4 stages, 11 chunks. S1 easy, mid; S2 mid, hard, easy; S3 mid, set-piece, hard;
//   S4 easy, mid, hard.
// - A candidate is a template under one transform and one variant. Each one is linted, solved and
//   skip-checked once (buildPool memoizes it); only candidates that pass enter a course.
// - Rules: no template twice in a run, no tag shared by two chunks in a row, and the easy chunk
//   after a hard one must be a breather. Each entry must meet the previous exit inside the
//   course width (a port mismatch otherwise). Total par must be inside the par window.
// - The search is a depth-first walk over rng-shuffled candidates with a node budget. When a
//   seed finds nothing, the generator rerolls with seed + n, up to MAX_REROLLS times, and then
//   reports a fallback.
import { Rng, toU32 } from "@haulbeam/rng";
import { Grid, OBJECT_MECHANICS, ObjectMechanic, PoolClass, STEP_SECONDS, cellX, findGlyph } from "./grid";
import { lintGrid, lintTemplate } from "./lint";
import { actionToken } from "./rules";
import { geodesicSteps, solveGrid } from "./solve";
import { Template, withVariant } from "./template";
import { TransformId, transformGrid } from "./transform";
import { COURSE_SPEC_VERSION, COURSE_WIDTH, ChunkSpec, CourseSpec, courseHashOf } from "./course";

export const STAGE_PLAN: ReadonlyArray<{ readonly stage: number; readonly pool: PoolClass }> = [
	{ stage: 1, pool: "easy" },
	{ stage: 1, pool: "mid" },
	{ stage: 2, pool: "mid" },
	{ stage: 2, pool: "hard" },
	{ stage: 2, pool: "easy" },
	{ stage: 3, pool: "mid" },
	{ stage: 3, pool: "setpiece" },
	{ stage: 3, pool: "hard" },
	{ stage: 4, pool: "easy" },
	{ stage: 4, pool: "mid" },
	{ stage: 4, pool: "hard" },
];

export interface GeneratorRules {
	/** Par window in seconds (par steps x STEP_SECONDS). */
	readonly parMinSeconds: number;
	readonly parMaxSeconds: number;
	readonly maxRerolls: number;
	/** Search nodes per seed before it rerolls. */
	readonly nodeBudget: number;
}

export const DEFAULT_RULES: GeneratorRules = { parMinSeconds: 150, parMaxSeconds: 240, maxRerolls: 32, nodeBudget: 4000 };

/** One usable room: a template under a transform and a variant, solved. */
export interface Candidate {
	readonly template: Template;
	readonly transform: TransformId;
	readonly variant: number;
	readonly grid: Grid;
	readonly par: number;
	readonly floor: number;
	readonly route: string;
	readonly entryX: number;
	readonly exitX: number;
}

/** Why a template, transform and variant was left out of the pool. */
export interface Rejection {
	readonly template: string;
	readonly transform: TransformId;
	readonly variant: number;
	readonly reason: string;
}

export interface Pool {
	/** Candidates by pool class, in template file order, then transform, then variant. */
	readonly byClass: Readonly<Record<PoolClass, ReadonlyArray<Candidate>>>;
	readonly rejections: ReadonlyArray<Rejection>;
	/** Template lint errors (a template with any is left out entirely). */
	readonly lintErrors: ReadonlyArray<string>;
}

/** Solves one candidate, or says why it is not usable. */
export function evaluateCandidate(template: Template, transform: TransformId, variant: number): Candidate | string {
	const grid = transformGrid(withVariant(template, variant), transform);
	const lint = lintGrid(grid);
	if (lint.size() > 0) return `lint: ${lint[0]}`;
	const solved = solveGrid(grid);
	if (!solved.solvable) return "unsolvable";
	for (const tag of template.tags) {
		if (!(OBJECT_MECHANICS as ReadonlyArray<string>).includes(tag)) continue;
		if (solveGrid(grid, [tag as ObjectMechanic]).solvable) return `skippable without ${tag}`;
	}
	const floor = geodesicSteps(grid);
	return {
		template,
		transform,
		variant,
		grid,
		par: solved.cost,
		floor,
		route: solved.actions.map(actionToken).join(""),
		entryX: cellX(grid.width, findGlyph(grid, "E")),
		exitX: cellX(grid.width, findGlyph(grid, "X")),
	};
}

/** Lints, solves and skip-checks every template under every transform and variant, once. */
export function buildPool(templates: ReadonlyArray<Template>): Pool {
	const byClass: Record<PoolClass, Array<Candidate>> = { easy: [], mid: [], hard: [], setpiece: [] };
	const rejections = new Array<Rejection>();
	const lintErrors = new Array<string>();
	const ids = new Array<string>();
	for (const t of templates) {
		if (ids.includes(t.id)) {
			lintErrors.push(`${t.id}: id used twice`);
			continue;
		}
		ids.push(t.id);
		const errors = lintTemplate(t);
		if (errors.size() > 0) {
			for (const e of errors) lintErrors.push(`${t.id}: ${e}`);
			continue;
		}
		for (const transform of t.transforms) {
			for (let v = 0; v < t.variants.size(); v++) {
				const c = evaluateCandidate(t, transform, v);
				if (typeIs(c, "string")) rejections.push({ template: t.id, transform, variant: v, reason: c });
				else byClass[t.pool].push(c);
			}
		}
	}
	return { byClass, rejections, lintErrors };
}

function sharesTag(a: Candidate, b: Candidate): boolean {
	for (const t of a.template.tags) if (b.template.tags.includes(t)) return true;
	return false;
}

function shuffled<T>(list: ReadonlyArray<T>, rng: Rng): Array<T> {
	const out = [...list];
	for (let i = out.size() - 1; i > 0; i--) {
		const j = rng.nextInt(i + 1);
		const tmp = out[i];
		out[i] = out[j];
		out[j] = tmp;
	}
	return out;
}

/** Steps to seconds. */
export function parSeconds(steps: number): number {
	return steps * STEP_SECONDS;
}

export type GenerateResult =
	| { readonly ok: true; readonly spec: CourseSpec; readonly reroll: number }
	| { readonly ok: false; readonly reason: string };

/** Tries one seed: a depth-first search over shuffled candidates. */
function trySeed(pool: Pool, seed: number, rules: GeneratorRules): Array<Candidate> | undefined {
	const rng = new Rng(seed);
	// Shuffle every slot's list up front, so the order never depends on how the search went.
	const orders = STAGE_PLAN.map((slot) => shuffled(pool.byClass[slot.pool], rng));
	const chosen = new Array<Candidate>();
	let nodes = 0;
	const minSteps = rules.parMinSeconds / STEP_SECONDS;
	const maxSteps = rules.parMaxSeconds / STEP_SECONDS;

	const search = (slot: number, parSoFar: number, prevExit: number): boolean => {
		if (slot === STAGE_PLAN.size()) return parSoFar >= minSteps && parSoFar <= maxSteps;
		for (const c of orders[slot]) {
			nodes++;
			if (nodes > rules.nodeBudget) return false;
			if (parSoFar + c.par > maxSteps) continue;
			let used = false;
			for (const p of chosen) if (p.template.id === c.template.id) used = true;
			if (used) continue;
			const prev = chosen[chosen.size() - 1];
			if (prev !== undefined) {
				if (sharesTag(prev, c)) continue;
				if (prev.template.pool === "hard" && c.template.pool === "easy" && !c.template.breather) continue;
			}
			// The entry meets the previous exit; the chunk must fit in the course width.
			const x0 = prev === undefined ? math.floor(COURSE_WIDTH / 2) - c.entryX : prevExit - c.entryX;
			if (x0 < 0 || x0 + c.grid.width > COURSE_WIDTH) continue;
			chosen.push(c);
			if (search(slot + 1, parSoFar + c.par, x0 + c.exitX)) return true;
			chosen.pop();
		}
		return false;
	};
	return search(0, 0, 0) ? chosen : undefined;
}

/** Builds the self-contained spec from the chosen rooms. */
export function stitch(chosen: ReadonlyArray<Candidate>, date: string, practice: boolean): CourseSpec {
	const chunks = new Array<ChunkSpec>();
	let y0 = 0;
	let prevExit = 0;
	let par = 0;
	for (let i = 0; i < chosen.size(); i++) {
		const c = chosen[i];
		const x0 = i === 0 ? math.floor(COURSE_WIDTH / 2) - c.entryX : prevExit - c.entryX;
		const rows = new Array<string>();
		for (let y = 0; y < c.grid.height; y++) {
			let row = "";
			for (let x = 0; x < c.grid.width; x++) row += c.grid.cells[y * c.grid.width + x];
			rows.push(row);
		}
		const required = new Array<ObjectMechanic>();
		for (const tag of c.template.tags) {
			if ((OBJECT_MECHANICS as ReadonlyArray<string>).includes(tag)) required.push(tag as ObjectMechanic);
		}
		chunks.push({
			id: c.template.id,
			transform: c.transform,
			variant: c.variant,
			stage: STAGE_PLAN[i] !== undefined ? STAGE_PLAN[i].stage : 4,
			pool: c.template.pool,
			x0,
			y0,
			w: c.grid.width,
			h: c.grid.height,
			rows,
			objects: c.grid.objects.map((o) => ({ kind: o.kind, cell: o.cell })),
			lasers: c.grid.lasers.map((l) => ({ glyph: l.glyph, period: l.spec.period, on: l.spec.on, phase: l.spec.phase })),
			required,
			par: c.par,
			floor: c.floor,
			route: c.route,
		});
		par += c.par;
		y0 += c.grid.height;
		prevExit = x0 + c.exitX;
	}
	const body = { v: COURSE_SPEC_VERSION, date, practice, par, chunks };
	return { ...body, courseHash: courseHashOf(body) };
}

/** The day's course from its seed (a keyed hash of the secret salt and the date in daily-publish). */
export function generateCourse(
	pool: Pool,
	seed: number,
	date: string,
	rules: GeneratorRules = DEFAULT_RULES,
	practice = false,
): GenerateResult {
	for (let n = 0; n < rules.maxRerolls; n++) {
		const chosen = trySeed(pool, toU32(seed + n), rules);
		if (chosen !== undefined) return { ok: true, spec: stitch(chosen, date, practice), reroll: n };
	}
	return { ok: false, reason: `no course after ${rules.maxRerolls} rerolls` };
}
