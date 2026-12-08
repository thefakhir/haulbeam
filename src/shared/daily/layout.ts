// Where the course stands in the world and how its static cells become few Parts. Pure: no
// Roblox services (positions are plain numbers), so Lune specs check the part budget.
import { ChunkSpec, CourseSpec, kindOf } from "@haulbeam/seeded-chunk-grid";

/** One axis-aligned block of cells: x, y is the south-west cell; w, h in cells. */
export interface CellRect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

/** Static cell classes the server builds (shared by every runner). */
export type StaticClass = "wall" | "floor" | "void" | "plate" | "socket" | "checkpoint";

/** The course as one grid of glyphs (walls outside the chunks). */
export interface CourseGrid {
	readonly width: number;
	readonly height: number;
	readonly glyphs: ReadonlyArray<string>;
	/** Chunk index of every cell (-1 outside every chunk). */
	readonly chunkOf: ReadonlyArray<number>;
}

export function courseGrid(spec: CourseSpec, width: number): CourseGrid {
	let height = 0;
	for (const c of spec.chunks) height = math.max(height, c.y0 + c.h);
	const glyphs = new Array<string>(width * height, "#");
	const chunkOf = new Array<number>(width * height, -1);
	spec.chunks.forEach((c: ChunkSpec, k: number) => {
		for (let y = 0; y < c.h; y++) {
			const row = c.rows[y];
			for (let x = 0; x < c.w; x++) {
				const i = (c.y0 + y) * width + (c.x0 + x);
				glyphs[i] = row.sub(x + 1, x + 1);
				chunkOf[i] = k;
			}
		}
	});
	return { width, height, glyphs, chunkOf };
}

/** The static class of a glyph: gates, lasers and gaps have no shared floor block of their own. */
export function staticClass(glyph: string): StaticClass {
	const k = kindOf(glyph) ?? "wall";
	if (k === "wall") return "wall";
	if (k === "gap") return "void";
	if (k === "plate") return "plate";
	if (k === "socket") return "socket";
	if (k === "entry") return "checkpoint";
	return "floor"; // floor, exit, gate and laser cells all have floor under them
}

/**
 * Greedy merge: covers every cell for which `want` is true with as few rectangles as a simple
 * row-first sweep finds. Deterministic: same grid, same rectangles.
 */
export function greedyRects(width: number, height: number, want: (x: number, y: number) => boolean): Array<CellRect> {
	const used = new Array<boolean>(width * height, false);
	const out = new Array<CellRect>();
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (used[y * width + x] || !want(x, y)) continue;
			let w = 1;
			while (x + w < width && !used[y * width + x + w] && want(x + w, y)) w++;
			let h = 1;
			let grow = true;
			while (grow && y + h < height) {
				for (let i = 0; i < w; i++) {
					if (used[(y + h) * width + x + i] || !want(x + i, y + h)) {
						grow = false;
						break;
					}
				}
				if (grow) h++;
			}
			for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used[(y + j) * width + x + i] = true;
			out.push({ x, y, w, h });
		}
	}
	return out;
}

/** Every static block of a course, by class. Floors run under gates and lasers too. */
export function staticBlocks(grid: CourseGrid): Record<StaticClass, Array<CellRect>> {
	const of = (cls: StaticClass) =>
		greedyRects(grid.width, grid.height, (x, y) => staticClass(grid.glyphs[y * grid.width + x]) === cls);
	return {
		wall: of("wall"),
		floor: of("floor"),
		void: [],
		plate: of("plate"),
		socket: of("socket"),
		checkpoint: of("checkpoint"),
	};
}

/** Parts the static build makes: walls get a barrier each; floor-like blocks one part each. */
export function staticPartCount(blocks: Record<StaticClass, Array<CellRect>>): number {
	return blocks.wall.size() * 2 + blocks.floor.size() + blocks.plate.size() + blocks.socket.size() + blocks.checkpoint.size();
}

/** Most Parts the static course may use (checked by the smoke test and specs). */
export const COURSE_PART_BUDGET = 400;
