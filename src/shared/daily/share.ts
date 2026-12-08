// "Beat my time" share links for the Daily Derelict (slice 16b). Pure: no Roblox services, so
// Lune specs read it too.
//
// A runner on the results screen can share today's Derelict, or "Beat my time 3:05". The server
// writes the link's launch data from its own records, never from the client: {d, t}, where d is
// the UTC date key ("yyyymmdd") and t the sender's best time on it in ms (absent for "today").
// A friend who joins through the link lands at the airlock, and their airlock sign shows the
// time. Anyone can make a link with any launch data, so a join's {d, t} is only ever shown,
// never trusted: it is checked for shape and range, the time is shown only on the date it was
// set, and no name is shown with it.
// Both ends are hidden where PolicyGate does not allow contentSharing, while the check is
// pending, and while daily.enabled is off (fail closed).
import { AirlockSign, AirlockState, AIRLOCK_FACING, AIRLOCK_POSITION } from "shared/tutorial/airlock";
import { Pose } from "shared/tutorial/layout";
import { vec } from "shared/tow/vec";
import { dayOfDateKey } from "./date";
import { formatRunTime } from "./format";

/** Player attributes the server sets; the client only reads them. */
export const SHARE_ATTR = {
	/** True when this player may share (contentSharing allowed and daily.enabled on). */
	allowed: "ShareAllowed",
	/**
	 * The friend's time (ms) this player joined to beat, or 0 for a "today" link without a
	 * time. Unset when there is none, when the date rolled over, or when policy does not allow it.
	 */
	challengeMs: "ShareChallengeMs",
} as const;

/** What the share buttons ask for: today's course, or today's course with the sender's best time. */
export type ShareKind = "today" | "time";

export function isShareKind(value: unknown): value is ShareKind {
	return value === "today" || value === "time";
}

/** Launch data longer than this is not ours: it is ignored (PhotoStage uses the same cap). */
export const MAX_LAUNCH_DATA = 200;
/** A shown time must lie in this range (the leaderboard's bounds). */
export const MIN_SHARE_MS = 1000;
export const MAX_SHARE_MS = 24 * 60 * 60 * 1000;
/** A link lives until the UTC rollover, but never less than an hour (Roblox's default is a day). */
export const MIN_LINK_SECONDS = 60 * 60;
export const MAX_LINK_SECONDS = 24 * 60 * 60;

/** A link's launch data, checked. */
export interface ShareLaunch {
	readonly date: string;
	readonly timeMs?: number;
}

function isShareTime(value: unknown): value is number {
	return typeIs(value, "number") && value % 1 === 0 && value >= MIN_SHARE_MS && value <= MAX_SHARE_MS;
}

/** The launch data string for a link: {"d":"yyyymmdd"} or {"d":"yyyymmdd","t":ms}; undefined when invalid. */
export function encodeShareLaunch(launch: ShareLaunch): string | undefined {
	if (dayOfDateKey(launch.date) === undefined) return undefined;
	if (launch.timeMs === undefined) return `{"d":"${launch.date}"}`;
	if (!isShareTime(launch.timeMs)) return undefined;
	return `{"d":"${launch.date}","t":${string.format("%d", launch.timeMs)}}`;
}

/**
 * Checks decoded launch data (a JSON object). d must be a real date key (a string, or an
 * 8-digit whole number); t, when present, a whole number of ms in range. Anything else, or any
 * other launch data (the photo stage's {photo: 1}), is not a share link: undefined.
 */
export function parseShareLaunch(decoded: unknown): ShareLaunch | undefined {
	if (!typeIs(decoded, "table")) return undefined;
	const t = decoded as { d?: unknown; t?: unknown };
	let date: string | undefined;
	if (typeIs(t.d, "string")) date = t.d;
	else if (typeIs(t.d, "number") && t.d % 1 === 0 && t.d >= 10000000 && t.d <= 99999999) date = string.format("%d", t.d);
	if (date === undefined || dayOfDateKey(date) === undefined) return undefined;
	if (t.t === undefined) return { date };
	if (!isShareTime(t.t)) return undefined;
	return { date, timeMs: t.t };
}

/**
 * share_join's source: "time" (today's link with a time), "today" (today's link, no time) or
 * "stale" (a link from an earlier date: the joiner still lands at the airlock, with no time).
 */
export type ShareSource = "time" | "today" | "stale";

export interface ShareArrival {
	readonly source: ShareSource;
	/** The friend's time to show: only on a link for today. */
	readonly timeMs?: number;
}

/** What a join through a link means on UTC date `today`. A link dated after today is not accepted. */
export function shareArrival(launch: ShareLaunch, today: string): ShareArrival | undefined {
	const day = dayOfDateKey(launch.date);
	const now = dayOfDateKey(today);
	if (day === undefined || now === undefined || day > now) return undefined;
	if (day < now) return { source: "stale" };
	return launch.timeMs !== undefined ? { source: "time", timeMs: launch.timeMs } : { source: "today" };
}

