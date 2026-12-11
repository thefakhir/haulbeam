// The KZ-4 order board (slice 10): a "station terminal" glass panel with KZ-4's mint accent and a
// notched top-right corner (bible 6.2). Three tabs:
//   ORDERS  the four buy orders, each with the player's bots that fill it and a SELL button;
//   SALVAGE every free bot with its Salvage payout (0 past the daily cap) and a SALVAGE button;
//   ODDS    the true odds of every order slot (shared/exchange/view orderOdds).
// It only draws an ExchangeView from the server and sends ids back; the server decides every sale.
// The menu rail (MenuRail.ts) shows, hides and places the panel and adds its X; the board never
// writes its own Visible. The title and the result line stay put; the status, the tabs and the
// rows scroll between them, so on a short screen the rail cuts the board short instead of
// shrinking it past reading.
import { Workspace } from "@rbxts/services";
import { EXCHANGE } from "shared/content/generatedExchange";
import { slotStart, versionAt } from "shared/exchange/board";
import { BotOffer, ExchangeView, OrderView, VIEW_CANDIDATES } from "shared/exchange/service";
import { botLabel, clockText, orderOdds, premiumText, wantTitle } from "shared/exchange/view";
import { setScrollFit } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, corner, stroke, titleFont, uiFont } from "./theme";

/** KZ-4's one accent colour (bible 6.2: KZ-4 panels use mint). */
export const KZ4_MINT = Color3.fromHex("#46E6A1");
const NOTCH_PX = 14;
const PANEL_W = 560;
const PANEL_H = 540;
/** Rows and tabs are tall enough for buttons of about 44 px on a phone held sideways. */
const ROW_H = 52;
const TAB_H = 46;
/** Inside the panel's 18/14 px inset: the title on top, the result line at the bottom. */
const INSET_X = 18;
const INSET_Y = 14;
const TITLE_H = 36;
const RESULT_H = 30;
/** The least height worth drawing: the title, the result line and about a row between. */
const MIN_H = 2 * INSET_Y + TITLE_H + RESULT_H + 110;
/** A sale's buttons stay off at least this long (the Sell remote takes 1 a second). */
const SEND_GAP_SECONDS = 1;
/** With no answer by then (a dropped or refused request), the buttons come back on. */
const ANSWER_TIMEOUT_SECONDS = 2;

export type BoardTab = "orders" | "salvage" | "odds";

export interface BoardActions {
	/** slot is the board the button was drawn from (ExchangeView.slot). */
	readonly sellToOrder: (slot: number, orderIndex: number, uid: string) => void;
	readonly salvage: (uid: string) => void;
}

export interface ExchangeBoard {
	readonly frame: Frame;
	/** Draws a new board from the server. */
	update(view: ExchangeView): void;
	/** Shows a one-line result under the board. */
	showResult(text: string, good: boolean): void;
	/** Redraws the countdowns (once a second). */
	tick(nowUnix: number): void;
}

function text(
	parent: Instance,
	name: string,
	value: string,
	size: number,
	color: Color3,
	weight: Enum.FontWeight = Enum.FontWeight.SemiBold,
): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.Size = new UDim2(1, 0, 0, size + 8);
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.TextWrapped = true;
	l.FontFace = uiFont(weight);
	l.TextSize = size;
	l.TextColor3 = color;
	l.Text = value;
	l.Parent = parent;
	return l;
}

function smallButton(parent: Instance, name: string, label: string, enabled: boolean, onClick: () => void): TextButton {
	const b = new Instance("TextButton");
	b.Name = name;
	b.AnchorPoint = new Vector2(1, 0.5);
	b.Position = new UDim2(1, -4, 0.5, 0);
	b.Size = UDim2.fromOffset(150, ROW_H - 6);
	b.AutoButtonColor = enabled;
	b.BackgroundColor3 = enabled ? KZ4_MINT : COLORS.surface3;
	b.TextColor3 = enabled ? COLORS.textOnAccent : COLORS.textDisabled;
	b.FontFace = uiFont(Enum.FontWeight.Bold);
	b.TextSize = 16;
	b.Text = label;
	b.BorderSizePixel = 0;
	corner(8, b);
	b.Parent = parent;
	if (enabled) b.Activated.Connect(onClick);
	return b;
}

