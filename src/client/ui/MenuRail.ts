// The menu rail: the column of menu buttons on the left of the HUD, and the one place that opens
// and closes menu panels. At most one panel is open; pressing another button swaps panels,
// pressing the open menu's button again closes it, and so do the panel's X, Escape and the
// gamepad B button. The open menu's button is lit in the accent colour with a tab pointing at its
// panel and, the first few times (or on hover), the hint "Click again to close". The rules are in
// shared/ui/menuRail.ts (with a spec).
//
// Registering a menu is one call. The rail builds the button, adds the X and places the panel:
//
//   const menu = registerMenu({ id: "shop", order: 50, label: "SHOP", panel: frame, onOpen: refresh });
//
// - `order` sets the button's place on the rail, top to bottom (UPGRADES 10, MY DOCK 15, ODDS 20, ZONES 30,
//   SETTINGS 90 last; leave gaps). `button` adopts a button you built yourself instead of `label`,
//   and a menu opened only from the world (a ProximityPrompt) passes neither.
// - onMenuChange(fn) tells other HUD when a menu opens or closes (the first-time guide hides).
// - Never set the panel's Visible yourself: call menu.open(), menu.close() or menu.toggle(), so
//   the other menus close and the button's highlight stays right. tests/node/menuRail.test.ts
//   fails on a menu module that toggles its own panel.
// - Leave the panel's top-right 48 px free for the X. `place` puts the panel next to the rail
//   ("left"), in the middle of the free area ("center", the default) or at the right edge
//   ("right"); "none" leaves it where it is. A placed panel is parented to a ScreenGui (or a
//   full-screen frame) with IgnoreGuiInset off, and the rail scales it down to clear the Scrap
//   counter and the tension bar on small screens.
// - setRailHidden(true) closes the open menu and hides the rail, for a full-screen moment that
//   needs the left edge (the Daily Derelict results card on a phone held sideways); false brings
//   it back.
// - A panel whose body scrolls calls setScrollFit(panel, ...) once: the rail then keeps it at a
//   readable scale on a short screen and cuts it to the screen's height instead of shrinking it,
//   and tells it how tall to draw itself.
//
// Layout (shared/ui/menuRail.ts railLayout): on a tall screen the buttons stand in a column at the
// left edge, below Roblox's chat window and the weather bar (the chat window takes every click in
// its rect). On a short screen (a phone held sideways) the column folds into one MENU button at
// the top left; tapping it drops the column as a scrolling list, and opening a menu folds it.
import { ContextActionService, GuiService, Players, TextChatService, TweenService, UserInputService } from "@rbxts/services";
import {
	closeHint,
	closeMenu,
	fitPanel,
	HudObstacles,
	MENU_TOGGLE,
	MenuChange,
	MenuInputKind,
	openMenu,
	PanelPlace,
	pressMenu,
	RAIL,
	railLayout,
	railSizes,
	Rect,
	showHint,
} from "shared/ui/menuRail";
import { weatherBarLayout } from "shared/weather/bar";
import { isLite } from "../settings/lite";
import { COLORS, GLASS_TRANSPARENCY, MOTION, RADIUS, TYPE_SIZE, uiFont } from "./theme";

export interface MenuEntry {
	/** A unique id, e.g. "upgrades". */
	readonly id: string;
	/** The panel the rail shows and hides. */
	readonly panel: GuiObject;
	/** The rail button's text; the rail builds the button. */
	readonly label?: string;
	/** Where the rail button sits, top to bottom. */
	readonly order?: number;
	/** A button built elsewhere that opens and closes this menu (instead of `label`). */
	readonly button?: TextButton;
	/** Where the panel goes (default "center"). */
	readonly place?: PanelPlace | "none";
	/** Runs just before the panel shows (refresh its numbers here). */
	readonly onOpen?: () => void;
	/** Runs just after the panel hides. */
	readonly onClose?: () => void;
}

