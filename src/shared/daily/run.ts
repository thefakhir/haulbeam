// One runner's logical state in a Daily Derelict run, simulated on the server per runner: their
// cell, their towables, gates, bridges and lasers. Every cell intent goes through the same rules
// as the solver (packages/seeded-chunk-grid), so the published route is always accepted.
// Pure: no Roblox services; time comes in as numbers (server seconds), so Lune specs drive it.
//
// - Moves are orthogonal, one cell at a time. Lasers are checked at the runner's chunk tick
//   (steps of STEP_SECONDS since the chunk started), with no margin.
// - Leaving a chunk through its exit needs that chunk's mechanic events (bridge placed, socket
//   filled, plate held) to have happened here; the next chunk's entry is the new checkpoint and
//   the way back closes.
// - A laser hit or a fall resets the chunk to its start at the checkpoint (chunk_fail).
// - Reaching the last chunk's exit with its events done finishes the run.
import {
	Board,
	CourseSpec,
	Dir,
	HELD,
	ObjectMechanic,
	PuzzleState,
	STEP_SECONDS,
	chunkGrid,
	dirBetween,
	laserOn,
	makeBoard,
	startState,
	step,
} from "@haulbeam/seeded-chunk-grid";
import { DailyIntent, RunSnapshot } from "./contract";

export type IntentOutcome =
	| { readonly ok: true; readonly effect: "moved" | "grabbed" | "placed" | "advanced" | "finished" | "reset" }
	| { readonly ok: false; readonly reason: string; readonly reset?: boolean };

export class DailyRun {
	readonly boards: ReadonlyArray<Board>;
	chunk = 0;
	state: PuzzleState;
	events = new Array<ObjectMechanic>();
	chunkStartedAt: number;
	finishedAt?: number;
	last = "";
	/** Chunk resets so far (laser hits, falls, manual resets). */
	fails = 0;

	constructor(
		readonly spec: CourseSpec,
		readonly startedAt: number,
	) {
		this.boards = spec.chunks.map((c) => makeBoard(chunkGrid(c)));
		this.state = startState(this.boards[0]);
		this.chunkStartedAt = startedAt;
	}

	isFinished(): boolean {
		return this.finishedAt !== undefined;
	}

	/** Chunk tick at server time `now`. */
	tickAt(now: number): number {
		return math.max(0, math.floor((now - this.chunkStartedAt) / STEP_SECONDS));
	}

	/** Course cell of the runner. */
	cell(): { x: number; y: number } {
		const c = this.spec.chunks[this.chunk];
		return { x: c.x0 + (this.state.player % c.w), y: c.y0 + math.floor(this.state.player / c.w) };
	}

	/** Course cell of the current checkpoint (the current chunk's entry). */
	checkpoint(): { x: number; y: number } {
		const c = this.spec.chunks[this.chunk];
		const b = this.boards[this.chunk];
		return { x: c.x0 + (b.entry % c.w), y: c.y0 + math.floor(b.entry / c.w) };
	}

	/** Local cell index in the current chunk, or -1 outside it. */
	private local(x: number, y: number): number {
		const c = this.spec.chunks[this.chunk];
		const lx = x - c.x0;
		const ly = y - c.y0;
		if (lx < 0 || ly < 0 || lx >= c.w || ly >= c.h) return -1;
		return ly * c.w + lx;
	}

	/** Restarts the current chunk at its checkpoint. */
	resetChunk(now: number): void {
		this.state = startState(this.boards[this.chunk]);
		this.events = [];
		this.chunkStartedAt = now;
		this.fails++;
	}

	private requiredDone(): boolean {
		for (const m of this.spec.chunks[this.chunk].required) if (!this.events.includes(m)) return false;
		return true;
	}

	/** Applies one intent at server time `now`. */
	intent(kind: DailyIntent, x: number, y: number, now: number): IntentOutcome {
		const out = this.apply(kind, x, y, now);
		this.last = out.ok ? "" : out.reason;
		return out;
	}

	private apply(kind: DailyIntent, x: number, y: number, now: number): IntentOutcome {
		if (this.isFinished()) return { ok: false, reason: "finished" };
		if (kind === "leave") return { ok: false, reason: "leave" };
		if (kind === "reset") {
			this.resetChunk(now);
			return { ok: true, effect: "reset" };
		}
		const board = this.boards[this.chunk];
		const c = this.spec.chunks[this.chunk];
		const here = this.cell();
		const target = this.local(x, y);
		if (kind === "move" && this.state.player === board.exit && x === here.x && y === here.y + 1) {
			// Through the exit into the next chunk's entry.
			if (!this.requiredDone()) return { ok: false, reason: "mechanic_missing" };
			if (this.chunk + 1 >= this.spec.chunks.size()) return { ok: false, reason: "no_next_chunk" };
			this.chunk++;
			this.state = startState(this.boards[this.chunk]);
			this.events = [];
			this.chunkStartedAt = now;
			return { ok: true, effect: "advanced" };
		}
		if (target < 0) return { ok: false, reason: "outside_chunk" };
		const dir: Dir | undefined = dirBetween(c.w, this.state.player, target);
		if (dir === undefined) return { ok: false, reason: "not_adjacent" };
		const tick = this.tickAt(now);
		const action =
			kind === "move" ? { kind: "move" as const, dir } : kind === "grab" ? { kind: "grab" as const, dir } : { kind: "place" as const, dir };
		const r = step(board, { player: this.state.player, objects: this.state.objects, tick }, action, { laserMargin: false });
		if (!r.ok) {
			if (r.reason === "laser" && kind === "move") {
				this.resetChunk(now);
				return { ok: false, reason: "laser", reset: true };
			}
			return { ok: false, reason: r.reason };
		}
		this.state = { player: r.state.player, objects: r.state.objects, tick: 0 };
		if (r.event !== undefined && !this.events.includes(r.event)) this.events.push(r.event);
		if (kind === "move" && this.state.player === board.exit && this.chunk === this.spec.chunks.size() - 1 && this.requiredDone()) {
			this.finishedAt = now;
			return { ok: true, effect: "finished" };
		}
		return { ok: true, effect: kind === "move" ? "moved" : kind === "grab" ? "grabbed" : "placed" };
	}

	/** True (and the chunk resets) if the runner stands in a laser that is on at `now`. */
	pollLasers(now: number): boolean {
		if (this.isFinished()) return false;
		const spec = this.boards[this.chunk].laserAt[this.state.player];
		if (spec === undefined || !laserOn(spec, this.tickAt(now))) return false;
		this.resetChunk(now);
		this.last = "laser";
		return true;
	}

	/** Whole milliseconds from the start to the finish (undefined until finished). */
	timeMs(): number | undefined {
		return this.finishedAt === undefined ? undefined : math.floor((this.finishedAt - this.startedAt) * 1000 + 0.5);
	}

	snapshot(): RunSnapshot {
		const c = this.spec.chunks[this.chunk];
		const b = this.boards[this.chunk];
		const here = this.cell();
		const objects = this.state.objects.map((cell, i) => {
			const held = cell === HELD;
			const at = held ? here : { x: c.x0 + (cell % c.w), y: c.y0 + math.floor(cell / c.w) };
			const k = held ? "floor" : b.kinds[cell];
			return { kind: b.objectKinds[i], x: at.x, y: at.y, held, fixed: k === "gap" || k === "socket" };
		});
		return {
			chunk: this.chunk,
			x: here.x,
			y: here.y,
			objects,
			chunkStartedAt: this.chunkStartedAt,
			startedAt: this.startedAt,
			events: [...this.events],
			last: this.last,
		};
	}
}
