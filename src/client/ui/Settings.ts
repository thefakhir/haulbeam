// The Settings screen shell (slice 1b) with its first page, Credits. A "Settings" button in the
// top-right corner opens a glass panel with a tab row and the page. The menu rail (MenuRail.ts)
// owns opening and closing: the button again, the panel's X, Escape or the gamepad B button hide
// it, and opening another menu closes it. Pages are registered by name with addPage; code that starts before the screen exists
// (slice 2's Lite setting) uses whenSettings.
// Credits shows every source (CC-BY lines first, in full) from the generated credits.
import { CREDITS } from "shared/generated/art";
import { creditRows, SETTINGS_PAGE_TITLES } from "shared/ui/credits";
import { registerMenu } from "./MenuRail";
import { button, COLORS, glassPanel, SPACE, titleFont, TYPE_SIZE, uiFont } from "./theme";

export interface SettingsScreen {
	open(): void;
	close(): void;
	isOpen(): boolean;
	/** Adds a page: a tab with this title whose content is built into the given frame. */
	addPage(id: string, title: string, build: (content: ScrollingFrame) => void): void;
}

function label(text: string, size: number, weight: Enum.FontWeight, color: Color3, parent: Instance): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.Text = text;
	l.TextSize = size;
	l.FontFace = uiFont(weight);
	l.TextColor3 = color;
	l.TextWrapped = true;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.AutomaticSize = Enum.AutomaticSize.Y;
	l.Size = new UDim2(1, 0, 0, 0);
	l.Parent = parent;
	return l;
}

function buildCredits(content: ScrollingFrame): void {
	let order = 0;
	for (const row of creditRows(CREDITS)) {
		order += 1;
		const l =
			row.kind === "title"
				? label(row.text.upper(), TYPE_SIZE.label, Enum.FontWeight.Bold, COLORS.accent, content)
				: label(row.text, TYPE_SIZE.body, Enum.FontWeight.Regular, COLORS.textPrimary, content);
		l.Name = `${row.kind}${order}`;
		l.LayoutOrder = order;
	}
}

let screen: SettingsScreen | undefined;
const waiting = new Array<(s: SettingsScreen) => void>();

/** Calls fn with the Settings screen once it exists (at once if it already does). */
export function whenSettings(fn: (s: SettingsScreen) => void): void {
	if (screen) fn(screen);
	else waiting.push(fn);
}

export function createSettings(gui: ScreenGui): SettingsScreen {
	const toggle = button("SettingsButton", "Settings", "secondary", gui);
	toggle.AnchorPoint = new Vector2(1, 0);
	toggle.Position = new UDim2(1, -16, 0, 16);
	toggle.Size = UDim2.fromOffset(120, 48);
	toggle.TextSize = TYPE_SIZE.body;

	const panel = glassPanel("SettingsPanel", gui);
	panel.AnchorPoint = new Vector2(0.5, 0.5);
	panel.Position = UDim2.fromScale(0.5, 0.5);
	panel.Size = new UDim2(0.6, 0, 0.7, 0);
	const constraint = new Instance("UISizeConstraint");
	constraint.MaxSize = new Vector2(760, 640);
	constraint.MinSize = new Vector2(300, 260);
	constraint.Parent = panel;

	const title = new Instance("TextLabel");
	title.Name = "Title";
	title.BackgroundTransparency = 1;
	title.Text = "SETTINGS";
	title.FontFace = titleFont();
	title.TextSize = TYPE_SIZE.screenTitle;
	title.TextColor3 = COLORS.textPrimary;
	title.TextXAlignment = Enum.TextXAlignment.Left;
	// Leaves the top-right corner to the menu rail's X.
	title.Size = new UDim2(1, -56, 0, 40);
	title.Parent = panel;

	const tabs = new Instance("Frame");
	tabs.Name = "Tabs";
	tabs.BackgroundTransparency = 1;
	tabs.Position = new UDim2(0, 0, 0, 52);
	tabs.Size = new UDim2(1, 0, 0, 36);
	tabs.Parent = panel;
	const tabLayout = new Instance("UIListLayout");
	tabLayout.FillDirection = Enum.FillDirection.Horizontal;
	tabLayout.Padding = new UDim(0, SPACE.cardGap);
	tabLayout.SortOrder = Enum.SortOrder.LayoutOrder;
	tabLayout.Parent = tabs;

	const pages = new Map<string, ScrollingFrame>();
	const tabButtons = new Map<string, TextButton>();

	function show(id: string): void {
		for (const [pid, page] of pages) page.Visible = pid === id;
		for (const [pid, b] of tabButtons) {
			b.TextColor3 = pid === id ? COLORS.accent : COLORS.textSecondary;
		}
	}

	function addPage(id: string, pageTitle: string, build: (content: ScrollingFrame) => void): void {
		const tab = new Instance("TextButton");
		tab.Name = `Tab_${id}`;
		tab.Text = pageTitle.upper();
		tab.FontFace = uiFont(Enum.FontWeight.Bold);
		tab.TextSize = TYPE_SIZE.label;
		tab.BackgroundTransparency = 1;
		tab.AutomaticSize = Enum.AutomaticSize.X;
		tab.Size = new UDim2(0, 0, 1, 0);
		tab.LayoutOrder = pages.size() + 1;
		tab.Parent = tabs;
		tab.Activated.Connect(() => show(id));
		tabButtons.set(id, tab);

		const content = new Instance("ScrollingFrame");
		content.Name = `Page_${id}`;
		content.BackgroundTransparency = 1;
		content.BorderSizePixel = 0;
		content.Position = new UDim2(0, 0, 0, 100);
		content.Size = new UDim2(1, 0, 1, -100);
		content.AutomaticCanvasSize = Enum.AutomaticSize.Y;
		content.CanvasSize = new UDim2(0, 0, 0, 0);
		content.ScrollBarThickness = 6;
		content.ScrollBarImageColor3 = COLORS.strokeHi;
		content.Visible = false;
		content.Parent = panel;
		const layout = new Instance("UIListLayout");
		layout.Padding = new UDim(0, SPACE.grid * 2);
		layout.SortOrder = Enum.SortOrder.LayoutOrder;
		layout.Parent = content;
		build(content);
		pages.set(id, content);
		if (pages.size() === 1) show(id);
	}

	const menu = registerMenu({ id: "settings", button: toggle, panel, place: "center" });
	addPage("credits", SETTINGS_PAGE_TITLES.credits, buildCredits);

	const created: SettingsScreen = {
		open() {
			menu.open();
		},
		close() {
			menu.close();
		},
		isOpen() {
			return menu.isOpen();
		},
		addPage(id, pageTitle, build) {
			addPage(id, pageTitle, build);
		},
	};
	screen = created;
	for (const fn of waiting) fn(created);
	waiting.clear();
	return created;
}
