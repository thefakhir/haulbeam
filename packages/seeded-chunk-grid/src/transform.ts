// Transforms that turn one template into several rooms. Pure: no Roblox services.
// - id:    as authored.
// - mx:    mirrored east-west.
// - rev:   turned 180 degrees and walked the other way (entry and exit swap).
// - revmx: mirrored north-south and walked the other way (entry and exit swap).
// A reversed room is a different puzzle and may be unsolvable or skippable; the solver decides
// which transforms of a template are usable.
import { Grid, cellIndex, cellX, cellY } from "./grid";

export type TransformId = "id" | "mx" | "rev" | "revmx";
export const TRANSFORMS: ReadonlyArray<TransformId> = ["id", "mx", "rev", "revmx"];

export function isTransformId(value: unknown): value is TransformId {
	return value === "id" || value === "mx" || value === "rev" || value === "revmx";
}

function mapCell(t: TransformId, width: number, height: number, index: number): number {
	const x = cellX(width, index);
	const y = cellY(width, index);
	const flipX = t === "mx" || t === "rev";
	const flipY = t === "rev" || t === "revmx";
	return cellIndex(width, flipX ? width - 1 - x : x, flipY ? height - 1 - y : y);
}

function mapGlyph(t: TransformId, glyph: string): string {
	if (t !== "rev" && t !== "revmx") return glyph;
	if (glyph === "E") return "X";
	if (glyph === "X") return "E";
	return glyph;
}

/** The grid under a transform. Objects keep their order. */
export function transformGrid(grid: Grid, t: TransformId): Grid {
	if (t === "id") return grid;
	const cells = new Array<string>(grid.cells.size(), "#");
	for (let i = 0; i < grid.cells.size(); i++) {
		cells[mapCell(t, grid.width, grid.height, i)] = mapGlyph(t, grid.cells[i]);
	}
	const objects = grid.objects.map((o) => ({ kind: o.kind, cell: mapCell(t, grid.width, grid.height, o.cell) }));
	return { width: grid.width, height: grid.height, cells, lasers: grid.lasers, objects };
}