export interface MenuHandle {
	readonly id: string;
	readonly button: TextButton | undefined;
	readonly open: () => void;
	readonly close: () => void;
	readonly toggle: () => void;
	readonly isOpen: () => boolean;
}

interface Menu {
	readonly entry: MenuEntry;
	readonly button: TextButton | undefined;
	readonly title: TextLabel | undefined;
	readonly hint: TextLabel | undefined;
	readonly tab: Frame | undefined;
	readonly stroke: UIStroke | undefined;
	readonly scale: UIScale;
	readonly closeButton: TextButton;
	opens: number;
	hovering: boolean;
}

/** How a panel with a scrolling body is fitted (setScrollFit). */
export interface ScrollFitSpec {
	/** The panel's full unscaled size now. When it changes while open, call the refit setScrollFit returned. */
	readonly natural: () => Vector2;
	/** The least unscaled height worth drawing it at (its header and about a row). */
	readonly minHeight: number;
	/** Draw yourself this tall (unscaled, at most the full height) and scroll the rest; `scale` is the rail's UIScale. */
	readonly onFit: (height: number, scale: number) => void;
}

const CLOSE_ACTION = "HaulbeamMenuClose";
const listeners = new Array<(open: string | undefined) => void>();
const menus = new Map<string, Menu>();
const scrollFits = new Map<GuiObject, ScrollFitSpec>();
let current: string | undefined;
let rail: ScrollingFrame | undefined;
let railGui: ScreenGui | undefined;
let toggle: TextButton | undefined;
let toggleTitle: TextLabel | undefined;
let toggleStroke: UIStroke | undefined;
/** Short screens: whether the MENU button has dropped the list. */
let expanded = false;
let railHidden = false;
/** The last layout drawn, to tell HUD that points at a rail button (the guide's arrow) when it moves. */
let lastLayoutKey = "";
let inputKind: MenuInputKind = "keyboard";

function readInputKind(): MenuInputKind {
	const last = UserInputService.GetLastInputType();
	if (last === Enum.UserInputType.Touch) return "touch";
	if (last.Name.sub(1, 7) === "Gamepad") return "gamepad";
	if (UserInputService.TouchEnabled && !UserInputService.KeyboardEnabled) return "touch";
	return "keyboard";
}

function viewport(): { w: number; h: number } {
	const size = railGui?.AbsoluteSize ?? new Vector2(1280, 720);
	return { w: size.X, h: size.Y };
}

/**
 * Roblox's chat window, in the HUD's space (ChatWindowConfiguration reports its absolute rect in
 * the same space as a ScreenGui under the top bar). None when the chat is off or has not been
 * shown yet (it reads 0 x 0 until the window first opens; after that it keeps its rect).
 * TextChatService.ChatVersion is not read: on the client it reports LegacyChatService even when
 * the TextChatService window is up (seen in a Studio play test).
 */
function chatRect(): Rect | undefined {
	const cfg = TextChatService.FindFirstChildOfClass("ChatWindowConfiguration");
	if (cfg === undefined || !cfg.Enabled) return undefined;
	const [ok, rect] = pcall(() => {
		const p = cfg.AbsolutePosition;
		const s = cfg.AbsoluteSize;
		return { x: p.X, y: p.Y, w: s.X, h: s.Y };
	});
	if (!ok || rect.w <= 0 || rect.h <= 0) return undefined;
	return rect;
}

function obstacles(): HudObstacles {
	const w = weatherBarLayout(viewport().w);
	return { chat: chatRect(), weather: { x: w.x, y: w.y, w: w.width, h: w.height } };
}

/** The rail's own buttons (not adopted ones), and whether the open one shows its hint line. */
function railCount(): { count: number; withHint: boolean } {
	let count = 0;
	let withHint = false;
	for (const [, m] of menus) {
		if (m.button === undefined || m.entry.button !== undefined) continue;
		count += 1;
		if (current === m.entry.id && m.hint?.Visible === true) withHint = true;
	}
	return { count, withHint };
}

