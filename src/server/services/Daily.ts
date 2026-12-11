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
// - Anti-cheat (shared/daily/anticheat, thresholds from content/bolt9.json5 with Config_v1
//   overrides): 10 Hz samples against the runner's own walkable cells and the floor height, a
//   speed flag and a put back for a sustained speed well above WalkSpeed, and the stored geodesic
//   floor of every room (in DailyRun). The mechanic-event gate is in DailyRun too. These stop
//   walking through walls, flying and a large speed raise; a small speed raise (below
//   speedRejectStuds) is only flagged, and the room floors ignore the puzzle work, so they do not
//   stop it. The reward does not depend on the race, so such a run gains a faster time only.
// - Finish: BOLT-9's time on the same course decides the race (bolt_result, the badge); the
//   first finish of the course's date pays the daily reward through the ledger (source "daily"),
//   the Derelict Signal and the streak (shared/daily/rewards); the best time is kept per date.
// - Board (slice 16a): after the finish result, the time goes on today's leaderboard (Leaderboard,
//   shared/daily/board) and the top 50 with the runner's rank band follows as a "board" event.
//   None on a Practice Day; a run sees the board but is not posted when the profile is frozen or
//   not loaded (read at post time, so a payout that did not run cannot let it through), when its
//   speed was flagged, or when a room was noted time_suspicious. The results stay up until the board
//   has arrived and had a moment on screen, 15 to 30 s (shared/daily/controlsHint resultsHoldOver;
//   Leave goes home sooner).
// - Share (slice 16b): the finish result carries what the run may share (shared/daily/share
//   shareOffer, kept in Share until the run ends): only today's course, never a Practice Day,
//   and a time only for a run the board would take, read from the profile as saved. A joiner
//   through a share link for today enters through Share with the same enter() checks.
import { BadgeService, DataStoreService, HttpService, Players, RunService, TextChatService, Workspace } from "@rbxts/services";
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
	DAILY_WORLD_ATTR,
	DailyIntent,
	RunResult,
	StartPayload,
	VOID_DEPTH,
	WALL_HEIGHT,
} from "shared/daily/contract";
import { dayOfDateKey, utcDateKey } from "shared/daily/date";
import { SampleTracker, resolveThresholds, sampleVerdict } from "shared/daily/anticheat";
import { boltResult, boltTimeMs } from "shared/daily/bolt9";
import { FinishSettlement, SOURCE_DAILY, normalizeDailyState, settleFinish, wornTrail } from "shared/daily/rewards";
import { shareOffer } from "shared/daily/share";
import { resultsHoldOver } from "shared/daily/controlsHint";
import { BOLT9 } from "shared/content/generatedBolt9";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { CellRect, CourseGrid, courseGrid, staticBlocks } from "shared/daily/layout";
import { DailyRun } from "shared/daily/run";
import { DailyCell } from "shared/net/remotes";
import { debugAllowed } from "shared/fleet/debugGate";
import { ATTR_READY } from "shared/tow/contract";
import { AIRLOCK_MODEL, FIRST_SESSION_ATTR } from "shared/tutorial/airlock";
import { AIRLOCK_PARTS } from "./Airlock";
import { FALLBACK_COURSE_JSON } from "../daily/fallbackCourse";
import {
	logBoltResult,
	logChunkFail,
	logChunkQuit,
	logDailyReject,
	logDailyStage,
	logEconomySource,
	logFunnel,
	logTimeSuspicious,
} from "./Analytics";
import { CHARACTER_GROUP, WRECK_GROUP } from "./World";
import { flag, liveConfig } from "./Flags";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent, runEconomy } from "./RemoteGuard";
import * as Tow from "./Tow";
import * as Leaderboard from "./Leaderboard";
import * as Share from "./Share";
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
/** How often the results hold checks whether it is over (shared/daily/controlsHint resultsHoldOver). */
const HOLD_CHECK_SECONDS = 0.25;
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
	/** BOLT-9's time on this course in ms (shared/daily/bolt9). */
	readonly boltMs: number;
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
	readonly samples: SampleTracker;
	/** Chunks whose time_suspicious was logged; speed flagged once per run. */
	loggedSuspicious: number;
	speedFlagged: boolean;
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
			boltMs: boltTimeMs(read.spec),
			recheckAt: read.retry ? os.clock() + RECHECK_SECONDS : undefined,
		};
		courses.set(date, course);
		publishBoltTime(course);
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

/** Puts the runner's character on a cell and restarts the sample baseline (a server teleport). */
function putBack(player: Player, r: Runner, x: number, y: number): void {
	teleportTo(player, r.course, x, y);
	r.samples.reset(now());
	r.driftSince = undefined;
}

