// Today's leaderboard (shared/daily/board) on MemoryStoreFake: map names, the top 50 and its
// 60 s cache, the rank band from the time-bucket histogram (and the count moving when a time
// improves), TTL expiry, quota errors and outages (never thrown, never touching the run), and
// no board at all on a Practice Day.
// Run: scripts/test-file.sh tests/specs/dailyBoard.spec.ts
import {
	BOARD_CACHE_SECONDS,
	BOARD_TOP,
	BOARD_TTL_SECONDS,
	BUCKET_MS,
	BoardEntry,
	DailyBoard,
	MAX_BOARD_NAME,
	OVERFLOW_BUCKET,
	boardHeadLines,
	boardMapName,
	boardName,
	bucketOf,
	countedBucket,
	decodeEntry,
	decodeHistogram,
	finishOnBoard,
	histMapName,
	isBoardPayload,
	mergeEntry,
	postRefusal,
	rankBand,
	rankBandText,
} from "shared/daily/board";
import { FakeClock } from "./fakes/fakeClock";
import { MemoryStoreFake } from "./fakes/memoryStoreFake";
import { describe, expect } from "./harness";

const DATE = "20261209";
const HASH = "a1b2c3d4e5f6";
const BOARD = "daily:20261209:a1b2c3d4";
const HIST = "dailyHist:20261209";
const OK = { practice: false, noProfile: false, frozen: false, speedFlagged: false, suspicious: false };

function setup(): { clock: FakeClock; store: MemoryStoreFake; board: DailyBoard } {
	const clock = new FakeClock(1_800_000_000);
	const store = new MemoryStoreFake(clock);
	return { clock, store, board: new DailyBoard(store, clock) };
}

function histCount(store: MemoryStoreFake, bucket: number): number {
	const v = store.peekHash(HIST, tostring(bucket));
	return typeIs(v, "number") ? v : 0;
}

describe("names and buckets", (it) => {
	it("keys the board by date and the first 8 characters of the course hash, the histogram by date", () => {
		expect(boardMapName(DATE, HASH)).toBe(BOARD);
		expect(histMapName(DATE)).toBe(HIST);
	});
	it("buckets times BUCKET_MS wide, with one open-ended bucket at the top", () => {
		expect(bucketOf(0)).toBe(0);
		expect(bucketOf(BUCKET_MS - 1)).toBe(0);
		expect(bucketOf(BUCKET_MS)).toBe(1);
		expect(bucketOf(195_400)).toBe(19);
		expect(bucketOf(OVERFLOW_BUCKET * BUCKET_MS)).toBe(OVERFLOW_BUCKET);
		expect(bucketOf(10 * 60 * 60 * 1000)).toBe(OVERFLOW_BUCKET);
		expect(BOARD_TTL_SECONDS).toBe(108000);
	});
	it("trims names on a character boundary and never stores an empty one", () => {
		expect(boardName("BOLT")).toBe("BOLT");
		expect(boardName("")).toBe("Salvager");
		expect(utf8.len(boardName(string.rep("é", 30)))[0]).toBe(MAX_BOARD_NAME);
		expect(boardName(string.rep("x", 30)).size()).toBe(MAX_BOARD_NAME);
	});
	it("drops damaged board items and histogram counters", () => {
		expect(decodeEntry({ key: "12", value: { n: "a", t: 200000 } })?.timeMs).toBe(200000);
		expect(decodeEntry({ key: "x", value: { n: "a", t: 200000 } }) === undefined).toBe(true);
		expect(decodeEntry({ key: "12", value: { n: "a", t: 0.5 } }) === undefined).toBe(true);
		expect(decodeEntry({ key: "12", value: "nope" }) === undefined).toBe(true);
		expect(decodeEntry({ key: "012", value: { n: "a", t: 200000 } }) === undefined).toBe(true);
		const h = decodeHistogram([
			{ key: "3", value: 4 },
			{ key: "999", value: 1 },
			{ key: "4", value: -2 },
			{ key: "5", value: "x" },
		]);
		expect(h.size()).toBe(OVERFLOW_BUCKET + 1);
		expect(h[3]).toBe(4);
		expect(h[4]).toBe(0);
		expect(h[5]).toBe(0);
	});
});

