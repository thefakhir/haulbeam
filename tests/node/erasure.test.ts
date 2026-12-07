// The decisions of scripts/erase-player.sh (tools/erasure.ts): the keys that hold a player's data,
// exact-key erasure on a fixture store, and the live-session refusal.
// Run: scripts/test-file.sh tests/node/erasure.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { ACTIVE_WINDOW_SECONDS, EntryStore, erase, erasureTargets, parseUserId, sessionState } from "../../tools/erasure";

/** An in-memory data store: "store/scope" -> key -> value. */
function fixtureStore(entries: Record<string, Record<string, unknown>>): EntryStore & { dump(): Record<string, Array<string>> } {
	const data = new Map<string, Map<string, unknown>>();
	for (const [where, keys] of Object.entries(entries)) data.set(where, new Map(Object.entries(keys)));
	return {
		keys: (store, scope) => [...(data.get(`${store}/${scope}`)?.keys() ?? [])],
		remove: (store, scope, key) => {
			data.get(`${store}/${scope}`)?.delete(key);
		},
		dump: () => {
			const out: Record<string, Array<string>> = {};
			for (const [where, keys] of data) out[where] = [...keys.keys()].sort();
			return out;
		},
	};
}

const profile = (id: number) => ({ Data: { scrap: id }, MetaData: { LastUpdate: 1 }, UserIds: [id] });

describe("erase on a fixture store", () => {
	it("leaves no key for the user and keeps every other player's data", () => {
		const store = fixtureStore({
			"Profiles_v1/global": {
				P_12: profile(12),
				P_123: profile(123),
				P_1234: profile(1234),
				P_99123: profile(99123),
			},
			"Config_v1/global": { flags: {} },
			"Profiles_v1/other": { P_123: profile(123) },
		});
		assert.deepEqual(erase(store, 123), ["Profiles_v1/global/P_123"]);
		const after = store.dump();
		assert.deepEqual(after["Profiles_v1/global"], ["P_12", "P_1234", "P_99123"]);
		assert.deepEqual(after["Config_v1/global"], ["flags"]);
		for (const t of erasureTargets(123)) {
			assert.equal(store.keys(t.store, t.scope).includes(t.key), false);
		}
	});
	it("is a no-op for a user with no data, and safe to run twice", () => {
		const store = fixtureStore({ "Profiles_v1/global": { P_5: profile(5) } });
		assert.deepEqual(erase(store, 6), []);
		assert.deepEqual(erase(store, 5), ["Profiles_v1/global/P_5"]);
		assert.deepEqual(erase(store, 5), []);
		assert.deepEqual(store.dump()["Profiles_v1/global"], []);
	});
});

describe("targets and user ids", () => {
	it("names the profile key exactly", () => {
		assert.deepEqual(erasureTargets(42), [{ store: "Profiles_v1", scope: "global", key: "P_42" }]);
	});
	it("accepts only plain positive whole numbers", () => {
		assert.equal(parseUserId("123"), 123);
		assert.equal(parseUserId("9007199254740991"), 9007199254740991);
		for (const bad of ["", "0", "012", "-1", "1.5", "1e3", " 1", "1 ", "12a", "P_12", "9007199254740993", "99999999999999999"]) {
			assert.equal(parseUserId(bad), undefined, bad);
		}
	});
	it("refuses a bad id in erasureTargets", () => {
		assert.throws(() => erasureTargets(0));
		assert.throws(() => erasureTargets(1.5));
	});
});

describe("sessionState", () => {
	const now = 1_800_000_000;
	const env = (meta: Record<string, unknown>) => ({ Data: {}, MetaData: meta });
	it("is none without a held session", () => {
		assert.equal(sessionState(env({ LastUpdate: now }), now), "none");
		assert.equal(sessionState(env({ ActiveSession: null, LastUpdate: now }), now), "none");
		assert.equal(sessionState({ GlobalUpdates: [0, []] }, now), "none");
		assert.equal(sessionState(null, now), "none");
	});
	it("is active while the holder saved recently, or when it cannot tell", () => {
		const held = [1, "job", "s"];
		assert.equal(sessionState(env({ ActiveSession: held, LastUpdate: now - 60 }), now), "active");
		assert.equal(sessionState(env({ ActiveSession: held, LastUpdate: now - ACTIVE_WINDOW_SECONDS }), now), "active");
		assert.equal(sessionState(env({ ActiveSession: held }), now), "active");
		assert.equal(sessionState(env({ ActiveSession: held, LastUpdate: now + 3600 }), now), "active");
	});
	it("is stale once the holder has not saved for longer than the window", () => {
		const held = [1, "job", "s"];
		assert.equal(sessionState(env({ ActiveSession: held, LastUpdate: now - ACTIVE_WINDOW_SECONDS - 1 }), now), "stale");
	});
});

describe("tools/erasure.ts CLI", () => {
	const root = resolve(__dirname, "../..");
	const tsx = join(root, "node_modules/.bin/tsx");
	const run = (args: Array<string>, input = "") =>
		spawnSync(tsx, [join(root, "tools/erasure.ts"), ...args], { input, encoding: "utf8" });
	it("prints the targets as tab-separated lines", () => {
		const r = run(["targets", "123"]);
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout, "Profiles_v1\tglobal\tP_123\n");
	});
	it("refuses a malformed id with no output", () => {
		const r = run(["targets", "12 3"]);
		assert.equal(r.status, 2);
		assert.equal(r.stdout, "");
	});
	it("reads a session from an entry value", () => {
		const value = JSON.stringify({ MetaData: { ActiveSession: [1, "j", "s"], LastUpdate: 100 } });
		assert.equal(run(["session", "--now", "150"], value).stdout, "active\n");
		assert.equal(run(["session", "--now", "100000"], value).stdout, "stale\n");
	});
});