/** Places the rail (or the MENU button and its list) for the screen, the chat window and the weather bar. */
function layoutRail(): void {
	const frame = rail;
	if (!frame || !toggle) return;
	const n = railCount();
	const lay = railLayout(viewport(), n.count, obstacles(), n.withHint);
	if (!lay.collapsed) expanded = false;
	frame.Position = UDim2.fromOffset(lay.view.x, lay.view.y);
	frame.Size = UDim2.fromOffset(lay.view.w, lay.view.h);
	frame.Visible = !railHidden && (!lay.collapsed || expanded);
	const t = lay.toggle;
	toggle.Visible = !railHidden && t !== undefined;
	if (t !== undefined) {
		toggle.Position = UDim2.fromOffset(t.x, t.y);
		toggle.Size = UDim2.fromOffset(t.w, t.h);
	}
	if (toggleTitle && toggleStroke) {
		toggle.BackgroundColor3 = expanded ? COLORS.accent : COLORS.glassTint;
		toggle.BackgroundTransparency = expanded ? 0 : GLASS_TRANSPARENCY;
		toggleTitle.TextColor3 = expanded ? COLORS.textOnAccent : COLORS.accent;
		toggleStroke.Color = expanded ? COLORS.beamCore : COLORS.stroke;
	}
	const key = `${lay.collapsed}|${expanded}|${railHidden}|${lay.view.x},${lay.view.y}|${t ? `${t.x},${t.y}` : ""}`;
	if (key !== lastLayoutKey) {
		lastLayoutKey = key;
		// The guide's arrow points at the UPGRADES button (or MENU): let it look again.
		for (const fn of listeners) fn(current);
	}
}

function setExpanded(on: boolean): void {
	if (expanded === on) return;
	expanded = on;
	layoutRail();
}

