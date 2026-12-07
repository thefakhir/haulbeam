// The release gate for scripts/publish-prod.sh and the list for scripts/release-specs.sh.
// The decisions are pure functions (tested in tests/node/release.test.ts); the CLI at the bottom
// reads the commit's file list with git and the git-ignored records in build/, and never talks
// to the network.
//
// Usage:
//   tsx tools/release.ts specs --commit <sha> --spec-record <file>
//       Lists the spec files of the commit that have no green result yet, one per line as
//       "missing <path>" or "red <path>". Exit 1 when the list is not empty.
//   tsx tools/release.ts gate --commit <sha> --sha256 <hex> --build-record <file>
//       --spec-record <file> [--test-place <id>]
//       Prints one "refuse: <reason>" line per reason the place file must not go to PROD, or
//       "ok" lines describing what passed. Exit 1 when it refuses.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** A smoke script with this line near its top is not required for a release (probes, one-offs). */
export const RELEASE_OPTIONAL_MARKER = "-- release: optional";
/** Above this many missing specs the gate prints a count instead of every file. */
const LIST_LIMIT = 5;
/** How many lines from the top of a smoke script are searched for the marker. */
const MARKER_LINES = 15;

/** One smoke run, as smoke-test.sh appends it to build/releases/<commit>.json. */
export interface SmokeEntry {
	script: string;
	result: string;
	state?: string;
	at?: string;
}

/** build/releases/<commit>.json, as publish-test.sh writes it (scripts/lib-cloud.sh). */
export interface BuildRecord {
	commit: string;
	dirty: boolean;
	place: string;
	placeSha256: string;
	testPlaceId: number;
	testVersion: number;
	publishedAt: string;
	smoke: Array<SmokeEntry>;
}

/** build/specs/<commit>.json, as test-file.sh --record writes it (scripts/lib-release.sh). */
export interface SpecRecord {
	commit: string;
	results: Record<string, Array<{ result: string; at?: string }>>;
}

/** True for the paths scripts/test-file.sh accepts as a spec file. */
export function isSpecFile(path: string): boolean {
	if (/^tests\/specs\/.+\.spec\.tsx?$/.test(path)) return true;
	if (/^tests\/node\/.+\.test\.ts$/.test(path)) return true;
	if (/^tests\/py\/test_[^/]+\.py$/.test(path)) return true;
	if (/^tests\/lune\/.+\.luau$/.test(path)) {
		return !/\/(runner|ts-import-shim)\.luau$/.test(path);
	}
	return false;
}

/** True for a smoke script (smoke/<name>.luau, top level). */
export function isSmokeScript(path: string): boolean {
	return /^smoke\/[^/]+\.luau$/.test(path);
}

/** True when the script's top lines carry RELEASE_OPTIONAL_MARKER. */
export function isOptionalSmoke(source: string): boolean {
	return source
		.split("\n")
		.slice(0, MARKER_LINES)
		.some((line) => line.trim() === RELEASE_OPTIONAL_MARKER);
}

/** The specs of the commit that still need a green result: none yet ("missing") or a last result that is not a pass ("red"). */
export function pendingSpecs(
	specFiles: ReadonlyArray<string>,
	record: SpecRecord | undefined,
): { missing: Array<string>; red: Array<string> } {
	const missing: Array<string> = [];
	const red: Array<string> = [];
	for (const file of [...specFiles].sort()) {
		const runs = record?.results[file];
		const last = runs !== undefined && runs.length > 0 ? runs[runs.length - 1] : undefined;
		if (last === undefined) missing.push(file);
		else if (last.result !== "pass") red.push(file);
	}
	return { missing, red };
}

/** The last result per smoke script name, in record order. */
function lastSmokeResults(smoke: ReadonlyArray<SmokeEntry>): Map<string, string> {
	const last = new Map<string, string>();
	for (const entry of smoke) last.set(entry.script, entry.result);
	return last;
}

export interface GateInput {
	/** The commit being released (the checkout's HEAD). */
	commit: string;
	/** sha256 of the place file about to be published. */
	placeSha256: string;
	/** build/releases/<commit>.json, or undefined when it does not exist. */
	buildRecord: BuildRecord | undefined;
	/** build/specs/<commit>.json, or undefined when it does not exist. */
	specRecord: SpecRecord | undefined;
	/** Every spec file in the commit. */
	specFiles: ReadonlyArray<string>;
	/** Base names of the smoke scripts the release needs (optional ones left out). */
	requiredSmoke: ReadonlyArray<string>;
	/** HB_TEST_PLACE_ID, when set: the record must be for that place. */
	testPlaceId?: number;
}

