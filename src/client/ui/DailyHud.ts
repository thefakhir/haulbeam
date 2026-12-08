// The Daily Derelict HUD: run timer, room and stage, a Practice Day tag, the last refusal, Reset
// and Leave buttons, the finish card, and the TEST-only debug overlay (chunk ids and the
// runner's logical state), shown only when the server set the DailyDebug attribute.
//
// Placement, in the main HUD's coordinates (IgnoreGuiInset off): the Scrap counter keeps the top
// centre to y 72, so the run panel sits under it (the towing band is empty in a run; the Drive
// meter and the first-session guide step aside while DailyRunning is set). The menu rail keeps the
// left edge, so the debug overlay goes bottom right, above Reset and Leave. A menu panel opened
// during the run covers the top centre, so the run panel and the debug overlay step aside while a
// menu is open (as the Drive meter does); the finish card is narrow enough to clear the rail.
import { Players, RunService, Workspace } from "@rbxts/services";
import { CourseSpec } from "@haulbeam/seeded-chunk-grid";
import { DAILY_ATTR, REFUSAL_TEXT, RunResult, RunSnapshot } from "shared/daily/contract";
import { formatRunTime } from "shared/daily/format";
import { onMenuChange } from "./MenuRail";
import { COLORS, uiFont } from "./theme";

/** Top of the run panel: under the Scrap counter (y 8, 64 tall) with a gap. */
const TOP_Y = 80;

export interface DailyHud {
	begin(spec: CourseSpec, practice: boolean): void;
	apply(snapshot: RunSnapshot): void;
	finish(result: RunResult): void;
	end(): void;
}

function label(name: string, parent: Instance, size: UDim2, pos: UDim2, textSize: number): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.Size = size;
	l.Position = pos;
	l.BackgroundTransparency = 1;
	l.TextColor3 = COLORS.textPrimary;
	l.FontFace = uiFont(Enum.FontWeight.Bold);
	l.TextSize = textSize;
	l.Text = "";
	l.Parent = parent;
	return l;
}

function button(name: string, text: string, parent: Instance, pos: UDim2, onClick: () => void): TextButton {
	const b = new Instance("TextButton");
	b.Name = name;
	b.Size = UDim2.fromOffset(120, 40);
	b.Position = pos;
	b.BackgroundColor3 = COLORS.surface2;
	b.TextColor3 = COLORS.textPrimary;
	b.FontFace = uiFont(Enum.FontWeight.Bold);
	b.TextSize = 18;
	b.Text = text;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 10);
	corner.Parent = b;
	b.Activated.Connect(onClick);
	b.Parent = parent;
	return b;
}

