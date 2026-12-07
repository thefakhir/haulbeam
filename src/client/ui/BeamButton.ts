// On-screen BEAM button for touch devices. A toggle: tap to grab the nearest wreck, tap again
// to let go. The label and rim follow the tow state (setTowing), not the finger, so a tow the
// server ends (dock, overload, drop) resets the button too.
// Bible look, reduced: a 120 px cyan circle with a dark label and a deeper cyan rim, a slow
// 2 s glow pulse at rest, and a brighter rim while towing. It sits above Roblox's jump button
// (also bottom-right) so the two never overlap.

import { TweenService } from "@rbxts/services";
import { COLORS, uiFont } from "./theme";

const SIZE = 120;
/** Roblox's touch jump button occupies roughly the bottom-right 180 x 180 px. */
const OFFSET_RIGHT = 24;
const OFFSET_BOTTOM = 200;

/** Labels: idle, and while locking or towing. */
export const BEAM_LABEL = "BEAM";
export const DROP_LABEL = "DROP";

export interface BeamButton {
	/** Shows the towing look ("DROP", bright rim) or the idle look ("BEAM"). */
	setTowing(towing: boolean): void;
	destroy(): void;
}

export function createBeamButton(parent: ScreenGui, onPress: () => void): BeamButton {
	const button = new Instance("TextButton");
	button.Name = "BeamButton";
	button.AnchorPoint = new Vector2(1, 1);
	button.Position = new UDim2(1, -OFFSET_RIGHT, 1, -OFFSET_BOTTOM);
	button.Size = UDim2.fromOffset(SIZE, SIZE);
	button.BackgroundColor3 = COLORS.accent;
	button.AutoButtonColor = false;
	button.Text = BEAM_LABEL;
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

	// One tap, one toggle. Activated fires once per tap, for touch and for a mouse click.
	const activated = button.Activated.Connect(() => onPress());

	button.Parent = parent;

	return {
		setTowing(towing) {
			button.Text = towing ? DROP_LABEL : BEAM_LABEL;
			rim.Color = towing ? COLORS.beamCore : COLORS.accentLip;
		},
		destroy() {
			activated.Disconnect();
			pulse.Cancel();
			button.Destroy();
		},
	};
}