describe("the top list", (it) => {
	it("keeps one entry per player, fastest first, cut to the top 50", () => {
		let top = new Array<BoardEntry>();
		for (let i = 1; i <= 60; i++) top = mergeEntry(top, { userId: i, name: `p${i}`, timeMs: 100000 + i * 1000 });
		expect(top.size()).toBe(BOARD_TOP);
		expect(top[0].userId).toBe(1);
		top = mergeEntry(top, { userId: 40, name: "p40", timeMs: 50000 });
		expect(top[0].userId).toBe(40);
		expect(top.size()).toBe(BOARD_TOP);
		expect(top.filter((e) => e.userId === 40).size()).toBe(1);
		// A slower time for a player already on the list changes nothing.
		const same = mergeEntry(top, { userId: 40, name: "p40", timeMs: 90000 });
		expect(same[0].timeMs).toBe(50000);
		// Equal times: the lower user id first.
		const tie = mergeEntry([{ userId: 9, name: "b", timeMs: 70000 }], { userId: 3, name: "a", timeMs: 70000 });
		expect(tie[0].userId).toBe(3);
	});
	it("posts a first time and a better one, and ignores a slower one", () => {
		const { store, board } = setup();
		const first = board.post(DATE, HASH, 7, "Ana", 200000);
		expect(first.ok && first.improved && first.boardMs === 200000).toBe(true);
		const slower = board.post(DATE, HASH, 7, "Ana", 250000);
		expect(slower.ok && !slower.improved && slower.boardMs === 200000).toBe(true);
		const better = board.post(DATE, HASH, 7, "Ana", 180000);
		expect(better.improved && better.boardMs === 180000).toBe(true);
		expect(store.sortedSize(BOARD)).toBe(1);
		const top = board.top(DATE, HASH)!;
		expect(top.size()).toBe(1);
		expect(top[0].timeMs).toBe(180000);
	});
	it("reads the top list once per cache period and shows a player's own new time at once", () => {
		const { clock, store, board } = setup();
		for (let i = 1; i <= 5; i++) board.post(DATE, HASH, i, `p${i}`, 150000 + i * 1000);
		board.top(DATE, HASH);
		const calls = store.calls;
		board.top(DATE, HASH);
		expect(store.calls).toBe(calls);
		// Another server posts a faster time: this server's cached list does not have it yet.
		const other = new DailyBoard(store, clock);
		other.post(DATE, HASH, 99, "Elsewhere", 100000);
		expect(board.top(DATE, HASH)![0].userId).toBe(1);
		// This server's own post is merged into its cache.
		board.post(DATE, HASH, 3, "p3", 120000);
		expect(board.top(DATE, HASH)![0].userId).toBe(3);
		clock.advance(BOARD_CACHE_SECONDS);
		expect(board.top(DATE, HASH)![0].userId).toBe(99);
	});
	it("view merges the player's board time into a stale cached list", () => {
		const { clock, store, board } = setup();
		board.post(DATE, HASH, 1, "p1", 150000);
		board.top(DATE, HASH);
		const other = new DailyBoard(store, clock);
		other.post(DATE, HASH, 2, "p2", 140000);
		const v = board.view(DATE, HASH, 2, 140000, "p2");
		expect(v.ok).toBe(true);
		expect(v.top[0].u).toBe(2);
		// The histogram (read now) has nobody in a faster bucket, so the merged place stands.
		expect(v.band?.exact).toBe(true);
		expect(v.band?.lo).toBe(1);
		expect(isBoardPayload(v)).toBe(true);
	});
	it("does not call a place in a stale cached list exact when the histogram shows faster players", () => {
		const { clock, store, board } = setup();
		for (let i = 1; i <= 10; i++) board.post(DATE, HASH, i, `p${i}`, 100000 + i * 1000);
		board.top(DATE, HASH); // cached with 10 entries
		const other = new DailyBoard(store, clock);
		for (let i = 11; i <= 40; i++) other.post(DATE, HASH, i, `p${i}`, 50000 + i * 100); // bucket 5, faster
		board.post(DATE, HASH, 99, "Me", 120000);
		const v = board.view(DATE, HASH, 99, 120000, "Me");
		// The stale list shows the player 11th; 40 players are in faster buckets.
		expect(v.top.findIndex((e) => e.u === 99)).toBe(10);
		expect(v.band !== undefined && !v.band.exact).toBe(true);
		expect(v.band!.lo).toBe(41);
		expect(v.band!.hi).toBe(41);
		expect(v.band!.total).toBe(41);
	});
});