export type ShareRefusal = "kind" | "no_time" | "bad_date";

/**
 * The launch the server shares for a request: today's date, and for "time" the sender's own best
 * on today's course from their profile (pbToday). Refused when there is no best time today.
 */
export function launchFor(kind: ShareKind, today: string, pbToday: unknown): { ok: true; launch: ShareLaunch } | { ok: false; reason: ShareRefusal } {
	if (!isShareKind(kind)) return { ok: false, reason: "kind" };
	if (dayOfDateKey(today) === undefined) return { ok: false, reason: "bad_date" };
	if (kind === "today") return { ok: true, launch: { date: today } };
	if (!isShareTime(pbToday)) return { ok: false, reason: "no_time" };
	return { ok: true, launch: { date: today, timeMs: pbToday } };
}

/** Seconds a link made at `nowUnix` should live: to the next UTC rollover, within the bounds. */
export function linkSeconds(nowUnix: number): number {
	const left = 86400 - (math.floor(nowUnix) % 86400);
	return math.clamp(left, MIN_LINK_SECONDS, MAX_LINK_SECONDS);
}

/** The preview text of a link. */
export function sharePreview(launch: ShareLaunch): { title: string; description: string } {
	if (launch.timeMs !== undefined)
		return {
			title: `Beat my time: ${formatRunTime(launch.timeMs)}`,
			description: `I cleared Daily Derelict #${launch.date} in ${formatRunTime(launch.timeMs)}. Can you beat it?`,
		};
	return { title: "Today's Daily Derelict", description: `Race BOLT-9 through Daily Derelict #${launch.date}.` };
}

/** Whether a player may share and see a friend's time: PolicyGate allows contentSharing and the daily is on. */
export function shareAllowed(gateAllows: boolean, dailyEnabled: boolean): boolean {
	return gateAllows === true && dailyEnabled === true;
}

/** The results the share buttons read (from RunResult). */
export interface ShareResultView {
	readonly date: string;
	readonly bestMs: number;
}

export interface ShareButton {
	readonly kind: ShareKind;
	readonly label: string;
}

/**
 * The share buttons on the results screen. None unless the server's ShareAllowed attribute is
 * exactly true (false, pending and missing all hide them). "Beat my time" also needs a best time
 * in range.
 */
export function shareButtons(allowedAttr: unknown, result: ShareResultView | undefined): Array<ShareButton> {
	const out = new Array<ShareButton>();
	if (allowedAttr !== true || result === undefined) return out;
	if (dayOfDateKey(result.date) === undefined) return out;
	out.push({ kind: "today", label: "Share today's Derelict" });
	if (isShareTime(result.bestMs)) out.push({ kind: "time", label: `Beat my time ${formatRunTime(result.bestMs)}` });
	return out;
}

/** Studs in front of the airlock's face where a share joiner lands (inside the door prompt's 12). */
export const ARRIVAL_STUDS = 8;
/** Character root height above the deck (the deck top is at y = 0). */
const ROOT_HEIGHT = 3;

/** Where a share joiner stands: in front of the airlock, facing its door. */
export function airlockArrivalPose(): Pose {
	const p = AIRLOCK_POSITION;
	const f = AIRLOCK_FACING;
	return {
		position: vec(p.x + f.x * ARRIVAL_STUDS, p.y + ROOT_HEIGHT, p.z + f.z * ARRIVAL_STUDS),
		facing: vec(-f.x, 0, -f.z),
	};
}

/** The challenge value the server keeps in SHARE_ATTR.challengeMs for an arrival (undefined: none). */
export function challengeOf(arrival: ShareArrival | undefined): number | undefined {
	if (arrival === undefined || arrival.source === "stale") return undefined;
	return arrival.timeMs ?? 0;
}

/**
 * The airlock sign for a player who joined through a link. `challengeMs` is the attribute's
 * value: a time in ms, 0 for a link without a time, anything else for none (the plain sign).
 */
export function challengeSign(base: AirlockSign, state: AirlockState, challengeMs: unknown): AirlockSign {
	if (!typeIs(challengeMs, "number")) return base;
	const timed = isShareTime(challengeMs);
	if (!timed && challengeMs !== 0) return base;
	switch (state) {
		case "open":
			return timed
				? { title: "BEAT MY TIME", line: `A friend cleared today's hull in ${formatRunTime(challengeMs)}. Beat it.` }
				: { title: "DAILY DERELICT", line: "A friend sent you today's hull. Enter to race BOLT-9" };
		case "sealed":
			return timed ? { title: base.title, line: `${base.line}, then beat ${formatRunTime(challengeMs)}` } : base;
		case "teaser":
			return base;
	}
}
