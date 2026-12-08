// Today's Daily Derelict leaderboard: the global top 50 and the player's rank band. Pure: no
// Roblox services. The server hands in a BoardStore (MemoryStoreService, server/services/
// Leaderboard) and a Clock; specs hand in MemoryStoreFake and FakeClock.
//
// - Board: a sorted map `daily:<yyyymmdd>:<courseHash8>` keyed by user id, sorted by time in ms
//   (ascending), value { n: display name, t: time, h: histogram bucket the entry is counted in,
//   -1 when it is not counted }. One entry per player: their best time on that course. Read as
//   the top 50, cached per server for BOARD_CACHE_SECONDS.
// - Rank band: sorted maps have no rank call, so a hash map `dailyHist:<yyyymmdd>` keeps one
//   counter per time bucket (BUCKET_MS wide, the last one open-ended). A player's band is the
//   count of faster buckets plus one, to that plus their own bucket's count. In the top 50 the
//   rank is exact unless the histogram shows more faster players than the list (a stale cached
//   list). An improved time counts the new bucket first, then writes the entry with that bucket in
//   h, then uncounts the bucket the old entry recorded, so a failed count is never taken from
//   someone else and is retried on the player's next better time.
// - Expiry: every write sets BOARD_TTL_SECONDS (about 30 h), counted from that write.
// - No board on a Practice Day (postRefusal): the fallback course is public. A run is shown the
//   board but not posted when the profile is not loaded or is frozen, when its speed was flagged,
//   or when a room was cleared suspiciously fast (the near-impossible times would top the board).
// - Failures: every store call may throw (quota, outage). post and view return { ok: false }
//   and never throw, so a board problem never touches the run's result or reward.
import { Clock } from "shared/clock";
import { formatRunTime } from "./format";

/** Entries kept per board read and shown. */
export const BOARD_TOP = 50;
/** Seconds a server reuses a board or histogram read. */
export const BOARD_CACHE_SECONDS = 60;
/** Expiry of board entries and histogram counters, from each write (about 30 h). */
export const BOARD_TTL_SECONDS = 30 * 60 * 60;
/** Width of one histogram bucket in ms. */
export const BUCKET_MS = 10000;
/** Buckets 0 .. OVERFLOW_BUCKET - 1 are BUCKET_MS wide; OVERFLOW_BUCKET holds 15 min and over. */
export const OVERFLOW_BUCKET = 90;
/** Longest display name stored on the board. */
export const MAX_BOARD_NAME = 20;
/** Fastest time a board accepts (the run's own checks refuse far slower times than this). */
export const MIN_BOARD_MS = 1000;
/** Slowest time a board accepts: 24 h. */
export const MAX_BOARD_MS = 24 * 60 * 60 * 1000;

// ---- Store ------------------------------------------------------------------------------------

export interface SortedMapItem {
	readonly key: string;
	readonly value: unknown;
	readonly sortKey?: unknown;
}

/** The part of MemoryStoreSortedMap the board uses. Every call may throw. */
export interface BoardSortedMap {
	readonly get: (key: string) => SortedMapItem | undefined;
	readonly set: (key: string, value: unknown, ttlSeconds: number, sortKey: number) => void;
	/** The first `count` items, lowest sort key first. */
	readonly rangeAscending: (count: number) => ReadonlyArray<SortedMapItem>;
}

/** The part of MemoryStoreHashMap the board uses. Every call may throw. */
export interface BoardHashMap {
	/** Atomic read-modify-write; transform returns the new value (undefined: no write). */
	readonly update: (key: string, transform: (old: unknown) => unknown, ttlSeconds: number) => unknown;
	/** Up to `max` items, in no particular order. */
	readonly list: (max: number) => ReadonlyArray<{ readonly key: string; readonly value: unknown }>;
}

export interface BoardStore {
	sortedMap(name: string): BoardSortedMap;
	hashMap(name: string): BoardHashMap;
}

// ---- Names, buckets, entries ------------------------------------------------------------------

/** The board's sorted map name: `daily:<yyyymmdd>:<first 8 characters of the course hash>`. */
export function boardMapName(date: string, courseHash: string): string {
	return `daily:${date}:${courseHash.sub(1, 8)}`;
}

/** The rank histogram's hash map name: `dailyHist:<yyyymmdd>`. */
export function histMapName(date: string): string {
	return `dailyHist:${date}`;
}

/** The histogram bucket of a time. */
export function bucketOf(timeMs: number): number {
	return math.min(OVERFLOW_BUCKET, math.max(0, math.floor(timeMs / BUCKET_MS)));
}