function ensureRail(): ScrollingFrame {
	if (rail) return rail;
	const gui = new Instance("ScreenGui");
	gui.Name = "HaulbeamMenuRail";
	gui.ResetOnSpawn = false;
	gui.IgnoreGuiInset = false;
	gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
	// Above the HUD, so a wide HUD card (the first-time guide on a phone) never covers a menu button.
	gui.DisplayOrder = 5;
	gui.Parent = Players.LocalPlayer.WaitForChild("PlayerGui");
	railGui = gui;

	// The MENU button that stands for the folded column on a short screen.
	const t = new Instance("TextButton");
	t.Name = "MenuToggle";
	t.AutoButtonColor = false;
	t.BackgroundColor3 = COLORS.glassTint;
	t.BackgroundTransparency = GLASS_TRANSPARENCY;
	t.Size = UDim2.fromOffset(MENU_TOGGLE.widthPx, MENU_TOGGLE.heightPx);
	t.Text = "";
	t.Visible = false;
	const tc = new Instance("UICorner");
	tc.CornerRadius = new UDim(0, RADIUS.chip);
	tc.Parent = t;
	const ts = new Instance("UIStroke");
	ts.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	ts.Thickness = 1.5;
	ts.Color = COLORS.stroke;
	ts.Parent = t;
	const tt = new Instance("TextLabel");
	tt.Name = "Title";
	tt.BackgroundTransparency = 1;
	tt.Size = UDim2.fromScale(1, 1);
	tt.FontFace = uiFont(Enum.FontWeight.Bold);
	tt.TextSize = 17;
	tt.Text = MENU_TOGGLE.label;
	tt.TextColor3 = COLORS.accent;
	tt.Parent = t;
	t.Parent = gui;
	t.Activated.Connect(() => setExpanded(!expanded));
	toggle = t;
	toggleTitle = tt;
	toggleStroke = ts;

	// A scrolling column, so a long rail on a short phone screen scrolls instead of running off it.
	// The padding leaves room for the open button's stroke and its tab, which sit outside the button.
	// layoutRail places and sizes it.
	const frame = new Instance("ScrollingFrame");
	frame.Name = "Rail";
	frame.BackgroundTransparency = 1;
	frame.BorderSizePixel = 0;
	frame.Size = UDim2.fromOffset(RAIL.widthPx + RAIL.padPx + RAIL.tabRoomPx, 0);
	frame.AutomaticCanvasSize = Enum.AutomaticSize.Y;
	frame.CanvasSize = new UDim2(0, 0, 0, 0);
	frame.ScrollingDirection = Enum.ScrollingDirection.Y;
	frame.ScrollBarThickness = 6;
	frame.ScrollBarImageColor3 = COLORS.strokeHi;
	frame.Parent = gui;
	const pad = new Instance("UIPadding");
	pad.PaddingLeft = new UDim(0, RAIL.padPx);
	pad.PaddingTop = new UDim(0, RAIL.padPx);
	pad.PaddingBottom = new UDim(0, RAIL.padPx);
	pad.Parent = frame;
	const layout = new Instance("UIListLayout");
	layout.Name = "Layout";
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Parent = frame;
	rail = frame;

	layout.GetPropertyChangedSignal("AbsoluteContentSize").Connect(layoutRail);
	const resize = () => {
		const s = railSizes(viewport().h);
		layout.Padding = new UDim(0, s.gapPx);
		for (const [, m] of menus) {
			drawButton(m);
			if (current === m.entry.id) place(m);
		}
		layoutRail();
	};
	gui.GetPropertyChangedSignal("AbsoluteSize").Connect(resize);
	resize();

	// The chat window can appear, move or change size (a player drags or resizes it, or its
	// layout arrives after join). Its property signals are not documented to fire, so check its
	// rect once a second as well; resize only when it changed.
	let chatKey = "";
	const watchChat = () => {
		const c = chatRect();
		const key = c ? `${c.x},${c.y},${c.w},${c.h}` : "";
		if (key === chatKey) return;
		chatKey = key;
		resize();
	};
	task.spawn(() => {
		const cfg = TextChatService.FindFirstChildOfClass("ChatWindowConfiguration");
		if (cfg !== undefined) {
			for (const prop of ["AbsolutePosition", "AbsoluteSize", "Enabled"] as const) {
				pcall(() => cfg.GetPropertyChangedSignal(prop).Connect(watchChat));
			}
		}
		for (;;) {
			watchChat();
			task.wait(1);
		}
	});

	inputKind = readInputKind();
	UserInputService.LastInputTypeChanged.Connect(() => {
		const kind = readInputKind();
		if (kind === inputKind) return;
		inputKind = kind;
		for (const [, m] of menus) drawButton(m);
	});
	// Escape opens the Roblox menu; close ours under it. The key itself is handled too, for
	// places where Roblox passes it on.
	GuiService.MenuOpened.Connect(() => apply(closeMenu(current)));
	UserInputService.InputBegan.Connect((input) => {
		if (input.KeyCode !== Enum.KeyCode.Escape) return;
		apply(closeMenu(current));
		setExpanded(false);
	});
	return frame;
}

function railButton(entry: MenuEntry, parent: GuiObject): TextButton {
	const b = new Instance("TextButton");
	// UpgradesButton, OddsButton, ...: the names the play test and older code look for.
	b.Name = `${entry.id.sub(1, 1).upper()}${entry.id.sub(2)}Button`;
	b.LayoutOrder = entry.order ?? 100;
	b.Size = UDim2.fromOffset(RAIL.widthPx, RAIL.buttonPx);
	b.BackgroundColor3 = COLORS.glassTint;
	b.BackgroundTransparency = GLASS_TRANSPARENCY;
	b.AutoButtonColor = false;
	b.Text = entry.label ?? entry.id;
	const c = new Instance("UICorner");
	c.CornerRadius = new UDim(0, RADIUS.chip);
	c.Parent = b;
	b.Parent = parent;
	return b;
}

