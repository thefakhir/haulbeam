// The first-time guide's client side: draws the step the server keeps in the TutorialStep
// player attribute (shared/tutorial/steps), one step at a time. It never decides anything.
//   grab:        a prompt worded for the input, the wreck a press would grab glows, and a
//                pulsing BEAM tag sits over it (static in Lite).
//   bring:       "Bring it to your dock", and a beacon (a light column with a marker that shows
//                through walls) over the player's own dock bay (shared/tow/bay).
//   first_catch: "Landed! Rust Scuttler · Common · Small · Frosted!" with the Tutorial bonus line.
//   rare:        the guide's Rare glows in its rarity colour.
//   capacitor:   a beacon over the Capacitor Rig and the Beam Power toward the Rare's wall.
//   rare_tow:    the Rare glows; while towing it, the dock beacon again.
//   upgrade:     the guide's price in the hint, and an arrow beside the UPGRADES rail button.
//   tows:        how many tows are left, and a beacon over the airlock.
//   done:        right after the airlock unseals, a short "unsealed" message; then nothing, ever.
// Glass panel and type from the UI theme; the text scales down on small screens but never
// below the phone minimum.

import { Players, RunService, TweenService, UserInputService, Workspace } from "@rbxts/services";
import { LOOK_NAME } from "shared/art/attach";
import { modelOf, rarityOf } from "shared/collection/catalog";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { DAILY_ATTR } from "shared/daily/contract";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { plotBay } from "shared/tow/bay";
import { Vec3 } from "shared/tow/vec";
import { CAPACITOR_RIG_POSITION } from "shared/towserver/rules";
import { todaysBoltMs } from "client/net/boltTime";
import { AIRLOCK_POSITION, FIRST_SESSION_ATTR, airlockSign, isAirlockState, isUnsealed } from "shared/tutorial/airlock";
import {
	InputKind,
	TUTORIAL_ATTR,
	TutorialPrompt,
	TutorialStep,
	isTutorialStep,
	tutorialPrompt,
	wantsRare,
} from "shared/tutorial/steps";
import { menuButton, onMenuChange } from "./MenuRail";
import { COLORS, MIN_TEXT_PX, TYPE_SIZE, glassPanel, uiFont } from "./theme";

/** Seconds the "unsealed" message stays. */
const UNSEALED_SECONDS = 6;
/** Seconds between target refreshes for the highlight. */
const TARGET_REFRESH_SECONDS = 0.2;
const PANEL_MAX_WIDTH = 620;
/** Below the tension bar (TensionBar sits at 80 px, 30 px tall). */
const PANEL_TOP_PX = 120;
const PANEL_HEIGHT_PX = 100;
/** Bottom edge of the guide panel; the retire banner sits below it so the two never overlap. */
export const GUIDE_PANEL_BOTTOM_PX = PANEL_TOP_PX + PANEL_HEIGHT_PX;
const BEACON_HEIGHT = 60;
/** Gap between the UPGRADES rail button's right edge and the arrow. */
const ARROW_GAP_PX = 14;

