// An in-memory MemoryStore for specs: sorted maps and hash maps behind the BoardStore interface
// (shared/daily/board), with
// - TTL: every write sets an expiry on the fake clock; an expired item reads as absent;
// - quota: each request costs request units (one per call, and one per item a range or list
//   returns, as MemoryStore counts them); past quotaPerMinute in one clock minute the call
//   throws, like a throttled MemoryStore;
// - failNext: the next call throws without doing anything (an outage); failHashUpdates and
//   failSortedSets: that many of the next hash map updates or sorted map writes throw.
import type { BoardHashMap, BoardSortedMap, BoardStore, SortedMapItem } from "shared/daily/board";
import { deepCopy } from "shared/profile/schema";
import { FakeClock } from "./fakeClock";

interface Item {
	value: unknown;
	sortKey?: number;
	expiresAt: number;
}

export class MemoryStoreFake implements BoardStore {
	private readonly sorted = new Map<string, Map<string, Item>>();
	private readonly hashes = new Map<string, Map<string, Item>>();
	failNext = false;
	failHashUpdates = 0;
	failSortedSets = 0;
	/** Request units per clock minute; undefined: no limit. */
	quotaPerMinute: number | undefined;
	/** Request units spent in the current minute, and in total. */
	used = 0;
	totalUnits = 0;
	/** Calls made (any kind), for cache assertions. */
	calls = 0;
	private minute = 0;

	constructor(private readonly clock: FakeClock) {}

	sortedMap(name: string): BoardSortedMap {
		let items = this.sorted.get(name);
		if (!items) {
			items = new Map();
			this.sorted.set(name, items);
		}
		const store = items;
		return {
			get: (key) => {
				this.begin();
				this.spend(1);
				const it = this.live(store, key);
				return it === undefined ? undefined : { key, value: deepCopy(it.value), sortKey: it.sortKey };
			},
			set: (key, value, ttl, sortKey) => {
				this.begin();
				if (this.failSortedSets > 0) {
					this.failSortedSets -= 1;
					error("MemoryStoreFake: write failed");
				}
				this.spend(1);
				store.set(key, { value: deepCopy(value), sortKey, expiresAt: this.clock.now() + ttl });
			},
			rangeAscending: (count) => {
				this.begin();
				const all = new Array<SortedMapItem & { sortKey: number }>();
				for (const [key] of store) {
					const it = this.live(store, key);
					if (it !== undefined) all.push({ key, value: deepCopy(it.value), sortKey: it.sortKey ?? 0 });
				}
				// MemoryStore order: sort key, then key.
				all.sort((a, b) => (a.sortKey !== b.sortKey ? a.sortKey < b.sortKey : a.key < b.key));
				const out = new Array<SortedMapItem>();
				for (let i = 0; i < math.min(count, all.size()); i++) out.push(all[i]);
				this.spend(math.max(1, out.size()));
				return out;
			},
		};
	}

	hashMap(name: string): BoardHashMap {
		let items = this.hashes.get(name);
		if (!items) {
			items = new Map();
			this.hashes.set(name, items);
		}
		const store = items;
		return {
			update: (key, transform, ttl) => {
				this.begin();
				if (this.failHashUpdates > 0) {
					this.failHashUpdates -= 1;
					error("MemoryStoreFake: update failed");
				}
				this.spend(1);
				const it = this.live(store, key);
				const updated = transform(deepCopy(it?.value));
				if (updated === undefined) return deepCopy(it?.value);
				store.set(key, { value: deepCopy(updated), expiresAt: this.clock.now() + ttl });
				return deepCopy(updated);
			},
			list: (max) => {
				this.begin();
				const out = new Array<{ key: string; value: unknown }>();
				for (const [key] of store) {
					if (out.size() >= max) break;
					const it = this.live(store, key);
					if (it !== undefined) out.push({ key, value: deepCopy(it.value) });
				}
				this.spend(math.max(1, out.size()));
				return out;
			},
		};
	}

	/** A hash map item's value as stored (no quota), for assertions. */
	peekHash(name: string, key: string): unknown {
		const store = this.hashes.get(name);
		return store ? deepCopy(this.live(store, key)?.value) : undefined;
	}

	/** Live items in a sorted map (no quota), for assertions. */
	sortedSize(name: string): number {
		const store = this.sorted.get(name);
		let n = 0;
		if (store) for (const [key] of store) if (this.live(store, key) !== undefined) n++;
		return n;
	}

	/** Whether any map by this name was ever created. */
	hasMap(name: string): boolean {
		return this.sorted.has(name) || this.hashes.has(name);
	}

	private live(store: Map<string, Item>, key: string): Item | undefined {
		const it = store.get(key);
		if (it === undefined) return undefined;
		if (this.clock.now() >= it.expiresAt) {
			store.delete(key);
			return undefined;
		}
		return it;
	}

	/** Counts a call and applies failNext. */
	private begin(): void {
		this.calls += 1;
		if (this.failNext) {
			this.failNext = false;
			error("MemoryStoreFake: request failed");
		}
	}

	/** Spends request units; past the minute's quota the call throws. */
	private spend(units: number): void {
		const minute = math.floor(this.clock.now() / 60);
		if (minute !== this.minute) {
			this.minute = minute;
			this.used = 0;
		}
		if (this.quotaPerMinute !== undefined && this.used + units > this.quotaPerMinute) {
			error("MemoryStoreFake: request quota exceeded");
		}
		this.used += units;
		this.totalUnits += units;
	}
}
