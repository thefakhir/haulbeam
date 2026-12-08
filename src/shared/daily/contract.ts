// Names and numbers the server and client agree on for the Daily Derelict. Pure: no Roblox
// services, so Lune specs read it too.

/** Client -> server: DailyCell(kind, x, y). Course cell intents, 12/s. */
export const DAILY_CELL_REMOTE = "DailyCell";
/** Server -> client: DailyEvent(kind, payload). See DailyEventKind. */
export const DAILY_EVENT_REMOTE = "DailyEvent";

/**
 * - move: the character's cell changed to the orthogonally adjacent course cell (x, y).
 * - grab: take the object in the adjacent cell (x, y).
 * - place: put the held object into the adjacent cell (x, y).
 * - reset: restart the current room from its checkpoint (x and y are ignored, send 0).
 * - leave: give up the run and go back to the Dock Ring (x and y are ignored, send 0).
 */
export type DailyIntent = "move" | "grab" | "place" | "reset" | "leave";
export const DAILY_INTENTS: ReadonlyArray<DailyIntent> = ["move", "grab", "place", "reset", "leave"];

export function isDailyIntent(v: unknown): v is DailyIntent {
	return v === "move" || v === "grab" || v === "place" || v === "reset" || v === "leave";
}

/** Largest course coordinate a DailyCell may carry (the course is 24 cells wide, about 140 long). */
export const MAX_COURSE_COORD = 1023;

/**
 * Server -> client events (DailyEvent):
 * - "start": (StartPayload) the course this runner plays and its slot; followed by a "state".
 * - "state": (snapshot: RunSnapshot) the runner's authoritative state after every intent.
 * - "finish": (result: RunResult) the run is over; the client shows the time.
 * - "ended": () the runner is back in the Dock Ring.
 */
export type DailyEventKind = "start" | "state" | "finish" | "ended";

/** Player attributes. */
export const DAILY_ATTR = {
	/** True while the player is in a run. */
	running: "DailyRunning",
	/** True when the TEST debug overlay may show (owner, TEST universe, debug flag). */
	debug: "DailyDebug",
} as const;

/** World placement of the course: cell (x, y) centre = origin + (4x + 2, 0, -(4y + 2)). */
export const COURSE_ORIGIN_X = 9000;
export const COURSE_ORIGIN_Y = 300;
export const COURSE_ORIGIN_Z = 0;
/** Two courses can stand at once (the old date until its last runner leaves); slots sit apart. */
export const COURSE_SLOT_SPACING_X = 400;
export const COURSE_SLOTS = 2;
/** Wall height in studs (taller than any step-up) and the invisible barrier above it. */
export const WALL_HEIGHT = 12;
export const BARRIER_HEIGHT = 40;
/** A character this far below the floor has fallen into the void. */
export const VOID_DEPTH = 14;

/** What the client needs to draw one runner's interactives. Course cells, not chunk cells. */
export interface RunSnapshot {
	readonly chunk: number;
	readonly x: number;
	readonly y: number;
	/** Objects of the current chunk: course cell (or held), kind, and fixed (in a gap or socket). */
	readonly objects: ReadonlyArray<{ readonly kind: string; readonly x: number; readonly y: number; readonly held: boolean; readonly fixed: boolean }>;
	/** Server time (workspace:GetServerTimeNow()) the current chunk started: lasers count from it. */
	readonly chunkStartedAt: number;
	/** Server time the run started (the timer counts from it). */
	readonly startedAt: number;
	/** Mechanic events made in the current chunk. */
	readonly events: ReadonlyArray<string>;
	/** The last intent's outcome reason ("" when accepted), for the debug overlay. */
	readonly last: string;
}

export interface RunResult {
	readonly timeMs: number;
	readonly parMs: number;
	readonly practice: boolean;
	readonly date: string;
}

/** The "start" payload: the course spec as JSON (decoded and checked on the client too) and the slot. */
export interface StartPayload {
	readonly json: string;
	readonly slot: number;
	readonly practice: boolean;
}

/** World centre of course cell (x, y) on a slot, at floor level, as plain numbers. */
export function cellCentre(slot: number, x: number, y: number): { x: number; y: number; z: number } {
	return {
		x: COURSE_ORIGIN_X + slot * COURSE_SLOT_SPACING_X + x * 4 + 2,
		y: COURSE_ORIGIN_Y,
		z: COURSE_ORIGIN_Z - (y * 4 + 2),
	};
}

/** Course cell (fractional) of a world position on a slot; the cell is the floor of each. */
export function worldToCell(slot: number, wx: number, wz: number): { x: number; y: number } {
	return { x: (wx - COURSE_ORIGIN_X - slot * COURSE_SLOT_SPACING_X) / 4, y: (COURSE_ORIGIN_Z - wz) / 4 };
}

/** Short player-facing text for an intent the server refused. */
export const REFUSAL_TEXT: Record<string, string> = {
	mechanic_missing: "The way on is sealed: use this room's crate or battery first.",
	laser: "Zapped! Back to the checkpoint.",
	fell: "Lost in the void. Back to the checkpoint.",
	blocked: "Blocked.",
	bad_target: "That cannot go there.",
	gate_would_close: "The gate would close on something.",
	far: "Out of step: back on your cell.",
};