/** Shows BOLT-9's time on today's course to every client (the airlock line quotes it). */
function publishBoltTime(course: Course): void {
	if (course.date !== utcDateKey(os.time())) return;
	Workspace.SetAttribute(DAILY_WORLD_ATTR.boltMs, course.boltMs);
	Workspace.SetAttribute(DAILY_WORLD_ATTR.boltDate, course.date);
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
	Share.setOffer(player, undefined);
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
 * Puts the player into today's run. The airlock (slice 8) and a share-link join (Share, which
 * skips the airlock's seal) call this with viaDebug false; the /daily command with viaDebug true. Yields (spec read, build, character load). Returns why not.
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
	const run = new DailyRun(course.spec, now(), resolveThresholds(liveConfig().antiCheat));
	const runner: Runner = {
		course,
		run,
		stage: 1,
		connections: [],
		ending: false,
		samples: new SampleTracker(),
		loggedSuspicious: 0,
		speedFlagged: false,
	};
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
	runner.samples.reset(now());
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

/** Logs time_suspicious once for every room newly noted by the run. */
function logSuspicious(player: Player, r: Runner): void {
	while (r.loggedSuspicious < r.run.suspicious.size()) {
		r.loggedSuspicious++;
		logTimeSuspicious(player);
	}
}

/** Awards the "Outcalculated BOLT-9" badge once it exists (badgeId 0: nothing yet). */
function awardBadge(player: Player): void {
	if (BOLT9.badgeId === 0) return;
	task.spawn(() => {
		const [ok, err] = pcall(() => {
			if (!BadgeService.UserHasBadgeAsync(player.UserId, BOLT9.badgeId)) BadgeService.AwardBadge(player.UserId, BOLT9.badgeId);
		});
		if (!ok) warn(`[Haulbeam] daily: badge award failed for ${player.UserId}: ${tostring(err)}`);
	});
}

/** Publishes the trail the player's streak stamps have earned (the client draws it on the beam). */
export function publishTrail(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	player.SetAttribute(DAILY_ATTR.trail, wornTrail(normalizeDailyState(data.daily)));
}

type Payout = FinishSettlement;

/**
 * The profile side of a finish: the personal best, and the daily reward if this is the first
 * finish of the course's date. Runs under the player's economy lock; nothing yields.
 */
function payout(player: Player, r: Runner, timeMs: number): Payout {
	const session = Profile.sessionOf(player);
	if (!session) return { bestMs: timeMs, newBest: false, unpaid: "no_profile" };
	const data = session.data();
	const today = dayOfDateKey(utcDateKey(os.time()))!;
	const settled = settleFinish(data, session.frozen(), r.course.date, today, timeMs);
	const reward = settled.reward;
	if (reward !== undefined && reward.scrap > 0) {
		player.SetAttribute(PLAYER_ATTR.scrap, data.scrap);
		logEconomySource(player, SOURCE_DAILY, reward.scrap, data.scrap, r.course.practice ? "practice_day" : "daily_derelict");
	}
	if (reward !== undefined && reward.newStamps.size() > 0) publishTrail(player);
	return settled;
}

const PAYOUT_TRIES = 10;

function onFinished(player: Player, r: Runner): void {
	// Hold the character on the exit for the results: past the last exit there is only the void, and
	// with the run over a fall is no longer put back, so walking on would kill the character and end
	// the results screen within seconds. The character is replaced when the runner goes home.
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	if (root !== undefined && root.IsA("BasePart")) root.Anchored = true;
	logDailyStage(player, "complete", r.stage);
	logFunnel(player, "first_daily_finish");
	logSuspicious(player, r);
	const timeMs = r.run.timeMs() ?? 0;
	const race = boltResult(timeMs, r.course.boltMs);
	logBoltResult(player, race.win, race.deltaBucket);
	if (race.win) awardBadge(player);
	// The economy lock is shared with the economy remotes: wait a moment if one is running.
	let paid: Payout | undefined;
	for (let attempt = 0; attempt < PAYOUT_TRIES && paid === undefined && player.Parent === Players; attempt++) {
		if (attempt > 0) task.wait(0.2);
		runEconomy(player, () => {
			const [ok, result] = pcall(() => payout(player, r, timeMs));
			if (ok) paid = result;
			else {
				warn(`[Haulbeam] daily: payout failed for ${player.UserId}: ${tostring(result)}`);
				paid = { bestMs: timeMs, newBest: false, unpaid: "error" };
			}
		});
	}
	const p: Payout = paid ?? { bestMs: timeMs, newBest: false, unpaid: "busy" };
	// What the results screen may share (slice 16b): read from the profile as saved, never from
	// the payout's bestMs (which is just this run's time when nothing was saved). Only while this
	// run is still the player's: the payout loop can yield, and a Leave or a departure in the
	// meantime has already cleared the offer (it must not be stored again).
	const shareSession = Profile.sessionOf(player);
	const current = runners.get(player) === r && player.Parent === Players;
	const share = !current ? undefined : shareOffer({
		date: r.course.date,
		today: utcDateKey(os.time()),
		practice: r.course.practice,
		noProfile: shareSession === undefined,
		frozen: shareSession !== undefined && shareSession.frozen(),
		speedFlagged: r.speedFlagged,
		suspicious: r.run.suspicious.size() > 0,
		savedBestMs: shareSession !== undefined ? normalizeDailyState(shareSession.data().daily).pb[r.course.date] : undefined,
	});
	if (current) Share.setOffer(player, share);
	const result: RunResult = {
		timeMs,
		parMs: math.floor(r.course.spec.par * STEP_SECONDS * 1000),
		practice: r.course.practice,
		date: r.course.date,
		boltMs: r.course.boltMs,
		beatBolt: race.win,
		bestMs: p.bestMs,
		newBest: p.newBest,
		reward: p.reward,
		unpaid: p.unpaid,
		share,
	};
	fire(player, "finish", result);
	// The results stay up until today's board has arrived and had a moment on screen (the
	// MemoryStore round trip has taken close to 10 s), at least RESULTS_HOLD.min and at most
	// RESULTS_HOLD.max seconds; Leave goes home sooner. No board comes on a Practice Day.
	const finishedAt = os.clock();
	let boardExpected = !r.course.practice;
	let boardAt: number | undefined;
	// Today's board: MemoryStore calls yield, so after the result and off this thread.
	task.spawn(() => {
		// The profile is read here, not from the payout: a busy lock, an error or a player who left
		// skips settleFinish, and its "frozen" would never be set.
		const session = Profile.sessionOf(player);
		const view = Leaderboard.onFinish(
			{
				practice: r.course.practice,
				noProfile: session === undefined,
				frozen: session !== undefined && session.frozen(),
				speedFlagged: r.speedFlagged,
				suspicious: r.run.suspicious.size() > 0,
			},
			{ date: r.course.date, courseHash: r.course.spec.courseHash, userId: player.UserId, name: player.DisplayName, timeMs },
		);
		// Only to this run's results screen; it is gone once the runner is home (the hold keeps it
		// up until the board has come, so a slow round trip still lands on it).
		if (view !== undefined && runners.get(player) === r && player.Parent === Players) fire(player, "board", view);
		if (view === undefined) boardExpected = false;
		else boardAt = os.clock() - finishedAt;
	});
	// Only this run: the player may leave and start another one before the hold ends.
	task.spawn(() => {
		while (runners.get(player) === r && !resultsHoldOver(os.clock() - finishedAt, boardExpected, boardAt)) task.wait(HOLD_CHECK_SECONDS);
		if (runners.get(player) === r) endRun(player, false);
	});
}

function onFail(player: Player, r: Runner, chunkIndex: number): void {
	logChunkFail(player, r.course.spec.chunks[chunkIndex].id);
	const cp = r.run.checkpoint();
	putBack(player, r, cp.x, cp.y);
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
	logSuspicious(player, r);
	if (out.ok) {
		if (out.effect === "advanced") onAdvanced(player, r);
		else if (out.effect === "reset") onFail(player, r, chunkBefore);
		fire(player, "state", r.run.snapshot());
		if (out.effect === "finished") onFinished(player, r);
		return;
	}
	if (out.reset === true) {
		if (out.reason === "too_fast") logDailyReject(player, "too_fast");
		onFail(player, r, chunkBefore);
	} else if (kind === "move" && (out.reason === "blocked" || out.reason === "mechanic_missing" || out.reason === "outside_chunk")) {
		// The character is somewhere the rules do not allow (a race with a gate, or a barrier
		// the client lost): put it back on its cell so the two never disagree for long.
		const here = r.run.cell();
		putBack(player, r, here.x, here.y);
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
		// Anti-cheat sample: the root over a cell this runner may stand in, not above the floor.
		// worldCell puts a cell's centre on whole numbers; the check wants the cell's corner there.
		const th = r.run.thresholds ?? resolveThresholds(undefined);
		const verdict = sampleVerdict(at.x + 0.5, at.y + 0.5, root.Position.Y - COURSE_ORIGIN_Y, (x, y) => r.run.standable(x, y), th);
		const seen = r.samples.observe(verdict, root.Position.X, root.Position.Z, t, th);
		if (seen.speedFlag && !r.speedFlagged) {
			r.speedFlagged = true;
			logDailyReject(player, "speed_flag");
		}
		if (seen.reject !== undefined) {
			logDailyReject(player, seen.reject);
			r.run.resetChunk(t);
			r.run.last = "off_course";
			onFail(player, r, chunk);
			fire(player, "state", r.run.snapshot());
			continue;
		}
		const here = r.run.cell();
		const far = math.abs(at.x - here.x) > DRIFT_CELLS || math.abs(at.y - here.y) > DRIFT_CELLS;
		if (!far) {
			r.driftSince = undefined;
		} else if (r.driftSince === undefined) {
			r.driftSince = t;
		} else if (t - r.driftSince > DRIFT_GRACE_SECONDS) {
			putBack(player, r, here.x, here.y);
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
			if (runners.has(player)) {
				endRun(player, true);
				return;
			}
			// The same feedback as the airlock: the opening line, and a toast when refused.
			fire(player, "entering");
			const why = enter(player, true);
			if (why !== undefined) {
				warn(`[Haulbeam] /daily refused for ${player.UserId}: ${why}`);
				if (player.Parent === Players) fire(player, "refused", why);
			}
		});
	});
	cmd.Parent = TextChatService;
}

