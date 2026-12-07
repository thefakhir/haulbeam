// The weather bar (slice 6): top left, a glass strip with the weather holding now (in its colour,
// with the boosted mutation and the time left) and the next three weathers with their countdowns.
// Takes WeatherBarView (shared/weather/bar.ts) as data; it computes nothing itself.
import type { WeatherBarItem, WeatherBarView } from "shared/weather/bar";
import { COLORS, GLASS_TRANSPARENCY, corner, stroke, uiFont } from "./theme";

/** Wide enough for the longest line, "SOLAR FLARE · Solar-Flared x3 · 3:00 left", at 16 px. */
const WIDTH = 360;
const ROW = 22;
const PAD = 10;

export interface WeatherBar {
	readonly frame: Frame;
	readonly update: (view: WeatherBarView) => void;
	readonly destroy: () => void;
}

function label(parent: Instance, name: string, order: number, size: number, weight: Enum.FontWeight): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.LayoutOrder = order;
	l.BackgroundTransparency = 1;
	l.Size = new UDim2(1, 0, 0, ROW);
	l.FontFace = uiFont(weight);
	l.TextSize = size;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.TextScaled = false;
	l.TextWrapped = true;
	l.AutomaticSize = Enum.AutomaticSize.Y;
	l.TextColor3 = COLORS.textPrimary;
	l.Parent = parent;
	return l;
}

export function createWeatherBar(parent: Instance): WeatherBar {
	const frame = new Instance("Frame");
	frame.Name = "WeatherBar";
	frame.Position = UDim2.fromOffset(8, 8);
	frame.Size = UDim2.fromOffset(WIDTH, PAD * 2 + ROW * 4 + 6);
	frame.AutomaticSize = Enum.AutomaticSize.Y;
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	corner(12, frame);
	const edge = stroke(COLORS.stroke, frame, 1);
	const pad = new Instance("UIPadding");
	pad.PaddingTop = new UDim(0, PAD);
	pad.PaddingBottom = new UDim(0, PAD);
	pad.PaddingLeft = new UDim(0, PAD + 2);
	pad.PaddingRight = new UDim(0, PAD);
	pad.Parent = frame;
	const layout = new Instance("UIListLayout");
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Padding = new UDim(0, 2);
	layout.Parent = frame;

	const current = label(frame, "Current", 1, 16, Enum.FontWeight.Bold);
	const nextRows = [2, 3, 4].map((i) => label(frame, `Next${i - 1}`, i, 15, Enum.FontWeight.SemiBold));

	const paint = (l: TextLabel, item: WeatherBarItem | undefined, empty: string) => {
		if (item === undefined) {
			l.Text = empty;
			l.TextColor3 = COLORS.textSecondary;
			return;
		}
		l.Text = item.text;
		l.TextColor3 = Color3.fromHex(item.colorHex);
	};

	const update = (view: WeatherBarView) => {
		paint(current, view.current, "CLEAR SKIES");
		edge.Color = view.current !== undefined ? Color3.fromHex(view.current.colorHex) : COLORS.stroke;
		nextRows.forEach((row, i) => {
			const item = view.next[i];
			row.Visible = item !== undefined;
			if (item !== undefined) paint(row, item, "");
		});
	};
	frame.Parent = parent;
	return { frame, update, destroy: () => frame.Destroy() };
}