/** Every reason the place file must not be published to PROD; empty means it may. */
export function gateReasons(input: GateInput): Array<string> {
	const reasons: Array<string> = [];
	const rec = input.buildRecord;
	if (rec === undefined) {
		reasons.push(
			`no build record for commit ${input.commit.slice(0, 12)}: publish this commit to TEST (publish-test.sh) and run its smoke tests first`,
		);
	} else {
		if (rec.commit !== input.commit) {
			reasons.push(`the build record is for commit ${String(rec.commit).slice(0, 12)}, not ${input.commit.slice(0, 12)}`);
		}
		if (rec.dirty !== false) {
			reasons.push("the TEST build was made from a checkout with uncommitted changes");
		}
		if (rec.placeSha256 !== input.placeSha256) {
			reasons.push("this place file is not the one published to TEST (sha256 differs); publish the file that passed in TEST");
		}
		if (input.testPlaceId !== undefined && rec.testPlaceId !== input.testPlaceId) {
			reasons.push(`the build record is for TEST place ${rec.testPlaceId}, not HB_TEST_PLACE_ID ${input.testPlaceId}`);
		}
		const smoke = Array.isArray(rec.smoke) ? rec.smoke : [];
		if (input.requiredSmoke.length === 0) {
			reasons.push("the commit has no required smoke scripts, so there is nothing to show the TEST build works");
		}
		const last = lastSmokeResults(smoke);
		for (const script of [...input.requiredSmoke].sort()) {
			const result = last.get(script);
			if (result === undefined) reasons.push(`smoke ${script} has not run against TEST version ${rec.testVersion}`);
			else if (result !== "pass") reasons.push(`smoke ${script} last ran ${result} against TEST version ${rec.testVersion}`);
		}
	}
	const pending = pendingSpecs(input.specFiles, input.specRecord);
	if (input.specFiles.length === 0) reasons.push("the commit has no spec files");
	if (pending.missing.length > LIST_LIMIT) {
		reasons.push(
			`release spec run incomplete: ${pending.missing.length} of ${input.specFiles.length} spec files have no recorded result (release-specs.sh lists them)`,
		);
	} else {
		for (const file of pending.missing) reasons.push(`release spec run incomplete: ${file} has no recorded result`);
	}
	for (const file of pending.red) reasons.push(`release spec run red: ${file} last failed`);
	return reasons;
}

// ----- CLI -----

const ROOT = resolve(__dirname, "..");

function git(args: ReadonlyArray<string>): string {
	return execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function commitFiles(commit: string): Array<string> {
	return git(["ls-tree", "-r", "--name-only", commit])
		.split("\n")
		.filter((line) => line.length > 0);
}

function readJson<T>(path: string): T | undefined {
	if (!existsSync(path)) return undefined;
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

function requiredSmokeAt(commit: string, files: ReadonlyArray<string>): Array<string> {
	const out: Array<string> = [];
	for (const path of files.filter(isSmokeScript)) {
		const source = git(["show", `${commit}:${path}`]);
		if (!isOptionalSmoke(source)) out.push(path.slice("smoke/".length));
	}
	return out;
}

function option(args: ReadonlyArray<string>, name: string): string | undefined {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
}

function need(args: ReadonlyArray<string>, name: string): string {
	const v = option(args, name);
	if (v === undefined || v.length === 0) throw new Error(`missing ${name}`);
	return v;
}

function main(argv: ReadonlyArray<string>): number {
	const [cmd, ...args] = argv;
	const commit = need(args, "--commit");
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("--commit must be a full 40-character sha");
	const files = commitFiles(commit);
	const specFiles = files.filter(isSpecFile);
	const specRecord = readJson<SpecRecord>(need(args, "--spec-record"));
	if (cmd === "specs") {
		const pending = pendingSpecs(specFiles, specRecord);
		for (const f of pending.missing) console.log(`missing ${f}`);
		for (const f of pending.red) console.log(`red ${f}`);
		console.error(
			`${specFiles.length} spec files at ${commit.slice(0, 12)}: ${specFiles.length - pending.missing.length - pending.red.length} green, ${pending.red.length} red, ${pending.missing.length} missing`,
		);
		return pending.missing.length + pending.red.length === 0 ? 0 : 1;
	}
	if (cmd === "gate") {
		const testPlace = option(args, "--test-place");
		const requiredSmoke = requiredSmokeAt(commit, files);
		const reasons = gateReasons({
			commit,
			placeSha256: need(args, "--sha256"),
			buildRecord: readJson<BuildRecord>(need(args, "--build-record")),
			specRecord,
			specFiles,
			requiredSmoke,
			testPlaceId: testPlace !== undefined && testPlace.length > 0 ? Number(testPlace) : undefined,
		});
		for (const r of reasons) console.log(`refuse: ${r}`);
		if (reasons.length > 0) return 1;
		console.log(`ok: build record for ${commit.slice(0, 12)} matches the place file's sha256`);
		console.log(`ok: smoke green for ${requiredSmoke.length} required scripts (${requiredSmoke.join(", ")})`);
		console.log(`ok: release spec run green for ${specFiles.length} spec files`);
		return 0;
	}
	throw new Error(`unknown command: ${cmd ?? "(none)"} (expected specs or gate)`);
}

if (process.argv[1] !== undefined && /release\.ts$/.test(process.argv[1])) {
	try {
		process.exitCode = main(process.argv.slice(2));
	} catch (err) {
		console.error(`release.ts: ${err instanceof Error ? err.message : String(err)}`);
		process.exitCode = 2;
	}
}
