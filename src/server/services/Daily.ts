// The Daily Derelict on the server: today's course spec, the shared static build, and every
// runner's logical state.
//
// - Spec: read from DataStore DailyCourses_v1/<yyyymmdd> (written ahead by daily-publish.sh) and
//   checked in full (shared decoder: shape, hash, routes). Missing or unreadable -> the stored
//   fallback course, marked Practice Day. Servers never generate or solve. A Practice Day from a
//   failed read or a missing entry reads the store again (once a minute, on an entry); when the
//   real spec turns up it is built in the other slot and the Practice Day runners finish theirs.
// - Build: on demand, when the first runner of a date enters; greedy-merged Parts, a few per
//   frame. Two course slots, so a runner still on yesterday's course finishes there; a course
//   with no runners that is not today's is removed.
// - Runner: entering loads a normalized salvage-suit character (fixed R15 scales, JumpHeight 0,
//   WalkSpeed 16), puts it in a collision group that ignores other characters, streams the course
//   in and places it at the first checkpoint. Cell intents arrive on DailyCell (12/s) and go
//   through the shared rules (shared/daily/run). A fall or a laser resets the room to its
//   checkpoint by teleport (never a death: a death respawns in the Dock Ring).
// - Gate: daily.enabled. The /daily command (flag debug.daily, owner on TEST only) enters while
//   it is off, so the course can be play-tested before the airlock (slice 8) opens.
// Anti-cheat beyond keeping the logical cell honest (10 Hz samples, segment floors, speed flags)
// is slice 15.
import { DataStoreService, HttpService, Players, RunService, TextChatService, Workspace } from "@rbxts/services";
import { CourseSpec, DecodeResult, decodeCourseSpec, COURSE_WIDTH, STEP_SECONDS } from "@haulbeam/seeded-chunk-grid";
import { DEBUG_UNIVERSE_IDS } from "shared/content/generated";
import {
	BARRIER_HEIGHT,
	COURSE_ORIGIN_X,
	COURSE_ORIGIN_Y,
	COURSE_ORIGIN_Z,
	COURSE_SLOT_SPACING_X,
	COURSE_SLOTS,
	DAILY_ATTR,
	DAILY_EVENT_REMOTE,
	DailyIntent,
	RunResult,
	StartPayload,
	VOID_DEPTH,
	WALL_HEIGHT,
} from "shared/daily/contract";
import { utcDateKey } from "shared/daily/date";
import { CellRect, CourseGrid, courseGrid, staticBlocks } from "shared/daily/layout";
import { DailyRun } from "shared/daily/run";
import { DailyCell } from "shared/net/remotes";
import { debugAllowed } from "shared/fleet/debugGate";
import { ATTR_READY } from "shared/tow/contract";
import { FALLBACK_COURSE_JSON } from "../daily/fallbackCourse";
import { logChunkFail, logChunkQuit, logDailyStage, logFunnel } from "./Analytics";
import { CHARACTER_GROUP, WRECK_GROUP } from "./World";
import { flag } from "./Flags";
import { onClientRemote, remoteEvent } from "./RemoteGuard";
import * as Tow from "./Tow";
import { dressCourse } from "./DailyArt";

export const STORE_NAME = "DailyCourses_v1";
export const RUNNER_GROUP = "HaulbeamDailyRunners";
/** Parts placed per frame while a course builds. */
const PARTS_PER_FRAME = 40;
const READ_TRIES = 3;
/**
 * A Practice Day caused by a failed read or a missing entry reads the store again after this many
 * seconds (one try, on the next entry), so one outage does not cost that server the whole day.
 */
const RECHECK_SECONDS = 60;
/** Key suffix of a Practice Day course that a late read replaced; its runners finish on it. */
const RETIRED_SUFFIX = ":practice";
/** How far (in cells) the character may stray from its logical cell before it is put back. */
const DRIFT_CELLS = 2.5;
const DRIFT_GRACE_SECONDS = 1;
/** Seconds the results show before the runner goes home. */
const FINISH_HOLD_SECONDS = 6;
const SAMPLE_SECONDS = 0.1;

interface Course {
	readonly date: string;
	readonly spec: CourseSpec;
	readonly practice: boolean;
	readonly json: string;
	readonly slot: number;
	readonly folder: Folder;
	readonly grid: CourseGrid;
	built: boolean;
	runners: number;
	/** os.clock() after which a Practice Day may read the store again; undefined: never. */
	recheckAt?: number;
}

