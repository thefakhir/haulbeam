// The release gate of scripts/publish-prod.sh and the list of scripts/release-specs.sh
// (tools/release.ts). Node only: it reads git and the local build records, never the network.
// Run: scripts/test-file.sh tests/node/release.test.ts
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
	BuildRecord,
	GateInput,
	SpecRecord,
	gateReasons,
	isOptionalSmoke,
	isSmokeScript,
	isSpecFile,
	pendingSpecs,
} from "../../tools/release";

const COMMIT = "a".repeat(40);
const SHA = "b".repeat(64);
/** Blob hashes of the committed smoke scripts in these cases. */
const HELLO = "1".repeat(40);
const SLICE2 = "2".repeat(40);
const EDITED = "e".repeat(40);

function record(over: Partial<BuildRecord> = {}): BuildRecord {
	return {
		commit: COMMIT,
		dirty: false,
		place: "haulbeam.rbxl",
		placeSha256: SHA,
		testPlaceId: 111,
		testVersion: 7,
		publishedAt: "2026-12-07T00:00:00Z",
		smoke: [
			{ script: "hello.luau", result: "pass", blob: HELLO },
			{ script: "slice2.luau", result: "pass", blob: SLICE2 },
		],
		stamped: true,
		...over,
	};
}

function specs(results: Record<string, Array<string>>): SpecRecord {
	const out: SpecRecord = { commit: COMMIT, results: {} };
	for (const [file, runs] of Object.entries(results)) out.results[file] = runs.map((result) => ({ result }));
	return out;
}

function input(over: Partial<GateInput> = {}): GateInput {
	return {
		commit: COMMIT,
		placeSha256: SHA,
		buildRecord: record(),
		specRecord: specs({ "tests/specs/a.spec.ts": ["pass"], "tests/node/b.test.ts": ["fail", "pass"] }),
		specFiles: ["tests/specs/a.spec.ts", "tests/node/b.test.ts"],
		requiredSmoke: [
			{ name: "hello.luau", blob: HELLO },
			{ name: "slice2.luau", blob: SLICE2 },
		],
		testPlaceId: 111,
		...over,
	};
}