export interface BoardEntry {
	readonly userId: number;
	readonly name: string;
	readonly timeMs: number;
}

function isBoardTime(v: unknown): v is number {
	return typeIs(v, "number") && v === v && v % 1 === 0 && v >= MIN_BOARD_MS && v <= MAX_BOARD_MS;
}

function isUserId(v: unknown): v is number {
	return typeIs(v, "number") && v === v && v % 1 === 0 && v > 0 && v < 2 ** 53;
}

/** The name as stored: trimmed to MAX_BOARD_NAME characters, never empty. */
export function boardName(name: string): string {
	// Cut on a character boundary (names are UTF-8).
	const cut = utf8.len(name)[0] !== false ? utf8.offset(name, MAX_BOARD_NAME + 1) : undefined;
	const trimmed = cut !== undefined ? name.sub(1, cut - 1) : name.sub(1, MAX_BOARD_NAME);
	return trimmed.size() > 0 ? trimmed : "Salvager";
}

/** A stored board item as an entry, or undefined when it is damaged. */
export function decodeEntry(item: SortedMapItem): BoardEntry | undefined {
	const userId = tonumber(item.key);
	if (!isUserId(userId) || tostring(userId) !== item.key || !typeIs(item.value, "table")) return undefined;
	const v = item.value as { n?: unknown; t?: unknown };
	if (!isBoardTime(v.t) || !typeIs(v.n, "string")) return undefined;
	return { userId, name: boardName(v.n), timeMs: v.t };
}

/**
 * The histogram bucket a stored item is counted in, or undefined when it is not counted. Reads
 * the item's h; an item without a readable h (damaged, or written before h existed) is taken as
 * counted in the bucket of its sort key (the time it was written with), or of its t.
 */
export function countedBucket(item: SortedMapItem): number | undefined {
	const v = typeIs(item.value, "table") ? (item.value as { h?: unknown; t?: unknown }) : undefined;
	const h = v?.h;
	if (h === -1) return undefined;
	if (typeIs(h, "number") && h % 1 === 0 && h >= 0 && h <= OVERFLOW_BUCKET) return h;
	if (isBoardTime(item.sortKey)) return bucketOf(item.sortKey);
	if (v !== undefined && isBoardTime(v.t)) return bucketOf(v.t);
	return undefined;
}

/** Board order: faster first, then the lower user id (the sorted map's own tie order is by key). */
function faster(a: BoardEntry, b: BoardEntry): boolean {
	if (a.timeMs !== b.timeMs) return a.timeMs < b.timeMs;
	return a.userId < b.userId;
}

/**
 * The top list with `entry` in it: it replaces the same player's slower entry (a slower or equal
 * new time changes nothing), then the list is sorted and cut to BOARD_TOP.
 */
export function mergeEntry(top: ReadonlyArray<BoardEntry>, entry: BoardEntry): Array<BoardEntry> {
	const out = new Array<BoardEntry>();
	let keep = true;
	for (const e of top) {
		if (e.userId === entry.userId) {
			if (e.timeMs <= entry.timeMs) keep = false;
			else continue;
		}
		out.push(e);
	}
	if (keep) out.push(entry);
	out.sort(faster);
	while (out.size() > BOARD_TOP) out.pop();
	return out;
}

/** Histogram counts by bucket (index 0 .. OVERFLOW_BUCKET) from hash map items. */
export function decodeHistogram(items: ReadonlyArray<{ readonly key: string; readonly value: unknown }>): Array<number> {
	const counts = new Array<number>();
	for (let b = 0; b <= OVERFLOW_BUCKET; b++) counts.push(0);
	for (const item of items) {
		const b = tonumber(item.key);
		const v = item.value;
		if (b === undefined || b % 1 !== 0 || b < 0 || b > OVERFLOW_BUCKET || tostring(b) !== item.key) continue;
		if (!typeIs(v, "number") || v !== v || v % 1 !== 0 || v < 0) continue;
		counts[b] = v;
	}
	return counts;
}

// ---- Rank band --------------------------------------------------------------------------------

export interface RankBand {
	/** Best and worst rank the player can hold (equal when exact). */
	readonly lo: number;
	readonly hi: number;
	/** Players on today's board. */
	readonly total: number;
	/** True when the rank is exact (the player is in the top list and the histogram agrees). */
	readonly exact: boolean;
}