interface Runner {
	readonly course: Course;
	readonly run: DailyRun;
	stage: number;
	driftSince?: number;
	connections: Array<RBXScriptConnection>;
	ending: boolean;
}

const courses = new Map<string, Course>();
/** Players between the first check of enter() and becoming a runner (enter yields). */
const entering = new Set<Player>();
const building = new Map<string, boolean>();
/** Slots taken by a course that is still reading or building (not in `courses` yet). */
const reservedSlots = new Map<string, number>();
const runners = new Map<Player, Runner>();
let eventRemote: RemoteEvent | undefined;

function now(): number {
	return Workspace.GetServerTimeNow();
}

/** World position of the centre of course cell (x, y) on a slot, at floor level. */
export function cellWorld(slot: number, x: number, y: number): Vector3 {
	return new Vector3(
		COURSE_ORIGIN_X + slot * COURSE_SLOT_SPACING_X + x * 4 + 2,
		COURSE_ORIGIN_Y,
		COURSE_ORIGIN_Z - (y * 4 + 2),
	);
}

function worldCell(slot: number, p: Vector3): { x: number; y: number } {
	return {
		x: (p.X - COURSE_ORIGIN_X - slot * COURSE_SLOT_SPACING_X) / 4 - 0.5,
		y: (COURSE_ORIGIN_Z - p.Z) / 4 - 0.5,
	};
}

// ---- Spec ----------------------------------------------------------------------------------------

function decodeJson(text: string, date?: string): DecodeResult {
	const [ok, raw] = pcall(() => HttpService.JSONDecode(text));
	if (!ok) return { ok: false, reason: "bad JSON" };
	return decodeCourseSpec(raw, date);
}

/** The stored Practice Day course. It always decodes (the daily proof checks it). */
export function fallbackCourse(): CourseSpec {
	const r = decodeJson(FALLBACK_COURSE_JSON);
	if (!r.ok) error(`the stored fallback course does not decode: ${r.reason}`);
	return r.spec;
}

export interface SpecRead {
	readonly spec: CourseSpec;
	readonly practice: boolean;
	readonly json: string;
	/** A Practice Day worth reading again later: the read failed, or there was no entry yet. */
	readonly retry: boolean;
}

/** Reads a date's spec; falls back to the Practice Day course. Yields. */
export function readSpec(date: string, tries = READ_TRIES): SpecRead {
	const [okStore, store] = pcall(() => DataStoreService.GetDataStore(STORE_NAME));
	let retry = true;
	if (okStore) {
		for (let attempt = 1; attempt <= tries; attempt++) {
			const [ok, value] = pcall(() => store.GetAsync(date)[0]);
			if (ok) {
				if (typeIs(value, "string")) {
					const r = decodeJson(value, date);
					if (r.ok) return { spec: r.spec, practice: false, json: value, retry: false };
					warn(`[Haulbeam] daily spec ${date} is unreadable (${r.reason}); Practice Day`);
					// Present but bad: a published date never changes, so reading again will not help.
					retry = false;
				}
				break; // absent (retry later) or bad
			}
			if (attempt < tries) task.wait(attempt);
		}
	}
	return { spec: fallbackCourse(), practice: true, json: FALLBACK_COURSE_JSON, retry };
}

// ---- Build ---------------------------------------------------------------------------------------

function freeSlot(): number | undefined {
	for (let s = 0; s < COURSE_SLOTS; s++) {
		let used = false;
		for (const [, c] of courses) if (c.slot === s) used = true;
		for (const [, r] of reservedSlots) if (r === s) used = true;
		if (!used) return s;
	}
	return undefined;
}

function blockPart(slot: number, r: CellRect, bottom: number, height: number, name: string): Part {
	const a = cellWorld(slot, r.x, r.y);
	const b = cellWorld(slot, r.x + r.w - 1, r.y + r.h - 1);
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = new Vector3(r.w * 4, height, r.h * 4);
	p.CFrame = new CFrame((a.X + b.X) / 2, COURSE_ORIGIN_Y + bottom + height / 2, (a.Z + b.Z) / 2);
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	return p;
}

