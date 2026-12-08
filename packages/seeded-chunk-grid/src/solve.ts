// The chunk solver: a shortest-path search over (player cell, object cells or held, time mod
// the laser cycle), with orthogonal moves only and integer costs (step 1, grab and place 2).
// Costs are 1 or 2, so a bucket queue gives exact shortest paths. Buckets are processed in
// insertion order and actions in a fixed order (rules.allActions), and a state's parent is set
// only on a strictly shorter cost, so the same grid always gives the same route.
// No Map or Set is iterated (their order is not fixed); they are only looked up.
// Gate state needs no bits of its own: it follows from where the objects are.
// Pure: no Roblox services. Runs in Lune (check.sh, daily-publish.sh), never on game servers.
import { Grid, ObjectMechanic, laserCycle } from "./grid";
import { Action, Board, HELD, PuzzleState, RuleOptions, allActions, makeBoard, startState, step } from "./rules";

export interface SolveResult {
	readonly solvable: boolean;
	/** Shortest cost in steps (an action counts 2). */
	readonly cost: number;
	readonly actions: ReadonlyArray<Action>;
	/** States settled by the search (for the budget report). */
	readonly explored: number;
}

/** A search that settles more states than this gives up (the chunk is reported unsolvable). */
export const STATE_LIMIT = 600000;

function encode(board: Board, s: PuzzleState, cycle: number): number {
	const n = board.kinds.size() + 1;
	let id = s.player;
	for (const o of s.objects) id = id * n + (o === HELD ? n - 1 : o);
	return id * cycle + (s.tick % cycle);
}

function decode(board: Board, id: number, cycle: number, objectCount: number): PuzzleState {
	const n = board.kinds.size() + 1;
	const tick = id % cycle;
	let rest = (id - tick) / cycle;
	const objects = new Array<number>(objectCount, 0);
	for (let o = objectCount - 1; o >= 0; o--) {
		const v = rest % n;
		objects[o] = v === n - 1 ? HELD : v;
		rest = (rest - v) / n;
	}
	return { player: rest, objects, tick };
}

/**
 * Shortest solution from the entry to the exit. With `disabled` mechanics this is the skip
 * check: a chunk that is still solvable without a tagged mechanic can be skipped.
 */
export function solveGrid(grid: Grid, disabled?: ReadonlyArray<ObjectMechanic>): SolveResult {
	if (!relaxedReachable(grid, disabled)) return { solvable: false, cost: -1, actions: [], explored: 0 };
	const board = makeBoard(grid);
	const opts: RuleOptions = { disabled, laserMargin: true };
	const cycle = laserCycle(grid);
	const actions = allActions(grid.lasers.size() > 0);
	const objectCount = grid.objects.size();
	const start = startState(board);
	const startId = encode(board, start, cycle);
	const dist = new Map<number, number>();
	const parent = new Map<number, number>();
	const via = new Map<number, number>();
	const buckets = new Array<Array<number>>();
	dist.set(startId, 0);
	buckets[0] = [startId];
	let explored = 0;
	let cost = 0;
	let found = -1;
	let emptyRun = 0;
	while (found < 0 && emptyRun < 3) {
		const bucket = buckets[cost];
		if (bucket === undefined || bucket.size() === 0) {
			emptyRun++;
			cost++;
			continue;
		}
		emptyRun = 0;
		// The bucket can grow while it is processed only with zero-cost actions; there are none.
		for (let b = 0; b < bucket.size() && found < 0; b++) {
			const id = bucket[b];
			if (dist.get(id) !== cost) continue; // settled earlier at a lower cost
			const state = decode(board, id, cycle, objectCount);
			if (state.player === board.exit) {
				found = id;
				break;
			}
			explored++;
			if (explored > STATE_LIMIT) return { solvable: false, cost: -1, actions: [], explored };
			for (let a = 0; a < actions.size(); a++) {
				const r = step(board, { player: state.player, objects: state.objects, tick: cost }, actions[a], opts);
				if (!r.ok) continue;
				const nextId = encode(board, r.state, cycle);
				const nd = cost + r.cost;
				const old = dist.get(nextId);
				if (old !== undefined && old <= nd) continue;
				dist.set(nextId, nd);
				parent.set(nextId, id);
				via.set(nextId, a);
				let target = buckets[nd];
				if (target === undefined) {
					target = [];
					buckets[nd] = target;
				}
				target.push(nextId);
			}
		}
		buckets[cost] = [];
		if (found < 0) cost++;
	}
	if (found < 0) return { solvable: false, cost: -1, actions: [], explored };
	const backwards = new Array<Action>();
	let cur = found;
	while (cur !== startId) {
		backwards.push(actions[via.get(cur)!]);
		cur = parent.get(cur)!;
	}
	const path = new Array<Action>();
	for (let i = backwards.size() - 1; i >= 0; i--) path.push(backwards[i]);
	return { solvable: true, cost: dist.get(found)!, actions: path, explored };
}

