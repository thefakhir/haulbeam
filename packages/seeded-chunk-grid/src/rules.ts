// The tow-puzzle rules, one step at a time. The solver searches with them, and the game server
// runs the same function on every runner's cell intents, so a route the solver proves is a
// route the server accepts. Pure: no Roblox services.
//
// - The player stands in one cell and moves to an orthogonally adjacent walkable cell (1 step).
// - Grab (2 steps): take an object from an adjacent floor or plate cell. Objects in a gap (a
//   bridge) or a socket are fixed. At most one object is held; a held object is in no cell.
// - Place (2 steps): put the held object into the adjacent cell: floor or plate (any object), a
//   gap (crate only: it becomes a bridge) or a socket (battery only: the socket is filled).
// - A gate opens while any trigger of its channel is active: a crate on a plate, a battery in a
//   socket. Grabbing a crate off a plate is refused if that would close a gate on the player or
//   on an object.
// - Wait (1 step): stand still (only useful for lasers).
// - Lasers: a laser cell may be entered or stood in only while its channel is off. The solver
//   asks for LASER_MARGIN steps of margin on each side; the server asks for none.
import {
	CellKind,
	DIRS,
	Dir,
	Grid,
	ObjectKind,
	ObjectMechanic,
	channelOf,
	kindOf,
	laserFor,
	laserOn,
	laserSafeWithMargin,
	LaserSpec,
	neighbour,
} from "./grid";

/** A held object's position. */
export const HELD = -1;

export interface PuzzleState {
	readonly player: number;
	/** One entry per grid object: its cell, or HELD. */
	readonly objects: ReadonlyArray<number>;
	/** Steps since the chunk started (lasers read it). */
	readonly tick: number;
}

export type Action =
	| { readonly kind: "move"; readonly dir: Dir }
	| { readonly kind: "wait" }
	| { readonly kind: "grab"; readonly dir: Dir }
	| { readonly kind: "place"; readonly dir: Dir };

/** Mechanics switched off, for the skip check: the chunk must not be solvable without them. */
export interface RuleOptions {
	readonly disabled?: ReadonlyArray<ObjectMechanic>;
	/** Keep LASER_MARGIN steps of margin around on-windows (the solver does; the server does not). */
	readonly laserMargin: boolean;
}

export type StepResult =
	| { readonly ok: true; readonly state: PuzzleState; readonly cost: number; readonly event?: ObjectMechanic }
	| { readonly ok: false; readonly reason: StepReject };

export type StepReject =
	| "off_grid"
	| "blocked"
	| "laser"
	| "nothing_to_grab"
	| "fixed_object"
	| "hands_full"
	| "hands_empty"
	| "bad_target"
	| "gate_would_close";

/** Precomputed facts about a grid the rules read on every step. */
export interface Board {
	readonly grid: Grid;
	readonly kinds: ReadonlyArray<CellKind>;
	readonly channels: ReadonlyArray<number>;
	readonly laserAt: ReadonlyArray<LaserSpec | undefined>;
	readonly objectKinds: ReadonlyArray<ObjectKind>;
	readonly entry: number;
	readonly exit: number;
}

export function makeBoard(grid: Grid): Board {
	const kinds = new Array<CellKind>();
	const channels = new Array<number>();
	const laserAt = new Array<LaserSpec | undefined>();
	let entry = -1;
	let exit = -1;
	for (let i = 0; i < grid.cells.size(); i++) {
		const g = grid.cells[i];
		const k = kindOf(g) ?? "wall";
		kinds.push(k);
		channels.push(channelOf(g));
		laserAt[i] = k === "laser" ? laserFor(grid, g) : undefined;
		if (k === "entry") entry = i;
		if (k === "exit") exit = i;
	}
	return { grid, kinds, channels, laserAt, objectKinds: grid.objects.map((o) => o.kind), entry, exit };
}

/** The start state: the player on the entry cell, objects at their start cells. */
export function startState(board: Board, tick = 0): PuzzleState {
	return { player: board.entry, objects: board.grid.objects.map((o) => o.cell), tick };
}

function isDisabled(opts: RuleOptions, m: ObjectMechanic): boolean {
	return opts.disabled !== undefined && opts.disabled.includes(m);
}

/** Index of the object lying in this cell (not held), or -1. */
export function objectIn(state: PuzzleState, cell: number): number {
	for (let o = 0; o < state.objects.size(); o++) {
		if (state.objects[o] === cell) return o;
	}
	return -1;
}

export function heldObject(state: PuzzleState): number {
	return objectIn(state, HELD);
}

/** True while a channel's gates are open. */
export function channelOpen(board: Board, objects: ReadonlyArray<number>, channel: number, opts: RuleOptions): boolean {
	for (let o = 0; o < objects.size(); o++) {
		const c = objects[o];
		if (c === HELD || board.channels[c] !== channel) continue;
		const k = board.kinds[c];
		const kind = board.objectKinds[o];
		if (k === "plate" && kind === "crate" && !isDisabled(opts, "plate")) return true;
		if (k === "socket" && kind === "battery") return true;
	}
	return false;
}

/** True when the player may stand in this cell (lasers aside). */
export function walkable(board: Board, objects: ReadonlyArray<number>, cell: number, opts: RuleOptions): boolean {
	const k = board.kinds[cell];
	if (k === "wall") return false;
	for (let o = 0; o < objects.size(); o++) {
		if (objects[o] === cell) return k === "gap"; // a crate in a gap is a bridge; any other object blocks
	}
	if (k === "gap") return false;
	if (k === "gate") return channelOpen(board, objects, board.channels[cell], opts);
	return true;
}