describe("gateReasons", () => {
	it("passes a clean record whose sha256, smoke and specs are all green", () => {
		assert.deepEqual(gateReasons(input()), []);
	});
	it("refuses when there is no build record for the commit", () => {
		const r = gateReasons(input({ buildRecord: undefined }));
		assert.equal(r.length, 1);
		assert.match(r[0] ?? "", /no build record/);
	});
	it("refuses a file whose sha256 differs from the TEST build", () => {
		assert.match(gateReasons(input({ placeSha256: "c".repeat(64) })).join("\n"), /sha256 differs/);
	});
	it("refuses a record for another commit", () => {
		const r = gateReasons(input({ buildRecord: record({ commit: "d".repeat(40) }) }));
		assert.match(r.join("\n"), /is for commit dddddddddddd/);
	});
	it("refuses a TEST build made from a dirty checkout", () => {
		assert.match(gateReasons(input({ buildRecord: record({ dirty: true }) })).join("\n"), /uncommitted changes/);
	});
	it("refuses a record for another TEST place", () => {
		assert.match(gateReasons(input({ testPlaceId: 222 })).join("\n"), /TEST place 111/);
	});
	it("refuses an empty smoke list (publish-test.sh starts every record with none)", () => {
		const r = gateReasons(input({ buildRecord: record({ smoke: [] }) }));
		assert.equal(r.length, 2);
		assert.match(r.join("\n"), /smoke hello\.luau has not run/);
		assert.match(r.join("\n"), /smoke slice2\.luau has not run/);
	});
	it("refuses when a required smoke script's latest run failed, even after an earlier pass", () => {
		const smoke = [
			{ script: "hello.luau", result: "pass", blob: HELLO },
			{ script: "slice2.luau", result: "pass", blob: SLICE2 },
			{ script: "slice2.luau", result: "fail", blob: SLICE2 },
		];
		const r = gateReasons(input({ buildRecord: record({ smoke }) }));
		assert.deepEqual(r, ["smoke slice2.luau last ran fail against TEST version 7"]);
	});
	it("accepts a smoke script that failed and then passed", () => {
		const smoke = [
			{ script: "hello.luau", result: "pass", blob: HELLO },
			{ script: "slice2.luau", result: "fail", blob: EDITED },
			{ script: "slice2.luau", result: "pass", blob: SLICE2 },
		];
		assert.deepEqual(gateReasons(input({ buildRecord: record({ smoke }) })), []);
	});
	it("refuses a smoke pass from a file that differs from the committed script", () => {
		const smoke = [
			{ script: "hello.luau", result: "pass", blob: HELLO },
			{ script: "slice2.luau", result: "pass", blob: SLICE2 },
			{ script: "slice2.luau", result: "pass", blob: EDITED },
		];
		const r = gateReasons(input({ buildRecord: record({ smoke }) }));
		assert.equal(r.length, 1);
		assert.match(r[0] ?? "", /smoke slice2\.luau last ran from a file that is not smoke\/slice2\.luau as committed/);
	});
	it("refuses a smoke pass recorded without a blob hash (an older record)", () => {
		const smoke = [
			{ script: "hello.luau", result: "pass", blob: HELLO },
			{ script: "slice2.luau", result: "pass" },
		];
		assert.match(gateReasons(input({ buildRecord: record({ smoke }) })).join("\n"), /slice2\.luau last ran from a file/);
	});
	it("refuses a build record without a build stamp (an older record, or a file not built by build.sh)", () => {
		const r = gateReasons(input({ buildRecord: record({ stamped: undefined }) }));
		assert.equal(r.length, 1);
		assert.match(r[0] ?? "", /no build stamp/);
		assert.match(gateReasons(input({ buildRecord: record({ stamped: false }) })).join("\n"), /no build stamp/);
	});
	it("refuses when a required smoke script never ran, while ignoring extra ones", () => {
		const r = gateReasons(
			input({
				requiredSmoke: [
					{ name: "slice5.luau", blob: "5".repeat(40) },
					{ name: "hello.luau", blob: HELLO },
					{ name: "slice2.luau", blob: SLICE2 },
				],
			}),
		);
		assert.deepEqual(r, ["smoke slice5.luau has not run against TEST version 7"]);
	});
	it("refuses while the release spec run is incomplete", () => {
		const r = gateReasons(input({ specRecord: specs({ "tests/specs/a.spec.ts": ["pass"] }) }));
		assert.deepEqual(r, ["release spec run incomplete: tests/node/b.test.ts has no recorded result"]);
	});
	it("refuses while the release spec run has no record at all", () => {
		assert.equal(gateReasons(input({ specRecord: undefined })).length, 2);
	});
	it("counts missing specs instead of listing them when there are many", () => {
		const many = Array.from({ length: 8 }, (_, i) => `tests/specs/s${i}.spec.ts`);
		const r = gateReasons(input({ specFiles: many, specRecord: undefined }));
		assert.deepEqual(r, [
			"release spec run incomplete: 8 of 8 spec files have no recorded result (release-specs.sh lists them)",
		]);
	});
	it("refuses while a spec's latest result is red", () => {
		const r = gateReasons(
			input({ specRecord: specs({ "tests/specs/a.spec.ts": ["pass", "fail"], "tests/node/b.test.ts": ["pass"] }) }),
		);
		assert.deepEqual(r, ["release spec run red: tests/specs/a.spec.ts last failed"]);
	});
	it("lists every reason at once", () => {
		const r = gateReasons(input({ placeSha256: "c".repeat(64), buildRecord: record({ dirty: true, smoke: [] }), specRecord: undefined }));
		assert.equal(r.length, 6);
	});
});

describe("pendingSpecs", () => {
	it("splits missing and red, sorted", () => {
		const p = pendingSpecs(
			["tests/specs/z.spec.ts", "tests/specs/a.spec.ts", "tests/py/test_x.py"],
			specs({ "tests/specs/z.spec.ts": ["fail"], "tests/py/test_x.py": ["pass"] }),
		);
		assert.deepEqual(p, { missing: ["tests/specs/a.spec.ts"], red: ["tests/specs/z.spec.ts"] });
	});
	it("treats an empty run list as missing", () => {
		assert.deepEqual(pendingSpecs(["tests/specs/a.spec.ts"], specs({ "tests/specs/a.spec.ts": [] })).missing, [
			"tests/specs/a.spec.ts",
		]);
	});
});

