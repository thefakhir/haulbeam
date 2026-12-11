// Daily Derelict client (slice 14): wires the remotes to DailyLocalWorld (this runner's crates,
// gates, bridges and lasers), DailyInput (cell intents, grab and place) and the HUD.
// Slice 15: BOLT-9 runs beside the runner (Bolt9Ghost, on the run's clock), says his lines as the
// race standing changes, and the results card shows the race and the daily reward.
// Slice 16a: today's board (top 50 and the rank band) arrives as a "board" event after the finish.
// Slice 16b: the share buttons on the results card, from the server's offer in the result
// (RunResult.share) and only while the server's ShareAllowed attribute is true; a press asks the
// server (DailyShare), which opens the share-link sheet. If the server could not, it sends the
// launch data back ("share") and this opens the friend-invite prompt; if it refused
// ("shareRefused"), or no invite prompt opened, the pressed button says so.
// The airlock: "Opening the airlock..." from the server's "entering" until the run starts, and a
// toast with the reason when it refuses ("refused", shared/daily/controlsHint airlockRefusalText).
import { HttpService, Players, ReplicatedStorage, RunService, SocialService, TweenService, Workspace } from "@rbxts/services";
import { CourseSpec, decodeCourseSpec } from "@haulbeam/seeded-chunk-grid";
import { RaceTracker, boltLine, standing, streakLine } from "shared/daily/bolt9";
import { RunResult, RunSnapshot, StartPayload } from "shared/daily/contract";
import { isBoardPayload } from "shared/daily/board";
import { AIRLOCK_OPENING_SECONDS, AIRLOCK_OPENING_TEXT, AIRLOCK_TOAST_SECONDS, airlockRefusalText } from "shared/daily/controlsHint";
import { MAX_LAUNCH_DATA, SHARE_ATTR, shareButtons, shareRefusalText } from "shared/daily/share";

/** The friend-invite prompt with the server's launch data (the share-link sheet's fallback). */
function promptInvite(launchData: string, onFail: () => void): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		const [canOk, can] = pcall(() => SocialService.CanSendGameInviteAsync(player));
		if (!canOk || can !== true) {
			onFail();
			return;
		}
		const options = new Instance("ExperienceInviteOptions");
		options.LaunchData = launchData;
		options.PromptMessage = "Race me through today's Daily Derelict";
		const [ok, err] = pcall(() => SocialService.PromptGameInvite(player, options));
		if (!ok) {
			warn(`[Haulbeam] invite prompt failed: ${tostring(err)}`);
			onFail();
		}
	});
}
import { createBolt9Ghost } from "./controllers/Bolt9Ghost";
import { isLite } from "client/settings/lite";

const CHIP_SECONDS = 5;

/**
 * The Derelict Signal, made visible: the data chip rises and spins beside the runner for a few
 * seconds after a finish that earned it. The uploaded collectible_data_chip mesh, or (no mesh,
 * or Lite) a small Echo-coloured plate.
 */
function showDataChip(): void {
	const root = Players.LocalPlayer.Character?.FindFirstChild("HumanoidRootPart");
	if (!root || !root.IsA("BasePart")) return;
	const t = ReplicatedStorage.FindFirstChild("HaulbeamArt")?.FindFirstChild("collectible_data_chip");
	let model: Model;
	if (!isLite() && t !== undefined && t.IsA("Model") && t.GetAttribute("Fallback") !== true) {
		model = t.Clone();
	} else {
		model = new Instance("Model");
		const p = new Instance("Part");
		p.Size = new Vector3(1.2, 0.2, 1.2);
		p.Color = Color3.fromHex("#8CFFF0");
		p.Material = isLite() ? Enum.Material.SmoothPlastic : Enum.Material.Neon;
		p.Parent = model;
		model.PrimaryPart = p;
	}
	model.Name = "DerelictSignalChip";
	for (const d of model.GetDescendants()) {
		if (d.IsA("BasePart")) {
			d.Anchored = true;
			d.CanCollide = false;
			d.CanQuery = false;
			d.CanTouch = false;
			d.CastShadow = false;
		}
	}
	const base = root.CFrame.mul(new CFrame(2.5, 1, -1));
	model.PivotTo(base);
	model.Parent = Workspace;
	const spin = new Instance("NumberValue");
	spin.Changed.Connect((v) => model.PivotTo(base.mul(new CFrame(0, v / 360, 0)).mul(CFrame.Angles(0, math.rad(v), 0))));
	TweenService.Create(spin, new TweenInfo(CHIP_SECONDS, Enum.EasingStyle.Sine), { Value: 720 }).Play();
	task.delay(CHIP_SECONDS, () => {
		spin.Destroy();
		model.Destroy();
	});
}
import { startDailyInput } from "./controllers/DailyInput";
import { createDailyLocalWorld } from "./controllers/DailyLocalWorld";
import { createDailyNet } from "./net/dailyNet";
import { createDailyHud } from "./ui/DailyHud";

