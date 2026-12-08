// The Salvage Drive meter (top centre, below the towing band): a bar that fills with every docked
// tow in the server, then turns Bonus Storm green with a countdown while the storm runs.
// It only reads the attributes the server sets on ReplicatedStorage.HaulbeamDrive.
//
// Placement: the band under the Scrap counter, y 72 to 116, belongs to the tension bar (shown
// exactly while the player tows, which is when this meter moves), the zone result line and the
// toasts. The space left of the Scrap counter goes to the weather bar and the space right of it
// to the +Scrap and Beam Power pops, so the meter sits under the band instead.
// The first-time guide panel (ui/TutorialGuide) is also top centre from y 120 and shows only during
// a new player's first tows, so this meter hides while that panel is visible. The menu panels
// (ui/MenuRail) also cover the top centre, so it hides while a menu is open too. Keep BAND_BOTTOM
// in step with the tension bar.
import { Players, RunService, Workspace } from "@rbxts/services";
import { DAILY_ATTR } from "shared/daily/contract";
import { DRIVE_ATTR, meterText } from "shared/drive/contract";
import { onMenuChange } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

/** Lowest edge of the towing band: the tension bar (y 80, 30 tall) and the zone result (y 80, 36 tall). */
const BAND_BOTTOM = 116;
const GAP = 8;
const WIDTH = 260;
const HEIGHT = 30;

/** Name of the first-time guide's panel (ui/TutorialGuide), in the main HUD's ScreenGui. */
const GUIDE_PANEL_NAME = "TutorialGuide";

function num(folder: Instance, name: string): number {
	const v = folder.GetAttribute(name);
	return typeIs(v, "number") ? v : 0;
}

export function createDriveMeter(gui: ScreenGui, folder: Instance): void {
	const panel = new Instance("Frame");
	panel.Name = "DriveMeter";
	panel.AnchorPoint = new Vector2(0.5, 0);
	panel.Position = new UDim2(0.5, 0, 0, BAND_BOTTOM + GAP);
	panel.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 10);
	corner.Parent = panel;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.stroke;
	stroke.Parent = panel;
	panel.Parent = gui;

	const fill = new Instance("Frame");
	fill.Name = "Fill";
	fill.BorderSizePixel = 0;
	fill.BackgroundColor3 = COLORS.accent;
	fill.BackgroundTransparency = 0.55;
	fill.Size = UDim2.fromScale(0, 1);
	const fillCorner = new Instance("UICorner");
	fillCorner.CornerRadius = new UDim(0, 10);
	fillCorner.Parent = fill;
	fill.Parent = panel;

	const label = new Instance("TextLabel");
	label.Name = "Label";
	label.BackgroundTransparency = 1;
	label.Size = UDim2.fromScale(1, 1);
	label.FontFace = uiFont(Enum.FontWeight.Bold);
	label.TextSize = 14;
	label.TextColor3 = COLORS.textPrimary;
	label.ZIndex = 2;
	label.Parent = panel;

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

	let menuOpen = false;
	let lastText = "";
	const draw = () => {
		// The Daily Derelict HUD takes the top centre during a run.
		const inDaily = Players.LocalPlayer.GetAttribute(DAILY_ATTR.running) === true;
		panel.Visible = !menuOpen && !inDaily && !guideShowing();
		const points = num(folder, DRIVE_ATTR.points);
		const target = math.max(1, num(folder, DRIVE_ATTR.target));
		const left = num(folder, DRIVE_ATTR.stormEndsAt) - Workspace.GetServerTimeNow();
		const storm = left > 0;
		fill.Size = UDim2.fromScale(storm ? 1 : math.clamp(points / target, 0, 1), 1);
		fill.BackgroundColor3 = storm ? COLORS.success : COLORS.accent;
		stroke.Color = storm ? COLORS.success : COLORS.stroke;
		const text = meterText(points, target, math.max(0, left));
		if (text !== lastText) {
			lastText = text;
			label.Text = text;
		}
	};
	for (const name of [DRIVE_ATTR.points, DRIVE_ATTR.target, DRIVE_ATTR.stormEndsAt]) {
		folder.GetAttributeChangedSignal(name).Connect(draw);
	}
	onMenuChange((id) => {
		menuOpen = id !== undefined;
		draw();
	});
	// The countdown ticks once a second on its own; the draw skips when nothing changed.
	let acc = 0;
	RunService.Heartbeat.Connect((dt) => {
		acc += dt;
		if (acc < 0.25) return;
		acc = 0;
		draw();
	});
	draw();
}
