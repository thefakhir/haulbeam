// Route expansion: a chunk's action list becomes a cell path with action markers, which drives
// BOLT-9 (cell by cell: stop, turn, step), the per-segment pars and the stored floors.
// Pure: no Roblox services.
import { STEP_SECONDS } from "./grid";
import { ChunkSpec, chunkGrid, courseCell } from "./course";
import { makeBoard, parseRoute, startState, step } from "./rules";

export interface RoutePoint {
	/** Course cell the walker stands in after this point. */
	readonly x: number;
	readonly y: number;
	/** Steps since the chunk started when this point is reached. */
	readonly tick: number;
	/** "move", "wait", "grab" or "place". */
	readonly action: "move" | "wait" | "grab" | "place";
	/** For grab and place: the course cell acted on. */
	readonly target?: { readonly x: number; readonly y: number };
}

/** The route of one chunk as points; undefined if the route text does not replay. */
export function expandRoute(c: ChunkSpec): Array<RoutePoint> | undefined {
	const actions = parseRoute(c.route);
	if (actions === undefined) return undefined;
	const board = makeBoard(chunkGrid(c));
	let state = startState(board);
	const out = new Array<RoutePoint>();
	for (const a of actions) {
		const r = step(board, state, a, { laserMargin: false });
		if (!r.ok) return undefined;
		const here = courseCell(c, r.state.player);
		if (a.kind === "grab" || a.kind === "place") {
			// The acted-on cell is the neighbour in the action's direction.
			const dx = a.dir === "E" ? 1 : a.dir === "W" ? -1 : 0;
			const dy = a.dir === "N" ? 1 : a.dir === "S" ? -1 : 0;
			out.push({ x: here.x, y: here.y, tick: r.state.tick, action: a.kind, target: { x: here.x + dx, y: here.y + dy } });
		} else {
			out.push({ x: here.x, y: here.y, tick: r.state.tick, action: a.kind });
		}
		state = r.state;
	}
	return out;
}

/** Seconds of a chunk's par (the solver's estimate; free walking cuts corners slightly). */
export function chunkParSeconds(c: ChunkSpec): number {
	return c.par * STEP_SECONDS;
}

/** Seconds of a chunk's geodesic floor: the stored anti-cheat floor. */
export function chunkFloorSeconds(c: ChunkSpec): number {
	return c.floor * STEP_SECONDS;
}