/** Steps of the shortest walk from entry to exit with every gate open and every gap bridged. */
export function geodesicSteps(grid: Grid): number {
	const board = makeBoard(grid);
	const { width, height } = grid;
	const seen = new Map<number, number>();
	const queue = [board.entry];
	seen.set(board.entry, 0);
	// A while loop: the queue grows as it is read (a counted for loop would fix its bound).
	let head = 0;
	while (head < queue.size()) {
		const c = queue[head];
		head++;
		const d = seen.get(c)!;
		if (c === board.exit) return d;
		for (let dir = 0; dir < 4; dir++) {
			const x = (c % width) + (dir === 1 ? 1 : dir === 3 ? -1 : 0);
			const y = math.floor(c / width) + (dir === 0 ? 1 : dir === 2 ? -1 : 0);
			if (x < 0 || y < 0 || x >= width || y >= height) continue;
			const n = y * width + x;
			if (board.kinds[n] === "wall" || seen.has(n)) continue;
			seen.set(n, d + 1);
			queue.push(n);
		}
	}
	return -1;
}

/**
 * A quick over-estimate of reachability: can the player walk from entry to exit if every gate
 * that could open is open, every gap that could be bridged is bridged, objects never block and
 * lasers are off? If not, the full search cannot succeed either, so it is skipped. Sound: it
 * never says "unreachable" for a chunk the solver could solve.
 */
export function relaxedReachable(grid: Grid, disabled?: ReadonlyArray<ObjectMechanic>): boolean {
	const off = (m: ObjectMechanic) => disabled !== undefined && disabled.includes(m);
	let crates = 0;
	let batteries = 0;
	for (const o of grid.objects) {
		if (o.kind === "crate") crates++;
		else batteries++;
	}
	const board = makeBoard(grid);
	const channelCanOpen = (channel: number): boolean => {
		for (let c = 0; c < board.kinds.size(); c++) {
			if (board.channels[c] !== channel) continue;
			if (board.kinds[c] === "plate" && crates > 0 && !off("plate")) return true;
			if (board.kinds[c] === "socket" && batteries > 0 && !off("socket")) return true;
		}
		return false;
	};
	const passable = (c: number): boolean => {
		const k = board.kinds[c];
		if (k === "wall") return false;
		if (k === "gap") return crates > 0 && !off("bridge");
		if (k === "gate") return channelCanOpen(board.channels[c]);
		return true;
	};
	const { width, height } = grid;
	const seen = new Set<number>();
	const queue = [board.entry];
	seen.add(board.entry);
	let head = 0;
	while (head < queue.size()) {
		const c = queue[head];
		head++;
		if (c === board.exit) return true;
		for (let dir = 0; dir < 4; dir++) {
			const x = (c % width) + (dir === 1 ? 1 : dir === 3 ? -1 : 0);
			const y = math.floor(c / width) + (dir === 0 ? 1 : dir === 2 ? -1 : 0);
			if (x < 0 || y < 0 || x >= width || y >= height) continue;
			const n = y * width + x;
			if (seen.has(n) || !passable(n)) continue;
			seen.add(n);
			queue.push(n);
		}
	}
	return false;
}