describe("the rank band", (it) => {
	it("is exact in the top list and a band from the histogram below it", () => {
		const top = new Array<BoardEntry>();
		for (let i = 1; i <= BOARD_TOP; i++) top.push({ userId: i, name: `p${i}`, timeMs: 60000 + i * 100 });
		const counts = decodeHistogram([
			{ key: "6", value: 50 },
			{ key: "12", value: 30 },
			{ key: "19", value: 20 },
			{ key: "25", value: 100 },
		]);
		const inTop = rankBand(top, counts, 7, 60700)!;
		expect(inTop.exact && inTop.lo === 7 && inTop.total === 200).toBe(true);
		expect(rankBandText(inTop)).toBe("Rank #7 of 200");
		// 195.4 s is bucket 19: 80 players are faster, 20 share the bucket.
		const band = rankBand(top, counts, 500, 195400)!;
		expect(band.exact).toBe(false);
		expect(band.lo).toBe(81);
		expect(band.hi).toBe(100);
		expect(band.total).toBe(200);
		expect(rankBandText(band)).toBe("Rank #81-#100 of 200 (top 50%)");
	});
	it("never places a player inside the top list, and counts them at least once", () => {
		const top = new Array<BoardEntry>();
		for (let i = 1; i <= BOARD_TOP; i++) top.push({ userId: i, name: `p${i}`, timeMs: 60000 + i * 100 });
		// A cached histogram from before anyone posted.
		const empty = decodeHistogram([]);
		const band = rankBand(top, empty, 500, 300000)!;
		expect(band.lo).toBe(BOARD_TOP + 1);
		expect(band.hi).toBe(BOARD_TOP + 1);
		expect(band.total).toBe(BOARD_TOP + 1);
		expect(rankBand(top, undefined, 500, 300000) === undefined).toBe(true);
	});
	it("moves the player's count to the new bucket when their time improves", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 7, "Ana", 200000);
		expect(histCount(store, 20)).toBe(1);
		board.post(DATE, HASH, 7, "Ana", 205000); // slower: nothing moves
		expect(histCount(store, 20)).toBe(1);
		board.post(DATE, HASH, 7, "Ana", 201000); // better, same bucket
		expect(histCount(store, 20)).toBe(1);
		board.post(DATE, HASH, 7, "Ana", 150000);
		expect(histCount(store, 20)).toBe(0);
		expect(histCount(store, 15)).toBe(1);
		board.post(DATE, HASH, 8, "Bo", 152000);
		expect(histCount(store, 15)).toBe(2);
	});
	it("keeps the old count when counting the new bucket fails, and takes nobody else's", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 7, "Ana", 200000);
		board.post(DATE, HASH, 8, "Bo", 150000);
		store.failHashUpdates = 1;
		const r = board.post(DATE, HASH, 7, "Ana", 152000); // the board takes it, the count stays in 20
		expect(r.ok && r.improved).toBe(true);
		expect(histCount(store, 20)).toBe(1);
		expect(histCount(store, 15)).toBe(1);
		// The next better time moves the count from where it really is (20), not from 15.
		board.post(DATE, HASH, 7, "Ana", 151000);
		expect(histCount(store, 20)).toBe(0);
		expect(histCount(store, 15)).toBe(2);
	});
	it("a first time whose count failed is counted on the next better time", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 8, "Bo", 200000);
		store.failHashUpdates = 1;
		expect(board.post(DATE, HASH, 7, "Ana", 205000).ok).toBe(true);
		expect(histCount(store, 20)).toBe(1);
		board.post(DATE, HASH, 7, "Ana", 150000);
		expect(histCount(store, 20)).toBe(1); // Bo keeps his count
		expect(histCount(store, 15)).toBe(1);
	});
	it("takes the new count back when the entry write fails", () => {
		const { store, board } = setup();
		store.failSortedSets = 1;
		expect(board.post(DATE, HASH, 7, "Ana", 200000).ok).toBe(false);
		expect(store.sortedSize(BOARD)).toBe(0);
		expect(histCount(store, 20)).toBe(0);
	});
	it("uncounts a damaged entry by its sort key when it is replaced", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 7, "Ana", 200000);
		store.sortedMap(BOARD).set("7", "damaged", BOARD_TTL_SECONDS, 200000);
		expect(countedBucket({ key: "7", value: "damaged", sortKey: 200000 })).toBe(20);
		expect(countedBucket({ key: "7", value: { n: "a", t: 200000, h: -1 }, sortKey: 200000 }) === undefined).toBe(true);
		expect(countedBucket({ key: "7", value: { n: "a", t: 150000, h: 20 }, sortKey: 150000 })).toBe(20);
		const r = board.post(DATE, HASH, 7, "Ana", 230000); // the damaged entry is replaced
		expect(r.ok && r.improved).toBe(true);
		expect(histCount(store, 20)).toBe(0);
		expect(histCount(store, 23)).toBe(1);
	});
	it("bands 120 players through the store", () => {
		const { board } = setup();
		for (let i = 1; i <= 120; i++) board.post(DATE, HASH, i, `p${i}`, 100000 + i * 1000);
		const v = board.view(DATE, HASH, 100, 200000, "p100");
		expect(v.band !== undefined && !v.band.exact).toBe(true);
		// Bucket 20 (200-209.9 s) holds players 100..109; 99 players are faster.
		expect(v.band!.lo).toBe(100);
		expect(v.band!.hi).toBe(109);
		expect(v.band!.total).toBe(120);
		expect(v.top.size()).toBe(BOARD_TOP);
		const lines = boardHeadLines(v);
		expect(lines[0]).toBe("Today's board: Rank #100-#109 of 120 (top 91%)");
	});
});

