// Template lints. A template with any lint error never enters a course. Pure: no Roblox services.
// - Shape: entry is one cell on the south row, exit one cell on the north row, and every other
//   border cell is a wall.
// - Gaps are single cells inside a 1-cell corridor: walls on both sides across the corridor,
//   open cells on both ends along it. Two gaps never touch. (With orthogonal moves only and a
//   per-runner barrier over every unbridged gap, nobody can cross a gap without a bridge.)
// - Lasers: on- and off-windows of at least MIN_LASER_WINDOW steps, a cycle of at most
//   MAX_LASER_CYCLE, and every laser cell has a non-laser open neighbour to wait in.
// - Towables: at most 2 in a hard chunk (which has no lasers and at most 48 open cells), at
//   most 1 elsewhere, none in a set-piece.
// - Gates, plates and sockets: every channel with a gate has a trigger and every trigger a gate.
// - Tags match the cells: bridge <-> gap, socket <-> socket, plate <-> plate, laser <-> laser.
import { Grid, MechanicTag, channelOf, kindOf, laserCycle, neighbour, cellX, cellY } from "./grid";
import { Template } from "./template";

export const MIN_LASER_WINDOW = 6;
export const MAX_LASER_CYCLE = 24;
export const MAX_OPEN_CELLS_TWO_TOWABLES = 48;

function kindAt(grid: Grid, index: number): string {
	return index < 0 ? "wall" : (kindOf(grid.cells[index]) ?? "wall");
}

/** Every lint error of the grid alone (after a transform too). */
export function lintGrid(grid: Grid): Array<string> {
	const errors = new Array<string>();
	const { width, height } = grid;
	let entries = 0;
	let exits = 0;
	let open = 0;
	for (let i = 0; i < grid.cells.size(); i++) {
		const k = kindAt(grid, i);
		const x = cellX(width, i);
		const y = cellY(width, i);
		const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
		if (k !== "wall") open++;
		if (k === "entry") {
			entries++;
			if (y !== 0 || x === 0 || x === width - 1) errors.push(`entry at ${x},${y} is not inside the south row`);
		} else if (k === "exit") {
			exits++;
			if (y !== height - 1 || x === 0 || x === width - 1) errors.push(`exit at ${x},${y} is not inside the north row`);
		} else if (border && k !== "wall") {
			errors.push(`border cell ${x},${y} is not a wall`);
		}
		if (k === "gap") {
			const n = kindAt(grid, neighbour(width, height, i, "N"));
			const s = kindAt(grid, neighbour(width, height, i, "S"));
			const e = kindAt(grid, neighbour(width, height, i, "E"));
			const w = kindAt(grid, neighbour(width, height, i, "W"));
			const solid = (a: string) => a === "wall";
			const ok = (a: string) => a !== "wall" && a !== "gap";
			const northSouth = solid(e) && solid(w) && ok(n) && ok(s);
			const eastWest = solid(n) && solid(s) && ok(e) && ok(w);
			if (!northSouth && !eastWest) errors.push(`gap at ${x},${y} is not inside a 1-cell corridor`);
		}
		if (k === "laser") {
			let waitCell = false;
			for (const d of ["N", "E", "S", "W"] as const) {
				const nk = kindAt(grid, neighbour(width, height, i, d));
				if (nk !== "wall" && nk !== "laser" && nk !== "gap" && nk !== "gate") waitCell = true;
			}
			if (!waitCell) errors.push(`laser at ${x},${y} has no safe cell to wait in`);
		}
	}
	if (entries !== 1) errors.push(`expected 1 entry, found ${entries}`);
	if (exits !== 1) errors.push(`expected 1 exit, found ${exits}`);

	for (const laser of grid.lasers) {
		const s = laser.spec;
		if (s.period < 2 * MIN_LASER_WINDOW || s.on < MIN_LASER_WINDOW || s.period - s.on < MIN_LASER_WINDOW) {
			errors.push(`laser ${laser.glyph}: on and off windows must each be at least ${MIN_LASER_WINDOW} steps`);
		}
		if (s.phase < 0 || s.phase >= s.period) errors.push(`laser ${laser.glyph}: phase must be in [0, period)`);
	}
	if (laserCycle(grid) > MAX_LASER_CYCLE) errors.push(`laser cycle is over ${MAX_LASER_CYCLE} steps`);
	for (const glyph of ["L", "M"]) {
		const used = grid.cells.includes(glyph);
		const declared = grid.lasers.some((l) => l.glyph === glyph);
		if (used && !declared) errors.push(`laser ${glyph} is used but has no "laser ${glyph}:" line`);
		if (declared && !used) errors.push(`laser ${glyph} is declared but not used`);
	}

	for (const channel of [1, 2]) {
		let gates = 0;
		let triggers = 0;
		for (const g of grid.cells) {
			if (channelOf(g) !== channel) continue;
			if (kindOf(g) === "gate") gates++;
			else triggers++;
		}
		if (gates > 0 && triggers === 0) errors.push(`channel ${channel} has gates but no plate or socket`);
		if (triggers > 0 && gates === 0) errors.push(`channel ${channel} has a plate or socket but no gate`);
	}
	for (const o of grid.objects) {
		const k = kindAt(grid, o.cell);
		if (k !== "floor") errors.push(`object at ${cellX(width, o.cell)},${cellY(width, o.cell)} does not start on floor`);
	}
	if (grid.objects.size() === 2 && open > MAX_OPEN_CELLS_TWO_TOWABLES) {
		errors.push(`two towables need at most ${MAX_OPEN_CELLS_TWO_TOWABLES} open cells, found ${open}`);
	}
	return errors;
}