/** Turns a button into a menu button: a title line, a hint line, an accent stroke and the open tab. */
function decorate(b: TextButton, adopted: boolean): { title: TextLabel; hint: TextLabel; tab: Frame; stroke: UIStroke } {
	const title = new Instance("TextLabel");
	title.Name = "Title";
	title.BackgroundTransparency = 1;
	title.Text = b.Text;
	// A rail button gets the rail's type; an adopted button keeps its own.
	title.FontFace = adopted ? b.FontFace : uiFont(Enum.FontWeight.Bold);
	title.TextSize = adopted ? b.TextSize : 17;
	title.Size = new UDim2(1, 0, 0, b.Size.Y.Offset);
	title.Parent = b;
	b.Text = "";

	const hint = new Instance("TextLabel");
	hint.Name = "Hint";
	hint.BackgroundTransparency = 1;
	hint.FontFace = uiFont(Enum.FontWeight.SemiBold);
	// Shrinks to fit a narrow adopted button (Settings is 120 px wide).
	hint.TextScaled = true;
	const fit = new Instance("UITextSizeConstraint");
	fit.MaxTextSize = TYPE_SIZE.label;
	fit.MinTextSize = 9;
	fit.Parent = hint;
	hint.AnchorPoint = new Vector2(0, 1);
	hint.Position = new UDim2(0, 0, 1, -4);
	hint.Size = new UDim2(1, 0, 0, RAIL.hintPx);
	hint.Visible = false;
	hint.Parent = b;

	// A GuiObject draws one UIStroke: reuse the button's own if it has one.
	const own = b.FindFirstChildOfClass("UIStroke");
	const s = own ?? new Instance("UIStroke");
	s.Name = "MenuStroke";
	s.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	s.Parent = b;

	// The open tab: a short accent bar on the edge facing the panel.
	const tab = new Instance("Frame");
	tab.Name = "OpenTab";
	tab.BackgroundColor3 = COLORS.accent;
	tab.BorderSizePixel = 0;
	tab.AnchorPoint = new Vector2(0, 0.5);
	tab.Position = new UDim2(1, 3, 0.5, 0);
	tab.Size = new UDim2(0, 5, 0.6, 0);
	tab.Visible = false;
	const tc = new Instance("UICorner");
	tc.CornerRadius = new UDim(0, 3);
	tc.Parent = tab;
	tab.Parent = b;

	b.MouseEnter.Connect(() => setHover(b, true));
	b.MouseLeave.Connect(() => setHover(b, false));
	return { title, hint, tab, stroke: s };
}

function setHover(b: TextButton, hovering: boolean): void {
	for (const [, m] of menus) {
		if (m.button !== b) continue;
		m.hovering = hovering;
		drawButton(m);
	}
}

/** Draws a menu button for its state: closed, open, or open with the hint. */
function drawButton(m: Menu): void {
	const b = m.button;
	if (!b || !m.title || !m.hint || !m.tab || !m.stroke) return;
	const open = current === m.entry.id;
	const s = railSizes(viewport().h);
	const hinting = open && showHint(m.opens, m.hovering);
	// A rail button follows the rail's height; an adopted button keeps the height it was built with.
	const base = m.entry.button ? m.title.Size.Y.Offset : s.buttonPx;
	b.Size = new UDim2(b.Size.X.Scale, b.Size.X.Offset, 0, base + (hinting ? RAIL.hintPx : 0));
	m.title.Size = new UDim2(1, 0, 0, base);
	m.hint.Visible = hinting;
	m.hint.Text = closeHint(inputKind);
	m.tab.Visible = open;
	// The rail's tab points right, at the panel; an adopted button (top-right) shows no tab.
	if (m.entry.button) m.tab.Visible = false;
	if (open) {
		b.BackgroundColor3 = COLORS.accent;
		b.BackgroundTransparency = 0;
		m.title.TextColor3 = COLORS.textOnAccent;
		m.hint.TextColor3 = COLORS.textOnAccent;
		m.stroke.Color = COLORS.beamCore;
		m.stroke.Thickness = 2;
	} else {
		b.BackgroundColor3 = m.entry.button ? COLORS.surface2 : COLORS.glassTint;
		b.BackgroundTransparency = m.entry.button ? 0 : GLASS_TRANSPARENCY;
		m.title.TextColor3 = m.entry.button ? COLORS.textPrimary : COLORS.accent;
		m.stroke.Color = m.hovering ? COLORS.strokeHi : COLORS.stroke;
		m.stroke.Thickness = 1.5;
	}
}