function botRow(parent: Instance, offer: BotOffer, order: number, button: (row: Frame) => void): void {
	const row = new Instance("Frame");
	row.Name = `Bot_${offer.uid}`;
	row.LayoutOrder = order;
	row.BackgroundColor3 = COLORS.surface1;
	row.BackgroundTransparency = 0.2;
	row.Size = new UDim2(1, 0, 0, ROW_H);
	corner(8, row);
	const l = text(row, "Label", `${botLabel(offer)}${offer.docked ? "  (on a pad)" : ""}`, 15, COLORS.textPrimary);
	l.Position = UDim2.fromOffset(10, 0);
	l.Size = new UDim2(1, -170, 1, 0);
	l.TextTruncate = Enum.TextTruncate.AtEnd;
	button(row);
	row.Parent = parent;
}

/** The rows of the open tab: grows with its content inside the board's scrolling frame. */
function list(parent: Instance): Frame {
	const s = new Instance("Frame");
	s.Name = "Body";
	s.LayoutOrder = 2;
	s.BackgroundTransparency = 1;
	s.BorderSizePixel = 0;
	s.Size = new UDim2(1, 0, 0, 0);
	s.AutomaticSize = Enum.AutomaticSize.Y;
	const layout = new Instance("UIListLayout");
	layout.Padding = new UDim(0, 6);
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Parent = s;
	s.Parent = parent;
	return s;
}

