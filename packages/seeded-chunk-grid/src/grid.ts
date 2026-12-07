// Cell types, glyphs and the chunk shape shared by the parser, the solver, the stitcher and the
// game's per-runner rules. Pure: no Roblox services.
//
// Coordinates: x is the column (0 = west), y is the row (0 = south, the entry side). A cell's
// index is y * width + x. Every course runs south to north: a chunk is entered from its south
// edge and left through its north edge.

/** One cell kind. Objects (crates, batteries) are listed separately, never in the grid. */
export type CellKind = "wall" | "floor" | "gap" | "plate" | "socket" | "gate" | "laser" | "entry" | "exit";

/** The mechanics a chunk can be tagged with. */
export type MechanicTag = "bridge" | "socket" | "plate" | "laser";
/** The mechanics that need a towable, and so a server-side event before the chunk exit counts. */
export type ObjectMechanic = "bridge" | "socket" | "plate";

export const MECHANIC_TAGS: ReadonlyArray<MechanicTag> = ["bridge", "socket", "plate", "laser"];
export const OBJECT_MECHANICS: ReadonlyArray<ObjectMechanic> = ["bridge", "socket", "plate"];

export type ObjectKind = "crate" | "battery";

/** Where a chunk sits in the pool. */
export type PoolClass = "easy" | "mid" | "hard" | "setpiece";
export const POOL_CLASSES: ReadonlyArray<PoolClass> = ["easy", "mid", "hard", "setpiece"];

/** Cell size in studs. */
export const CELL_STUDS = 4;
/** Seconds per solver step (one cell walked). An action (grab, place) costs 2 steps. */
export const STEP_SECONDS = 0.25;
export const MAX_CHUNK_WIDTH = 8;
export const MAX_CHUNK_HEIGHT = 12;

/** Laser channel: on at tick t when (t + phase) mod period < on. Periods and windows in steps. */
export interface LaserSpec {
	readonly period: number;
	readonly on: number;
	readonly phase: number;
}

/** A resolved chunk grid: what the solver reads and what the game builds. */
export interface Grid {
	readonly width: number;
	readonly height: number;
	/** One glyph per cell, row-major from the south-west corner (see GLYPHS). */
	readonly cells: ReadonlyArray<string>;
	/** Laser channel by glyph ("L" or "M"). */
	readonly lasers: ReadonlyArray<{ readonly glyph: string; readonly spec: LaserSpec }>;
	readonly objects: ReadonlyArray<{ readonly kind: ObjectKind; readonly cell: number }>;
}

/**
 * Grid glyphs. Gates, plates and sockets come in two channels: a gate opens while any trigger of
 * its channel is active (a crate on a plate, a battery in a socket).
 */
export const GLYPHS = {
	wall: "#",
	floor: ".",
	gap: "_",
	entry: "E",
	exit: "X",
	plate1: "p",
	plate2: "q",
	socket1: "s",
	socket2: "t",
	gate1: "G",
	gate2: "H",
	laser1: "L",
	laser2: "M",
} as const;

/** Template-only glyphs for object start cells (the grid stores floor there). */
export const OBJECT_GLYPHS: ReadonlyArray<{ readonly glyph: string; readonly kind: ObjectKind }> = [
	{ glyph: "C", kind: "crate" },
	{ glyph: "B", kind: "battery" },
];

const KIND_BY_GLYPH: Record<string, CellKind> = {
	"#": "wall",
	".": "floor",
	_: "gap",
	E: "entry",
	X: "exit",
	p: "plate",
	q: "plate",
	s: "socket",
	t: "socket",
	G: "gate",
	H: "gate",
	L: "laser",
	M: "laser",
};

/** The kind of a grid glyph, or undefined if the glyph is not a cell glyph. */
export function kindOf(glyph: string): CellKind | undefined {
	return KIND_BY_GLYPH[glyph];
}

/** Channel 1 or 2 of a gate, plate or socket glyph; 0 for every other glyph. */
export function channelOf(glyph: string): number {
	if (glyph === "G" || glyph === "p" || glyph === "s") return 1;
	if (glyph === "H" || glyph === "q" || glyph === "t") return 2;
	return 0;
}

export function cellIndex(width: number, x: number, y: number): number {
	return y * width + x;
}

export function cellX(width: number, index: number): number {
	return index % width;
}

export function cellY(width: number, index: number): number {
	return math.floor(index / width);
}

/** Direction names in their fixed order: north, east, south, west. */
export type Dir = "N" | "E" | "S" | "W";
export const DIRS: ReadonlyArray<Dir> = ["N", "E", "S", "W"];
const DX: Record<Dir, number> = { N: 0, E: 1, S: 0, W: -1 };
const DY: Record<Dir, number> = { N: 1, E: 0, S: -1, W: 0 };

/** The neighbour of a cell in a direction, or -1 off the grid. */
export function neighbour(width: number, height: number, index: number, dir: Dir): number {
	const x = cellX(width, index) + DX[dir];
	const y = cellY(width, index) + DY[dir];
	if (x < 0 || y < 0 || x >= width || y >= height) return -1;
	return cellIndex(width, x, y);
}

/** The direction from cell a to orthogonally adjacent cell b, or undefined if not adjacent. */
export function dirBetween(width: number, a: number, b: number): Dir | undefined {
	const dx = cellX(width, b) - cellX(width, a);
	const dy = cellY(width, b) - cellY(width, a);
	for (const d of DIRS) {
		if (DX[d] === dx && DY[d] === dy) return d;
	}
	return undefined;
}

/** True when the laser channel is on at tick t. */
export function laserOn(spec: LaserSpec, tick: number): boolean {
	const p = spec.period;
	return (((tick + spec.phase) % p) + p) % p < spec.on;
}

/** Ticks of margin the solver keeps around every on-window. */
export const LASER_MARGIN = 2;

/** True when standing in a cell of this channel at tick t is safe with the solver's margin. */
export function laserSafeWithMargin(spec: LaserSpec, tick: number): boolean {
	for (let d = -LASER_MARGIN; d <= LASER_MARGIN; d++) {
		if (laserOn(spec, tick + d)) return false;
	}
	return true;
}

function gcd(a: number, b: number): number {
	while (b !== 0) {
		const t = a % b;
		a = b;
		b = t;
	}
	return a;
}

/** Least common multiple of the grid's laser periods (1 without lasers). */
export function laserCycle(grid: Grid): number {
	let l = 1;
	for (const laser of grid.lasers) l = (l * laser.spec.period) / gcd(l, laser.spec.period);
	return l;
}

/** The laser channel of a laser glyph in this grid. */
export function laserFor(grid: Grid, glyph: string): LaserSpec | undefined {
	for (const laser of grid.lasers) {
		if (laser.glyph === glyph) return laser.spec;
	}
	return undefined;
}

/** Index of the single cell with this glyph, or -1. */
export function findGlyph(grid: Grid, glyph: string): number {
	for (let i = 0; i < grid.cells.size(); i++) {
		if (grid.cells[i] === glyph) return i;
	}
	return -1;
}
