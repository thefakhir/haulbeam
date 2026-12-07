// The weather bar (slice 6): top left, a glass strip with the weather holding now (in its colour,
// with the boosted mutation and the time left) and the next three weathers with their countdowns.
// On narrow screens (landscape phones) it collapses to one weather on two short lines, sized to
// the space left of the Scrap counter, so it never covers the top-centre HUD (weatherBarLayout).
// Takes WeatherBarView (shared/weather/bar.ts) as data; it computes nothing itself.
import {
	BAR_FULL_HEIGHT,
	WeatherBarItem,
	WeatherBarLayout,
	WeatherBarView,
	compactBarText,
	weatherBarLayout,
} from "shared/weather/bar";
import { COLORS, GLASS_TRANSPARENCY, corner, stroke, uiFont } from "./theme";

const ROW = 22;
const PAD = 10;
const COMPACT_PAD = 8;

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

export function createWeatherBar(gui: ScreenGui): WeatherBar {
	const frame = new Instance("Frame");
	frame.Name = "WeatherBar";
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	corner(12, frame);
	const edge = stroke(COLORS.stroke, frame, 1);

	// Full mode: four rows in a list. The bar grows if a row ever wraps (an hour-long countdown).
	const rows = new Instance("Frame");
	rows.Name = "Rows";
	rows.BackgroundTransparency = 1;
	rows.Size = new UDim2(1, 0, 0, BAR_FULL_HEIGHT);
	rows.AutomaticSize = Enum.AutomaticSize.Y;
	rows.Parent = frame;
	const pad = new Instance("UIPadding");
	pad.PaddingTop = new UDim(0, PAD);
	pad.PaddingBottom = new UDim(0, PAD);
	pad.PaddingLeft = new UDim(0, PAD + 2);
	pad.PaddingRight = new UDim(0, PAD);
	pad.Parent = rows;
	const layout = new Instance("UIListLayout");
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Padding = new UDim(0, 2);
	layout.Parent = rows;
	const current = label(rows, "Current", 1, 16, Enum.FontWeight.Bold);
	const nextRows = [2, 3, 4].map((i) => label(rows, `Next${i - 1}`, i, 15, Enum.FontWeight.SemiBold));

	// Compact mode: one label, fixed size, text scaled down to fit (never grows the bar).
	const compact = new Instance("TextLabel");
	compact.Name = "Compact";
	compact.BackgroundTransparency = 1;
	compact.Position = UDim2.fromOffset(COMPACT_PAD + 2, COMPACT_PAD);
	compact.Size = new UDim2(1, -(COMPACT_PAD * 2 + 2), 1, -COMPACT_PAD * 2);
	compact.FontFace = uiFont(Enum.FontWeight.Bold);
	compact.TextXAlignment = Enum.TextXAlignment.Left;
	compact.TextYAlignment = Enum.TextYAlignment.Center;
	compact.TextWrapped = false;
	compact.TextScaled = true;
	const sizeLimit = new Instance("UITextSizeConstraint");
	sizeLimit.MaxTextSize = 15;
	sizeLimit.MinTextSize = 9;
	sizeLimit.Parent = compact;
	compact.Parent = frame;

	const place = (l: WeatherBarLayout) => {
		frame.Position = UDim2.fromOffset(l.x, l.y);
		frame.Size = UDim2.fromOffset(l.width, l.height);
		// Compact text scales to a fixed box, so only the full bar may grow.
		frame.AutomaticSize = l.mode === "full" ? Enum.AutomaticSize.Y : Enum.AutomaticSize.None;
		rows.Visible = l.mode === "full";
		compact.Visible = l.mode === "compact";
	};
	const relayout = () => place(weatherBarLayout(gui.AbsoluteSize.X));
	relayout();
	const sizeConn = gui.GetPropertyChangedSignal("AbsoluteSize").Connect(relayout);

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
		const shown = view.current ?? view.next[0];
		compact.Text = compactBarText(view) ?? "CLEAR SKIES";
		compact.TextColor3 = shown !== undefined ? Color3.fromHex(shown.colorHex) : COLORS.textSecondary;
	};
	frame.Parent = gui;
	return {
		frame,
		update,
		destroy: () => {
			sizeConn.Disconnect();
			frame.Destroy();
		},
	};
}
