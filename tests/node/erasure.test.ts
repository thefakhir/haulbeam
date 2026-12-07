// The decisions of scripts/erase-player.sh (tools/erasure.ts): the keys that hold a player's data,
// exact-key erasure on a fixture store, and the live-session refusal. The last suite runs the
// script itself with a fake curl first on PATH (scripted answers, every request logged) and a
// pseudo-terminal from script(1) for the typed confirmation; nothing reaches the network.
// Run: scripts/test-file.sh tests/node/erasure.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

/** Stands in for curl: answers from $FAKE_CURL_DIR/responses in order and logs "METHOD URL". */
const FAKE_CURL = `#!/usr/bin/env bash
out=/dev/null; hdr=/dev/null; method=GET; url=""
while (($#)); do
  case "$1" in
    -o) out="$2"; shift ;;
    -D) hdr="$2"; shift ;;
    -X) method="$2"; shift ;;
    -H | -w | --connect-timeout | --max-time | --proto | --form-string | -F | --data-binary | -d) shift ;;
    -*) ;;
    *) url="$1" ;;
  esac
  shift
done
d="$FAKE_CURL_DIR"
n=$(($(cat "$d/n" 2>/dev/null || echo 0) + 1))
echo "$n" >"$d/n"
echo "$method $url" >>"$d/log"
line="$(sed -n "\${n}p" "$d/responses")"
if [[ -z "$line" ]]; then echo "EXHAUSTED" >>"$d/log"; code=599; body=""; else code="\${line%% *}"; body="\${line#* }"; fi
: >"$hdr"
printf '%s' "$body" >"$out"
printf '%s' "$code"
`;

describe("scripts/erase-player.sh against a fake Open Cloud", { skip: !existsSync("/usr/bin/script") && "needs script(1)" }, () => {
	const root = resolve(__dirname, "../..");
	const ENTRY = "https://apis.roblox.com/cloud/v2/universes/111/data-stores/Profiles_v1/scopes/global/entries/P_123";
	const now = Math.floor(Date.now() / 1000);
	const entry = (meta: Record<string, unknown>) =>
		JSON.stringify({ value: { Data: { scrap: 5 }, MetaData: meta, UserIds: [123] }, state: "ACTIVE" });
	const closed = entry({ LastUpdate: now - 60 });
	const held = entry({ ActiveSession: [1, "job", 2], LastUpdate: now - 60 });

	interface Run {
		status: number | null;
		out: string;
		calls: Array<string>;
	}
	/** Runs the script with a clean environment (never the operator's keys) and scripted answers. */
	function run(responses: Array<string>, opts: { typed?: string; tty?: boolean; env?: Record<string, string> } = {}): Run {
		const dir = mkdtempSync(join(tmpdir(), "haulbeam-erase-"));
		try {
			const bin = join(dir, "bin");
			spawnSync("mkdir", ["-p", bin]);
			writeFileSync(join(bin, "curl"), FAKE_CURL);
			chmodSync(join(bin, "curl"), 0o755);
			writeFileSync(join(dir, "responses"), responses.map((r) => `${r}\n`).join(""));
			const env: Record<string, string> = {
				PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
				HOME: dir,
				TMPDIR: dir,
				TERM: "dumb",
				FAKE_CURL_DIR: dir,
				CLOUD_MAX_TRIES: "1",
				OPS: "dummy-not-a-key",
				HB_TEST_UNIVERSE_ID: "111",
				HB_PROD_UNIVERSE_ID: "222",
				...opts.env,
			};
			const cmd = `bash ${join(root, "scripts/erase-player.sh")} --yes 123`;
			const r =
				opts.tty === false
					? spawnSync("bash", ["-c", `${cmd} </dev/null`], { env, encoding: "utf8", timeout: 60_000 })
					: spawnSync("script", ["-qec", cmd, "/dev/null"], {
							env,
							input: opts.typed ?? "",
							encoding: "utf8",
							timeout: 60_000,
						});
			const log = join(dir, "log");
			const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.length > 0) : [];
			return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`, calls };
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
	const typed = "erase 123 TEST 111\n";

	it("reads, confirms, reads again, deletes once and checks the key is gone", () => {
		const r = run([`200 ${closed}`, `200 ${closed}`, "200 {}", "404 {}"], { typed });
		assert.equal(r.status, 0, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`, `GET ${ENTRY}`, `DELETE ${ENTRY}`, `GET ${ENTRY}`]);
		assert.match(r.out, /erased: no data left for user 123 in TEST/);
		assert.doesNotMatch(r.out, /dummy-not-a-key/);
	});
	it("sends no DELETE when the read after the confirmation fails", () => {
		const r = run([`200 ${closed}`, '500 {"message":"boom"}'], { typed });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`, `GET ${ENTRY}`]);
		assert.match(r.out, /HTTP 500/);
	});
	it("sends no DELETE when the key is gone by the time of the second read", () => {
		const r = run([`200 ${closed}`, "404 {}", "404 {}"], { typed });
		assert.equal(r.status, 0, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`, `GET ${ENTRY}`, `GET ${ENTRY}`]);
		assert.match(r.out, /now absent; not deleting it/);
	});
	it("sends no DELETE when a server took the profile while the prompt waited", () => {
		const r = run([`200 ${closed}`, `200 ${held}`], { typed });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`, `GET ${ENTRY}`]);
		assert.match(r.out, /a game server holds this profile right now/);
	});
	it("refuses before the prompt while a server holds the profile", () => {
		const r = run([`200 ${held}`], { typed });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`]);
	});
	it("deletes nothing when the confirmation does not name the target and universe", () => {
		const r = run([`200 ${closed}`], { typed: "erase 123\n" });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, [`GET ${ENTRY}`]);
		assert.match(r.out, /confirmation did not match; nothing was deleted/);
	});
	it("stops before any request without a terminal", () => {
		const r = run([], { tty: false });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, []);
		assert.match(r.out, /\/dev\/tty cannot be opened here/);
	});
	it("stops before any request when the TEST and PROD universes are the same", () => {
		const r = run([], { typed, env: { HB_PROD_UNIVERSE_ID: "111" } });
		assert.equal(r.status, 1, r.out);
		assert.deepEqual(r.calls, []);
		assert.match(r.out, /HB_TEST_UNIVERSE_ID equals HB_PROD_UNIVERSE_ID/);
	});
});
