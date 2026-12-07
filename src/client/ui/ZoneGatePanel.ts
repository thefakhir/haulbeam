// Zone gate panel: one card per gated zone with its requirements (zone before it, Beam Power,
// Scrap fee), a progress bar and an Unlock button. It only draws shared/zones/view gateViews;
// every rule and string is there. Not mounted yet: see INTEGRATION-slice5.md.

import { ZoneId } from "shared/content/generatedZones";
import { ZoneStateSource } from "shared/zones/seams";
import { GateView, gateViews } from "shared/zones/view";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

const CARD_WIDTH = 300;
const LINE_HEIGHT = 22;
const MET = Color3.fromHex("#8BE86A");
const UNMET = Color3.fromHex("#FF7A5C");

export interface ZoneGatePanel {
	/** Stops listening and removes the panel. */
	destroy(): void;
}

function label(parent: Instance, name: string, text: string, y: number, color: Color3, size = 16): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.Position = UDim2.fromOffset(12, y);
	l.Size = new UDim2(1, -24, 0, LINE_HEIGHT);
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.FontFace = uiFont(Enum.FontWeight.SemiBold);
	l.TextSize = size;
	l.TextColor3 = color;
	l.Text = text;
	l.Parent = parent;
	return l;
}

function drawCard(parent: Instance, view: GateView, order: number, onUnlock: (zone: ZoneId) => void): void {
	const card = new Instance("Frame");
	card.Name = `Gate_${view.zone}`;
	card.LayoutOrder = order;
	card.BackgroundColor3 = COLORS.glassTint;
	card.BackgroundTransparency = GLASS_TRANSPARENCY;
	const height = 12 + LINE_HEIGHT + 4 + view.lines.size() * LINE_HEIGHT + 14 + 40 + 12;
	card.Size = UDim2.fromOffset(CARD_WIDTH, height);
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.stroke;
	stroke.Parent = card;

	let y = 12;
	label(card, "Title", view.title, y, COLORS.textPrimary, 20);
	y += LINE_HEIGHT + 4;
	for (const line of view.lines) {
		label(card, `Req_${line.kind}`, `${line.met ? "✓" : "✗"} ${line.text}`, y, line.met ? MET : UNMET);
		y += LINE_HEIGHT;
	}

	const track = new Instance("Frame");
	track.Name = "Progress";
	track.Position = UDim2.fromOffset(12, y + 4);
	track.Size = new UDim2(1, -24, 0, 6);
	track.BackgroundColor3 = COLORS.stroke;
	track.BorderSizePixel = 0;
	track.Parent = card;
	const fill = new Instance("Frame");
	fill.Size = UDim2.fromScale(view.progress, 1);
	fill.BackgroundColor3 = COLORS.beamPower;
	fill.BorderSizePixel = 0;
	fill.Parent = track;
	y += 14;

	const button = new Instance("TextButton");
	button.Name = "Unlock";
	button.Position = UDim2.fromOffset(12, y);
	button.Size = new UDim2(1, -24, 0, 40);
	button.AutoButtonColor = view.buttonEnabled;
	button.BackgroundColor3 = view.buttonEnabled ? COLORS.accent : COLORS.stroke;
	button.TextColor3 = view.buttonEnabled ? COLORS.textOnAccent : COLORS.textPrimary;
	button.FontFace = uiFont(Enum.FontWeight.Bold);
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
): ZoneGatePanel {
	const root = new Instance("Frame");
	root.Name = "ZoneGatePanel";
	root.BackgroundTransparency = 1;
	root.AnchorPoint = new Vector2(1, 0.5);
	root.Position = new UDim2(1, -16, 0.5, 0);
	root.Size = new UDim2(0, CARD_WIDTH, 0.8, 0);
	const list = new Instance("UIListLayout");
	list.Padding = new UDim(0, 8);
	list.SortOrder = Enum.SortOrder.LayoutOrder;
	list.Parent = root;
	root.Parent = parent;

	const redraw = () => {
		for (const child of root.GetChildren()) {
			if (child.IsA("Frame")) child.Destroy();
		}
		gateViews(source.current()).forEach((view, i) => drawCard(root, view, i, onUnlock));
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