/**
 * The rank band of `userId` with best time `timeMs`, from the top list and the histogram. Exact
 * when the player is in the top list, unless the histogram counts more players in faster buckets
 * than the list has above them (the list is a stale cache): then a band that starts no higher
 * than the list place. Outside the list: the histogram's faster buckets plus one, to that plus
 * the player's own bucket, never inside the top list, and with the player counted at least once
 * (a cached histogram may predate their time).
 */
export function rankBand(top: ReadonlyArray<BoardEntry>, counts: ReadonlyArray<number> | undefined, userId: number, timeMs: number): RankBand | undefined {
	let total = 0;
	if (counts) for (const c of counts) total += c;
	const b = bucketOf(timeMs);
	let before = 0;
	if (counts) for (let i = 0; i < b; i++) before += counts[i] ?? 0;
	const own = math.max(1, counts?.[b] ?? 0);
	for (let i = 0; i < top.size(); i++) {
		if (top[i].userId === userId) {
			if (before <= i) return { lo: i + 1, hi: i + 1, total: math.max(total, top.size()), exact: true };
			const lo = before + 1;
			const hi = math.max(lo, before + own);
			return { lo, hi, total: math.max(total, hi, top.size()), exact: false };
		}
	}
	if (!counts) return undefined;
	const lo = math.max(before + 1, top.size() + 1);
	const hi = math.max(lo, before + own);
	return { lo, hi, total: math.max(total, hi), exact: false };
}

/** "Rank #12 of 340" or "Rank #120-#135 of 900 (top 15%)". */
export function rankBandText(band: RankBand): string {
	if (band.exact || band.lo === band.hi) return `Rank #${band.lo} of ${band.total}`;
	const pct = math.max(1, math.ceil((band.hi / band.total) * 100));
	return `Rank #${band.lo}-#${band.hi} of ${band.total} (top ${pct}%)`;
}

// ---- What a finish posts ----------------------------------------------------------------------

export interface PostCheck {
	readonly practice: boolean;
	/** The profile is frozen (under review): nothing of the run is saved. */
	readonly frozen: boolean;
	/** The player's profile is not loaded (left, or never loaded): its frozen state is unknown. */
	readonly noProfile: boolean;
	/** The run's speed between samples was flagged by the anti-cheat. */
	readonly speedFlagged: boolean;
	/** A room was cleared below the suspicious share of its floor (the run's time_suspicious). */
	readonly suspicious: boolean;
}

export type PostRefusal = "practice" | "no_profile" | "frozen" | "flagged" | "suspicious";

/** Why a finish is not posted to the board, or undefined when it is. */
export function postRefusal(c: PostCheck): PostRefusal | undefined {
	if (c.practice) return "practice";
	if (c.noProfile) return "no_profile";
	if (c.frozen) return "frozen";
	if (c.speedFlagged) return "flagged";
	if (c.suspicious) return "suspicious";
	return undefined;
}

// ---- The board on one server ------------------------------------------------------------------

/** What the results screen gets (DailyEvent "board"). Plain data: it crosses the network. */
export interface BoardPayload {
	readonly ok: boolean;
	readonly date: string;
	/** Top list, fastest first: user id, name, time in ms. */
	readonly top: ReadonlyArray<{ readonly u: number; readonly n: string; readonly t: number }>;
	/** The player's rank band, when they have a time on the board. */
	readonly band?: RankBand;
	/** The player's time on the board (their best on this course). */
	readonly boardMs?: number;
	/** Why this finish was not posted: a PostRefusal other than practice, or error. */
	readonly notPosted?: string;
}

export interface PostResult {
	readonly ok: boolean;
	/** The player's time on the board after the post (the better of the old and new). */
	readonly boardMs?: number;
	/** True when the post wrote a new time. */
	readonly improved: boolean;
}

interface Cached<T> {
	readonly at: number;
	value: T;
}

export interface BoardOptions {
	readonly ttlSeconds?: number;
	readonly cacheSeconds?: number;
	/** Called with every store error (the server logs it); the board carries on without it. */
	readonly onError?: (where: string, err: unknown) => void;
}

export class DailyBoard {
	private readonly tops = new Map<string, Cached<Array<BoardEntry>>>();
	private readonly hists = new Map<string, Cached<Array<number>>>();
	private readonly ttl: number;
	private readonly cacheSeconds: number;
	private readonly onError?: (where: string, err: unknown) => void;