/** True when standing in the cell at this tick is safe from lasers. */
export function laserSafe(board: Board, cell: number, tick: number, opts: RuleOptions): boolean {
	const spec = board.laserAt[cell];
	if (spec === undefined) return true;
	return opts.laserMargin ? laserSafeWithMargin(spec, tick) : !laserOn(spec, tick);
}

function gatesStillClear(board: Board, objects: ReadonlyArray<number>, player: number, opts: RuleOptions): boolean {
	for (let c = 0; c < board.kinds.size(); c++) {
		if (board.kinds[c] !== "gate" || channelOpen(board, objects, board.channels[c], opts)) continue;
		if (c === player) return false;
		for (const o of objects) if (o === c) return false;
	}
	return true;
}

/** Applies one action. Never mutates the input state. */
export function step(board: Board, state: PuzzleState, action: Action, opts: RuleOptions): StepResult {
	const { width, height } = board.grid;
	if (action.kind === "wait") {
		if (!laserSafe(board, state.player, state.tick + 1, opts)) return { ok: false, reason: "laser" };
		return { ok: true, state: { player: state.player, objects: state.objects, tick: state.tick + 1 }, cost: 1 };
	}
	const target = neighbour(width, height, state.player, action.dir);
	if (target < 0) return { ok: false, reason: "off_grid" };
	if (action.kind === "move") {
		if (!walkable(board, state.objects, target, opts)) return { ok: false, reason: "blocked" };
		if (!laserSafe(board, target, state.tick + 1, opts)) return { ok: false, reason: "laser" };
		return { ok: true, state: { player: target, objects: state.objects, tick: state.tick + 1 }, cost: 1 };
	}
	// Grab and place take two steps, standing still.
	if (!laserSafe(board, state.player, state.tick + 1, opts) || !laserSafe(board, state.player, state.tick + 2, opts)) {
		return { ok: false, reason: "laser" };
	}
	const held = heldObject(state);
	if (action.kind === "grab") {
		if (held >= 0) return { ok: false, reason: "hands_full" };
		const o = objectIn(state, target);
		if (o < 0) return { ok: false, reason: "nothing_to_grab" };
		const k = board.kinds[target];
		if (k !== "floor" && k !== "plate") return { ok: false, reason: "fixed_object" };
		const objects = [...state.objects];
		objects[o] = HELD;
		if (!gatesStillClear(board, objects, state.player, opts)) return { ok: false, reason: "gate_would_close" };
		return { ok: true, state: { player: state.player, objects, tick: state.tick + 2 }, cost: 2 };
	}
	// place
	if (held < 0) return { ok: false, reason: "hands_empty" };
	if (objectIn(state, target) >= 0) return { ok: false, reason: "bad_target" };
	const k = board.kinds[target];
	const kind = board.objectKinds[held];
	let event: ObjectMechanic | undefined;
	if (k === "floor") {
		// a plain drop
	} else if (k === "plate") {
		if (kind === "crate" && !isDisabled(opts, "plate")) event = "plate";
	} else if (k === "gap") {
		if (kind !== "crate" || isDisabled(opts, "bridge")) return { ok: false, reason: "bad_target" };
		event = "bridge";
	} else if (k === "socket") {
		if (kind !== "battery" || isDisabled(opts, "socket")) return { ok: false, reason: "bad_target" };
		event = "socket";
	} else {
		return { ok: false, reason: "bad_target" };
	}
	const objects = [...state.objects];
	objects[held] = target;
	return { ok: true, state: { player: state.player, objects, tick: state.tick + 2 }, cost: 2, event };
}

/** Every action in the solver's fixed order (its tie-break). */
export function allActions(withWait: boolean): ReadonlyArray<Action> {
	const out = new Array<Action>();
	for (const dir of DIRS) out.push({ kind: "move", dir });
	if (withWait) out.push({ kind: "wait" });
	for (const dir of DIRS) out.push({ kind: "grab", dir });
	for (const dir of DIRS) out.push({ kind: "place", dir });
	return out;
}

/** An action as route text: N E S W for moves, "." for wait, "g"/"p" plus a direction. */
export function actionToken(a: Action): string {
	if (a.kind === "move") return a.dir;
	if (a.kind === "wait") return ".";
	return (a.kind === "grab" ? "g" : "p") + a.dir;
}

/** Parses route text back into actions; undefined if malformed. */
export function parseRoute(text: string): Array<Action> | undefined {
	const out = new Array<Action>();
	let i = 1;
	const n = text.size();
	while (i <= n) {
		const c = text.sub(i, i);
		if (c === "N" || c === "E" || c === "S" || c === "W") {
			out.push({ kind: "move", dir: c });
			i += 1;
		} else if (c === ".") {
			out.push({ kind: "wait" });
			i += 1;
		} else if (c === "g" || c === "p") {
			const d = text.sub(i + 1, i + 1);
			if (d !== "N" && d !== "E" && d !== "S" && d !== "W") return undefined;
			out.push(c === "g" ? { kind: "grab", dir: d } : { kind: "place", dir: d });
			i += 2;
		} else {
			return undefined;
		}
	}
	return out;
}