/** Name of the airlock door's prompt; the client shows it only while the airlock is open. */
export const AIRLOCK_PROMPT = "EnterDerelict";

/**
 * The airlock's way in: a prompt on its door. The server decides: the player's airlock must be
 * open (enough tows and daily.enabled), which Tutorial publishes as AirlockState.
 */
function airlockPrompt(): void {
	const model = Workspace.FindFirstChild(AIRLOCK_MODEL);
	const door = model?.FindFirstChild(AIRLOCK_PARTS.door);
	if (!door || !door.IsA("BasePart")) {
		warn("[Haulbeam] daily: no airlock door; the Derelict can only be entered with /daily");
		return;
	}
	const prompt = new Instance("ProximityPrompt");
	prompt.Name = AIRLOCK_PROMPT;
	prompt.ActionText = "Enter the Derelict";
	prompt.ObjectText = "Airlock";
	prompt.KeyboardKeyCode = Enum.KeyCode.E;
	prompt.HoldDuration = 0.4;
	prompt.MaxActivationDistance = 12;
	prompt.RequiresLineOfSight = false;
	prompt.Triggered.Connect((player) => {
		if (player.GetAttribute(FIRST_SESSION_ATTR.airlock) !== "open") return;
		if (runners.has(player)) return;
		task.spawn(() => {
			// The client shows "Opening the airlock..." while enter() yields, and a toast if it refuses.
			// Only here: a share-link join's refusal already has its own toast (Share's joinNotice).
			fire(player, "entering");
			const why = enter(player, false);
			if (why !== undefined) {
				warn(`[Haulbeam] airlock entry refused for ${player.UserId}: ${why}`);
				if (player.Parent === Players) fire(player, "refused", why);
			}
		});
	});
	prompt.Parent = door;
}