function tagFor(kind: string): MechanicTag | undefined {
	if (kind === "gap") return "bridge";
	if (kind === "socket") return "socket";
	if (kind === "plate") return "plate";
	if (kind === "laser") return "laser";
	return undefined;
}

/** Every lint error of a template: its grid, every variant's grid, and the header rules. */
export function lintTemplate(t: Template): Array<string> {
	const errors = lintGrid(t.grid);
	const grid = t.grid;
	const objects = grid.objects.size();
	if (t.pool === "setpiece") {
		if (objects > 0) errors.push("a set-piece has no towables");
		if (t.tags.size() > 0) errors.push("a set-piece has no tags");
	} else if (t.pool === "hard") {
		if (objects < 1 || objects > 2) errors.push("a hard chunk has 1 or 2 towables");
		if (objects === 2 && grid.lasers.size() > 0) errors.push("a chunk with 2 towables has no lasers");
	} else if (objects > 1) {
		errors.push(`a ${t.pool} chunk has at most 1 towable`);
	}
	if (t.pool !== "setpiece" && t.tags.size() === 0) errors.push("a puzzle chunk needs at least one tag");
	const present = new Array<MechanicTag>();
	for (const g of grid.cells) {
		const tag = tagFor(kindOf(g) ?? "wall");
		if (tag !== undefined && !present.includes(tag)) present.push(tag);
	}
	for (const tag of present) if (!t.tags.includes(tag)) errors.push(`the grid has ${tag} cells but no "${tag}" tag`);
	for (const tag of t.tags) if (!present.includes(tag)) errors.push(`tag "${tag}" but the grid has no ${tag} cells`);
	const ranges: Record<string, [number, number]> = { easy: [1, 2], mid: [2, 3], hard: [4, 5], setpiece: [1, 5] };
	const [lo, hi] = ranges[t.pool];
	if (t.difficulty < lo || t.difficulty > hi) errors.push(`difficulty ${t.difficulty} is outside the ${t.pool} range ${lo}-${hi}`);
	for (let v = 1; v < t.variants.size(); v++) {
		for (const c of t.variants[v].cells) {
			if (c !== undefined && kindAt(grid, c) !== "floor") errors.push(`variant ${v} starts an object off the floor`);
		}
	}
	return errors;
}
