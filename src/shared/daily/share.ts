// "Beat my time" share links for the Daily Derelict (slice 16b). Pure: no Roblox services, so
// Lune specs read it too.
//
// A runner on the results screen can share today's Derelict, or "Beat my time 3:05". The server
// writes the link's launch data from its own records, never from the client: {d, t}, where d is
// the UTC date key ("yyyymmdd") and t the sender's best time on it in ms (absent for "today").
// A friend who joins through a link for today goes straight into today's run (any player, a
// brand-new one too: the link skips the sealed airlock, as its button promises), and their
// airlock sign shows the time. A link for another day, daily.enabled off, a policy that does not
// allow contentSharing (or a check that never answered), or a failed entry leaves them in the
// normal flow at their dock, with a short toast saying why (shareEntry, shareJoinText).
// Anyone can make a link with any launch data, so a join's {d, t} is never trusted: it is
// checked for shape and range, the date is compared with the server's own UTC date, the time is
// only shown (on the date it was set, with no name) and never decides anything.
// Both ends are hidden where PolicyGate does not allow contentSharing, while the check is
// pending, and while daily.enabled is off (fail closed).
import { AirlockSign, AirlockState } from "shared/tutorial/airlock";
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
	/**
	 * Why a share-link join did not go into today's run (a ShareJoinNotice). Set once, after the
	 * try; the client shows shareJoinText of it as a toast. Unset when the join went in.
	 */
	joinNotice: "ShareJoinNotice",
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
 * "stale" (a link from an earlier date: the joiner stays in the normal flow, with no time).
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

export type ShareRefusal = "kind" | "no_offer" | "stale" | "no_time" | "bad_date";

/**
 * What a finished run may share, decided by the server at the finish and sent with the result
 * (RunResult.share), so the buttons and the link always say the same thing. date is the run's
 * course date (always today's when there is an offer); timeMs the best time on it, only when the
 * profile really holds it and the run counts (see shareOffer).
 */
export interface ShareOffer {
	readonly date: string;
	readonly timeMs?: number;
}

/** The facts about a finish that decide its share offer. */
export interface ShareFinish {
	/** The run's course date, and today's UTC date at the finish. */
	readonly date: string;
	readonly today: string;
	readonly practice: boolean;
	/** The run cannot post a time: no profile, a frozen profile, a speed flag or a suspicious room (as for the board). */
	readonly noProfile: boolean;
	readonly frozen: boolean;
	readonly speedFlagged: boolean;
	readonly suspicious: boolean;
	/** The best time on the course date that the profile holds after the payout (undefined: none saved). */
	readonly savedBestMs: unknown;
}

/**
 * The share offer for a finish. None for a Practice Day or for a course that is not today's (a
 * run on yesterday's course that ends after the rollover): a link always names today's course.
 * A time only for a run the board would take, and only the best time the profile saved.
 */
export function shareOffer(f: ShareFinish): ShareOffer | undefined {
	if (f.practice || f.date !== f.today || dayOfDateKey(f.date) === undefined) return undefined;
	const counts = !f.noProfile && !f.frozen && !f.speedFlagged && !f.suspicious;
	if (!counts || !isShareTime(f.savedBestMs)) return { date: f.date };
	return { date: f.date, timeMs: f.savedBestMs };
}

/** A share offer as the client receives it (RunResult.share): checked, or undefined. */
export function readShareOffer(value: unknown): ShareOffer | undefined {
	if (!typeIs(value, "table")) return undefined;
	const o = value as { date?: unknown; timeMs?: unknown };
	if (!typeIs(o.date, "string") || dayOfDateKey(o.date) === undefined) return undefined;
	if (o.timeMs === undefined) return { date: o.date };
	return isShareTime(o.timeMs) ? { date: o.date, timeMs: o.timeMs } : undefined;
}

/**
 * The launch the server shares for a request: the player's offer from their last finish, which
 * must still be for today (the results card can outlive the rollover). "time" also needs the
 * offer's time.
 */
export function launchFor(kind: ShareKind, today: string, offer: ShareOffer | undefined): { ok: true; launch: ShareLaunch } | { ok: false; reason: ShareRefusal } {
	if (!isShareKind(kind)) return { ok: false, reason: "kind" };
	if (dayOfDateKey(today) === undefined) return { ok: false, reason: "bad_date" };
	if (offer === undefined) return { ok: false, reason: "no_offer" };
	if (offer.date !== today) return { ok: false, reason: "stale" };
	if (kind === "today") return { ok: true, launch: { date: today } };
	if (!isShareTime(offer.timeMs)) return { ok: false, reason: "no_time" };
	return { ok: true, launch: { date: today, timeMs: offer.timeMs } };
}