describe("file classification", () => {
	it("matches what test-file.sh accepts as a spec", () => {
		assert.equal(isSpecFile("tests/specs/ledger.spec.ts"), true);
		assert.equal(isSpecFile("tests/node/content.test.ts"), true);
		assert.equal(isSpecFile("tests/py/test_credits.py"), true);
		assert.equal(isSpecFile("tests/lune/bit32-golden.luau"), true);
		assert.equal(isSpecFile("tests/lune/runner.luau"), false);
		assert.equal(isSpecFile("tests/lune/ts-import-shim.luau"), false);
		assert.equal(isSpecFile("tests/specs/harness.ts"), false);
		assert.equal(isSpecFile("tests/specs/fakes/dataStoreFake.ts"), false);
		assert.equal(isSpecFile("tests/py/helpers.py"), false);
	});
	it("finds smoke scripts and the optional marker", () => {
		assert.equal(isSmokeScript("smoke/slice2.luau"), true);
		assert.equal(isSmokeScript("smoke/lib/x.luau"), false);
		assert.equal(isOptionalSmoke("-- probe\n-- release: optional\nprint(1)"), true);
		assert.equal(isOptionalSmoke("-- probe\nlocal s = '-- release: optional'\n"), false);
		assert.equal(isOptionalSmoke(`${"--\n".repeat(20)}-- release: optional\n`), false);
	});
});

