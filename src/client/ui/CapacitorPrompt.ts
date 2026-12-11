// The Capacitor Rig rhythm prompt (slice 3). Near the rig a panel shows a charge bar with the
// good zone and the perfect zone marked. Hold F (or the CHARGE button on touch and mouse), watch
// the bar fill and let go inside the zone. The bar is only a guide: the server times the hold
// from when the press and the release reach it, and its answer (PERFECT +5, GOOD +2, MISS,
// CAPPED) shows under the bar. The rig's ring pulses on the charge rhythm (off in Lite).
// A hold always ends (shared/ui/touchLayout ChargeHold): when the key, mouse button or finger that
// started it lets go, wherever the finger has slid to; when the player walks out of range; or a
// second after the bar is full. Where the panel sits comes from the touch layout too: bottom centre
// on tall screens, at the bottom and left of BEAM on short ones.
import { Players, RunService, TweenService, UserInputService, Workspace } from "@rbxts/services";
import { CAPACITOR } from "shared/content/generated";
import { ChargeGrade } from "shared/training/capacitor";
import { CAPACITOR_RIG } from "shared/training/contract";
import { LiteMode } from "../controllers/LiteMode";
import { TrainingNet } from "../net/trainingNet";
import { CAPACITOR_PANEL, ChargeHold, capacitorRect } from "shared/ui/touchLayout";
import { touchScreen } from "./BeamButton";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

const GOOD_COLOR = Color3.fromHex("#FFB02E");
const PERFECT_COLOR = Color3.fromHex("#7DFF6A");
/** The client shows the prompt a little inside the server's range, so a press is never refused. */
const RANGE_MARGIN = 1;
/** The bar spans this many seconds of hold. */
const BAR_SECONDS = CAPACITOR.targetHoldSeconds + 2 * CAPACITOR.goodWindowSeconds;

const GRADE_TEXT: { readonly [K in ChargeGrade]: string } = {
	perfect: "PERFECT",
	good: "GOOD",
	miss: "MISS",
	capped: "CAPACITOR COOLING: try again in a moment",
};

function rig(): Model | undefined {
	const m = Workspace.FindFirstChild(CAPACITOR_RIG);
	return m !== undefined && m.IsA("Model") ? m : undefined;
}

function zone(parent: Frame, name: string, from: number, to: number, color: Color3): void {
	const f = new Instance("Frame");
	f.Name = name;
	f.Position = new UDim2(from / BAR_SECONDS, 0, 0, 0);
	f.Size = new UDim2((to - from) / BAR_SECONDS, 0, 1, 0);
	f.BackgroundColor3 = color;
	f.BackgroundTransparency = 0.45;
	f.BorderSizePixel = 0;
	f.Parent = parent;
}