function closeX(panel: GuiObject): TextButton {
	const x = new Instance("TextButton");
	x.Name = "MenuClose";
	x.AnchorPoint = new Vector2(1, 0);
	x.Position = new UDim2(1, -2, 0, 2);
	x.Size = UDim2.fromOffset(RAIL.closePx, RAIL.closePx);
	x.BackgroundColor3 = COLORS.surface2;
	x.BackgroundTransparency = 0.15;
	x.AutoButtonColor = true;
	x.Text = "X";
	x.TextColor3 = COLORS.textPrimary;
	x.FontFace = uiFont(Enum.FontWeight.Heavy);
	x.TextSize = TYPE_SIZE.button;
	x.ZIndex = 10;
	const c = new Instance("UICorner");
	c.CornerRadius = new UDim(0, RADIUS.chip);
	c.Parent = x;
	const s = new Instance("UIStroke");
	s.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	s.Color = COLORS.strokeHi;
	s.Parent = x;
	x.Parent = panel;
	return x;
}

/** Puts the open panel where it fits and scales it down on small screens. */
function place(m: Menu): void {
	const where = m.entry.place ?? "center";
	if (where === "none") return;
	const panel = m.entry.panel;
	const spec = scrollFits.get(panel);
	let size: { w: number; h: number };
	if (spec) {
		const n = spec.natural();
		size = { w: n.X, h: n.Y };
	} else {
		const scaleNow = math.max(0.01, m.scale.Scale);
		size = { w: panel.AbsoluteSize.X / scaleNow, h: panel.AbsoluteSize.Y / scaleNow };
	}
	const fit = fitPanel(viewport(), size, where, obstacles(), spec ? { minHeight: spec.minHeight } : undefined);
	// A scrolling panel draws itself this tall (unscaled) and scrolls the rest.
	spec?.onFit(fit.rect.h / fit.scale, fit.scale);
	panel.AnchorPoint = new Vector2(0.5, 0.5);
	panel.Position = UDim2.fromOffset(fit.rect.x + fit.rect.w / 2, fit.rect.y + fit.rect.h / 2);
	m.scale.Scale = fit.scale;
	// The X stays 44 px on screen, for touch, however far the panel is scaled down.
	// Offsets are whole pixels, so round up: rounding down would draw it just under 44 px.
	const px = math.ceil(RAIL.closePx / fit.scale);
	m.closeButton.Size = UDim2.fromOffset(px, px);
}

function show(m: Menu): void {
	m.opens += 1;
	m.entry.onOpen?.();
	m.entry.panel.Visible = true;
	place(m);
	// A short pop in, except in Lite.
	if (!isLite()) {
		const target = m.scale.Scale;
		m.scale.Scale = target * 0.94;
		TweenService.Create(m.scale, new TweenInfo(MOTION.standard, Enum.EasingStyle.Quart, Enum.EasingDirection.Out), {
			Scale: target,
		}).Play();
	}
}

function hide(m: Menu): void {
	m.entry.panel.Visible = false;
	m.entry.onClose?.();
}