/** Builds the static course a few parts per frame. Yields until done. */
function buildStatic(course: Course): void {
	const blocks = staticBlocks(course.grid);
	const parts = new Array<Part>();
	for (const r of blocks.wall) {
		parts.push(blockPart(course.slot, r, -1, WALL_HEIGHT + 1, "Wall"));
		const barrier = blockPart(course.slot, r, WALL_HEIGHT, BARRIER_HEIGHT, "Barrier");
		barrier.Transparency = 1;
		barrier.CanQuery = false;
		parts.push(barrier);
	}
	for (const r of blocks.floor) parts.push(blockPart(course.slot, r, -1, 1, "Floor"));
	for (const r of blocks.plate) parts.push(blockPart(course.slot, r, -1, 1.1, "Plate"));
	for (const r of blocks.socket) parts.push(blockPart(course.slot, r, -1, 1, "Socket"));
	for (const r of blocks.checkpoint) parts.push(blockPart(course.slot, r, -1, 1.05, "Checkpoint"));
	let placed = 0;
	for (const p of parts) {
		p.Parent = course.folder;
		placed++;
		if (placed % PARTS_PER_FRAME === 0) RunService.Heartbeat.Wait();
	}
	dressCourse(course.folder, course.spec, course.grid, (x, y) => cellWorld(course.slot, x, y));
	course.folder.SetAttribute("PartCount", parts.size());
	course.folder.SetAttribute("Built", true);
}

/**
 * A Practice Day course that is due a re-read: reads once more, and if the date now has a real
 * spec, moves the Practice Day course aside (its runners finish there; the sweep removes it once
 * empty) and returns the read so the caller builds the real course. Yields.
 */
function recheck(date: string, existing: Course): SpecRead | undefined {
	existing.recheckAt = os.clock() + RECHECK_SECONDS; // one re-read at a time; others keep this course
	const read = readSpec(date, 1);
	if (read.practice || courses.get(date) !== existing) return undefined;
	courses.delete(date);
	courses.set(date + RETIRED_SUFFIX, existing);
	return read;
}

/** Today's course, built. Yields while it reads and builds; undefined if no slot is free. */
function courseFor(date: string): Course | undefined {
	while (building.get(date) === true) RunService.Heartbeat.Wait();
	const existing = courses.get(date);
	let preRead: SpecRead | undefined;
	if (existing) {
		if (existing.recheckAt === undefined || os.clock() < existing.recheckAt) return existing;
		preRead = recheck(date, existing);
		if (!preRead) return courses.get(date) ?? existing;
		// Nothing below yields until the slot is taken, so no other entry builds this date twice.
	}
	// A course left over from an earlier date with nobody on it gives its slot up first.
	sweepCourses(date);
	const slot = freeSlot();
	if (slot === undefined) {
		if (existing && courses.get(date) === undefined) {
			// No room for the real course yet: keep the Practice Day course and read again later.
			courses.delete(date + RETIRED_SUFFIX);
			courses.set(date, existing);
		}
		return courses.get(date);
	}
	// Take the slot before anything yields, so two dates never build on the same slot.
	building.set(date, true);
	reservedSlots.set(date, slot);
	const made: { folder?: Folder } = {};
	const [ok, result] = pcall(() => {
		const read = preRead ?? readSpec(date);
		const folder = new Instance("Folder");
		made.folder = folder;
		folder.Name = `DerelictHull_${date}`;
		folder.SetAttribute("Date", date);
		folder.SetAttribute("Practice", read.practice);
		folder.SetAttribute("CourseHash", read.spec.courseHash);
		folder.Parent = Workspace;
		const course: Course = {
			date,
			spec: read.spec,
			practice: read.practice,
			json: read.json,
			slot,
			folder,
			grid: courseGrid(read.spec, COURSE_WIDTH),
			built: false,
			runners: 0,
			recheckAt: read.retry ? os.clock() + RECHECK_SECONDS : undefined,
		};
		courses.set(date, course);
		buildStatic(course);
		course.built = true;
		return course;
	});
	building.delete(date);
	reservedSlots.delete(date);
	if (!ok) {
		warn(`[Haulbeam] daily course ${date} failed to build: ${tostring(result)}`);
		if (made.folder !== undefined && courses.get(date)?.folder === made.folder) courses.delete(date);
		made.folder?.Destroy();
		return undefined;
	}
	return result;
}

/** Removes courses that are not today's and have no runners left. */
function sweepCourses(today: string): void {
	for (const [date, c] of courses) {
		if (date !== today && c.runners === 0 && c.built) {
			c.folder.Destroy();
			courses.delete(date);
		}
	}
}

// ---- Runners -------------------------------------------------------------------------------------

function fire(player: Player, kind: string, payload?: unknown): void {
	eventRemote?.FireClient(player, kind, payload);
}