/** What a share button says when the server refused the request (DailyEvent "shareRefused"). */
export function shareRefusalText(reason: unknown): string {
	switch (reason) {
		case "not_allowed":
			return "Sharing is off right now";
		case "busy":
			return "A share is already open";
		case "no_offer":
		case "stale":
			return "This run can no longer be shared";
		case "no_time":
			return "No saved time to share";
		default:
			return "Could not share. Try again later";
	}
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

export interface ShareButton {
	readonly kind: ShareKind;
	readonly label: string;
}

/**
 * The share buttons on the results screen, from the server's offer (RunResult.share). None
 * unless the server's ShareAllowed attribute is exactly true (false, pending and missing all
 * hide them) and there is a valid offer. "Beat my time" only when the offer has a time.
 */
export function shareButtons(allowedAttr: unknown, offer: unknown): Array<ShareButton> {
	const out = new Array<ShareButton>();
	const o = readShareOffer(offer);
	if (allowedAttr !== true || o === undefined) return out;
	out.push({ kind: "today", label: "Share today's Derelict" });
	if (o.timeMs !== undefined) out.push({ kind: "time", label: `Beat my time ${formatRunTime(o.timeMs)}` });
	return out;
}

/** The policy check's answer for contentSharing: "pending" until PolicyGate has one. */
export type PolicyAnswer = "allowed" | "denied" | "pending";

/**
 * Why a share-link join stays in the normal flow instead of going into today's run:
 * - wrong_date: the link names a day after today (no share join at all).
 * - stale: the link is for an earlier day, or the UTC date rolled over between the join and the try.
 * - daily_off: daily.enabled is off.
 * - policy: PolicyGate does not allow contentSharing, or never answered.
 * Daily.enter's own refusals ("not_ready", "dead", "no_course", "error", ...) are notices too.
 */
export type ShareEntryRefusal = "wrong_date" | "stale" | "daily_off" | "policy";

/** The facts a share-link join's entry is decided on. Every date is the server's. */
export interface ShareEntryFacts {
	/** The join's arrival (undefined: the link was dated after the join day). */
	readonly arrival: ShareArrival | undefined;
	/** The server's UTC date when the link was read, and when the entry is tried. */
	readonly joinedOn: string;
	readonly today: string;
	readonly dailyEnabled: boolean;
	readonly policy: PolicyAnswer;
}

/**
 * Whether a share-link joiner goes straight into today's run: only a link for today, read today,
 * with daily.enabled on and contentSharing allowed. A pending policy check is a refusal here:
 * the server waits for the answer (bounded) before it asks.
 */
export function shareEntry(f: ShareEntryFacts): "enter" | ShareEntryRefusal {
	if (f.arrival === undefined) return "wrong_date";
	if (f.arrival.source === "stale" || f.joinedOn !== f.today || dayOfDateKey(f.today) === undefined) return "stale";
	if (f.dailyEnabled !== true) return "daily_off";
	if (f.policy !== "allowed") return "policy";
	return "enter";
}

/**
 * Whether the server should wait (bounded) before it tells a share joiner a refusal: while the
 * policy check is still pending and it is the one thing left, or while the flag is off only
 * because the live config has not been read yet (daily.enabled defaults to off and is turned on
 * by the live config). Every other refusal is told at once.
 */
export function shareEntryWaits(decision: "enter" | ShareEntryRefusal, policy: PolicyAnswer, flagsLoaded: boolean): boolean {
	if (decision === "policy") return policy === "pending";
	if (decision === "daily_off") return !flagsLoaded;
	return false;
}

/**
 * The toast for a share-link join that stayed in the normal flow (SHARE_ATTR.joinNotice), or
 * undefined for none: a player already in a run needs no toast.
 */
export function shareJoinText(reason: unknown): string | undefined {
	if (!typeIs(reason, "string")) return undefined;
	switch (reason) {
		case "already_running":
			return undefined;
		case "wrong_date":
			return "That Derelict link is not for today";
		case "stale":
			return "That Derelict link was for an earlier day";
		case "daily_off":
			return "The Daily Derelict is closed right now";
		case "policy":
			return "Friend links are not available right now";
		default:
			return "Could not start the Derelict. Try again later";
	}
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
