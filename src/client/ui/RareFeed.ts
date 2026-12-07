// The rare-catch feed on the HUD (slice 13): a small glass panel under the Settings button with
// the latest lines, newest on top, each tagged with its rarity colour. It is hidden until the
// server says this player may see it (PolicyGate and the flag), and hidden again whenever the
// server says no (fail closed). Tapping it folds it to the newest line or opens all of them,
// and logs feed_click. Lines are plain text (RichText off): they come from preset templates.
import { FeedLine } from "shared/feed/feed";
import { rarityOf } from "shared/collection/catalog";
import { COLORS, GLASS_TRANSPARENCY, TYPE_SIZE, uiFont } from "./theme";

const WIDTH = 320;
const LINE_HEIGHT = 22;
const PAD = 8;

export interface RareFeedPanel {
	set(allowed: boolean, lines: ReadonlyArray<FeedLine>): void;
}

export function createRareFeedPanel(gui: ScreenGui, onClick: () => void): RareFeedPanel {
	const panel = new Instance("TextButton");
	panel.Name = "RareFeed";
	panel.Text = "";
	panel.AutoButtonColor = false;
	panel.AnchorPoint = new Vector2(1, 0);
	// Under the Settings button (top right, 48 px tall at y 16).
	panel.Position = new UDim2(1, -16, 0, 76);
	panel.Size = UDim2.fromOffset(WIDTH, 0);
	panel.AutomaticSize = Enum.AutomaticSize.Y;
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	panel.BorderSizePixel = 0;
	panel.Visible = false;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 12);
	corner.Parent = panel;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.stroke;
	stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	stroke.Parent = panel;
	const padding = new Instance("UIPadding");
	padding.PaddingTop = new UDim(0, PAD);
	padding.PaddingBottom = new UDim(0, PAD);
	padding.PaddingLeft = new UDim(0, PAD + 2);
	padding.PaddingRight = new UDim(0, PAD + 2);
	padding.Parent = panel;
	const layout = new Instance("UIListLayout");
	layout.SortOrder = Enum.SortOrder.LayoutOrder;
	layout.Padding = new UDim(0, 2);
	layout.Parent = panel;
	panel.Parent = gui;

	let folded = false;
	let current: ReadonlyArray<FeedLine> = [];
	let shown = false;

	function draw(): void {
		for (const child of panel.GetChildren()) {
			if (child.IsA("TextLabel")) child.Destroy();
		}
		const count = folded ? math.min(1, current.size()) : current.size();
		for (let i = 0; i < count; i++) {
			const line = current[i];
			const label = new Instance("TextLabel");
			label.Name = `Line${i + 1}`;
			label.LayoutOrder = i + 1;
			label.BackgroundTransparency = 1;
			label.RichText = false;
			label.Text = line.text;
			label.TextSize = TYPE_SIZE.label;
			label.FontFace = uiFont(i === 0 ? Enum.FontWeight.Bold : Enum.FontWeight.Regular);
			label.TextColor3 = i === 0 ? COLORS.textPrimary : COLORS.textSecondary;
			label.TextXAlignment = Enum.TextXAlignment.Left;
			label.TextWrapped = true;
			label.Size = new UDim2(1, 0, 0, LINE_HEIGHT);
			label.AutomaticSize = Enum.AutomaticSize.Y;
			// The rarity colour as a left bar.
			const bar = new Instance("Frame");
			bar.Name = "Rarity";
			bar.BorderSizePixel = 0;
			bar.BackgroundColor3 = Color3.fromHex(rarityOf(line.rarity).colorHex);
			bar.AnchorPoint = new Vector2(1, 0);
			bar.Position = new UDim2(0, -4, 0, 3);
			bar.Size = new UDim2(0, 3, 1, -6);
			bar.Parent = label;
			label.Parent = panel;
		}
		panel.Visible = shown && current.size() > 0;
	}

	panel.Activated.Connect(() => {
		folded = !folded;
		draw();
		onClick();
	});

	return {
		set(allowed, lines) {
			shown = allowed;
			current = allowed ? lines : [];
			draw();
		},
	};
}