function setGroup(character: Model, group: string): void {
	for (const d of character.GetDescendants()) if (d.IsA("BasePart")) d.CollisionGroup = group;
}

/** A code-built description: the player's look, with fixed R15 scales and default body parts. */
function suitDescription(player: Player): HumanoidDescription {
	let desc: HumanoidDescription | undefined;
	const humanoid = player.Character?.FindFirstChildOfClass("Humanoid");
	if (humanoid) {
		const [ok, applied] = pcall(() => humanoid.GetAppliedDescription());
		if (ok) desc = applied;
	}
	if (desc === undefined) desc = new Instance("HumanoidDescription");
	desc.HeightScale = 1;
	desc.WidthScale = 1;
	desc.DepthScale = 1;
	desc.HeadScale = 1;
	desc.ProportionScale = 0;
	desc.BodyTypeScale = 0;
	desc.Head = 0;
	desc.Torso = 0;
	desc.LeftArm = 0;
	desc.RightArm = 0;
	desc.LeftLeg = 0;
	desc.RightLeg = 0;
	return desc;
}

function teleportTo(player: Player, course: Course, x: number, y: number): void {
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	if (!root || !root.IsA("BasePart")) return;
	const at = cellWorld(course.slot, x, y).add(new Vector3(0, 3.5, 0));
	player.Character!.PivotTo(CFrame.lookAt(at, at.add(new Vector3(0, 0, -1))));
	root.AssemblyLinearVelocity = Vector3.zero;
}

function stageOf(course: Course, chunk: number): number {
	return course.spec.chunks[chunk]?.stage ?? 4;
}

/**
 * Ends a run. With `respawn` the runner gets a fresh character in the Dock Ring; without it the
 * character is already going (a death, which Boot respawns, or another load).
 */
function endRun(player: Player, quit: boolean, respawn = true): void {
	const r = runners.get(player);
	if (!r || r.ending) return;
	r.ending = true;
	if (quit && !r.run.isFinished()) {
		const chunk = r.course.spec.chunks[r.run.chunk];
		logChunkQuit(player, chunk.id);
		logDailyStage(player, "fail", r.stage);
	}
	for (const c of r.connections) c.Disconnect();
	runners.delete(player);
	r.course.runners -= 1;
	player.SetAttribute(DAILY_ATTR.running, undefined);
	if (player.Parent === Players) fire(player, "ended");
	if (respawn && player.Parent === Players) {
		const [ok, err] = pcall(() => player.LoadCharacter());
		if (!ok) warn(`[Haulbeam] daily: return to the Dock Ring failed for ${player.UserId}: ${tostring(err)}`);
	}
	sweepCourses(utcDateKey(os.time()));
}

/** True while the player's character is dead (Boot's respawn is pending). */
function isDead(player: Player): boolean {
	const humanoid = player.Character?.FindFirstChildOfClass("Humanoid");
	return humanoid !== undefined && (humanoid.Health <= 0 || humanoid.GetState() === Enum.HumanoidStateType.Dead);
}

/** Whether this player may enter now: the flag, or the TEST debug command for the owner. */
function debugOk(player: Player): boolean {
	return debugAllowed({
		flagOn: flag("debug.daily"),
		universeId: game.GameId,
		allowedUniverseIds: DEBUG_UNIVERSE_IDS,
		isStudio: RunService.IsStudio(),
		creatorIsUser: game.CreatorType === Enum.CreatorType.User,
		creatorId: game.CreatorId,
		userId: player.UserId,
	});
}

/**
 * Puts the player into today's run. The airlock (slice 8) calls this with viaDebug false; the
 * /daily command with viaDebug true. Yields (spec read, build, character load). Returns why not.
 */
export function enter(player: Player, viaDebug: boolean): string | undefined {
	if (runners.has(player) || entering.has(player)) return "already_running";
	// Boot order: nothing before the profile is loaded and Ready is set.
	if (player.GetAttribute(ATTR_READY) !== true) return "not_ready";
	if (!flag("daily.enabled") && !(viaDebug && debugOk(player))) return "daily_off";
	// Also checked before the suit loads; this early check refuses a dead player before the course
	// read, which can yield for seconds.
	if (isDead(player)) return "dead";
	entering.add(player);
	const [ok, result] = pcall(() => enterSteps(player));
	entering.delete(player);
	if (!ok) {
		warn(`[Haulbeam] daily: enter failed for ${player.UserId}: ${tostring(result)}`);
		return "error";
	}
	return result;
}

