// The rare-catch feed on the HUD (slice 13): a small glass panel at the top right with the latest
// lines, newest on top, each tagged with its rarity colour. It is hidden until the server says
// this player may see it (PolicyGate and the flag), and hidden again whenever the server says no
// (fail closed). Tapping it folds it to the newest line or opens all of them, and logs
// feed_click. Lines are plain text (RichText off): they come from preset templates.
// The menu panels (ui/MenuRail) and the first-time guide (ui/TutorialGuide) reach the top right on
// most screens, so the feed steps aside while a menu is open or the guide shows, like the Drive
// meter does. It also steps aside while the Daily Derelict results card is up (its dim,
// ResultsScrim in ui/DailyHud), where it would cover today's board.
// On touch it stops above the BEAM button (shared/ui/touchLayout): lines are one row each there,
// cut with "...", and only as many as fit show (none on a screen with no room). On short screens it
// also steps aside while the reveal card is up, which reaches the top right there.
import { Players, RunService, UserInputService } from "@rbxts/services";
import { FeedLine } from "shared/feed/feed";
import { rarityOf } from "shared/collection/catalog";
import { FEED, feedLineCap, feedMaxHeight, isShort } from "shared/ui/touchLayout";
import { touchScreen } from "./BeamButton";
import { onMenuChange } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, TYPE_SIZE, uiFont } from "./theme";

const WIDTH = FEED.widthPx;
const LINE_HEIGHT = FEED.linePx;
const PAD = FEED.padPx;
/** Name of the first-time guide's panel (ui/TutorialGuide), in another ScreenGui. */
const GUIDE_PANEL_NAME = "TutorialGuide";
/** The dim under the Daily Derelict results card (ui/DailyHud), in another ScreenGui. */
const RESULTS_GUI_NAME = "DailyHud";
const RESULTS_DIM_NAME = "ResultsScrim";
/** The reveal card (ui/RevealCard), in the collection HUD's ScreenGui. */
const REVEAL_GUI_NAME = "HaulbeamCollectionHud";
const REVEAL_CARD_NAME = "RevealCard";

export interface RareFeedPanel {
	set(allowed: boolean, lines: ReadonlyArray<FeedLine>): void;
}

export function createRareFeedPanel(gui: ScreenGui, onClick: () => void): RareFeedPanel {
	const panel = new Instance("TextButton");
	panel.Name = "RareFeed";
	panel.Text = "";
	panel.AutoButtonColor = false;
	panel.AnchorPoint = new Vector2(1, 0);
	// Top right, clear of the Scrap counter (top centre).
	panel.Position = new UDim2(1, -FEED.rightPx, 0, FEED.topPx);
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
	layout.Padding = new UDim(0, FEED.lineGapPx);
	layout.Parent = panel;
	panel.Parent = gui;

	let folded = false;
	let current: ReadonlyArray<FeedLine> = [];
	let shown = false;
	let menuOpen = false;
	let drawn = 0;
	const touch = UserInputService.TouchEnabled;

	// The guide panel lives in another ScreenGui; look it up by name and keep it once found.
	let guide: GuiObject | undefined;
	const guideShowing = (): boolean => {
		if (guide === undefined || guide.Parent === undefined) {
			const playerGui = Players.LocalPlayer.FindFirstChildOfClass("PlayerGui");
			const found = playerGui?.FindFirstChild(GUIDE_PANEL_NAME, true);
			guide = found !== undefined && found.IsA("GuiObject") ? found : undefined;
		}
		return guide !== undefined && guide.Visible;
	};
	const resultsUp = (): boolean => {
		const playerGui = Players.LocalPlayer.FindFirstChildOfClass("PlayerGui");
		return playerGui?.FindFirstChild(RESULTS_GUI_NAME)?.FindFirstChild(RESULTS_DIM_NAME) !== undefined;
	};
	const revealUp = (): boolean => {
		if (!isShort(touchScreen(gui, touch))) return false;
		const playerGui = Players.LocalPlayer.FindFirstChildOfClass("PlayerGui");
		return playerGui?.FindFirstChild(REVEAL_GUI_NAME)?.FindFirstChild(REVEAL_CARD_NAME) !== undefined;
	};
	const updateVisible = () => {
		panel.Visible = shown && drawn > 0 && !menuOpen && !guideShowing() && !resultsUp() && !revealUp();
	};

	function draw(): void {
		for (const child of panel.GetChildren()) {
			if (child.IsA("TextLabel")) child.Destroy();
		}
		// On touch, only the lines that fit above BEAM, one row each.
		const max = feedMaxHeight(touchScreen(gui, touch));
		const count = feedLineCap(max, folded ? math.min(1, current.size()) : current.size());
		drawn = count;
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
			label.Size = new UDim2(1, 0, 0, LINE_HEIGHT);
			if (max === undefined) {
				label.TextWrapped = true;
				label.AutomaticSize = Enum.AutomaticSize.Y;
			} else {
				label.TextTruncate = Enum.TextTruncate.AtEnd;
			}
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
		updateVisible();
	}

	onMenuChange((id) => {
		menuOpen = id !== undefined;
		updateVisible();
	});
	// The results dim comes and goes with the Daily HUD: step aside the moment it does.
	const playerGui = Players.LocalPlayer.FindFirstChildOfClass("PlayerGui");
	if (playerGui) {
		const onDim = (d: Instance) => {
			if (d.Name === RESULTS_DIM_NAME || d.Name === REVEAL_CARD_NAME) task.defer(updateVisible);
		};
		playerGui.DescendantAdded.Connect(onDim);
		playerGui.DescendantRemoving.Connect(onDim);
	}
	// A turned or resized screen changes how many lines fit above BEAM.
	gui.GetPropertyChangedSignal("AbsoluteSize").Connect(draw);
	// The guide shows and hides on its own; check it a few times a second.
	let acc = 0;
	RunService.Heartbeat.Connect((dt) => {
		acc += dt;
		if (acc < 0.25) return;
		acc = 0;
		updateVisible();
	});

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
