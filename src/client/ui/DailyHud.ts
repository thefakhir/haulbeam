// The Daily Derelict HUD: run timer, room and stage, a Practice Day tag, the last refusal, Reset
// and Leave buttons, BOLT-9's line and the race standing, the results card (time, BOLT-9's time,
// best, the daily reward or why none was paid), today's board on the results card (slice 16a: the
// runner's rank band and the top 50 in a scrolling list), and the TEST-only debug overlay (chunk
// ids and the runner's logical state), shown only when the server set the DailyDebug attribute.
// Slice 16b: the share buttons ("Share today's Derelict", "Beat my time 3:05") in a row on the
// results card, created only while the server's ShareAllowed attribute is true and destroyed
// when it is not (no Visible toggling).
// Not a menu: it is built when a run starts and destroyed when it ends.
//
// Placement, in the main HUD's coordinates (IgnoreGuiInset off): the Scrap counter keeps the top
// centre to y 72, so the run panel sits under it (the towing band is empty in a run; the Drive
// meter and the first-session guide step aside while DailyRunning is set). The menu rail keeps the
// left edge, so the debug overlay goes bottom right, above Reset and Leave. A menu panel opened
// during the run covers the top centre, so the run panel (with the race standing), BOLT-9's line
// and the debug overlay step aside while a menu is open (as the Drive meter does); the results
// card is narrow enough to clear the rail.
import { GuiService, Players, RunService, Workspace } from "@rbxts/services";
import { CourseSpec } from "@haulbeam/seeded-chunk-grid";
import { DAILY_ATTR, REFUSAL_TEXT, RunResult, RunSnapshot } from "shared/daily/contract";
import { formatRunTime } from "shared/daily/format";
import { resultDetailLines, resultHeadline } from "shared/daily/results";
import { BoardPayload, boardHeadLines, boardRowText } from "shared/daily/board";
import { ShareButton, ShareKind } from "shared/daily/share";
import { onMenuChange } from "./MenuRail";
import { COLORS, uiFont } from "./theme";

/** Top of the run panel: under the Scrap counter (y 8, 64 tall) with a gap. */
const TOP_Y = 80;

export interface DailyHud {
	begin(spec: CourseSpec, practice: boolean): void;
	apply(snapshot: RunSnapshot): void;
	/** The results card; shareButtons are the share row's buttons (none: no row). */
	finish(result: RunResult, shareButtons: ReadonlyArray<ShareButton>): void;
	/** Today's board, added under the results (after finish). */
	board(payload: BoardPayload): void;
	/** The share buttons on the results card (none: the row is emptied). */
	shares(buttons: ReadonlyArray<ShareButton>): void;
	/** The last pressed share button says this until its wait ends (the server refused, or no prompt opened). */
	shareRefused(text: string): void;
	/** BOLT-9 says a line (shown under the timer for a few seconds). */
	say(line: string): void;
	/** The race standing: -1 behind BOLT-9, 0 level, 1 ahead. */
	standing(s: -1 | 0 | 1): void;
	end(): void;
}

const LINE_SECONDS = 5;
/** The results card's width: narrow enough to clear the menu rail on a small screen. */
const RESULTS_W = 400;
/** Where the results card's lines start (under the title, the large time and BOLT-9's time), and their step. */
const CARD_LINES_TOP = 154;
const CARD_LINE_STEP = 28;

/** Long lines shrink to fit the card instead of spilling over its edge, never above their size. */
function fitText(l: TextLabel, maxSize: number) {
	const c = new Instance("UITextSizeConstraint");
	c.MaxTextSize = maxSize;
	c.MinTextSize = 10;
	c.Parent = l;
}

/** Height of the board's scrolling list and of one row. */
const BOARD_LIST_HEIGHT = 156;
const BOARD_ROW_HEIGHT = 22;
/** The smallest scale the results card shrinks to; below it the card scrolls instead. */
const CARD_MIN_SCALE = 0.75;
/** The card's top edge when a short screen moves it up over the finished run's panel. */
const CARD_TOP_SHORT = 8;
/** The results card's top edge (below BOLT-9's line), and the room kept for the buttons below it. */
const CARD_TOP = TOP_Y + 160;
const CARD_BOTTOM_ROOM = 64;
/** The share row on the results card: its height, and how long a pressed button waits. */
const SHARE_ROW_HEIGHT = 48;
const SHARE_COOLDOWN_SECONDS = 5;

