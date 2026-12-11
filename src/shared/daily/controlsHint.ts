// What a first Daily Derelict run tells the runner, and where its buttons go (client DailyHud,
// server Daily). Pure: no Roblox services, so Lune specs read it too.
//
// - The controls hint: one line on the run panel, worded for the runner's input (keyboard, touch,
//   gamepad), shown in the first room until the first grab. The "way on is sealed" refusal ends
//   with it too, since that refusal means the runner has not used the room's crate yet.
// - The airlock: "Opening the airlock..." while the server puts the runner into the run (it
//   yields for the course read, the build and the suit), and a short toast when it refuses.
// - The results hold: how long the results card stays up, so today's board (a MemoryStore round
//   trip that has taken close to 10 s) arrives on it.
// - Reset and Leave: placed clear of Roblox's touch jump button and the Grab button beside it,
//   at least 44 px tall.
import { REFUSAL_TEXT } from "./contract";
import { shareJoinText } from "./share";
import { MenuInputKind, Rect } from "shared/ui/menuRail";

export type HintInput = MenuInputKind;

/** The controls hint for each input kind. */
export const CONTROLS_HINT: Record<HintInput, string> = {
	keyboard: "E: grab / place crate - R: reset room",
	touch: "Tap GRAB - Tap RESET",
	gamepad: "X: grab - Y: reset",
};

export function controlsHint(kind: HintInput): string {
	return CONTROLS_HINT[kind];
}

/** Whether the run panel shows the controls hint: in the first room, until the first grab. */
export function hintShown(chunk: number, grabbed: boolean): boolean {
	return chunk === 0 && !grabbed;
}

/** The refusal line for an intent the server refused ("" for none or an unknown reason). */
export function refusalLine(reason: string, kind: HintInput): string {
	if (reason === "") return "";
	const text = REFUSAL_TEXT[reason] ?? "";
	if (reason === "mechanic_missing") return `${text} ${controlsHint(kind)}`;
	return text;
}

/** Shown while the server puts the runner into the run (DailyEvent "entering"). */
export const AIRLOCK_OPENING_TEXT = "Opening the airlock...";
/** Longest the opening line stays when neither "start" nor "refused" comes. */
export const AIRLOCK_OPENING_SECONDS = 20;
/** How long a refusal toast shows. */
export const AIRLOCK_TOAST_SECONDS = 5;

/**
 * The toast for an airlock entry the server refused (DailyEvent "refused", Daily.enter's
 * reason), or undefined for none. Reuses the share-join wording where it fits.
 */
export function airlockRefusalText(reason: unknown): string | undefined {
	if (!typeIs(reason, "string")) return undefined;
	switch (reason) {
		case "already_running":
		case "left":
			return undefined;
		case "dead":
			return "Wait for your respawn, then try the airlock again";
		case "not_ready":
			return "Your save is still loading. Try again in a moment";
		case "no_character":
			return "Your suit did not load. Try the airlock again";
		default:
			// "no_course", "error", "daily_off" and anything new: the share-join wording.
			return shareJoinText(reason);
	}
}

/** The results hold, in seconds from the finish. */
export const RESULTS_HOLD = {
	/** The results show at least this long (Leave goes home sooner). */
	min: 15,
	/** Time to read today's board once it has arrived. */
	boardRead: 6,
	/** The longest hold, board or not. */
	max: 30,
} as const;

/**
 * Whether the results hold is over, `sinceFinish` seconds after the finish. `boardAt` is when
 * today's board went to the runner (seconds after the finish), undefined while it is pending;
 * `boardExpected` is false when no board comes (a Practice Day).
 */
export function resultsHoldOver(sinceFinish: number, boardExpected: boolean, boardAt: number | undefined): boolean {
	if (sinceFinish >= RESULTS_HOLD.max) return true;
	if (sinceFinish < RESULTS_HOLD.min) return false;
	if (!boardExpected) return true;
	if (boardAt === undefined) return false;
	return sinceFinish >= boardAt + RESULTS_HOLD.boardRead;
}

/** Roblox's touch jump button on a screen whose shorter side is at most this: the small layout. */
export const SMALL_TOUCH_MAX = 500;

/**
 * The area Roblox's touch controls take at the bottom right (the jump button, and the context
 * action buttons such as Grab placed around it), in HUD pixels. Small screens: a 70 px jump
 * button at (W - 95, H - 90) with the action buttons to its left and above, to about H - 100;
 * larger: a 120 px button at (W - 170, H - 210) with the action buttons around it.
 */
export function touchControlsArea(viewW: number, viewH: number): Rect {
	if (math.min(viewW, viewH) <= SMALL_TOUCH_MAX) return { x: viewW - 180, y: viewH - 104, w: 180, h: 104 };
	return { x: viewW - 290, y: viewH - 260, w: 290, h: 260 };
}

/** The run's Reset and Leave buttons, and Leave on the results card (Reset is gone by then). */
export interface RunButtons {
	readonly reset: Rect;
	readonly leave: Rect;
	readonly leaveResults: Rect;
}

export const RUN_BUTTON = { w: 120, h: 44, gap: 6, edge: 12 } as const;

/** The small-screen touch jump button's left edge, from the right edge of the HUD. */
const SMALL_JUMP_LEFT = 95;

/**
 * Where Reset and Leave go in a HUD of viewW x viewH. Keyboard and gamepad: side by side at the
 * bottom right. Touch: clear of the touch controls (stacked above them on a small screen, in a
 * row to their left on a larger one). On the results card Leave goes to the bottom-right corner
 * the card keeps free (shared/daily/resultsLayout leaveW x leaveH), or on a small touch screen,
 * where that corner is the jump button's, along the bottom edge just left of it.
 */
export function runButtons(viewW: number, viewH: number, touch: boolean): RunButtons {
	const B = RUN_BUTTON;
	const corner: Rect = { x: viewW - B.edge - B.w, y: viewH - B.edge - B.h, w: B.w, h: B.h };
	if (!touch) {
		return { reset: { x: corner.x - 8 - B.w, y: corner.y, w: B.w, h: B.h }, leave: corner, leaveResults: corner };
	}
	const area = touchControlsArea(viewW, viewH);
	if (math.min(viewW, viewH) <= SMALL_TOUCH_MAX) {
		const leave: Rect = { x: corner.x, y: area.y - B.gap - B.h, w: B.w, h: B.h };
		const reset: Rect = { x: corner.x, y: leave.y - B.gap - B.h, w: B.w, h: B.h };
		// The corner is the jump button's here: Leave goes along the bottom edge just left of it,
		// below the line the results card keeps clear of (DailyHud draws it above the card).
		const results: Rect = { x: viewW - SMALL_JUMP_LEFT - B.gap - B.w, y: corner.y, w: B.w, h: B.h };
		return { reset, leave, leaveResults: results };
	}
	const leave: Rect = { x: area.x - B.gap - B.w, y: corner.y, w: B.w, h: B.h };
	const reset: Rect = { x: leave.x - B.gap - B.w, y: corner.y, w: B.w, h: B.h };
	return { reset, leave, leaveResults: corner };
}
