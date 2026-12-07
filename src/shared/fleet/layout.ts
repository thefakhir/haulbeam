// Where the dock plots and pads are. Pure: no Roblox services.
// Eight plots, four on each side of the deck, clear of the wreck lanes and the dock bay
// (shared/towserver/rules). Each plot holds its pads in rows of four (up to 12 pads, 3 rows).
import { Vec3, vec } from "shared/tow/vec";

/** Deck height: plots sit on the slice-1 deck, whose top is at y = 0. */
const DECK_TOP = 0;
const SIDE_X = 56;
const FIRST_Z = -60;
const ROW_STEP_Z = 30;

/** Centre of a plot's deck surface. */
export function plotOrigin(index: number): Vec3 {
	const side = index % 2 === 0 ? -1 : 1;
	const row = math.floor(index / 2);
	return vec(side * SIDE_X, DECK_TOP, FIRST_Z + row * ROW_STEP_Z);
}

/** Pads sit in rows of this many along X (slice 3: 12 pads make 3 rows of 4). */
export const PAD_COLUMNS = 4;

/**
 * Pad offset from the plot origin. The grid is laid out for maxPads (the most pads the Dock Pads
 * upgrade gives), PAD_COLUMNS to a row and rows along Z, so pads keep their place as more unlock.
 */
export function padOffset(pad: number, maxPads: number, spacing: number): Vec3 {
	const columns = math.min(PAD_COLUMNS, math.max(1, maxPads));
	const rows = math.ceil(maxPads / columns);
	const column = pad % columns;
	const row = math.floor(pad / columns);
	const x = (column - (columns - 1) / 2) * spacing;
	const z = (row - (rows - 1) / 2) * spacing;
	return vec(x, 0, z);
}

/** The plot deck's size on X and Z: the pad grid for maxPads plus a 2-stud rim. */
export function plotSize(maxPads: number, spacing: number): { readonly x: number; readonly z: number } {
	const columns = math.min(PAD_COLUMNS, math.max(1, maxPads));
	const rows = math.ceil(maxPads / columns);
	return { x: columns * spacing + 4, z: rows * spacing + 4 };
}

/** Lowest free plot index, or undefined when all are taken. */
export function freePlot(taken: ReadonlySet<number>, plotCount: number): number | undefined {
	for (let i = 0; i < plotCount; i++) if (!taken.has(i)) return i;
	return undefined;
}
