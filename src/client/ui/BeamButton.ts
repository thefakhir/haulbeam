// On-screen BEAM button for touch devices. Hold to tow, release to let go.
// Bible look, reduced: a 120 px cyan circle with a dark label and a deeper cyan rim, a slow
// 2 s glow pulse at rest, and a brighter rim while held. It sits above Roblox's jump button
// (also bottom-right) so the two never overlap.

import { TweenService } from "@rbxts/services";
import { COLORS, uiFont } from "./theme";

const SIZE = 120;
/** Roblox's touch jump button occupies roughly the bottom-right 180 x 180 px. */
const OFFSET_RIGHT = 24;
const OFFSET_BOTTOM = 200;

export interface BeamButton {
	destroy(): void;
}

export function createBeamButton(parent: ScreenGui, onDown: () => void, onUp: () => void): BeamButton {
	const button = new Instance("TextButton");
	button.Name = "BeamButton";
	button.AnchorPoint = new Vector2(1, 1);
	button.Position = new UDim2(1, -OFFSET_RIGHT, 1, -OFFSET_BOTTOM);
	button.Size = UDim2.fromOffset(SIZE, SIZE);
	button.BackgroundColor3 = COLORS.accent;
	button.AutoButtonColor = false;
	button.Text = "BEAM";
	button.TextColor3 = COLORS.textOnAccent;
	button.FontFace = uiFont(Enum.FontWeight.Heavy);
	button.TextSize = 22;

	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0.5, 0);
	corner.Parent = button;

	const gradient = new Instance("UIGradient");
	gradient.Color = new ColorSequence(COLORS.beamCore, COLORS.accent);
	gradient.Rotation = 90;
	gradient.Parent = button;

	const rim = new Instance("UIStroke");
	rim.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	rim.Color = COLORS.accentLip;
	rim.Thickness = 5;
	rim.Parent = button;

	const pulse = TweenService.Create(
		rim,
		new TweenInfo(1, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true),
		{ Transparency: 0.5 },
	);
	pulse.Play();

	let held = false;
	const press = () => {
		if (held) return;
		held = true;
		rim.Color = COLORS.beamCore;
		onDown();
	};
	const release = () => {
		if (!held) return;
		held = false;
		rim.Color = COLORS.accentLip;
		onUp();
	};
	button.InputBegan.Connect((input) => {
		if (input.UserInputType === Enum.UserInputType.Touch) press();
	});
	button.InputEnded.Connect((input) => {
		if (input.UserInputType === Enum.UserInputType.Touch) release();
	});
	// A finger that slides off the button also lets go.
	button.MouseLeave.Connect(release);

	button.Parent = parent;

	return {
		destroy() {
			release();
			pulse.Cancel();
			button.Destroy();
		},
	};
}