describe("tools/release.ts CLI on this checkout", () => {
	const root = resolve(__dirname, "../..");
	const head = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
	const files = execFileSync("git", ["-C", root, "ls-tree", "-r", "--name-only", head], { encoding: "utf8" })
		.split("\n")
		.filter((f) => f.length > 0);
	const tsx = join(root, "node_modules/.bin/tsx");
	function run(args: Array<string>): { status: number | null; out: string } {
		const r = spawnSync(tsx, [join(root, "tools/release.ts"), ...args], { encoding: "utf8" });
		return { status: r.status, out: r.stdout };
	}

	it("refuses with no records, and passes once every spec and required smoke is green", () => {
		const dir = mkdtempSync(join(tmpdir(), "haulbeam-release-"));
		try {
			const none = join(dir, "none.json");
			const refused = run(["gate", "--commit", head, "--sha256", SHA, "--build-record", none, "--spec-record", none]);
			assert.equal(refused.status, 1);
			assert.match(refused.out, /refuse: no build record/);

			const specRecord: SpecRecord = { commit: head, results: {} };
			for (const f of files.filter(isSpecFile)) specRecord.results[f] = [{ result: "pass" }];
			const smoke = files.filter(isSmokeScript).map((f) => ({
				script: f.slice("smoke/".length),
				result: "pass",
				blob: execFileSync("git", ["-C", root, "rev-parse", `${head}:${f}`], { encoding: "utf8" }).trim(),
			}));
			const build: BuildRecord = { ...record(), commit: head, smoke };
			writeFileSync(join(dir, "specs.json"), JSON.stringify(specRecord));
			writeFileSync(join(dir, "build.json"), JSON.stringify(build));
			const args = ["gate", "--commit", head, "--sha256", SHA, "--build-record", join(dir, "build.json")];
			const ok = run([...args, "--spec-record", join(dir, "specs.json"), "--test-place", "111"]);
			assert.equal(ok.status, 0, ok.out);
			assert.match(ok.out, /^ok: /m);

			const list = run(["specs", "--commit", head, "--spec-record", join(dir, "specs.json")]);
			assert.equal(list.status, 0);
			assert.equal(list.out, "");
			const listNone = run(["specs", "--commit", head, "--spec-record", none]);
			assert.equal(listNone.status, 1);
			assert.equal(listNone.out.split("\n").filter((l) => l.startsWith("missing ")).length, files.filter(isSpecFile).length);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("rejects a short commit id", () => {
		assert.equal(run(["specs", "--commit", "HEAD", "--spec-record", "/nonexistent"]).status, 2);
	});
});

describe("build stamp and dirty check (scripts/lib.sh, scripts/lib-release.sh)", () => {
	const root = resolve(__dirname, "../..");
	const scripts = join(root, "scripts");
	/** Runs bash with the release helpers sourced and HB_ROOT pointed at the temp repo. */
	function sh(repo: string, body: string): { status: number | null; out: string; err: string } {
		const prelude = `source "${scripts}/lib.sh"; source "${scripts}/lib-cloud.sh"; source "${scripts}/lib-release.sh"; HB_ROOT="$1"; cd "$1"`;
		const r = spawnSync("bash", ["-c", `${prelude}\n${body}`, "bash", repo], { encoding: "utf8" });
		return { status: r.status, out: r.stdout.trim(), err: r.stderr };
	}
	function git(repo: string, ...args: Array<string>): string {
		return execFileSync("git", ["-C", repo, "-c", "user.name=spec", "-c", "user.email=spec@example.invalid", ...args], {
			encoding: "utf8",
		}).trim();
	}
	const dirty = (repo: string) => sh(repo, "if git_tree_dirty; then echo dirty; else echo clean; fi").out;

	it("counts tracked edits and untracked files as dirty, but not ignored files", () => {
		const repo = mkdtempSync(join(tmpdir(), "haulbeam-stamp-"));
		try {
			git(repo, "init", "-q");
			writeFileSync(join(repo, ".gitignore"), "/build/\n");
			writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
			git(repo, "add", ".");
			git(repo, "commit", "-q", "-m", "a");
			assert.equal(dirty(repo), "clean");
			mkdirSync(join(repo, "build"));
			writeFileSync(join(repo, "build", "out.txt"), "x");
			assert.equal(dirty(repo), "clean");
			writeFileSync(join(repo, "new.ts"), "export const b = 2;\n");
			assert.equal(dirty(repo), "dirty");
			rmSync(join(repo, "new.ts"));
			writeFileSync(join(repo, "a.ts"), "export const a = 3;\n");
			assert.equal(dirty(repo), "dirty");
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	});

	it("ties the place file to the commit it was built from", () => {
		const repo = mkdtempSync(join(tmpdir(), "haulbeam-stamp-"));
		try {
			git(repo, "init", "-q");
			writeFileSync(join(repo, ".gitignore"), "/build/\n");
			writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
			git(repo, "add", ".");
			git(repo, "commit", "-q", "-m", "a");
			const commitA = git(repo, "rev-parse", "HEAD");
			mkdirSync(join(repo, "build"));
			const place = join(repo, "build", "p.rbxl");
			const status = () => sh(repo, `build_stamp_status "${place}"`).out;

			writeFileSync(place, "bytes A");
			assert.match(status(), /^unstamped no p\.rbxl\.stamp/);
			assert.equal(sh(repo, `build_stamp_write "${place}" "${commitA}" false`).status, 0);
			assert.equal(status(), "ok false");

			// Scenario A: built at A, then the checkout moves to B before publishing.
			writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
			git(repo, "commit", "-q", "-am", "b");
			assert.equal(status(), `other-commit ${commitA}`);

			// Scenario B: an untracked source file is compiled in; the stamp says dirty.
			const commitB = git(repo, "rev-parse", "HEAD");
			writeFileSync(join(repo, "new.ts"), "export const n = 1;\n");
			writeFileSync(place, "bytes B");
			sh(repo, `build_stamp_write "${place}" "${commitB}" false`);
			assert.equal(status(), "ok true");
			rmSync(join(repo, "new.ts"));

			// HEAD moved while building: dirty.
			sh(repo, `build_stamp_write "${place}" "${commitA}" false`);
			assert.equal(status(), `other-commit ${commitA}`);

			// The file changed after the build: the stamp is for other bytes.
			sh(repo, `build_stamp_write "${place}" "${commitB}" false`);
			assert.equal(status(), "ok false");
			writeFileSync(place, "bytes C");
			assert.match(status(), /^unstamped p\.rbxl\.stamp is for other bytes/);
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	});
});
