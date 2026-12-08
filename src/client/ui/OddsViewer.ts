// Odds viewer (slice 4): a glass panel listing the odds a spawn roll uses, by section (rarity,
// bots, size, variant). Takes OddsViewerData (shared/collection/odds) as props; it computes
// nothing itself, so the numbers on screen are exactly the ones the data builder produced from
// the roll tables. Mounted by client/collectionClient.ts behind the ODDS button; the menu rail
// (MenuRail.ts) shows and hides it and adds its X.
import type { OddsRow, OddsViewerData } from "shared/collection/odds";
import { CardTheme, DEFAULT_CARD_THEME } from "./collectionTheme";

const WIDTH = 340;
const ROW_HEIGHT = 22;
const HEADER_HEIGHT = 28;
const PAD = 12;

export interface OddsViewerProps {
	readonly data: OddsViewerData;
	readonly theme?: CardTheme;
}

export interface OddsViewer {
	readonly frame: Frame;
	/** Redraws with new data (e.g. when a boosted table starts, slice 6). */
	readonly update: (data: OddsViewerData) => void;
	readonly destroy: () => void;
}

function text(parent: Instance, value: string, theme: CardTheme, size: number, weight: Enum.FontWeight): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.Text = value;
	l.TextColor3 = theme.text;
	l.FontFace = theme.font(weight);
	l.TextSize = size;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.Parent = parent;
	return l;
}

function rowFrame(parent: Instance, r: OddsRow, order: number, theme: CardTheme): void {
	const f = new Instance("Frame");
	f.Name = `Row_${r.id}`;
	f.LayoutOrder = order;
	f.Size = new UDim2(1, 0, 0, ROW_HEIGHT);
	f.BackgroundTransparency = 1;
	f.Parent = parent;

	const name = text(f, r.label, theme, 15, Enum.FontWeight.SemiBold);
	name.Size = new UDim2(0.42, 0, 1, 0);
	if (r.colorHex !== undefined) name.TextColor3 = Color3.fromHex(r.colorHex);

	if (r.detail !== undefined) {
		const detail = text(f, r.detail, theme, 13, Enum.FontWeight.Regular);
		detail.Position = UDim2.fromScale(0.42, 0);
		detail.Size = new UDim2(0.22, 0, 1, 0);
		detail.TextTransparency = 0.3;
	}

	const pct = text(f, r.oneInText !== undefined ? `${r.percentText} (${r.oneInText})` : r.percentText, theme, 15, Enum.FontWeight.Bold);
	pct.AnchorPoint = new Vector2(1, 0);
	pct.Position = UDim2.fromScale(1, 0);
	pct.Size = new UDim2(0.36, 0, 1, 0);
	pct.TextXAlignment = Enum.TextXAlignment.Right;
}

export function createOddsViewer(parent: Instance, props: OddsViewerProps): OddsViewer {
	const theme = props.theme ?? DEFAULT_CARD_THEME;

	const frame = new Instance("Frame");
	frame.Name = "OddsViewer";
	frame.AnchorPoint = new Vector2(0.5, 0.5);
	frame.Position = UDim2.fromScale(0.5, 0.5);
	frame.Size = new UDim2(0, WIDTH, 0.7, 0);
	frame.BackgroundColor3 = theme.glass;
	frame.BackgroundTransparency = theme.glassTransparency;
	frame.BorderSizePixel = 0;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 12);
	corner.Parent = frame;
	const stroke = new Instance("UIStroke");
	stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	stroke.Color = theme.stroke;
	stroke.Thickness = 1;
	stroke.Parent = frame;

	const title = text(frame, "ODDS", theme, 20, Enum.FontWeight.Bold);
	title.Name = "Title";
	title.Position = UDim2.fromOffset(PAD, PAD);
	title.Size = new UDim2(1, -PAD * 2 - 48, 0, 24);

	const list = new Instance("ScrollingFrame");
	list.Name = "List";
	// The list starts under the menu rail's X (44 px, top right).
	list.Position = UDim2.fromOffset(PAD, PAD + 40);
	list.Size = new UDim2(1, -PAD * 2, 1, -PAD * 2 - 40);
	list.BackgroundTransparency = 1;
	list.BorderSizePixel = 0;
	list.ScrollBarThickness = 4;
	// Keep the scroll bar beside the rows, not over the right-aligned percentages.
	list.VerticalScrollBarInset = Enum.ScrollBarInset.ScrollBar;
	list.AutomaticCanvasSize = Enum.AutomaticSize.Y;
	list.CanvasSize = new UDim2();
	list.Parent = frame;
	const layout = new Instance("UIListLayout");
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Padding = new UDim(0, 2);
	layout.Parent = list;

	const render = (data: OddsViewerData) => {
		for (const child of list.GetChildren()) {
			if (!child.IsA("UIListLayout")) child.Destroy();
		}
		let order = 0;
		if (data.label !== undefined) {
			order += 1;
			const note = text(list, data.label, theme, 14, Enum.FontWeight.SemiBold);
			note.Name = "Label";
			note.LayoutOrder = order;
			note.Size = new UDim2(1, 0, 0, ROW_HEIGHT);
			note.TextColor3 = theme.accent;
		}
		for (const section of data.sections) {
			order += 1;
			const header = text(list, section.title.upper(), theme, 14, Enum.FontWeight.Bold);
			header.Name = `Section_${section.title}`;
			header.LayoutOrder = order;
			header.Size = new UDim2(1, 0, 0, HEADER_HEIGHT);
			header.TextYAlignment = Enum.TextYAlignment.Bottom;
			header.TextTransparency = 0.25;
			if (section.note !== undefined) {
				order += 1;
				const note = text(list, section.note, theme, 13, Enum.FontWeight.Regular);
				note.Name = `Note_${section.title}`;
				note.LayoutOrder = order;
				note.Size = new UDim2(1, 0, 0, 0);
				note.AutomaticSize = Enum.AutomaticSize.Y;
				note.TextWrapped = true;
				note.TextTransparency = 0.35;
			}
			for (const r of section.rows) {
				order += 1;
				rowFrame(list, r, order, theme);
			}
		}
	};
	render(props.data);
	frame.Parent = parent;

	return {
		frame,
		update: render,
		destroy: () => frame.Destroy(),
	};
}