function bindClose(on: boolean): void {
	if (on) {
		ContextActionService.BindActionAtPriority(
			CLOSE_ACTION,
			(_, state) => {
				if (state !== Enum.UserInputState.Begin) return Enum.ContextActionResult.Pass;
				apply(closeMenu(current));
				return Enum.ContextActionResult.Sink;
			},
			false,
			Enum.ContextActionPriority.High.Value + 1,
			Enum.KeyCode.ButtonB,
		);
	} else {
		ContextActionService.UnbindAction(CLOSE_ACTION);
	}
}

function apply(c: MenuChange): void {
	const was = current;
	current = c.open;
	// Opening or closing a menu folds the MENU list on a short screen.
	if (was !== current) expanded = false;
	const hidden = c.hide !== undefined ? menus.get(c.hide) : undefined;
	const shown = c.show !== undefined ? menus.get(c.show) : undefined;
	if (hidden) {
		hide(hidden);
		drawButton(hidden);
	}
	if (shown) {
		show(shown);
		drawButton(shown);
	}
	if ((was === undefined) !== (current === undefined)) bindClose(current !== undefined);
	if (was !== current) {
		layoutRail();
		for (const fn of listeners) fn(current);
	}
}

/** Registers a menu panel with the rail. See the top of this file. */
export function registerMenu(entry: MenuEntry): MenuHandle {
	if (menus.has(entry.id)) error(`[Haulbeam] menu ${entry.id} is registered twice`);
	const parent = ensureRail();
	const button = entry.button ?? (entry.label !== undefined ? railButton(entry, parent) : undefined);
	const deco = button ? decorate(button, entry.button !== undefined) : undefined;
	const scale = new Instance("UIScale");
	scale.Name = "MenuFit";
	scale.Parent = entry.panel;
	entry.panel.Visible = false;
	const m: Menu = {
		entry,
		button,
		title: deco?.title,
		hint: deco?.hint,
		tab: deco?.tab,
		stroke: deco?.stroke,
		scale,
		closeButton: closeX(entry.panel),
		opens: 0,
		hovering: false,
	};
	menus.set(entry.id, m);
	button?.Activated.Connect(() => apply(pressMenu(current, entry.id)));
	layoutRail();
	m.closeButton.Activated.Connect(() => apply(closeMenu(current, entry.id)));
	drawButton(m);
	return {
		id: entry.id,
		button,
		open: () => apply(openMenu(current, entry.id)),
		close: () => apply(closeMenu(current, entry.id)),
		toggle: () => apply(pressMenu(current, entry.id)),
		isOpen: () => current === entry.id,
	};
}

/** Calls fn with the open menu's id (or undefined) whenever it changes, e.g. to step HUD aside. */
export function onMenuChange(fn: (open: string | undefined) => void): void {
	listeners.push(fn);
}

/**
 * The button to press for a registered menu, if it has one (the first-time guide points at it):
 * its rail button, or the MENU button while the rail is folded on a short screen.
 */
export function menuButton(id: string): TextButton | undefined {
	const m = menus.get(id);
	if (m?.button === undefined) return undefined;
	const onRail = m.entry.button === undefined;
	if (onRail && toggle?.Visible === true && !expanded) return toggle;
	return m.button;
}

/**
 * Marks a panel whose body scrolls (call it once, before or after registerMenu). Returns a function
 * to call when the panel's full size changed while it is open, so the rail fits it again.
 */
export function setScrollFit(panel: GuiObject, spec: ScrollFitSpec): () => void {
	scrollFits.set(panel, spec);
	return () => {
		for (const [, m] of menus) if (m.entry.panel === panel && current === m.entry.id) place(m);
	};
}

/**
 * Hides the rail (and closes the open menu) while a full-screen card needs the left edge, or
 * shows it again. Safe to call repeatedly; only the rail writes its own Visible.
 */
export function setRailHidden(hidden: boolean): void {
	ensureRail();
	if (hidden) apply(closeMenu(current));
	railHidden = hidden;
	expanded = false;
	layoutRail();
}

/** The id of the open menu, if any (for tests and the play test). */
export function openMenuId(): string | undefined {
	return current;
}