export interface TutorialGuideDeps {
	/** The wreck a BEAM press would grab now, or undefined. */
	readonly target: () => string | undefined;
	/** The local drifting copy of a wreck (to highlight). */
	readonly localPart: (wreckId: string) => BasePart | undefined;
	/** True while the player tows a wreck. */
	readonly towing: () => boolean;
	/** Ids of the wrecks the server holds for this player (the guide's scripted wrecks). */
	readonly heldWrecks: () => ReadonlyArray<string>;
	/** True in Lite mode: no pulsing. */
	readonly isLite: () => boolean;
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

/** A beacon over a point on the deck: a tall see-through light column and a marker. Local only. */
function buildBeacon(at: Vec3, text: string): Model {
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
	column.CFrame = new CFrame(at.x, BEACON_HEIGHT / 2, at.z).mul(CFrame.Angles(0, 0, math.rad(90)));
	column.Parent = model;
	model.PrimaryPart = column;

	const board = new Instance("BillboardGui");
	board.Name = "Marker";
	board.AlwaysOnTop = true;
	board.Size = UDim2.fromOffset(200, 70);
	board.StudsOffsetWorldSpace = new Vector3(0, BEACON_HEIGHT / 2 - 40, 0);
	board.LightInfluence = 0;
	board.Adornee = column;
	const l = label("Text", board, TYPE_SIZE.cardTitle, Enum.FontWeight.Heavy, COLORS.accent);
	l.Size = UDim2.fromScale(1, 1);
	l.Text = `${text}\n▼`;
	const outline = new Instance("UIStroke");
	outline.Color = COLORS.textOnAccent;
	outline.Thickness = 2;
	outline.Parent = l;
	board.Parent = column;
	model.Parent = Workspace;
	return model;
}

/** The look model on a wreck part when it has one (a Highlight on an invisible hitbox draws nothing). */
function adornTarget(part: BasePart | undefined): PVInstance | undefined {
	const look = part?.FindFirstChild(LOOK_NAME);
	return look !== undefined && look.IsA("Model") ? look : part;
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

	// The arrow at the UPGRADES button in the upgrade step: a glyph only (the price is in the
	// hint), so it stays clear of the guide panel, which sits at the same height as the button.
	const arrow = label("UpgradeArrow", gui, TYPE_SIZE.cardTitle, Enum.FontWeight.Heavy, COLORS.warn);
	arrow.AnchorPoint = new Vector2(0, 0.5);
	arrow.Position = new UDim2(0, 0, 0.5, 0);
	arrow.Size = UDim2.fromOffset(40, 40);
	arrow.TextXAlignment = Enum.TextXAlignment.Left;
	arrow.Text = "◀";
	arrow.Visible = false;

	const highlight = new Instance("Highlight");
	highlight.Name = "HaulbeamTutorialTarget";
	highlight.FillColor = COLORS.accent;
	highlight.FillTransparency = 0.6;
	highlight.OutlineColor = COLORS.beamCore;
	highlight.DepthMode = Enum.HighlightDepthMode.AlwaysOnTop;
	highlight.Enabled = false;
	highlight.Parent = Workspace;

	// The pulsing BEAM tag over the wreck a press would grab (grab step only).
	const tag = new Instance("BillboardGui");
	tag.Name = "HaulbeamBeamTag";
	tag.AlwaysOnTop = true;
	tag.Size = UDim2.fromOffset(140, 44);
	tag.StudsOffsetWorldSpace = new Vector3(0, 4, 0);
	tag.LightInfluence = 0;
	tag.Enabled = false;
	const tagText = label("Text", tag, TYPE_SIZE.button, Enum.FontWeight.Heavy, COLORS.accent);
	tagText.Size = UDim2.fromScale(1, 1);
	const tagStroke = new Instance("UIStroke");
	tagStroke.Color = COLORS.textOnAccent;
	tagStroke.Thickness = 2;
	tagStroke.Parent = tagText;
	tag.Parent = player.WaitForChild("PlayerGui");
	let pulse: Tween | undefined;

	const rareColor = Color3.fromHex(rarityOf(modelOf(ONBOARDING.rare.model).rarity).colorHex);

	function numberAttr(name: string): number {
		const v = player.GetAttribute(name);
		return typeIs(v, "number") ? v : 0;
	}

	let step: TutorialStep | undefined;
	let beacon: { model: Model; key: string } | undefined;
	let unsealedUntil = 0;
	let unsealedSeen = isUnsealed(numberAttr(FIRST_SESSION_ATTR.towsDocked));

	// The guide steps aside while the player has a menu open, so it never covers the panel, and
	// during a Daily Derelict run, where its Dock Ring steps do not apply.
	let menuOpen = false;
	const inDaily = (): boolean => player.GetAttribute(DAILY_ATTR.running) === true;
	function show(prompt: TutorialPrompt | undefined) {
		panel.Visible = prompt !== undefined && !menuOpen && !inDaily();
		if (prompt === undefined) return;
		title.Text = prompt.title;
		hint.Text = prompt.hint;
		hint.Visible = prompt.hint !== "";
	}

	/** Shows one beacon (or none); a new key replaces the old one. */
	function setBeacon(key: string | undefined, at?: Vec3, text?: string) {
		if (beacon !== undefined && beacon.key === key) return;
		beacon?.model.Destroy();
		beacon = undefined;
		if (key === undefined || at === undefined || text === undefined) return;
		beacon = { model: buildBeacon(at, text), key };
	}

	function beaconFor(s: TutorialStep) {
		const plot = player.GetAttribute(PLAYER_ATTR.plot);
		const towing = deps.towing();
		if ((s === "bring" || (s === "rare_tow" && towing)) && typeIs(plot, "number")) {
			setBeacon(`bay${plot}`, plotBay(plot).centre, "YOUR DOCK");
		} else if (s === "capacitor") {
			setBeacon("rig", CAPACITOR_RIG_POSITION, "CAPACITOR");
		} else if (s === "tows" || (s === "done" && os.clock() < unsealedUntil)) {
			setBeacon("airlock", AIRLOCK_POSITION, "AIRLOCK");
		} else {
			setBeacon(undefined);
		}
	}

	onMenuChange((id) => {
		menuOpen = id !== undefined;
		render();
	});
	player.GetAttributeChangedSignal(DAILY_ATTR.running).Connect(() => render());

	/** Puts the arrow beside the UPGRADES rail button, wherever the rail put it. */
	function placeArrow() {
		const upgrades = menuButton("upgrades");
		if (upgrades === undefined) return;
		const at = upgrades.AbsolutePosition.sub(gui.AbsolutePosition);
		arrow.Position = UDim2.fromOffset(at.X + upgrades.AbsoluteSize.X + ARROW_GAP_PX, at.Y + upgrades.AbsoluteSize.Y / 2);
	}

	function render() {
		if (step === undefined) return;
		const view = {
			towing: deps.towing(),
			beamPower: numberAttr(PLAYER_ATTR.beamPower),
			towsDocked: numberAttr(FIRST_SESSION_ATTR.towsDocked),
			upgradeCost: ((v) => (typeIs(v, "number") ? v : undefined))(player.GetAttribute(FIRST_SESSION_ATTR.upgradeCost)),
		};
		if (step === "done") {
			const state = player.GetAttribute(FIRST_SESSION_ATTR.airlock);
			const sign = isAirlockState(state) ? airlockSign(state, view.towsDocked, todaysBoltMs()) : undefined;
			show(os.clock() < unsealedUntil && sign !== undefined ? { title: "The airlock is unsealed!", hint: sign.line } : undefined);
		} else {
			show(tutorialPrompt(step, inputKind(), view));
		}
		// No beacon over the Dock Ring while the player is on the Derelict course (a share-link
		// joiner can be there before the guide's first step); it comes back when they are home.
		if (inDaily()) setBeacon(undefined);
		else beaconFor(step);
		placeArrow();
		arrow.Visible = step === "upgrade" && !menuOpen && !inDaily();
		if (step !== "grab") tag.Enabled = false;
		if (step !== "grab" && !wantsRare(step)) highlight.Enabled = false;
	}

	function read() {
		const value = player.GetAttribute(TUTORIAL_ATTR);
		step = isTutorialStep(value) ? value : undefined;
		render();
	}

	function onTows() {
		// "Unsealed" only for the tow seen in this session, never on join.
		const now = isUnsealed(numberAttr(FIRST_SESSION_ATTR.towsDocked));
		if (now && !unsealedSeen) {
			unsealedUntil = os.clock() + UNSEALED_SECONDS;
			task.delay(UNSEALED_SECONDS + 0.1, render);
		}
		unsealedSeen = now;
		render();
	}

	player.GetAttributeChangedSignal(TUTORIAL_ATTR).Connect(read);
	player.GetAttributeChangedSignal(PLAYER_ATTR.plot).Connect(render);
	player.GetAttributeChangedSignal(PLAYER_ATTR.beamPower).Connect(render);
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.towsDocked).Connect(onTows);
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.upgradeCost).Connect(render);
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.airlock).Connect(render);
	UserInputService.LastInputTypeChanged.Connect(render);
	read();

	let nextRefresh = 0;
	let wasTowing = false;
	RunService.Heartbeat.Connect(() => {
		if (step === undefined || step === "done") return;
		const now = os.clock();
		if (now < nextRefresh) return;
		nextRefresh = now + TARGET_REFRESH_SECONDS;
		if (step === "upgrade") placeArrow();
		const towing = deps.towing();
		if (towing !== wasTowing) {
			wasTowing = towing;
			render();
		}
		if (step === "grab") {
			const id = deps.target();
			const target = adornTarget(id !== undefined ? deps.localPart(id) : undefined);
			highlight.FillColor = COLORS.accent;
			highlight.Adornee = target;
			highlight.Enabled = target !== undefined;
			tag.Adornee = target;
			tag.Enabled = target !== undefined;
			tagText.Text = inputKind() === "touch" ? "TAP BEAM" : "PRESS E";
			if (deps.isLite()) {
				pulse?.Cancel();
				pulse = undefined;
				tagText.TextTransparency = 0;
			} else if (pulse === undefined) {
				pulse = TweenService.Create(
					tagText,
					new TweenInfo(0.6, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true),
					{ TextTransparency: 0.5 },
				);
				pulse.Play();
			}
			return;
		}
		pulse?.Cancel();
		pulse = undefined;
		if (wantsRare(step)) {
			// The held wreck in a Rare step is the Rare (the first wreck goes at the first dock).
			const held = deps.heldWrecks();
			const target = adornTarget(held.size() > 0 && !towing ? deps.localPart(held[0]) : undefined);
			highlight.FillColor = rareColor;
			highlight.Adornee = target;
			highlight.Enabled = target !== undefined;
		}
	});
}
