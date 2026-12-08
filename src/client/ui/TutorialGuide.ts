// The first-time guide's client side: draws the step the server keeps in the TutorialStep
// player attribute (shared/tutorial/steps), one step at a time.
//   grab:  a prompt worded for the input (keyboard and mouse, or touch), and the wreck a press
//          would grab glows (a Highlight on its local copy).
//   bring: "Bring it to your dock", and a beacon (a light column with a YOUR DOCK marker that
//          shows through walls) over the player's own dock bay (shared/tow/bay).
//   done:  right after the first dock, "Landed! ..." for a few seconds; then nothing, ever.
// Glass panel and type from the UI theme; the text scales down on small screens but never
// below the phone minimum.

import { Players, RunService, UserInputService, Workspace } from "@rbxts/services";
import { LOOK_NAME } from "shared/art/attach";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { plotBay } from "shared/tow/bay";
import {
	InputKind,
	LANDED_PROMPT,
	TUTORIAL_ATTR,
	TutorialPrompt,
	TutorialStep,
	isTutorialStep,
	tutorialPrompt,
} from "shared/tutorial/steps";
import { onMenuChange } from "./MenuRail";
import { COLORS, MIN_TEXT_PX, TYPE_SIZE, glassPanel, uiFont } from "./theme";

/** Seconds the "Landed!" message stays. */
const LANDED_SECONDS = 6;
/** Seconds between target refreshes for the highlight. */
const TARGET_REFRESH_SECONDS = 0.2;
const PANEL_MAX_WIDTH = 620;
/** Below the tension bar (TensionBar sits at 80 px, 30 px tall). */
const PANEL_TOP_PX = 120;
const PANEL_HEIGHT_PX = 100;
/** Bottom edge of the guide panel; the retire banner sits below it so the two never overlap. */
export const GUIDE_PANEL_BOTTOM_PX = PANEL_TOP_PX + PANEL_HEIGHT_PX;
const BEACON_HEIGHT = 60;

export interface TutorialGuideDeps {
	/** The wreck a BEAM press would grab now, or undefined. */
	readonly target: () => string | undefined;
	/** The local drifting copy of a wreck (to highlight). */
	readonly localPart: (wreckId: string) => BasePart | undefined;
}

function inputKind(): InputKind {
	const last = UserInputService.GetLastInputType();
	if (last === Enum.UserInputType.Touch) return "touch";
	if (UserInputService.TouchEnabled && !UserInputService.KeyboardEnabled) return "touch";
	return "keyboard";
}

function label(name: string, parent: Instance, size: number, weight: Enum.FontWeight, color: Color3): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.TextColor3 = color;
	l.FontFace = uiFont(weight);
	l.TextScaled = true;
	l.TextWrapped = true;
	const limit = new Instance("UITextSizeConstraint");
	limit.MaxTextSize = size;
	limit.MinTextSize = MIN_TEXT_PX;
	limit.Parent = l;
	l.Parent = parent;
	return l;
}

/** The beacon over a dock bay: a tall see-through light column and a YOUR DOCK marker. Local only. */
function buildBeacon(plotIndex: number): Model {
	const bay = plotBay(plotIndex);
	const model = new Instance("Model");
	model.Name = "HaulbeamTutorialBeacon";
	const column = new Instance("Part");
	column.Name = "Column";
	column.Anchored = true;
	column.CanCollide = false;
	column.CanQuery = false;
	column.CanTouch = false;
	column.CastShadow = false;
	column.Material = Enum.Material.Neon;
	column.Color = COLORS.accent;
	column.Transparency = 0.6;
	column.Shape = Enum.PartType.Cylinder;
	// A cylinder's axis is X: turn it upright.
	column.Size = new Vector3(BEACON_HEIGHT, 3, 3);
	column.CFrame = new CFrame(bay.centre.x, BEACON_HEIGHT / 2, bay.centre.z).mul(CFrame.Angles(0, 0, math.rad(90)));
	column.Parent = model;
	model.PrimaryPart = column;

	const board = new Instance("BillboardGui");
	board.Name = "Marker";
	board.AlwaysOnTop = true;
	board.Size = UDim2.fromOffset(180, 70);
	board.StudsOffsetWorldSpace = new Vector3(0, BEACON_HEIGHT / 2 - 40, 0);
	board.LightInfluence = 0;
	board.Adornee = column;
	const text = label("Text", board, TYPE_SIZE.cardTitle, Enum.FontWeight.Heavy, COLORS.accent);
	text.Size = UDim2.fromScale(1, 1);
	text.Text = "YOUR DOCK\n▼";
	const outline = new Instance("UIStroke");
	outline.Color = COLORS.textOnAccent;
	outline.Thickness = 2;
	outline.Parent = text;
	board.Parent = column;
	model.Parent = Workspace;
	return model;
}