	constructor(
		private readonly store: BoardStore,
		private readonly clock: Clock,
		options: BoardOptions = {},
	) {
		this.ttl = options.ttlSeconds ?? BOARD_TTL_SECONDS;
		this.cacheSeconds = options.cacheSeconds ?? BOARD_CACHE_SECONDS;
		this.onError = options.onError;
	}

	private failed(where: string, err: unknown): void {
		if (this.onError) pcall(this.onError, where, err);
	}

	/**
	 * Posts a finish: writes the player's entry when the time beats the one on the board (or there
	 * is none, or it is damaged) and moves their histogram count to the new bucket. Order: count
	 * the new bucket, write the entry with the bucket it is counted in (h), then uncount the bucket
	 * the old entry recorded. A failed count keeps the old one (h stays the old bucket, or -1), so
	 * nobody else's count is taken; a failed entry write takes the new count back. Never throws.
	 */
	post(date: string, courseHash: string, userId: number, name: string, timeMs: number): PostResult {
		if (!isUserId(userId) || !isBoardTime(timeMs)) return { ok: false, improved: false };
		const key = tostring(userId);
		const boardKey = boardMapName(date, courseHash);
		const [okRead, stored] = pcall(() => {
			const item = this.store.sortedMap(boardKey).get(key);
			if (item === undefined) return undefined;
			const full = { key, value: item.value, sortKey: item.sortKey };
			return { entry: decodeEntry(full), counted: countedBucket(full) };
		});
		if (!okRead) {
			this.failed("read entry", stored);
			return { ok: false, improved: false };
		}
		const old = stored?.entry;
		if (old !== undefined && old.timeMs <= timeMs) return { ok: true, boardMs: old.timeMs, improved: false };
		const oldBucket = stored?.counted;
		const newBucket = bucketOf(timeMs);
		const hist = this.store.hashMap(histMapName(date));
		const cachedHist = this.hists.get(date);
		let counted = oldBucket;
		if (oldBucket !== newBucket) {
			const [okInc, errInc] = pcall(() => hist.update(tostring(newBucket), (v) => (typeIs(v, "number") && v >= 0 ? v : 0) + 1, this.ttl));
			if (okInc) {
				counted = newBucket;
				if (cachedHist) cachedHist.value[newBucket] += 1;
			} else this.failed("count bucket", errInc);
		}
		const uncount = (bucket: number, where: string) => {
			const [okDec, errDec] = pcall(() =>
				hist.update(tostring(bucket), (v) => math.max(0, (typeIs(v, "number") && v >= 0 ? v : 0) - 1), this.ttl),
			);
			if (!okDec) this.failed(where, errDec);
			else if (cachedHist) cachedHist.value[bucket] = math.max(0, cachedHist.value[bucket] - 1);
		};
		const entry: BoardEntry = { userId, name: boardName(name), timeMs };
		const [okWrite, errWrite] = pcall(() =>
			this.store.sortedMap(boardKey).set(key, { n: entry.name, t: timeMs, h: counted ?? -1 }, this.ttl, timeMs),
		);
		if (!okWrite) {
			this.failed("write entry", errWrite);
			if (counted === newBucket && oldBucket !== newBucket) uncount(newBucket, "take back count");
			return { ok: false, boardMs: old?.timeMs, improved: false };
		}
		const cachedTop = this.tops.get(boardKey);
		if (cachedTop) cachedTop.value = mergeEntry(cachedTop.value, entry);
		if (oldBucket !== undefined && counted !== oldBucket) uncount(oldBucket, "uncount bucket");
		return { ok: true, boardMs: timeMs, improved: true };
	}

	/** The top list (cached). Undefined when it cannot be read. Never throws. */
	top(date: string, courseHash: string): Array<BoardEntry> | undefined {
		const key = boardMapName(date, courseHash);
		const t = this.clock.now();
		this.prune(t);
		const c = this.tops.get(key);
		if (c && t - c.at < this.cacheSeconds) return c.value;
		const [ok, items] = pcall(() => this.store.sortedMap(key).rangeAscending(BOARD_TOP));
		if (!ok) {
			this.failed("read top", items);
			return c?.value; // a stale list beats none
		}
		const out = new Array<BoardEntry>();
		for (const item of items) {
			const e = decodeEntry(item);
			if (e) out.push(e);
		}
		out.sort(faster);
		this.tops.set(key, { at: t, value: out });
		return out;
	}