describe("expiry, quota and outages", (it) => {
	it("expires the board and the histogram BOARD_TTL_SECONDS after the last write", () => {
		const { clock, store, board } = setup();
		board.post(DATE, HASH, 7, "Ana", 200000);
		clock.advance(BOARD_TTL_SECONDS - 1);
		expect(store.sortedSize(BOARD)).toBe(1);
		expect(histCount(store, 20)).toBe(1);
		clock.advance(1);
		expect(store.sortedSize(BOARD)).toBe(0);
		expect(histCount(store, 20)).toBe(0);
		const fresh = new DailyBoard(store, clock);
		expect(fresh.top(DATE, HASH)!.size()).toBe(0);
		// A new post after expiry is a first post again.
		expect(fresh.post(DATE, HASH, 7, "Ana", 210000).improved).toBe(true);
	});
	it("returns not-ok on a quota error instead of throwing, and works again next minute", () => {
		const { clock, store, board } = setup();
		store.quotaPerMinute = 3;
		const r = board.post(DATE, HASH, 7, "Ana", 200000); // get, count, set: the quota is spent
		expect(r.ok).toBe(true);
		expect(histCount(store, 20)).toBe(1);
		const r2 = board.post(DATE, HASH, 8, "Bo", 190000);
		expect(r2.ok).toBe(false);
		const v = board.view(DATE, HASH, 8, undefined, "Bo");
		expect(v.ok).toBe(false);
		expect(boardHeadLines(v)[0]).toBe("Today's board is unavailable right now.");
		clock.advance(60);
		store.quotaPerMinute = undefined;
		expect(board.view(DATE, HASH, 7, 200000, "Ana").ok).toBe(true);
	});
	it("keeps a stale list when a refresh fails", () => {
		const { clock, store, board } = setup();
		board.post(DATE, HASH, 7, "Ana", 200000);
		board.top(DATE, HASH);
		clock.advance(BOARD_CACHE_SECONDS + 1);
		store.failNext = true;
		expect(board.top(DATE, HASH)!.size()).toBe(1);
	});
	it("reports every store error to onError", () => {
		const { clock, store } = setup();
		const seen = new Array<string>();
		const board = new DailyBoard(store, clock, { onError: (where, err) => seen.push(`${where}: ${tostring(err)}`) });
		store.failNext = true;
		expect(board.post(DATE, HASH, 7, "Ana", 200000).ok).toBe(false);
		expect(seen.size()).toBe(1);
		expect(seen[0].find("read entry")[0] !== undefined && seen[0].find("request failed")[0] !== undefined).toBe(true);
		store.failNext = true;
		expect(board.top(DATE, HASH) === undefined).toBe(true);
		expect(seen.size()).toBe(2);
		// A throwing onError does not break the board.
		const loud = new DailyBoard(store, clock, { onError: () => error("boom") });
		store.failNext = true;
		expect(loud.post(DATE, HASH, 7, "Ana", 200000).ok).toBe(false);
	});
	it("a failed post leaves the board as it was", () => {
		const { store, board } = setup();
		store.failNext = true;
		const r = finishOnBoard(board, OK, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 200000 })!;
		expect(r.notPosted).toBe("error");
		expect(store.sortedSize(BOARD)).toBe(0);
	});
});