function enterSteps(player: Player): string | undefined {
	const date = utcDateKey(os.time());
	const course = courseFor(date);
	if (!course) return "no_course";
	// Counted from here, before anything yields, so a sweep cannot remove the course under an
	// entrant (a late read can retire a Practice Day course while this player's suit loads).
	course.runners += 1;
	const [ok, result] = pcall(() => enterOn(player, course));
	if (!ok || result !== undefined) {
		course.runners -= 1;
		sweepCourses(utcDateKey(os.time()));
	}
	if (!ok) error(result, 0);
	return result;
}

function enterOn(player: Player, course: Course): string | undefined {
	if (player.Parent !== Players) return "left";
	// A dead character has a respawn pending (Boot, a few seconds after the death); loading the
	// suit now would let that respawn end the run as soon as it starts.
	if (isDead(player)) return "dead";
	Tow.dropTow(player);
	const start = course.spec.chunks[0];
	const entryX = start.x0 + (start.rows[0].find("E")[0] ?? 1) - 1;
	const entryWorld = cellWorld(course.slot, entryX, start.y0);
	const desc = suitDescription(player);
	const [loaded, err] = pcall(() => player.LoadCharacterWithHumanoidDescription(desc));
	if (!loaded) {
		warn(`[Haulbeam] daily: suit rig failed for ${player.UserId}: ${tostring(err)}; using the current character`);
	}
	const character = player.Character;
	const humanoid = character?.FindFirstChildOfClass("Humanoid");
	if (!character || !humanoid || player.Parent !== Players) return "no_character";
	// Stream the course in around the first checkpoint just before the teleport.
	pcall(() => player.RequestStreamAroundAsync(entryWorld, 10));
	if (player.Character !== character || player.Parent !== Players) return "no_character";
	humanoid.UseJumpPower = false;
	humanoid.JumpHeight = 0;
	humanoid.WalkSpeed = 16;
	setGroup(character, RUNNER_GROUP);
	const run = new DailyRun(course.spec, now());
	const runner: Runner = { course, run, stage: 1, connections: [], ending: false };
	runner.connections.push(
		// After Boot's handler (which sets the hub group), so the runner group wins.
		character.DescendantAdded.Connect((d) => {
			if (d.IsA("BasePart")) task.defer(() => (d.CollisionGroup = RUNNER_GROUP));
		}),
		humanoid.Died.Connect(() => endRun(player, true, false)),
		player.CharacterRemoving.Connect(() => endRun(player, true, false)),
	);
	runners.set(player, runner);
	player.SetAttribute(DAILY_ATTR.running, true);
	player.SetAttribute(DAILY_ATTR.debug, debugOk(player) ? true : undefined);
	teleportTo(player, course, entryX, start.y0);
	const payload: StartPayload = { json: course.json, slot: course.slot, practice: course.practice };
	fire(player, "start", payload);
	fire(player, "state", run.snapshot());
	logDailyStage(player, "start", 1);
	return undefined;
}

function onAdvanced(player: Player, r: Runner): void {
	const stage = stageOf(r.course, r.run.chunk);
	if (stage !== r.stage) {
		logDailyStage(player, "complete", r.stage);
		r.stage = stage;
		logDailyStage(player, "start", stage);
	}
}

function onFinished(player: Player, r: Runner): void {
	logDailyStage(player, "complete", r.stage);
	logFunnel(player, "first_daily_finish");
	const result: RunResult = {
		timeMs: r.run.timeMs() ?? 0,
		parMs: math.floor(r.course.spec.par * STEP_SECONDS * 1000),
		practice: r.course.practice,
		date: r.course.date,
	};
	fire(player, "finish", result);
	// Only this run: the player may leave and start another one before the hold ends.
	task.delay(FINISH_HOLD_SECONDS, () => {
		if (runners.get(player) === r) endRun(player, false);
	});
}

function onFail(player: Player, r: Runner, chunkIndex: number): void {
	logChunkFail(player, r.course.spec.chunks[chunkIndex].id);
	const cp = r.run.checkpoint();
	teleportTo(player, r.course, cp.x, cp.y);
}