/**
 * Fits the results card between its top edge and the Reset and Leave buttons. The card (its Size is
 * its full content) sits in a scrolling view: it scales down to CARD_MIN_SCALE, and on a short
 * screen the view moves up over the finished run's panel; what still does not fit scrolls, so the
 * text never shrinks below readable. Refits when the viewport changes (a phone turned, a resize).
 */
function fitCard(card: Frame): void {
	const gui = card.FindFirstAncestorOfClass("ScreenGui");
	if (!gui) return;
	const found = gui.FindFirstChild("ResultsView");
	let view = found !== undefined && found.IsA("ScrollingFrame") ? found : undefined;
	if (!view) {
		const v = new Instance("ScrollingFrame");
		v.Name = "ResultsView";
		v.AnchorPoint = new Vector2(0.5, 0);
		v.BackgroundTransparency = 1;
		v.BorderSizePixel = 0;
		v.ScrollBarThickness = 6;
		v.ScrollingDirection = Enum.ScrollingDirection.Y;
		// Over the run panel and BOLT-9's line when a short screen moves it up.
		v.ZIndex = 2;
		v.Parent = gui;
		const camera = Workspace.CurrentCamera;
		if (camera) {
			const conn = camera.GetPropertyChangedSignal("ViewportSize").Connect(() => {
				const c = v.FindFirstChild("Results");
				if (c && c.IsA("Frame")) fitCard(c);
			});
			v.Destroying.Connect(() => conn.Disconnect());
		}
		view = v;
	}
	card.AnchorPoint = new Vector2(0, 0);
	card.Position = UDim2.fromOffset(0, 0);
	card.Parent = view;
	// The HUD sits under the top bar inset (IgnoreGuiInset off), so the inset is not room for the card.
	const viewport = (Workspace.CurrentCamera?.ViewportSize.Y ?? 720) - GuiService.GetGuiInset()[0].Y;
	const height = math.max(1, card.Size.Y.Offset);
	const bottom = viewport - CARD_BOTTOM_ROOM;
	// Under BOLT-9's line while the card fits there at CARD_MIN_SCALE; otherwise only as high as needed.
	const top = math.clamp(bottom - height * CARD_MIN_SCALE, CARD_TOP_SHORT, CARD_TOP);
	const room = math.max(bottom - top, 40);
	const scale = math.clamp(room / height, CARD_MIN_SCALE, 1);
	let ui = card.FindFirstChildOfClass("UIScale");
	if (!ui) {
		ui = new Instance("UIScale");
		ui.Parent = card;
	}
	ui.Scale = scale;
	view.Position = new UDim2(0.5, 0, 0, top);
	view.Size = UDim2.fromOffset(card.Size.X.Offset * scale, math.min(height * scale, room));
	view.CanvasSize = UDim2.fromOffset(0, height * scale);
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

export function createDailyHud(onReset: () => void, onLeave: () => void, onShare: (kind: ShareKind) => void): DailyHud {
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
	let boltLine: TextLabel | undefined;
	let race: TextLabel | undefined;
	let lineSeq = 0;
	let card: Frame | undefined;
	let shareRow: Frame | undefined;
	/** The share button pressed last, while it waits. */
	let pressed: TextButton | undefined;

	/** Fills the share row with these buttons (it is emptied first). */
	function fillShares(buttons: ReadonlyArray<ShareButton>) {
		if (!shareRow) return;
		shareRow.ClearAllChildren();
		const n = buttons.size();
		if (n === 0) return;
		const gap = 8;
		buttons.forEach((spec, i) => {
			const b = new Instance("TextButton");
			b.Name = spec.kind === "time" ? "ShareTime" : "ShareToday";
			b.AnchorPoint = new Vector2(0, 0.5);
			b.Size = new UDim2(1 / n, -gap, 0, 38);
			b.Position = new UDim2(i / n, gap / 2, 0.5, 0);
			b.BackgroundColor3 = spec.kind === "time" ? COLORS.accent : COLORS.surface1;
			b.TextColor3 = spec.kind === "time" ? COLORS.surface1 : COLORS.textPrimary;
			b.FontFace = uiFont(Enum.FontWeight.Bold);
			b.TextSize = 17;
			// Two buttons share a narrow card: a long label shrinks to fit rather than spill.
			b.TextScaled = true;
			const fit = new Instance("UITextSizeConstraint");
			fit.MaxTextSize = 17;
			fit.MinTextSize = 10;
			fit.Parent = b;
			b.Text = spec.label;
			const corner = new Instance("UICorner");
			corner.CornerRadius = new UDim(0, 10);
			corner.Parent = b;
			let waiting = false;
			b.Activated.Connect(() => {
				if (waiting) return;
				waiting = true;
				b.AutoButtonColor = false;
				b.Text = "Opening share...";
				pressed = b;
				onShare(spec.kind);
				task.delay(SHARE_COOLDOWN_SECONDS, () => {
					waiting = false;
					if (pressed === b) pressed = undefined;
					if (b.Parent !== undefined) {
						b.AutoButtonColor = true;
						b.Text = spec.label;
					}
				});
			});
			b.Parent = shareRow;
		});
	}

	function stepAside() {
		if (top) top.Visible = !menuOpen;
		if (debugText) debugText.Visible = !menuOpen;
		if (boltLine) boltLine.Visible = !menuOpen;
	}
	onMenuChange((id) => {
		menuOpen = id !== undefined;
		stepAside();
	});

	function teardown() {
		card = undefined;
		shareRow = undefined;
		pressed = undefined;
		conn?.Disconnect();
		conn = undefined;
		gui?.Destroy();
		gui = undefined;
		top = undefined;
		debugText = undefined;
		snap = undefined;
		finishedMs = undefined;
		boltLine = undefined;
		race = undefined;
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
			race = label("Race", top, new UDim2(1, -16, 0, 18), UDim2.fromOffset(8, 4), 14);
			race.TextXAlignment = Enum.TextXAlignment.Right;
			race.TextColor3 = COLORS.textSecondary;
			boltLine = label("BoltLine", gui, UDim2.fromOffset(600, 28), new UDim2(0.5, -300, 0, TOP_Y + 130), 18);
			boltLine.TextColor3 = Color3.fromHex("#FF6B2C");
			boltLine.TextWrapped = true;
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
		finish(result, shareButtons) {
			finishedMs = result.timeMs;
			if (!gui) return;
			// Readable at phone size (the visibility pass): the time in large type on its own row,
			// BOLT-9's time and the gap under it, then the other lines at 20 px in the primary text
			// colour, on an opaque card with an accent edge.
			const head = resultHeadline(result);
			const lines = resultDetailLines(result);
			card?.Destroy();
			const c = new Instance("Frame");
			card = c;
			c.Name = "Results";
			c.AnchorPoint = new Vector2(0.5, 0);
			c.Position = new UDim2(0.5, 0, 0, CARD_TOP);
			c.Size = UDim2.fromOffset(RESULTS_W, CARD_LINES_TOP + lines.size() * CARD_LINE_STEP + 10);
			c.BackgroundColor3 = COLORS.surface1;
			c.BackgroundTransparency = 0.02;
			const corner = new Instance("UICorner");
			corner.CornerRadius = new UDim(0, 14);
			corner.Parent = c;
			const edge = new Instance("UIStroke");
			edge.Color = result.beatBolt ? COLORS.success : COLORS.accent;
			edge.Thickness = 2;
			edge.Transparency = 0.2;
			edge.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
			edge.Parent = c;
			c.Parent = gui;
			const title = label("Title", c, new UDim2(1, -24, 0, 40), UDim2.fromOffset(12, 8), 28);
			title.TextScaled = true;
			fitText(title, 28);
			title.Text = result.beatBolt ? "YOU OUTCALCULATED BOLT-9" : "BOLT-9 WINS THIS ONE";
			title.TextColor3 = result.beatBolt ? COLORS.success : Color3.fromHex("#FF8A4C");
			const time = label("Time", c, new UDim2(1, -24, 0, 64), UDim2.fromOffset(12, 50), 60);
			time.FontFace = uiFont(Enum.FontWeight.Heavy);
			time.Text = head.time;
			time.TextColor3 = COLORS.accent;
			const versus = label("Versus", c, new UDim2(1, -24, 0, 30), UDim2.fromOffset(12, 116), 24);
			versus.TextScaled = true;
			fitText(versus, 24);
			versus.Text = head.versus;
			versus.TextColor3 = head.ahead ? COLORS.success : Color3.fromHex("#FFB088");
			lines.forEach((text, i) => {
				const l = label(`Line${i}`, c, new UDim2(1, -24, 0, CARD_LINE_STEP - 2), UDim2.fromOffset(12, CARD_LINES_TOP + i * CARD_LINE_STEP), 20);
				l.Text = text;
				l.TextScaled = true;
				fitText(l, 20);
				l.TextColor3 = COLORS.textPrimary;
			});
			// The share row sits under the lines, before the board (which goes under the card's
			// current height). It is made only when there are buttons at the finish; the gate is
			// settled long before a run ends, so it does not appear later on.
			shareRow = undefined;
			if (shareButtons.size() > 0) {
				const row = new Instance("Frame");
				row.Name = "Share";
				row.BackgroundTransparency = 1;
				row.Position = UDim2.fromOffset(12, c.Size.Y.Offset);
				row.Size = new UDim2(1, -24, 0, SHARE_ROW_HEIGHT);
				row.Parent = c;
				shareRow = row;
				c.Size = UDim2.fromOffset(c.Size.X.Offset, c.Size.Y.Offset + SHARE_ROW_HEIGHT);
				fillShares(shareButtons);
			}
			fitCard(c);
		},
		board(p) {
			if (!card || card.FindFirstChild("Board")) return;
			const heads = boardHeadLines(p);
			const top = card.Size.Y.Offset;
			const section = new Instance("Frame");
			section.Name = "Board";
			section.BackgroundTransparency = 1;
			section.Position = UDim2.fromOffset(12, top);
			const listHeight = p.top.size() > 0 ? BOARD_LIST_HEIGHT : 0;
			section.Size = new UDim2(1, -24, 0, heads.size() * 24 + listHeight + 8);
			section.Parent = card;
			heads.forEach((text, i) => {
				const l = label(`Head${i}`, section, new UDim2(1, 0, 0, 22), UDim2.fromOffset(0, i * 24), 18);
				l.Text = text;
				l.TextScaled = true;
				fitText(l, 18);
				l.TextColor3 = i === heads.size() - 1 ? COLORS.accent : COLORS.textSecondary;
			});
			if (listHeight > 0) {
				const list = new Instance("ScrollingFrame");
				list.Name = "Top";
				list.Position = UDim2.fromOffset(0, heads.size() * 24 + 4);
				list.Size = new UDim2(1, 0, 0, listHeight);
				list.BackgroundColor3 = COLORS.surface1;
				list.BackgroundTransparency = 0.3;
				list.BorderSizePixel = 0;
				list.ScrollBarThickness = 6;
				list.CanvasSize = UDim2.fromOffset(0, p.top.size() * BOARD_ROW_HEIGHT + 4);
				list.Parent = section;
				const me = Players.LocalPlayer.UserId;
				p.top.forEach((row, i) => {
					const l = label(`Row${i + 1}`, list, new UDim2(1, -16, 0, BOARD_ROW_HEIGHT), UDim2.fromOffset(8, 2 + i * BOARD_ROW_HEIGHT), 16);
					l.TextXAlignment = Enum.TextXAlignment.Left;
					l.FontFace = uiFont(row.u === me ? Enum.FontWeight.Bold : Enum.FontWeight.Regular);
					l.TextColor3 = row.u === me ? COLORS.accent : COLORS.textPrimary;
					l.Text = boardRowText(i + 1, row.n, row.t);
					l.TextScaled = true;
					fitText(l, 16);
				});
			}
			card.Size = UDim2.fromOffset(card.Size.X.Offset, top + section.Size.Y.Offset);
			fitCard(card);
		},
		shares(buttons) {
			fillShares(buttons);
		},
		shareRefused(text) {
			if (pressed !== undefined && pressed.Parent !== undefined) pressed.Text = text;
		},
		say(line) {
			if (!boltLine) return;
			lineSeq++;
			const mine = lineSeq;
			boltLine.Text = `BOLT-9: ${line}`;
			task.delay(LINE_SECONDS, () => {
				if (lineSeq === mine && boltLine) boltLine.Text = "";
			});
		},
		standing(s) {
			if (!race) return;
			race.Text = s > 0 ? "Ahead of BOLT-9" : s < 0 ? "Behind BOLT-9" : "Level with BOLT-9";
			race.TextColor3 = s > 0 ? COLORS.success : s < 0 ? COLORS.warn : COLORS.textSecondary;
		},
		end() {
			teardown();
		},
	};
}
