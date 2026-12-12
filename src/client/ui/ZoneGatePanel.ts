// Zone gate panel: one card per gated zone with its requirements (zone before it, Beam Power,
// Scrap fee), a progress bar and an Unlock button. It only draws shared/zones/view gateViews;
// every rule and string is there. zoneClient mounts it behind the ZONES button. The cards sit in a
// scrolling list, so on a short screen (a phone held sideways) the last card's Unlock is reachable;
// the sizes are in shared/zones/panelLayout.

import { ZoneId } from "shared/content/generatedZones";
import { ZoneStateSource } from "shared/zones/seams";
import { GATE_CARD, gateCardHeight, gateListHeight } from "shared/zones/panelLayout";
import { GateView, gateViews } from "shared/zones/view";
import { DEFAULT_ZONE_UI_THEME, ZoneUiTheme } from "./zoneUiTheme";

/** A zone card's width; zoneClient sizes the menu panel around it. */
export const ZONE_CARD_WIDTH = GATE_CARD.widthPx;
const LINE_HEIGHT = GATE_CARD.linePx;

export interface ZoneGatePanel {
	/** Stops listening and removes the panel. */
	destroy(): void;
}

function label(
	theme: ZoneUiTheme,
	parent: Instance,
	name: string,
	text: string,
	y: number,
	color: Color3,
	size = 16,
): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.Position = UDim2.fromOffset(12, y);
	l.Size = new UDim2(1, -24, 0, LINE_HEIGHT);
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.FontFace = theme.font(Enum.FontWeight.SemiBold);
	l.TextSize = size;
	l.TextColor3 = color;
	l.Text = text;
	l.Parent = parent;
	return l;
}

function drawCard(
	theme: ZoneUiTheme,
	parent: Instance,
	view: GateView,
	order: number,
	onUnlock: (zone: ZoneId) => void,
): void {
	const card = new Instance("Frame");
	card.Name = `Gate_${view.zone}`;
	card.LayoutOrder = order;
	card.BackgroundColor3 = theme.panel;
	card.BackgroundTransparency = theme.panelTransparency;
	// As wide as the list, which leaves room for its scroll bar.
	card.Size = new UDim2(1, 0, 0, gateCardHeight(view.lines.size()));
	const stroke = new Instance("UIStroke");
	stroke.Color = theme.stroke;
	stroke.Parent = card;

	let y = GATE_CARD.padPx;
	label(theme, card, "Title", view.title, y, theme.text, 20);
	y += LINE_HEIGHT + GATE_CARD.titleGapPx;
	for (const line of view.lines) {
		label(theme, card, `Req_${line.kind}`, `${line.met ? "✓" : "✗"} ${line.text}`, y, line.met ? theme.met : theme.unmet);
		y += LINE_HEIGHT;
	}

	const track = new Instance("Frame");
	track.Name = "Progress";
	track.Position = UDim2.fromOffset(12, y + 4);
	track.Size = new UDim2(1, -24, 0, 6);
	track.BackgroundColor3 = theme.stroke;
	track.BorderSizePixel = 0;
	track.Parent = card;
	const fill = new Instance("Frame");
	fill.Size = UDim2.fromScale(view.progress, 1);
	fill.BackgroundColor3 = theme.progress;
	fill.BorderSizePixel = 0;
	fill.Parent = track;
	y += GATE_CARD.progressPx;

	const button = new Instance("TextButton");
	button.Name = "Unlock";
	button.Position = UDim2.fromOffset(12, y);
	button.Size = new UDim2(1, -24, 0, GATE_CARD.buttonPx);
	button.AutoButtonColor = view.buttonEnabled;
	button.BackgroundColor3 = view.buttonEnabled ? theme.accent : theme.stroke;
	button.TextColor3 = view.buttonEnabled ? theme.textOnAccent : theme.text;
	button.FontFace = theme.font(Enum.FontWeight.Bold);
	button.TextSize = 18;
	button.Text = view.buttonLabel;
	button.Parent = card;
	if (view.buttonEnabled) button.Activated.Connect(() => onUnlock(view.zone));

	card.Parent = parent;
}

/**
 * Mounts the panel under `parent`, redrawing whenever the state source changes. `onUnlock` is
 * called with the zone id when the player presses an enabled Unlock button; the server decides.
 */
export function mountZoneGatePanel(
	parent: Instance,
	source: ZoneStateSource,
	onUnlock: (zone: ZoneId) => void,
	theme: ZoneUiTheme = DEFAULT_ZONE_UI_THEME,
): ZoneGatePanel {
	// A scrolling list of cards. The canvas height is set from the cards drawn (not
	// AutomaticCanvasSize), so it stays right under the menu rail's UIScale.
	const root = new Instance("ScrollingFrame");
	root.Name = "ZoneGatePanel";
	root.BackgroundTransparency = 1;
	root.BorderSizePixel = 0;
	root.AnchorPoint = new Vector2(1, 0.5);
	root.Position = new UDim2(1, -16, 0.5, 0);
	root.Size = new UDim2(0, ZONE_CARD_WIDTH, 0.8, 0);
	root.ScrollingDirection = Enum.ScrollingDirection.Y;
	root.CanvasSize = new UDim2();
	root.ScrollBarThickness = 6;
	root.ScrollBarImageColor3 = theme.accent;
	root.VerticalScrollBarInset = Enum.ScrollBarInset.ScrollBar;
	const list = new Instance("UIListLayout");
	list.Padding = new UDim(0, GATE_CARD.gapPx);
	list.SortOrder = Enum.SortOrder.LayoutOrder;
	list.Parent = root;
	root.Parent = parent;

	const redraw = () => {
		for (const child of root.GetChildren()) {
			if (child.IsA("Frame")) child.Destroy();
		}
		const views = gateViews(source.current());
		views.forEach((view, i) => drawCard(theme, root, view, i, onUnlock));
		root.CanvasSize = UDim2.fromOffset(0, gateListHeight(views.map((v) => v.lines.size())));
	};
	redraw();
	const stop = source.subscribe(redraw);
	return {
		destroy() {
			stop();
			root.Destroy();
		},
	};
}
