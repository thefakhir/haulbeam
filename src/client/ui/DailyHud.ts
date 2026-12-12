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
// and the debug overlay step aside while a menu is open (as the Drive meter does).
// The results card (the legibility pass): when it comes up, the run panel, BOLT-9's line, the
// debug overlay, the refusal line and the Reset button go away, a dim covers the whole view (the
// top bar inset too, darker at the top where the course ends in the void) and the 3D view behind
// it blurs (not in Lite), so nothing shows through or around the card. The card is centred and
// scaled by shared/daily/resultsLayout, with today's board under the results or beside them.
// When the card is wide enough to reach under the menu rail (a phone held sideways), the rail
// hides while the card is up (MenuRail.setRailHidden) and comes back when the HUD goes. The
// rare-catch feed steps aside while the dim is up (ui/RareFeed looks for ResultsScrim).
// First run (shared/daily/controlsHint): the run panel has a one-line controls hint for the
// runner's input in the first room until the first grab, and the "way on is sealed" refusal ends
// with it. Reset and Leave are 44 px tall and kept clear of the touch jump and Grab buttons. On a
// run that gets today's board, the board's place on the results card is kept from the start
// ("Loading today's board...") and filled when the board comes, so the share row never moves
// under a finger. On touch the share buttons are tall enough to stay 44 px on screen at the card's
// smallest scale, and the results view scrolls only when the card does not fit (a scrolling frame
// can take a tap as the start of a scroll). The airlock notice ("Opening the airlock...", or why it was refused) is a
// toast of its own, shown with no run too.
import { GuiService, Players, RunService, UserInputService, Workspace } from "@rbxts/services";
import { isLite } from "client/settings/lite";
import { CourseSpec } from "@haulbeam/seeded-chunk-grid";
import { DAILY_ATTR, RunResult, RunSnapshot } from "shared/daily/contract";
import { HintInput, controlsHint, hintShown, refusalLine, runButtons } from "shared/daily/controlsHint";
import { formatRunTime } from "shared/daily/format";
import { resultDetailLines, resultHeadline } from "shared/daily/results";
import { BoardPayload, boardHeadLines, boardRowText } from "shared/daily/board";
import { ShareButton, ShareKind } from "shared/daily/share";
import { RESULTS_LAYOUT, resultsLayout } from "shared/daily/resultsLayout";
import { onMenuChange, setRailHidden } from "./MenuRail";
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
	/** A short notice at the top centre, with or without a run (the airlock); replaces the last one. */
	notice(text: string, seconds: number): void;
	/** Takes the notice down, if it still says this (the run started). */
	clearNotice(text: string): void;
	/** BOLT-9 says a line (shown under the timer for a few seconds). */
	say(line: string): void;
	/** The race standing: -1 behind BOLT-9, 0 level, 1 ahead. */
	standing(s: -1 | 0 | 1): void;
	end(): void;
}

const LINE_SECONDS = 5;
/** The results column's width (the card is wider with today's board beside it). */
const RESULTS_W = RESULTS_LAYOUT.cardW;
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

/** The run panel's height, with the controls hint line and without it. */
const PANEL_H = 96;
const PANEL_HINT_H = 118;
/** The refusal line and BOLT-9's line under the run panel (its height with the hint). */
const MESSAGE_Y = TOP_Y + PANEL_HINT_H + 4;
const BOLT_LINE_Y = MESSAGE_Y + 44;
/** The board's heading lines at most (a "not posted" line and the rank band). */
const BOARD_MAX_HEADS = 2;

/** The runner's input, for the controls hint and the touch layout (UserInputService.PreferredInput). */
function inputKind(): HintInput {
	const p = UserInputService.PreferredInput;
	if (p === Enum.PreferredInput.Touch) return "touch";
	if (p === Enum.PreferredInput.Gamepad) return "gamepad";
	return "keyboard";
}

