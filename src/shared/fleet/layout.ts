// Where the dock plots and pads are. Pure: no Roblox services.
// Eight plots, four on each side of the deck, clear of the wreck lanes and the dock bay
// (shared/towserver/rules). Each plot holds its pads in two columns.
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

/** Pad offset from the plot origin: two columns along X, rows along Z. */
export function padOffset(pad: number, padCount: number, spacing: number): Vec3 {
	const rows = math.ceil(padCount / 2);
	const column = pad % 2;
	const row = math.floor(pad / 2);
	const x = (column - 0.5) * spacing;
	const z = (row - (rows - 1) / 2) * spacing;
	return vec(x, 0, z);
}

/** The plot deck's size on X and Z: the pad grid plus a 2-stud rim. */
export function plotSize(padCount: number, spacing: number): { readonly x: number; readonly z: number } {
	const rows = math.ceil(padCount / 2);
	return { x: 2 * spacing + 4, z: rows * spacing + 4 };
}

/** Lowest free plot index, or undefined when all are taken. */
export function freePlot(taken: ReadonlySet<number>, plotCount: number): number | undefined {
	for (let i = 0; i < plotCount; i++) if (!taken.has(i)) return i;
	return undefined;
}