function handleCell(player: Player, kind: DailyIntent, x: number, y: number): void {
	const r = runners.get(player);
	if (!r || r.ending) return;
	if (kind === "leave") {
		endRun(player, true);
		return;
	}
	// The intent must agree with where the character is: within reach of the cell it names.
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	if (kind !== "reset" && root && root.IsA("BasePart")) {
		const at = worldCell(r.course.slot, root.Position);
		const here = r.run.cell();
		const ref = kind === "move" ? { x, y } : here;
		if (math.abs(at.x - ref.x) > 1.5 || math.abs(at.y - ref.y) > 1.5) {
			r.run.last = "far";
			fire(player, "state", r.run.snapshot());
			return;
		}
	}
	const chunkBefore = r.run.chunk;
	const out = r.run.intent(kind, x, y, now());
	if (out.ok) {
		if (out.effect === "advanced") onAdvanced(player, r);
		else if (out.effect === "reset") onFail(player, r, chunkBefore);
		fire(player, "state", r.run.snapshot());
		if (out.effect === "finished") onFinished(player, r);
		return;
	}
	if (out.reset === true) {
		onFail(player, r, chunkBefore);
	} else if (kind === "move" && (out.reason === "blocked" || out.reason === "mechanic_missing" || out.reason === "outside_chunk")) {
		// The character is somewhere the rules do not allow (a race with a gate, or a barrier
		// the client lost): put it back on its cell so the two never disagree for long.
		const here = r.run.cell();
		teleportTo(player, r.course, here.x, here.y);
	}
	fire(player, "state", r.run.snapshot());
}

/** 10 Hz: falls, lasers switching on under a runner, and characters far from their cell. */
function sample(): void {
	const t = now();
	for (const [player, r] of runners) {
		if (r.ending || r.run.isFinished()) continue;
		const root = player.Character?.FindFirstChild("HumanoidRootPart");
		if (!root || !root.IsA("BasePart")) continue;
		const chunk = r.run.chunk;
		if (root.Position.Y < COURSE_ORIGIN_Y - VOID_DEPTH) {
			r.run.resetChunk(t);
			r.run.last = "fell";
			onFail(player, r, chunk);
			fire(player, "state", r.run.snapshot());
			continue;
		}
		if (r.run.pollLasers(t)) {
			onFail(player, r, chunk);
			fire(player, "state", r.run.snapshot());
			continue;
		}
		const at = worldCell(r.course.slot, root.Position);
		const here = r.run.cell();
		const far = math.abs(at.x - here.x) > DRIFT_CELLS || math.abs(at.y - here.y) > DRIFT_CELLS;
		if (!far) {
			r.driftSince = undefined;
		} else if (r.driftSince === undefined) {
			r.driftSince = t;
		} else if (t - r.driftSince > DRIFT_GRACE_SECONDS) {
			r.driftSince = undefined;
			teleportTo(player, r.course, here.x, here.y);
		}
	}
}

function debugCommand(): void {
	if (!RunService.IsStudio() && !DEBUG_UNIVERSE_IDS.includes(game.GameId)) return;
	const cmd = new Instance("TextChatCommand");
	cmd.Name = "HaulbeamDaily";
	cmd.PrimaryAlias = "/daily";
	cmd.Triggered.Connect((source) => {
		const player = Players.GetPlayerByUserId(source.UserId);
		if (!player || !debugOk(player)) return;
		task.spawn(() => {
			const why = runners.has(player) ? (endRun(player, true), undefined) : enter(player, true);
			if (why !== undefined) warn(`[Haulbeam] /daily refused for ${player.UserId}: ${why}`);
		});
	});
	cmd.Parent = TextChatService;
}

/** Number of active runners (smoke and debug). */
export function runnerCount(): number {
	return runners.size();
}

/** Builds a course for a date now (the smoke test builds the fallback this way). */
export function buildFor(date: string): Folder | undefined {
	return courseFor(date)?.folder;
}

export function start(): void {
	Workspace.RegisterCollisionGroup(RUNNER_GROUP);
	Workspace.CollisionGroupSetCollidable(RUNNER_GROUP, RUNNER_GROUP, false);
	Workspace.CollisionGroupSetCollidable(RUNNER_GROUP, CHARACTER_GROUP, false);
	Workspace.CollisionGroupSetCollidable(RUNNER_GROUP, WRECK_GROUP, false);
	eventRemote = remoteEvent(DAILY_EVENT_REMOTE);
	onClientRemote(DailyCell, (player, [kind, x, y]) => handleCell(player, kind, x, y));
	Players.PlayerRemoving.Connect((player) => {
		entering.delete(player);
		if (runners.has(player)) endRun(player, true, false);
	});
	let acc = 0;
	RunService.Heartbeat.Connect((dt) => {
		acc += dt;
		if (acc < SAMPLE_SECONDS) return;
		acc = 0;
		sample();
	});
	debugCommand();
}