export function startDailyClient(): void {
	const net = createDailyNet();
	const world = createDailyLocalWorld();
	const input = startDailyInput(net, world);
	const hud = createDailyHud(
		() => net.send("reset", 0, 0),
		() => net.send("leave", 0, 0),
		(kind) => net.share(kind),
	);
	/** The server's share offer for the shown results (RunResult.share), while the results card shows. */
	let shown: unknown;
	const allowedNow = () => Players.LocalPlayer.GetAttribute(SHARE_ATTR.allowed);
	Players.LocalPlayer.GetAttributeChangedSignal(SHARE_ATTR.allowed).Connect(() => {
		if (shown !== undefined) hud.shares(shareButtons(allowedNow(), shown));
	});
	const ghost = createBolt9Ghost();
	let course: { spec: CourseSpec; slot: number } | undefined;
	let snap: RunSnapshot | undefined;
	let finished = false;
	let tracker = new RaceTracker();
	let raceConn: RBXScriptConnection | undefined;
	let acc = 0;
	const stopRace = () => {
		raceConn?.Disconnect();
		raceConn = undefined;
	};
	const raceTick = () => {
		const tl = ghost.timeline();
		if (!tl || !snap || !course) return;
		const now = standing(tl, snap.chunk, finished, Workspace.GetServerTimeNow() - snap.startedAt);
		hud.standing(now);
		const due = tracker.update(now);
		if (due !== undefined && !finished) hud.say(boltLine(due, course.spec.date, snap.chunk));
	};
	net.onEvent((kind, payload) => {
		if (kind === "start") {
			hud.clearNotice(AIRLOCK_OPENING_TEXT);
			const p = payload as StartPayload;
			if (!typeIs(p, "table") || !typeIs(p.json, "string") || !typeIs(p.slot, "number")) return;
			const [ok, raw] = pcall(() => HttpService.JSONDecode(p.json));
			const decoded = ok ? decodeCourseSpec(raw) : undefined;
			if (!decoded || !decoded.ok) {
				warn("[Haulbeam] the Daily Derelict course did not decode on the client");
				return;
			}
			world.load(decoded.spec, p.slot);
			input.begin(p.slot);
			hud.begin(decoded.spec, p.practice === true);
			course = { spec: decoded.spec, slot: p.slot };
			shown = undefined;
			snap = undefined;
			finished = false;
			tracker = new RaceTracker();
			ghost.clear();
			stopRace();
		} else if (kind === "state") {
			const s = payload as RunSnapshot;
			if (!typeIs(s, "table")) return;
			world.apply(s);
			input.apply(s);
			hud.apply(s);
			const first = snap === undefined;
			snap = s;
			if (first && course) {
				// The first state carries the run's start time: BOLT-9 starts on the same clock.
				ghost.begin(course.spec, course.slot, s.startedAt);
				hud.say(boltLine("start", course.spec.date));
				acc = 0;
				raceConn = RunService.Heartbeat.Connect((dt) => {
					acc += dt;
					if (acc < 0.5) return;
					acc = 0;
					raceTick();
				});
			}
		} else if (kind === "finish") {
			const r = payload as RunResult;
			finished = true;
			stopRace();
			if (typeIs(r, "table")) {
				// The buttons show only what the server will share (it decided the offer at the finish).
				shown = r.share;
				hud.finish(r, shareButtons(allowedNow(), shown));
				hud.standing(r.beatBolt ? 1 : -1);
				const date = course?.spec.date ?? r.date;
				// His win when the runner lost, his loss when they beat him.
				let line = boltLine(r.beatBolt ? "loss" : "win", date);
				const stamps = r.reward?.newStamps;
				if (typeIs(stamps, "table") && stamps.size() > 0) line = streakLine(stamps[stamps.size() - 1]) ?? line;
				hud.say(line);
				if (r.reward?.signal === true) showDataChip();
			}
			input.end();
		} else if (kind === "board") {
			// Today's leaderboard under the results (slice 16a); a payload that does not check out is dropped.
			if (isBoardPayload(payload)) hud.board(payload);
		} else if (kind === "share") {
			// The server could not open the share-link sheet: the invite prompt, only while still allowed.
			if (typeIs(payload, "string") && payload.size() <= MAX_LAUNCH_DATA && allowedNow() === true)
				promptInvite(payload, () => hud.shareRefused(shareRefusalText(undefined)));
		} else if (kind === "shareRefused") {
			// The server refused the request: the pressed button says why.
			hud.shareRefused(shareRefusalText(payload));
		} else if (kind === "entering") {
			hud.notice(AIRLOCK_OPENING_TEXT, AIRLOCK_OPENING_SECONDS);
		} else if (kind === "refused") {
			const text = airlockRefusalText(payload);
			if (text !== undefined) hud.notice(text, AIRLOCK_TOAST_SECONDS);
			else hud.clearNotice(AIRLOCK_OPENING_TEXT);
		} else if (kind === "ended") {
			shown = undefined;
			input.end();
			world.clear();
			hud.end();
			ghost.clear();
			stopRace();
			course = undefined;
			snap = undefined;
		}
	});
}