/**
 * Keeps the airlock's BOLT-9 time current without building anything: once a minute, if today's
 * time is not shown yet, read today's spec (one try) and show his time on it. A read that fell
 * back to the Practice Day course is shown too, and read again on the next pass.
 */
function boltTimeLoop(): void {
	let shownFrom: "spec" | "fallback" | undefined;
	let shownDate = "";
	for (;;) {
		const today = utcDateKey(os.time());
		if (today !== shownDate) shownFrom = undefined;
		if (flag("daily.enabled") && shownFrom !== "spec") {
			const built = courses.get(today);
			if (built && !built.practice) {
				publishBoltTime(built);
				shownFrom = "spec";
				shownDate = today;
			} else {
				const [ok, read] = pcall(() => readSpec(today, 1));
				if (ok && utcDateKey(os.time()) === today) {
					Workspace.SetAttribute(DAILY_WORLD_ATTR.boltMs, boltTimeMs(read.spec));
					Workspace.SetAttribute(DAILY_WORLD_ATTR.boltDate, today);
					shownFrom = read.practice ? "fallback" : "spec";
					shownDate = today;
				}
			}
		}
		task.wait(60);
	}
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
	airlockPrompt();
	// A share-link joiner (Share) enters like the airlock does: same checks, same run, same rewards.
	Share.setEnterRun((player) => enter(player, false));
	Profile.onLoad(publishTrail);
	task.spawn(boltTimeLoop);
}
