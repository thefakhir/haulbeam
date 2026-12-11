// Names and numbers the server and client agree on for the Daily Derelict. Pure: no Roblox
// services, so Lune specs read it too.
import { ShareOffer } from "./share";

/** Client -> server: DailyCell(kind, x, y). Course cell intents, 12/s. */
export const DAILY_CELL_REMOTE = "DailyCell";
/** Server -> client: DailyEvent(kind, payload). See DailyEventKind. */
export const DAILY_EVENT_REMOTE = "DailyEvent";
/** Client -> server: DailyShare(kind: ShareKind). Asks for a share link (slice 16b, shared/daily/share). */
export const DAILY_SHARE_REMOTE = "DailyShare";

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
 * - "board": (board: BoardPayload, shared/daily/board) today's top 50 and the runner's rank band,
 *   a moment after "finish"; never on a Practice Day.
 * - "ended": () the runner is back in the Dock Ring.
 * - "share": (launchData: string) the server could not open the share-link sheet; the client
 *   opens the friend-invite prompt with this launch data instead (slice 16b).
 * - "shareRefused": (reason: string) the server refused a DailyShare request; the pressed share
 *   button says why (shared/daily/share shareRefusalText).
 * - "entering": () the airlock took the player's press and the server is putting them into the
 *   run (it yields); the client shows "Opening the airlock..." until "start" or "refused".
 * - "refused": (reason: string) the airlock entry was refused (Daily.enter's reason); the client
 *   shows a toast (shared/daily/controlsHint airlockRefusalText).
 */
export type DailyEventKind = "start" | "state" | "finish" | "board" | "ended" | "share" | "shareRefused" | "entering" | "refused";

/** Player attributes. */
export const DAILY_ATTR = {
	/** True while the player is in a run. */
	running: "DailyRunning",
	/** True when the TEST debug overlay may show (owner, TEST universe, debug flag). */
	debug: "DailyDebug",
	/** The beam trail the player has earned with streak stamps (a trail id), or unset. */
	trail: "DailyTrail",
} as const;

/** Workspace attributes: BOLT-9's time on today's course (ms) and that course's date. */
export const DAILY_WORLD_ATTR = {
	boltMs: "DailyBoltMs",
	boltDate: "DailyBoltDate",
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
	/** BOLT-9's time on this course (shared/daily/bolt9), and whether the runner beat it. */
	readonly boltMs: number;
	readonly beatBolt: boolean;
	/** The runner's best time for this date after this run, and whether this run set it. */
	readonly bestMs: number;
	readonly newBest: boolean;
	/** What the first finish of the day paid; undefined when nothing was paid (see unpaid). */
	readonly reward?: RewardSummary;
	/** Why nothing was paid: "rewarded" (already today), "frozen", "too_old", ... */
	readonly unpaid?: string;
	/**
	 * What this run may share (slice 16b, shared/daily/share shareOffer): the share buttons read
	 * only this, and the server shares only this. Absent: no share buttons.
	 */
	readonly share?: ShareOffer;
}

/** The daily reward a finish paid (shared/daily/rewards). */
export interface RewardSummary {
	readonly scrap: number;
	/**
	 * True when this reward armed the Derelict Signal (the next tow reboots with Echo, soulbound);
	 * false when one was already waiting (Signals do not stack).
	 */
	readonly signal: boolean;
	readonly streak: number;
	/** Streak stamps earned by this reward (day counts). */
	readonly newStamps: ReadonlyArray<number>;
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
	too_fast: "That was faster than the hull allows. Back to the checkpoint.",
	off_course: "Off the course. Back to the checkpoint.",
};