export function startTutorialGuide(gui: ScreenGui, deps: TutorialGuideDeps): void {
	const player = Players.LocalPlayer;

	const panel = glassPanel("TutorialGuide", gui);
	// Top centre, under the Scrap counter and the tension bar: clear of the touch thumbstick
	// (bottom left), the jump and BEAM buttons (bottom right) and the "+1" toast.
	panel.AnchorPoint = new Vector2(0.5, 0);
	panel.Position = new UDim2(0.5, 0, 0, PANEL_TOP_PX);
	panel.Size = new UDim2(0.9, 0, 0, PANEL_HEIGHT_PX);
	panel.Visible = false;
	const widthLimit = new Instance("UISizeConstraint");
	widthLimit.MaxSize = new Vector2(PANEL_MAX_WIDTH, math.huge);
	widthLimit.Parent = panel;
	const title = label("Title", panel, TYPE_SIZE.cardTitle + 4, Enum.FontWeight.Heavy, COLORS.textPrimary);
	title.Size = new UDim2(1, 0, 0.55, 0);
	const hint = label("Hint", panel, TYPE_SIZE.body, Enum.FontWeight.SemiBold, COLORS.textSecondary);
	hint.Size = new UDim2(1, 0, 0.45, 0);
	hint.Position = UDim2.fromScale(0, 0.55);

	const highlight = new Instance("Highlight");
	highlight.Name = "HaulbeamTutorialTarget";
	highlight.FillColor = COLORS.accent;
	highlight.FillTransparency = 0.6;
	highlight.OutlineColor = COLORS.beamCore;
	highlight.DepthMode = Enum.HighlightDepthMode.AlwaysOnTop;
	highlight.Enabled = false;
	highlight.Parent = Workspace;

	let step: TutorialStep | undefined;
	let beacon: Model | undefined;
	let landedUntil = 0;

	// The guide steps aside while the player has a menu open, so it never covers the panel.
	let menuOpen = false;
	function show(prompt: TutorialPrompt | undefined) {
		panel.Visible = prompt !== undefined && !menuOpen;
		if (prompt === undefined) return;
		title.Text = prompt.title;
		hint.Text = prompt.hint;
		hint.Visible = prompt.hint !== "";
	}

	function setBeacon(on: boolean) {
		if (!on) {
			beacon?.Destroy();
			beacon = undefined;
			return;
		}
		const plot = player.GetAttribute(PLAYER_ATTR.plot);
		if (beacon !== undefined || !typeIs(plot, "number")) return;
		beacon = buildBeacon(plot);
	}

	onMenuChange((id) => {
		menuOpen = id !== undefined;
		render();
	});

	function render() {
		if (step === undefined) return;
		if (step === "done") {
			show(os.clock() < landedUntil ? LANDED_PROMPT : undefined);
		} else {
			show(tutorialPrompt(step, inputKind()));
		}
		setBeacon(step === "bring");
		if (step !== "grab") highlight.Enabled = false;
	}

	function read() {
		const value = player.GetAttribute(TUTORIAL_ATTR);
		const newStep = isTutorialStep(value) ? value : undefined;
		// "Landed!" only for a dock seen in this session, never on join.
		if (newStep === "done" && step !== undefined && step !== "done") {
			landedUntil = os.clock() + LANDED_SECONDS;
			task.delay(LANDED_SECONDS + 0.1, render);
		}
		step = newStep;
		render();
	}

	player.GetAttributeChangedSignal(TUTORIAL_ATTR).Connect(read);
	player.GetAttributeChangedSignal(PLAYER_ATTR.plot).Connect(render);
	UserInputService.LastInputTypeChanged.Connect(render);
	read();

	let nextRefresh = 0;
	RunService.Heartbeat.Connect(() => {
		if (step !== "grab") return;
		const now = os.clock();
		if (now < nextRefresh) return;
		nextRefresh = now + TARGET_REFRESH_SECONDS;
		const id = deps.target();
		const part = id !== undefined ? deps.localPart(id) : undefined;
		// Adorn the mesh look when there is one: the hitbox part under it is invisible, and a
		// Highlight on an invisible part draws nothing.
		const look = part?.FindFirstChild(LOOK_NAME);
		const target = look !== undefined && look.IsA("Model") ? look : part;
		highlight.Adornee = target;
		highlight.Enabled = target !== undefined;
	});
}