describe("what a finish posts", (it) => {
	it("posts nothing and reads nothing on a Practice Day", () => {
		const { store, board } = setup();
		const r = finishOnBoard(board, { ...OK, practice: true }, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 200000 });
		expect(r === undefined).toBe(true);
		expect(store.calls).toBe(0);
		expect(store.hasMap(BOARD) || store.hasMap(HIST)).toBe(false);
		expect(postRefusal({ ...OK, practice: true })).toBe("practice");
	});
	it("shows the board without posting for a suspicious run or a profile that is not loaded", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 1, "p1", 150000);
		const run = { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 60000 };
		const suspicious = finishOnBoard(board, { ...OK, suspicious: true }, run)!;
		expect(suspicious.notPosted).toBe("suspicious");
		expect(suspicious.top.size()).toBe(1);
		expect(boardHeadLines(suspicious)[0]).toBe("This run is not on the board (time check).");
		const noProfile = finishOnBoard(board, { ...OK, noProfile: true }, run)!;
		expect(noProfile.notPosted).toBe("no_profile");
		expect(store.sortedSize(BOARD)).toBe(1);
		// The order of the reasons: practice first, then the profile, then the run.
		expect(postRefusal({ ...OK, noProfile: true, frozen: true, speedFlagged: true, suspicious: true })).toBe("no_profile");
		expect(postRefusal({ ...OK, frozen: true, suspicious: true })).toBe("frozen");
		expect(postRefusal({ ...OK, speedFlagged: true, suspicious: true })).toBe("flagged");
	});
	it("shows the board without posting for a frozen profile or a speed-flagged run", () => {
		const { store, board } = setup();
		board.post(DATE, HASH, 1, "p1", 150000);
		const frozen = finishOnBoard(board, { ...OK, frozen: true }, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 100000 })!;
		expect(frozen.notPosted).toBe("frozen");
		expect(frozen.top.size()).toBe(1);
		expect(frozen.band === undefined).toBe(true);
		const flagged = finishOnBoard(board, { ...OK, speedFlagged: true }, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 100000 })!;
		expect(flagged.notPosted).toBe("flagged");
		expect(store.sortedSize(BOARD)).toBe(1);
		expect(boardHeadLines(flagged)[0]).toBe("This run is not on the board (speed check).");
	});
	it("posts a normal finish and returns its band", () => {
		const { board } = setup();
		const r = finishOnBoard(board, OK, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 200000 })!;
		expect(r.ok && r.notPosted === undefined).toBe(true);
		expect(r.boardMs).toBe(200000);
		expect(r.band?.lo).toBe(1);
		expect(boardHeadLines(r)[0]).toBe("Today's board: Rank #1 of 1");
		// A slower second run keeps the better board time.
		const again = finishOnBoard(board, OK, { date: DATE, courseHash: HASH, userId: 7, name: "Ana", timeMs: 260000 })!;
		expect(again.boardMs).toBe(200000);
	});
	it("refuses malformed payloads on the client side", () => {
		expect(isBoardPayload({ ok: true, date: DATE, top: [{ u: 1, n: "a", t: 1000 }] })).toBe(true);
		expect(isBoardPayload({ ok: true, date: DATE, top: [{ u: "1", n: "a", t: 1000 }] })).toBe(false);
		expect(isBoardPayload({ ok: true, date: DATE, top: [], band: { lo: 1 } })).toBe(false);
		expect(isBoardPayload("x")).toBe(false);
	});
});