/** Height of the board's scrolling list and of one row. */
const BOARD_LIST_HEIGHT = 156;
/** The board's place kept at the finish: its heading lines and its list at their largest. */
const BOARD_KEPT_HEADS_H = BOARD_MAX_HEADS * 24 + 4;
const BOARD_KEPT_LIST_H = BOARD_LIST_HEIGHT + 4;
const BOARD_ROW_HEIGHT = RESULTS_LAYOUT.rowH;
/** The share row on the results card: its height and its buttons' height, and how long a pressed button waits. */
const SHARE_ROW_HEIGHT = 48;
const SHARE_BUTTON_HEIGHT = 38;
/**
 * On touch the card can be scaled down to RESULTS_LAYOUT.minScale (0.7), so the share buttons are
 * made tall enough to stay at least 44 px on screen there (63 x 0.7 = 44.1), in a row to match.
 */
const SHARE_TOUCH_MIN_PX = 44;
const SHARE_TOUCH_BUTTON_HEIGHT = math.ceil(SHARE_TOUCH_MIN_PX / RESULTS_LAYOUT.minScale);
const SHARE_TOUCH_ROW_HEIGHT = SHARE_TOUCH_BUTTON_HEIGHT + 1;
/**
 * The gap between the last line and the share row is 10 px; on touch it is cut to 1 px when the
 * taller row would otherwise make the card scroll (a phone held sideways, above the Leave band).
 */
const SHARE_TOUCH_TRIM = 9;
const SHARE_COOLDOWN_SECONDS = 5;

/** The dim behind the results card: the page background, darker at the top than at the bottom. */
const SCRIM_TOP = 0.12;
const SCRIM_BOTTOM = 0.4;
/** The blur on the 3D view behind the results card (none in Lite). */
const RESULTS_BLUR = 12;

/** The HUD's size in pixels: the viewport under the top bar inset (IgnoreGuiInset is off). */
function hudSize(): Vector2 {
	const viewport = Workspace.CurrentCamera?.ViewportSize ?? new Vector2(1280, 720);
	return new Vector2(viewport.X, viewport.Y - GuiService.GetGuiInset()[0].Y);
}

/**
 * The dim over the whole view while the results card is up: a frame from the very top of the
 * screen (it reaches up over the top bar inset) under every other piece of this HUD.
 */
