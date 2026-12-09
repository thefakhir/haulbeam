// Today's Daily Derelict leaderboard on the server (slice 16a): MemoryStoreService behind the
// BoardStore interface of shared/daily/board, which holds the rules (top 50 cached for 60 s,
// rank band from a time-bucket histogram, 30 h expiry, no board on a Practice Day). Every store
// call may throw; shared/daily/board catches them, so a quota error or outage shows "board
// unavailable" on the results screen and never touches the run or its reward.
import { MemoryStoreService } from "@rbxts/services";
import { BoardHashMap, BoardOptions, BoardPayload, BoardSortedMap, BoardStore, DailyBoard, PostCheck, finishOnBoard } from "shared/daily/board";
import { serverClock } from "../serverClock";

/** Items per ListItemsAsync page (MemoryStore allows up to 200). */
const PAGE_SIZE = 100;

function sortedMap(name: string): BoardSortedMap {
	const map = MemoryStoreService.GetSortedMap(name);
	return {
		get: (key) => {
			const [value, sortKey] = map.GetAsync(key);
			return value === undefined ? undefined : { key, value, sortKey };
		},
		set: (key, value, ttlSeconds, sortKey) => {
			map.SetAsync(key, value, ttlSeconds, sortKey);
		},
		rangeAscending: (count) => map.GetRangeAsync(Enum.SortDirection.Ascending, count),
	};
}

function hashMap(name: string): BoardHashMap {
	const map = MemoryStoreService.GetHashMap(name);
	return {
		update: (key, transform, ttlSeconds) => map.UpdateAsync(key, transform, ttlSeconds),
		list: (max) => {
			const out = new Array<{ key: string; value: unknown }>();
			const pages = map.ListItemsAsync(math.min(max, PAGE_SIZE));
			for (;;) {
				for (const item of pages.GetCurrentPage()) {
					if (out.size() >= max) return out;
					if (!typeIs(item, "table")) continue;
					const it = item as { key?: unknown; value?: unknown };
					if (typeIs(it.key, "string")) out.push({ key: it.key, value: it.value });
				}
				if (pages.IsFinished || out.size() >= max) return out;
				pages.AdvanceToNextPageAsync();
			}
		},
	};
}

export const MEMORY_BOARD_STORE: BoardStore = {
	sortedMap(name) {
		return sortedMap(name);
	},
	hashMap(name) {
		return hashMap(name);
	},
};

function logError(where: string, err: unknown): void {
	warn(`[Haulbeam] leaderboard: ${where} failed: ${tostring(err)}`);
}

const board = new DailyBoard(MEMORY_BOARD_STORE, serverClock, { onError: logError });

/** A board on the real MemoryStore with other options (the smoke test uses a short expiry). */
export function newBoard(options: BoardOptions): DailyBoard {
	return new DailyBoard(MEMORY_BOARD_STORE, serverClock, { onError: logError, ...options });
}

/**
 * The board side of a finish (shared/daily/board finishOnBoard): undefined on a Practice Day.
 * Yields; never throws.
 */
export function onFinish(
	check: PostCheck,
	run: { readonly date: string; readonly courseHash: string; readonly userId: number; readonly name: string; readonly timeMs: number },
): BoardPayload | undefined {
	return finishOnBoard(board, check, run);
}