export function createDailyHud(onReset: () => void, onLeave: () => void): DailyHud {
	let gui: ScreenGui | undefined;
	let timer: TextLabel | undefined;
	let room: TextLabel | undefined;
	let message: TextLabel | undefined;
	let debugText: TextLabel | undefined;
	let spec: CourseSpec | undefined;
	let snap: RunSnapshot | undefined;
	let finishedMs: number | undefined;
	let conn: RBXScriptConnection | undefined;
	let top: Frame | undefined;
	let menuOpen = false;

	function stepAside() {
		if (top) top.Visible = !menuOpen;
		if (debugText) debugText.Visible = !menuOpen;
	}
	onMenuChange((id) => {
		menuOpen = id !== undefined;
		stepAside();
	});

	function teardown() {
		conn?.Disconnect();
		conn = undefined;
		gui?.Destroy();
		gui = undefined;
		top = undefined;
		debugText = undefined;
		snap = undefined;
		finishedMs = undefined;
	}

	return {
		begin(s, practice) {
			teardown();
			spec = s;
			gui = new Instance("ScreenGui");
			gui.Name = "DailyHud";
			gui.ResetOnSpawn = false;
			gui.IgnoreGuiInset = false;
			top = new Instance("Frame");
			top.Name = "Top";
			top.AnchorPoint = new Vector2(0.5, 0);
			top.Position = new UDim2(0.5, 0, 0, TOP_Y);
			top.Size = UDim2.fromOffset(340, 96);
			top.BackgroundColor3 = COLORS.surface1;
			top.BackgroundTransparency = 0.2;
			const corner = new Instance("UICorner");
			corner.CornerRadius = new UDim(0, 14);
			corner.Parent = top;
			top.Parent = gui;
			timer = label("Timer", top, new UDim2(1, 0, 0, 44), UDim2.fromOffset(0, 4), 36);
			timer.TextColor3 = COLORS.accent;
			room = label("Room", top, new UDim2(1, 0, 0, 22), UDim2.fromOffset(0, 48), 16);
			room.TextColor3 = COLORS.textSecondary;
			const tag = label("Tag", top, new UDim2(1, 0, 0, 20), UDim2.fromOffset(0, 70), 14);
			tag.Text = practice ? "PRACTICE DAY: no leaderboard today" : `DAILY DERELICT #${s.date}`;
			tag.TextColor3 = practice ? COLORS.warn : COLORS.textSecondary;
			message = label("Message", gui, UDim2.fromOffset(600, 28), new UDim2(0.5, -300, 0, TOP_Y + 100), 18);
			message.TextColor3 = COLORS.warn;
			button("Reset", "Reset room", gui, new UDim2(1, -264, 1, -56), onReset);
			button("Leave", "Leave", gui, new UDim2(1, -136, 1, -56), onLeave);
			if (Players.LocalPlayer.GetAttribute(DAILY_ATTR.debug) === true) {
				debugText = label("Debug", gui, UDim2.fromOffset(420, 110), new UDim2(1, -12, 1, -68), 12);
				debugText.AnchorPoint = new Vector2(1, 1);
				debugText.TextXAlignment = Enum.TextXAlignment.Left;
				debugText.TextYAlignment = Enum.TextYAlignment.Bottom;
				debugText.FontFace = Font.fromEnum(Enum.Font.Code);
			}
			stepAside();
			gui.Parent = Players.LocalPlayer.WaitForChild("PlayerGui");
			conn = RunService.RenderStepped.Connect(() => {
				if (!timer || !snap) return;
				const ms = finishedMs ?? (Workspace.GetServerTimeNow() - snap.startedAt) * 1000;
				timer.Text = formatRunTime(ms);
			});
		},
		apply(s) {
			snap = s;
			if (!spec || !room || !message) return;
			const c = spec.chunks[s.chunk];
			room.Text = `Room ${s.chunk + 1}/${spec.chunks.size()}  -  Stage ${c.stage}/4`;
			message.Text = s.last !== "" ? (REFUSAL_TEXT[s.last] ?? "") : "";
			if (debugText) {
				const objects = s.objects.map((o) => `${o.kind}@${o.x},${o.y}${o.held ? " held" : ""}${o.fixed ? " fixed" : ""}`).join("; ");
				debugText.Text =
					`chunk ${s.chunk} ${c.id} ${c.transform} v${c.variant} (${c.pool} d)\n` +
					`cell ${s.x},${s.y}  last "${s.last}"\nobjects ${objects}\nevents ${s.events.join(",")}  needs ${c.required.join(",")}\n` +
					`par ${c.par} floor ${c.floor} course ${spec.courseHash}`;
			}
		},
		finish(result) {
			finishedMs = result.timeMs;
			if (!gui) return;
			const card = label("Finish", gui, UDim2.fromOffset(400, 90), new UDim2(0.5, -200, 0.35, 0), 28);
			card.BackgroundTransparency = 0.15;
			card.BackgroundColor3 = COLORS.surface2;
			card.Text = `Derelict cleared in ${formatRunTime(result.timeMs)}\nPar ${formatRunTime(result.parMs)}${result.practice ? "  (Practice Day)" : ""}`;
		},
		end() {
			teardown();
		},
	};
}