	/** The histogram counts (cached). Undefined when they cannot be read. Never throws. */
	histogram(date: string): Array<number> | undefined {
		const t = this.clock.now();
		const c = this.hists.get(date);
		if (c && t - c.at < this.cacheSeconds) return c.value;
		const [ok, items] = pcall(() => this.store.hashMap(histMapName(date)).list(OVERFLOW_BUCKET + 1));
		if (!ok) {
			this.failed("read histogram", items);
			return c?.value;
		}
		const counts = decodeHistogram(items);
		this.hists.set(date, { at: t, value: counts });
		return counts;
	}

	/** The results screen's board for a player whose time on the board is boardMs (if any). */
	view(date: string, courseHash: string, userId: number, boardMs: number | undefined, name: string): BoardPayload {
		let top = this.top(date, courseHash);
		if (top === undefined) return { ok: false, date, top: [] };
		// The player's own time is shown even when the cached list predates it.
		if (boardMs !== undefined) top = mergeEntry(top, { userId, name: boardName(name), timeMs: boardMs });
		const band = boardMs !== undefined ? rankBand(top, this.histogram(date), userId, boardMs) : undefined;
		return { ok: true, date, top: top.map((e) => ({ u: e.userId, n: e.name, t: e.timeMs })), band, boardMs };
	}

	/** Drops cached reads more than ten cache periods old (old dates). */
	private prune(t: number): void {
		const limit = this.cacheSeconds * 10;
		for (const [k, c] of this.tops) if (t - c.at > limit) this.tops.delete(k);
		for (const [k, c] of this.hists) if (t - c.at > limit) this.hists.delete(k);
	}
}

/**
 * The board side of a finish: no board at all on a Practice Day (undefined: nothing is read or
 * written); otherwise the post (unless refused) and the view for the results screen. Yields
 * (store calls). Never throws.
 */
export function finishOnBoard(
	board: DailyBoard,
	check: PostCheck,
	run: { readonly date: string; readonly courseHash: string; readonly userId: number; readonly name: string; readonly timeMs: number },
): BoardPayload | undefined {
	const refusal = postRefusal(check);
	if (refusal === "practice") return undefined;
	let boardMs: number | undefined;
	let notPosted: string | undefined = refusal;
	if (refusal === undefined) {
		const posted = board.post(run.date, run.courseHash, run.userId, run.name, run.timeMs);
		boardMs = posted.boardMs;
		if (!posted.ok) notPosted = "error";
	}
	const view = board.view(run.date, run.courseHash, run.userId, boardMs, run.name);
	return notPosted !== undefined ? { ...view, notPosted } : view;
}

// ---- Results screen text ----------------------------------------------------------------------

const NOT_POSTED_TEXT: Record<string, string> = {
	no_profile: "The board could not take your time right now.",
	frozen: "This run is not on the board (account under review).",
	flagged: "This run is not on the board (speed check).",
	suspicious: "This run is not on the board (time check).",
	error: "The board could not take your time right now.",
};

/** One row of the board: "12. Name  3:12.4". */
export function boardRowText(rank: number, name: string, timeMs: number): string {
	return `${rank}. ${name}  ${formatRunTime(timeMs)}`;
}

/** The lines above the list: the band, or why there is none. */
export function boardHeadLines(p: BoardPayload): Array<string> {
	const out = new Array<string>();
	if (!p.ok) {
		out.push("Today's board is unavailable right now.");
		return out;
	}
	if (p.notPosted !== undefined && NOT_POSTED_TEXT[p.notPosted] !== undefined) out.push(NOT_POSTED_TEXT[p.notPosted]);
	if (p.band !== undefined) out.push(`Today's board: ${rankBandText(p.band)}`);
	else if (p.top.size() === 0) out.push("Today's board is empty.");
	else out.push("Today's board");
	return out;
}

/** Checks a board payload from the server before the client draws it. */
export function isBoardPayload(v: unknown): v is BoardPayload {
	if (!typeIs(v, "table")) return false;
	const p = v as Record<string, unknown>;
	if (!typeIs(p.ok, "boolean") || !typeIs(p.date, "string") || !typeIs(p.top, "table")) return false;
	for (const row of p.top as Array<unknown>) {
		if (!typeIs(row, "table")) return false;
		const r = row as Record<string, unknown>;
		if (!typeIs(r.u, "number") || !typeIs(r.n, "string") || !typeIs(r.t, "number")) return false;
	}
	if (p.band !== undefined) {
		if (!typeIs(p.band, "table")) return false;
		const b = p.band as Record<string, unknown>;
		if (!typeIs(b.lo, "number") || !typeIs(b.hi, "number") || !typeIs(b.total, "number") || !typeIs(b.exact, "boolean")) return false;
	}
	return true;
}