export function createCapacitorPrompt(gui: ScreenGui, net: TrainingNet, lite: LiteMode): void {
	const player = Players.LocalPlayer;
	const c = CAPACITOR;

	const panel = new Instance("Frame");
	panel.Name = "CapacitorPrompt";
	const place = () => {
		const r = capacitorRect(touchScreen(gui, UserInputService.TouchEnabled));
		panel.Position = UDim2.fromOffset(r.x, r.y);
		panel.Size = UDim2.fromOffset(r.w, r.h);
	};
	place();
	gui.GetPropertyChangedSignal("AbsoluteSize").Connect(place);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	panel.Visible = false;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 12);
	corner.Parent = panel;
	panel.Parent = gui;

	const title = new Instance("TextLabel");
	title.BackgroundTransparency = 1;
	title.Position = UDim2.fromOffset(12, 6);
	title.Size = new UDim2(1, -24, 0, 22);
	title.TextXAlignment = Enum.TextXAlignment.Left;
	title.FontFace = uiFont(Enum.FontWeight.Bold);
	title.TextSize = 16;
	title.TextScaled = true;
	const titleLimit = new Instance("UITextSizeConstraint");
	titleLimit.MaxTextSize = 16;
	titleLimit.MinTextSize = 12;
	titleLimit.Parent = title;
	title.TextColor3 = COLORS.textPrimary;
	title.Text = UserInputService.TouchEnabled
		? "CAPACITOR: hold CHARGE, let go in the zone"
		: "CAPACITOR: hold F, let go in the zone";
	title.Parent = panel;

	const bar = new Instance("Frame");
	bar.Name = "Bar";
	bar.Position = UDim2.fromOffset(12, 34);
	bar.Size = new UDim2(1, -24, 0, 18);
	bar.BackgroundColor3 = Color3.fromHex("#1B1E2B");
	bar.BorderSizePixel = 0;
	bar.Parent = panel;
	zone(bar, "Good", c.targetHoldSeconds - c.goodWindowSeconds, c.targetHoldSeconds + c.goodWindowSeconds, GOOD_COLOR);
	zone(bar, "Perfect", c.targetHoldSeconds - c.perfectWindowSeconds, c.targetHoldSeconds + c.perfectWindowSeconds, PERFECT_COLOR);
	const fill = new Instance("Frame");
	fill.Name = "Fill";
	fill.Size = new UDim2(0, 0, 1, 0);
	fill.BackgroundColor3 = COLORS.beamMain;
	fill.BackgroundTransparency = 0.2;
	fill.BorderSizePixel = 0;
	fill.ZIndex = 2;
	fill.Parent = bar;

	const result = new Instance("TextLabel");
	result.Name = "Result";
	result.BackgroundTransparency = 1;
	result.Position = UDim2.fromOffset(12, 56);
	result.Size = new UDim2(1, -140, 0, CAPACITOR_PANEL.chargeHeightPx);
	result.TextXAlignment = Enum.TextXAlignment.Left;
	result.TextWrapped = true;
	result.FontFace = uiFont(Enum.FontWeight.Heavy);
	result.TextSize = 18;
	result.TextScaled = true;
	const resultLimit = new Instance("UITextSizeConstraint");
	resultLimit.MaxTextSize = 18;
	resultLimit.MinTextSize = 12;
	resultLimit.Parent = result;
	result.TextColor3 = COLORS.textPrimary;
	result.Text = "";
	result.Parent = panel;

	const button = new Instance("TextButton");
	button.Name = "ChargeButton";
	button.AnchorPoint = new Vector2(1, 0);
	button.Position = new UDim2(1, -12, 0, 58);
	button.Size = UDim2.fromOffset(110, CAPACITOR_PANEL.chargeHeightPx);
	button.BackgroundColor3 = COLORS.accent;
	button.AutoButtonColor = false;
	button.Text = "CHARGE";
	button.TextColor3 = COLORS.textOnAccent;
	button.FontFace = uiFont(Enum.FontWeight.Heavy);
	button.TextSize = 18;
	const bCorner = new Instance("UICorner");
	bCorner.CornerRadius = new UDim(0, 10);
	bCorner.Parent = button;
	button.Parent = panel;

	let near = false;
	// What holds CHARGE: "key" (F), "mouse" (the left button), or the touch's own InputObject,
	// which stays the same object from the touch's start to its end.
	type Source = "key" | "mouse" | InputObject;
	const hold = new ChargeHold<Source>(BAR_SECONDS);
	/** The source an input belongs to, or undefined for inputs that never charge. */
	const sourceOf = (input: InputObject): Source | undefined => {
		if (input.KeyCode === Enum.KeyCode.F) return "key";
		if (input.UserInputType === Enum.UserInputType.MouseButton1) return "mouse";
		if (input.UserInputType === Enum.UserInputType.Touch) return input;
		return undefined;
	};

	const press = (source: Source) => {
		if (!hold.press(source, near, os.clock())) return;
		result.Text = "";
		net.capacitor("press");
	};
	const sendRelease = () => net.capacitor("release");

	UserInputService.InputBegan.Connect((input, processed) => {
		if (!processed && input.KeyCode === Enum.KeyCode.F) press("key");
	});
	// Every input end is checked, also ones a GUI took (a finger lifted over another button).
	UserInputService.InputEnded.Connect((input) => {
		const source = sourceOf(input);
		if (source !== undefined && hold.end(source)) sendRelease();
	});
	button.InputBegan.Connect((input) => {
		const source = sourceOf(input);
		if (source !== undefined && source !== "key") press(source);
	});
	UserInputService.WindowFocusReleased.Connect(() => {
		if (hold.cancel()) sendRelease();
	});

	net.onCapacitorResult((grade, gain) => {
		// A result that lands after the player walked away is not shown on the next visit.
		if (!near) return;
		result.Text = gain > 0 ? `${GRADE_TEXT[grade]} +${gain}` : GRADE_TEXT[grade];
		result.TextColor3 = grade === "perfect" ? PERFECT_COLOR : grade === "good" ? GOOD_COLOR : COLORS.textPrimary;
		const ring = rig()?.FindFirstChild("Ring");
		if (grade === "perfect" && ring !== undefined && ring.IsA("BasePart")) {
			const before = ring.Color;
			ring.Color = Color3.fromHex("#E8FEFF");
			task.delay(0.25, () => (ring.Color = before));
		}
	});

	// The ring pulses on the rhythm: one beat per target hold. Lite mode stops the tween.
	let pulse: Tween | undefined;
	const setPulse = (on: boolean) => {
		const ring = rig()?.FindFirstChild("Ring");
		if (ring === undefined || !ring.IsA("BasePart")) return;
		pulse?.Cancel();
		pulse = undefined;
		ring.Transparency = 0;
		if (!on) return;
		pulse = TweenService.Create(
			ring,
			new TweenInfo(c.targetHoldSeconds / 2, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true),
			{ Transparency: 0.55 },
		);
		pulse.Play();
	};
	lite.onChange((isLite) => setPulse(near && !isLite));

	RunService.Heartbeat.Connect(() => {
		const model = rig();
		const root = player.Character?.FindFirstChild("HumanoidRootPart");
		let nowNear = false;
		if (model !== undefined && root !== undefined && root.IsA("BasePart")) {
			const p = model.GetPivot().Position;
			const flat = new Vector3(root.Position.X - p.X, 0, root.Position.Z - p.Z);
			nowNear = flat.Magnitude <= c.rangeStuds - RANGE_MARGIN;
		}
		const now = os.clock();
		if (nowNear !== near) {
			near = nowNear;
			// Walking out of range ends a hold; each visit starts with an empty bar and no result.
			if (!near && hold.cancel()) sendRelease();
			result.Text = "";
			panel.Visible = near;
			setPulse(near && !lite.isLite());
		}
		if (hold.expire(now)) sendRelease();
		fill.Size = new UDim2(math.clamp(hold.heldFor(now) / BAR_SECONDS, 0, 1), 0, 1, 0);
	});
}