export function createExchangeBoard(gui: ScreenGui, actions: BoardActions): ExchangeBoard {
	const panel = new Instance("Frame");
	panel.Name = "ExchangeBoard";
	panel.AnchorPoint = new Vector2(0.5, 0.5);
	panel.Position = UDim2.fromScale(0.5, 0.5);
	// The rail scales it down on small screens (phones in landscape).
	panel.Size = UDim2.fromOffset(PANEL_W, PANEL_H);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	panel.BorderSizePixel = 0;
	panel.ClipsDescendants = true;
	corner(20, panel);
	stroke(KZ4_MINT, panel);
	panel.Parent = gui;

	// The station-terminal notch: the top-right corner cut at 45 degrees.
	const notch = new Instance("Frame");
	notch.Name = "Notch";
	notch.AnchorPoint = new Vector2(0.5, 0.5);
	notch.Position = new UDim2(1, 0, 0, 0);
	notch.Size = UDim2.fromOffset(NOTCH_PX * 2, NOTCH_PX * 2);
	notch.Rotation = 45;
	notch.BackgroundColor3 = COLORS.bg;
	notch.BorderSizePixel = 0;
	notch.ZIndex = 5;
	notch.Parent = panel;

	const inner = new Instance("Frame");
	inner.Name = "Inner";
	inner.BackgroundTransparency = 1;
	inner.Position = UDim2.fromOffset(INSET_X, INSET_Y);
	inner.Size = new UDim2(1, -2 * INSET_X, 1, -2 * INSET_Y);
	inner.Parent = panel;

	// Between the title and the result line: the status, the tabs and the rows, scrolling.
	const scroll = new Instance("ScrollingFrame");
	scroll.Name = "Scroll";
	scroll.BackgroundTransparency = 1;
	scroll.BorderSizePixel = 0;
	scroll.Position = UDim2.fromOffset(0, TITLE_H);
	scroll.Size = new UDim2(1, 8, 1, -(TITLE_H + RESULT_H));
	scroll.CanvasSize = new UDim2();
	scroll.ScrollingDirection = Enum.ScrollingDirection.Y;
	scroll.ScrollBarThickness = 6;
	scroll.ScrollBarImageColor3 = KZ4_MINT;
	scroll.VerticalScrollBarInset = Enum.ScrollBarInset.ScrollBar;
	scroll.Parent = inner;
	const scrollLayout = new Instance("UIListLayout");
	scrollLayout.Padding = new UDim(0, 8);
	scrollLayout.SortOrder = Enum.SortOrder.LayoutOrder;
	scrollLayout.Parent = scroll;
	// The canvas follows the content. AbsoluteContentSize is in screen pixels, after the rail's
	// UIScale; the canvas is in the panel's own pixels, so divide by the drawn scale.
	const fitCanvas = () => {
		const drawn = panel.AbsoluteSize.X / PANEL_W;
		const scale = drawn > 0 ? drawn : 1;
		scroll.CanvasSize = UDim2.fromOffset(0, math.ceil(scrollLayout.AbsoluteContentSize.Y / scale) + 4);
	};
	scrollLayout.GetPropertyChangedSignal("AbsoluteContentSize").Connect(fitCanvas);
	panel.GetPropertyChangedSignal("AbsoluteSize").Connect(fitCanvas);
	setScrollFit(panel, {
		natural: () => new Vector2(PANEL_W, PANEL_H),
		minHeight: MIN_H,
		onFit: (h) => {
			panel.Size = UDim2.fromOffset(PANEL_W, h);
		},
	});

	const title = new Instance("TextLabel");
	title.Name = "Title";
	title.BackgroundTransparency = 1;
	title.Size = new UDim2(1, -50, 0, 32);
	title.TextXAlignment = Enum.TextXAlignment.Left;
	title.FontFace = titleFont();
	title.TextSize = 24;
	title.TextColor3 = KZ4_MINT;
	title.Text = "KZ-4 EXCHANGE";
	title.Parent = inner;


	const status = text(scroll, "Status", "", 15, COLORS.textSecondary);
	status.LayoutOrder = 0;
	status.AutomaticSize = Enum.AutomaticSize.Y;

	const tabs = new Instance("Frame");
	tabs.Name = "Tabs";
	tabs.LayoutOrder = 1;
	tabs.BackgroundTransparency = 1;
	tabs.Size = new UDim2(1, 0, 0, TAB_H);
	const tabLayout = new Instance("UIListLayout");
	tabLayout.FillDirection = Enum.FillDirection.Horizontal;
	tabLayout.Padding = new UDim(0, 8);
	tabLayout.Parent = tabs;
	tabs.Parent = scroll;

	let body = list(scroll);
	const result = text(inner, "Result", "", 16, COLORS.textPrimary, Enum.FontWeight.Bold);
	result.AnchorPoint = new Vector2(0, 1);
	result.Position = new UDim2(0, 0, 1, 0);
	result.Size = new UDim2(1, 0, 0, 30);

	let tab: BoardTab = "orders";
	let view: ExchangeView | undefined;
	/** Client clock when the board arrived, so the unlock countdown runs between boards. */
	let receivedAt = 0;
	/**
	 * After a SELL press the buttons stay off until the server's next board arrives and at least
	 * SEND_GAP_SECONDS have passed, or ANSWER_TIMEOUT_SECONDS pass with no answer.
	 */
	let waiting = false;
	let lastSend = -math.huge;
	let sends = 0;
	const canSend = () => !waiting && os.clock() - lastSend >= SEND_GAP_SECONDS;
	let resultShown = 0;

	const tabButtons = new Map<BoardTab, TextButton>();
	const paintTabs = () => {
		for (const [id, b] of tabButtons) {
			b.BackgroundColor3 = id === tab ? KZ4_MINT : COLORS.surface2;
			b.TextColor3 = id === tab ? COLORS.textOnAccent : COLORS.textPrimary;
		}
	};

	const statusText = (now: number): string => {
		if (view === undefined) return "Contacting KZ-4...";
		if (!view.enabled) return "KZ-4 is closed right now.";
		if (!view.unlocked) {
			const left = view.unlockInSeconds - (os.clock() - receivedAt);
			return `KZ-4 trades after 15 minutes of play: ${clockText(left)} to go.`;
		}
		return (
			`New orders in ${clockText(view.slotEndsAt - now)}  ·  Fills today ${view.fillsToday}/${view.dailyFillCap}` +
			`  ·  Salvage ${view.salvagePaidToday}/${view.salvageCap} Scrap`
		);
	};

	const drawOrder = (o: OrderView, order: number, slot: number) => {
		const card = new Instance("Frame");
		card.Name = `Order_${o.index}`;
		card.LayoutOrder = order;
		card.BackgroundColor3 = COLORS.surface2;
		card.BackgroundTransparency = 0.15;
		card.AutomaticSize = Enum.AutomaticSize.Y;
		card.Size = new UDim2(1, -10, 0, 0);
		corner(12, card);
		const pad = new Instance("UIPadding");
		pad.PaddingTop = new UDim(0, 8);
		pad.PaddingBottom = new UDim(0, 8);
		pad.PaddingLeft = new UDim(0, 10);
		pad.PaddingRight = new UDim(0, 10);
		pad.Parent = card;
		const layout = new Instance("UIListLayout");
		layout.Padding = new UDim(0, 4);
		layout.SortOrder = Enum.SortOrder.LayoutOrder;
		layout.Parent = card;
		const head = text(card, "Want", `WANTS: ${wantTitle(o)}`, 18, COLORS.textPrimary, Enum.FontWeight.Bold);
		head.LayoutOrder = 0;
		const terms = `Pays ${premiumText(o.premiumBp)} its value  ·  ${o.fillsLeft} fill${o.fillsLeft === 1 ? "" : "s"} left`;
		text(card, "Terms", terms, 14, COLORS.textSecondary).LayoutOrder = 1;
		if (o.registryCredit) text(card, "Rare", "Rare request: counts for your Registry", 14, KZ4_MINT).LayoutOrder = 2;
		if (o.candidates.size() === 0) {
			text(card, "None", "You have no bot for this order yet.", 14, COLORS.textDisabled).LayoutOrder = 3;
		}
		o.candidates.forEach((c, i) => {
			if (i >= VIEW_CANDIDATES) return;
			botRow(card, c, 10 + i, (row) =>
				smallButton(row, "Sell", `SELL +${c.payout}`, canSend() && o.fillsLeft > 0, () => {
					markSent();
					actions.sellToOrder(slot, o.index, c.uid);
				}),
			);
		});
		card.Parent = body;
	};

	const redraw = () => {
		body.Destroy();
		body = list(scroll);
		status.Text = statusText(Workspace.GetServerTimeNow());
		paintTabs();
		if (view === undefined) return;
		if (tab === "odds") {
			let n = 0;
			for (const group of orderOdds(versionAt(EXCHANGE.versions, slotStart(view.slot)))) {
				text(body, "Heading", group.heading, 16, KZ4_MINT, Enum.FontWeight.Bold).LayoutOrder = n++;
				for (const row of group.rows) {
					text(body, "Row", `${row.title}  ·  ${row.odds}  ·  pays ${row.premium}`, 14, COLORS.textPrimary).LayoutOrder = n++;
				}
			}
			text(body, "Note", "Each order is drawn on its own from its list. Salvage always pays 0.4x.", 13, COLORS.textSecondary).LayoutOrder = n++;
			return;
		}
		if (!view.enabled || !view.unlocked) {
			text(body, "Closed", statusText(Workspace.GetServerTimeNow()), 18, COLORS.textPrimary);
			return;
		}
		if (tab === "orders") {
			const slot = view.slot;
			view.orders.forEach((o, i) => drawOrder(o, i, slot));
			return;
		}
		if (view.salvage.size() === 0) text(body, "Empty", "You have no bots KZ-4 can take.", 16, COLORS.textDisabled);
		view.salvage.forEach((s, i) =>
			botRow(body, s, i, (row) =>
				smallButton(row, "Salvage", s.payout > 0 ? `SALVAGE +${s.payout}` : "SALVAGE +0 (cap)", canSend(), () => {
					markSent();
					actions.salvage(s.uid);
				}),
			),
		);
	};

	/** Turns the buttons off after a send, and back on after the gap or the answer timeout. */
	function markSent(): void {
		waiting = true;
		lastSend = os.clock();
		sends += 1;
		const mine = sends;
		redraw();
		task.delay(SEND_GAP_SECONDS, () => {
			if (sends === mine && !waiting) redraw();
		});
		task.delay(ANSWER_TIMEOUT_SECONDS, () => {
			if (sends === mine && waiting) {
				waiting = false;
				redraw();
			}
		});
	}

	for (const [id, label] of [
		["orders", "ORDERS"],
		["salvage", "SALVAGE"],
		["odds", "ODDS"],
	] as const) {
		const b = new Instance("TextButton");
		b.Name = `Tab_${id}`;
		b.Size = UDim2.fromOffset(120, TAB_H);
		b.FontFace = uiFont(Enum.FontWeight.Bold);
		b.TextSize = 16;
		b.Text = label;
		b.BorderSizePixel = 0;
		corner(8, b);
		b.Parent = tabs;
		b.Activated.Connect(() => {
			tab = id;
			redraw();
		});
		tabButtons.set(id, b);
	}
	redraw();

	return {
		frame: panel,
		update(fresh) {
			view = fresh;
			receivedAt = os.clock();
			waiting = false;
			redraw();
			// Within the send gap the buttons are still off; redraw them on when it ends.
			const left = SEND_GAP_SECONDS - (os.clock() - lastSend);
			if (left > 0) {
				const mine = sends;
				task.delay(left, () => {
					if (sends === mine && !waiting) redraw();
				});
			}
		},
		showResult(value, good) {
			// A refusal may come without a new board (a too-far or frozen answer): buttons back on.
			if (!good && waiting) {
				waiting = false;
				task.delay(math.max(0, SEND_GAP_SECONDS - (os.clock() - lastSend)), () => redraw());
			}
			resultShown += 1;
			const mine = resultShown;
			result.Text = value;
			result.TextColor3 = good ? KZ4_MINT : COLORS.warn;
			task.delay(4, () => {
				if (resultShown === mine) result.Text = "";
			});
		},
		tick(now) {
			status.Text = statusText(now);
		},
	};
}