function scrim(gui: ScreenGui): Frame {
	const inset = GuiService.GetGuiInset()[0].Y;
	const f = new Instance("Frame");
	f.Name = "ResultsScrim";
	f.Position = UDim2.fromOffset(0, -inset);
	f.Size = new UDim2(1, 0, 1, inset);
	f.BackgroundColor3 = COLORS.bg;
	f.BackgroundTransparency = 0;
	f.BorderSizePixel = 0;
	f.ZIndex = 0;
	f.Active = false;
	const fade = new Instance("UIGradient");
	fade.Rotation = 90;
	fade.Transparency = new NumberSequence(SCRIM_TOP, SCRIM_BOTTOM);
	fade.Parent = f;
	f.Parent = gui;
	return f;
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

function button(name: string, text: string, parent: Instance, onClick: () => void): TextButton {
	const b = new Instance("TextButton");
	b.Name = name;
	b.Size = UDim2.fromOffset(120, 44);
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
	/** The results card's own height (title to share row), and its board pieces once they come. */
	let resultsH = 0;
	let boardSection: Frame | undefined;
	let boardList: ScrollingFrame | undefined;
	let boardHeadsH = 0;
	let boardListH = 0;
	/** True once the run has finished: the run HUD has gone and the results card is up. */
	let finished = false;
	/** True while this HUD has hidden the menu rail for a wide results card. */
	let railHidden = false;
	let resetButton: TextButton | undefined;
	let blur: BlurEffect | undefined;
	let resizeConn: RBXScriptConnection | undefined;
	/** The share button pressed last, while it waits. */
	let pressed: TextButton | undefined;
	let leaveButton: TextButton | undefined;
	let hintLabel: TextLabel | undefined;
	/** True once the runner has grabbed something this run (the controls hint goes). */
	let grabbed = false;
	let kind: HintInput = inputKind();
	let layoutConn: RBXScriptConnection | undefined;
	/** True while the board's place on the results card waits for today's board. */
	let boardPending = false;
	let noticeGui: ScreenGui | undefined;
	let noticeSeq = 0;
	/** The share buttons' height, fixed when the share row is built (refills keep it). */
	let shareButtonH = SHARE_BUTTON_HEIGHT;

	/** Reset and Leave clear of the touch controls (shared/daily/controlsHint runButtons). */
	function placeButtons() {
		const size = hudSize();
		const touch = kind === "touch";
		const lay = runButtons(size.X, size.Y, touch);
		if (resetButton) resetButton.Position = UDim2.fromOffset(lay.reset.x, lay.reset.y);
		if (leaveButton) {
			const at = finished ? lay.leaveResults : lay.leave;
			leaveButton.Position = UDim2.fromOffset(at.x, at.y);
		}
		// The refusal line and BOLT-9's line keep clear of the buttons beside them.
		const left = math.min(lay.reset.x, lay.leave.x);
		const w = touch && left > size.X / 2 ? math.min(600, 2 * (left - size.X / 2) - 16) : math.min(600, size.X - 24);
		if (message) {
			message.Size = UDim2.fromOffset(w, 40);
			message.Position = new UDim2(0.5, -w / 2, 0, MESSAGE_Y);
		}
		if (boltLine) {
			boltLine.Size = UDim2.fromOffset(w, 28);
			boltLine.Position = new UDim2(0.5, -w / 2, 0, BOLT_LINE_Y);
		}
	}

	/** The controls hint on the run panel, and the panel's height with or without it. */
	function showHint() {
		if (!top || !hintLabel) return;
		const on = snap !== undefined && hintShown(snap.chunk, grabbed) && !finished;
		hintLabel.Text = on ? controlsHint(kind) : "";
		top.Size = UDim2.fromOffset(340, on ? PANEL_HINT_H : PANEL_H);
	}

	function showMessage() {
		if (!message) return;
		message.Text = snap !== undefined && !finished ? refusalLine(snap.last, kind) : "";
	}

	UserInputService.GetPropertyChangedSignal("PreferredInput").Connect(() => {
		kind = inputKind();
		placeButtons();
		showHint();
		showMessage();
	});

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
			b.Size = new UDim2(1 / n, -gap, 0, shareButtonH);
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
		// Out of the way while a menu is open, and for good once the results card is up.
		if (top) top.Visible = !menuOpen && !finished;
		if (debugText) debugText.Visible = !menuOpen && !finished;
		if (boltLine) boltLine.Visible = !menuOpen && !finished;
	}

	/**
	 * Places the results card (shared/daily/resultsLayout): its size and scale, the board under the
	 * results or beside them with its list cut to fit, centred in a scrolling view that scrolls
	 * only when even that does not fit. Again whenever the viewport changes.
	 */
	function layoutCard() {
		if (!gui || !card) return;
		const size = hudSize();
		const lay = resultsLayout({ viewW: size.X, viewH: size.Y, resultsH, boardHeadsH, boardListH });
		// Again on every layout, so turning the phone or resizing the window brings the rail back.
		if (lay.overRail !== railHidden) {
			railHidden = lay.overRail;
			setRailHidden(railHidden);
		}
		const c = card;
		c.Size = UDim2.fromOffset(lay.cardW, lay.cardH);
		if (boardSection) {
			const twoCols = lay.columns === 2;
			boardSection.Position = twoCols ? UDim2.fromOffset(RESULTS_W + RESULTS_LAYOUT.gap, 12) : UDim2.fromOffset(12, resultsH);
			boardSection.Size = UDim2.fromOffset(twoCols ? RESULTS_LAYOUT.boardW - 12 : RESULTS_W - 24, boardHeadsH + lay.listH);
		}
		if (boardList) boardList.Size = new UDim2(1, 0, 0, math.max(0, lay.listH - 4));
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
			v.ZIndex = 2;
			v.Parent = gui;
			view = v;
		}
		c.AnchorPoint = new Vector2(0, 0);
		c.Position = UDim2.fromOffset(0, 0);
		c.Parent = view;
		let ui = c.FindFirstChildOfClass("UIScale");
		if (!ui) {
			ui = new Instance("UIScale");
			ui.Parent = c;
		}
		ui.Scale = lay.scale;
		// A touch on a scrolling frame can be taken as the start of a scroll instead of a tap on the
		// button under it, so the view only scrolls when the card does not fit.
		view.ScrollingEnabled = lay.scroll;
		view.Position = new UDim2(0.5, 0, 0, lay.top);
		view.Size = UDim2.fromOffset(lay.cardW * lay.scale, lay.shownH);
		view.CanvasSize = UDim2.fromOffset(0, lay.cardH * lay.scale);
	}
	onMenuChange((id) => {
		menuOpen = id !== undefined;
		stepAside();
	});

	function teardown() {
		card = undefined;
		shareRow = undefined;
		shareButtonH = SHARE_BUTTON_HEIGHT;
		boardSection = undefined;
		boardList = undefined;
		resultsH = 0;
		boardHeadsH = 0;
		boardListH = 0;
		finished = false;
		if (railHidden) {
			railHidden = false;
			setRailHidden(false);
		}
		resetButton = undefined;
		leaveButton = undefined;
		hintLabel = undefined;
		grabbed = false;
		boardPending = false;
		layoutConn?.Disconnect();
		layoutConn = undefined;
		message = undefined;
		blur?.Destroy();
		blur = undefined;
		resizeConn?.Disconnect();
		resizeConn = undefined;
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
			// Like every other HUD gui: ZIndex orders siblings, and children draw (and take input)
			// above their parent. Under Global the results view (ZIndex 2) sat above the card's
			// ZIndex 1 buttons and could take a tap meant for them.
			gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
			top = new Instance("Frame");
			top.Name = "Top";
			top.AnchorPoint = new Vector2(0.5, 0);
			top.Position = new UDim2(0.5, 0, 0, TOP_Y);
			top.Size = UDim2.fromOffset(340, PANEL_H);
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
			hintLabel = label("Hint", top, new UDim2(1, -16, 0, 20), UDim2.fromOffset(8, 94), 15);
			hintLabel.TextColor3 = COLORS.accent;
			hintLabel.TextScaled = true;
			fitText(hintLabel, 15);
			// Placed by placeButtons (kept clear of Reset and Leave); two lines when the hint is on it.
			message = label("Message", gui, UDim2.fromOffset(600, 40), UDim2.fromOffset(0, MESSAGE_Y), 18);
			message.TextColor3 = COLORS.warn;
			message.TextWrapped = true;
			message.TextScaled = true;
			fitText(message, 18);
			race = label("Race", top, new UDim2(1, -16, 0, 18), UDim2.fromOffset(8, 4), 14);
			race.TextXAlignment = Enum.TextXAlignment.Right;
			race.TextColor3 = COLORS.textSecondary;
			boltLine = label("BoltLine", gui, UDim2.fromOffset(600, 28), UDim2.fromOffset(0, BOLT_LINE_Y), 18);
			boltLine.TextColor3 = Color3.fromHex("#FF6B2C");
			boltLine.TextWrapped = true;
			resetButton = button("Reset", "Reset room", gui, onReset);
			leaveButton = button("Leave", "Leave", gui, onLeave);
			kind = inputKind();
			placeButtons();
			const camera = Workspace.CurrentCamera;
			if (camera) layoutConn = camera.GetPropertyChangedSignal("ViewportSize").Connect(placeButtons);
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
			if (s.objects.some((o) => o.held)) grabbed = true;
			showMessage();
			showHint();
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
			// The run HUD goes: the panel, BOLT-9's line and the debug overlay step aside for good,
			// the refusal line empties and Reset (nothing left to reset) is removed; Leave stays.
			finished = true;
			stepAside();
			if (message) message.Text = "";
			resetButton?.Destroy();
			resetButton = undefined;
			// Leave goes to the bottom band the results card keeps free, drawn above the card.
			if (leaveButton) leaveButton.ZIndex = 3;
			placeButtons();
			if (!gui.FindFirstChild("ResultsScrim")) scrim(gui);
			const camera = Workspace.CurrentCamera;
			if (!isLite() && camera && !blur) {
				blur = new Instance("BlurEffect");
				blur.Name = "DailyResultsBlur";
				blur.Size = RESULTS_BLUR;
				blur.Parent = camera;
			}
			if (camera && !resizeConn) resizeConn = camera.GetPropertyChangedSignal("ViewportSize").Connect(layoutCard);
			card?.Destroy();
			boardSection = undefined;
			boardList = undefined;
			boardHeadsH = 0;
			boardListH = 0;
			boardPending = false;
			const c = new Instance("Frame");
			card = c;
			c.Name = "Results";
			c.AnchorPoint = new Vector2(0.5, 0);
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
			const title = label("Title", c, UDim2.fromOffset(RESULTS_W - 24, 40), UDim2.fromOffset(12, 8), 28);
			title.TextScaled = true;
			fitText(title, 28);
			title.Text = result.beatBolt ? "YOU OUTCALCULATED BOLT-9" : "BOLT-9 WINS THIS ONE";
			title.TextColor3 = result.beatBolt ? COLORS.success : Color3.fromHex("#FF8A4C");
			const time = label("Time", c, UDim2.fromOffset(RESULTS_W - 24, 64), UDim2.fromOffset(12, 50), 60);
			time.FontFace = uiFont(Enum.FontWeight.Heavy);
			time.Text = head.time;
			time.TextColor3 = COLORS.accent;
			const versus = label("Versus", c, UDim2.fromOffset(RESULTS_W - 24, 30), UDim2.fromOffset(12, 116), 24);
			versus.TextScaled = true;
			fitText(versus, 24);
			versus.Text = head.versus;
			versus.TextColor3 = head.ahead ? COLORS.success : Color3.fromHex("#FFB088");
			lines.forEach((text, i) => {
				const l = label(`Line${i}`, c, UDim2.fromOffset(RESULTS_W - 24, CARD_LINE_STEP - 2), UDim2.fromOffset(12, CARD_LINES_TOP + i * CARD_LINE_STEP), 20);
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
				// Taller on touch (fixed here, before resultsH is read, so the card and the board's
				// place do not move later). Touch hardware counts too: a phone with a keyboard is still tapped.
				const touch = kind === "touch" || UserInputService.TouchEnabled;
				const rowH = touch ? SHARE_TOUCH_ROW_HEIGHT : SHARE_ROW_HEIGHT;
				shareButtonH = touch ? SHARE_TOUCH_BUTTON_HEIGHT : SHARE_BUTTON_HEIGHT;
				let rowTop = c.Size.Y.Offset;
				if (touch) {
					const size = hudSize();
					const roomy = resultsLayout({
						viewW: size.X,
						viewH: size.Y,
						resultsH: rowTop + rowH,
						boardHeadsH: result.practice ? 0 : BOARD_KEPT_HEADS_H,
						boardListH: result.practice ? 0 : BOARD_KEPT_LIST_H,
					});
					if (roomy.scroll) rowTop -= SHARE_TOUCH_TRIM;
				}
				const row = new Instance("Frame");
				row.Name = "Share";
				row.BackgroundTransparency = 1;
				row.Position = UDim2.fromOffset(12, rowTop);
				row.Size = UDim2.fromOffset(RESULTS_W - 24, rowH);
				row.Parent = c;
				shareRow = row;
				c.Size = UDim2.fromOffset(c.Size.X.Offset, rowTop + rowH);
				fillShares(shareButtons);
			}
			resultsH = c.Size.Y.Offset;
			// Today's board follows a moment later (not on a Practice Day). Its place is kept now, at
			// its largest (two heading lines and the full list), so laying it out when it comes does
			// not move the card or the share row under a finger that is reaching for it.
			if (!result.practice) {
				const section = new Instance("Frame");
				section.Name = "Board";
				section.BackgroundTransparency = 1;
				section.Parent = c;
				boardSection = section;
				boardHeadsH = BOARD_KEPT_HEADS_H;
				boardListH = BOARD_KEPT_LIST_H;
				const waiting = label("Loading", section, new UDim2(1, 0, 0, 22), UDim2.fromOffset(0, 0), 18);
				waiting.Text = "Loading today's board...";
				waiting.TextColor3 = COLORS.textSecondary;
				const list = new Instance("ScrollingFrame");
				list.Name = "Top";
				list.Position = UDim2.fromOffset(0, boardHeadsH);
				list.Size = new UDim2(1, 0, 0, BOARD_LIST_HEIGHT);
				list.BackgroundColor3 = COLORS.surface1;
				list.BackgroundTransparency = 1;
				list.BorderSizePixel = 0;
				list.ScrollBarThickness = 6;
				list.CanvasSize = UDim2.fromOffset(0, 0);
				list.Parent = section;
				boardList = list;
				boardPending = true;
			}
			layoutCard();
		},
		board(p) {
			// Fills the place kept for it at the finish; a second board for the same card is dropped.
			if (!card || !boardSection || !boardList || !boardPending) return;
			boardPending = false;
			const section = boardSection;
			const list = boardList;
			section.FindFirstChild("Loading")?.Destroy();
			const heads = boardHeadLines(p);
			heads.forEach((text, i) => {
				const l = label(`Head${i}`, section, new UDim2(1, 0, 0, 22), UDim2.fromOffset(0, i * 24), 18);
				l.Text = text;
				l.TextScaled = true;
				fitText(l, 18);
				l.TextColor3 = i === heads.size() - 1 ? COLORS.accent : COLORS.textSecondary;
			});
			list.CanvasSize = UDim2.fromOffset(0, p.top.size() * BOARD_ROW_HEIGHT + 4);
			list.BackgroundTransparency = p.top.size() > 0 ? 0.3 : 1;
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
			// The sizes were kept at the finish, so the card (and its share row) stays where it is.
			layoutCard();
		},
		shares(buttons) {
			fillShares(buttons);
		},
		shareRefused(text) {
			if (pressed !== undefined && pressed.Parent !== undefined) pressed.Text = text;
		},
		notice(text, seconds) {
			noticeSeq++;
			const mine = noticeSeq;
			noticeGui?.Destroy();
			// Its own ScreenGui: the airlock notice shows before a run (and after a refusal, with none).
			const g = new Instance("ScreenGui");
			g.Name = "DailyNotice";
			g.ResetOnSpawn = false;
			g.IgnoreGuiInset = false;
			g.DisplayOrder = 5;
			const f = new Instance("TextLabel");
			f.Name = "Notice";
			f.AnchorPoint = new Vector2(0.5, 0);
			f.Position = new UDim2(0.5, 0, 0, 72);
			f.Size = UDim2.fromOffset(math.min(420, hudSize().X - 24), 44);
			f.BackgroundColor3 = COLORS.surface1;
			f.BackgroundTransparency = 0.15;
			f.TextColor3 = COLORS.warn;
			f.FontFace = uiFont(Enum.FontWeight.Bold);
			f.TextSize = 18;
			f.TextWrapped = true;
			f.Text = text;
			const corner = new Instance("UICorner");
			corner.CornerRadius = new UDim(0, 10);
			corner.Parent = f;
			f.Parent = g;
			g.Parent = Players.LocalPlayer.WaitForChild("PlayerGui");
			noticeGui = g;
			task.delay(seconds, () => {
				if (noticeSeq !== mine) return;
				g.Destroy();
				if (noticeGui === g) noticeGui = undefined;
			});
		},
		clearNotice(text) {
			const l = noticeGui?.FindFirstChild("Notice");
			if (!noticeGui || !l || !l.IsA("TextLabel") || l.Text !== text) return;
			noticeSeq++;
			noticeGui.Destroy();
			noticeGui = undefined;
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
