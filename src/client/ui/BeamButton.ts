// On-screen BEAM button for touch devices. A toggle: tap to grab the nearest wreck, tap again
// to let go. The label and rim follow the tow state (setTowing), not the finger, so a tow the
// server ends (dock, overload, drop) resets the button too.
// Bible look, reduced: a cyan circle with a dark label and a deeper cyan rim, a slow 2 s glow
// pulse at rest, and a brighter rim while towing. Where it sits comes from shared/ui/touchLayout:
// beside Roblox's jump button on short screens (so it is always fully on screen), above it on
// tall ones, never under it; it follows the HUD's size when the screen turns or resizes.

import { TweenService, Workspace } from "@rbxts/services";
import { Screen, beamRect } from "shared/ui/touchLayout";
import { COLORS, uiFont } from "./theme";

/** The HUD's size and the viewport's short side, for the touch layout. */
export function touchScreen(gui: ScreenGui, touch: boolean): Screen {
	const viewport = Workspace.CurrentCamera?.ViewportSize ?? gui.AbsoluteSize;
	return { w: gui.AbsoluteSize.X, h: gui.AbsoluteSize.Y, viewportMinPx: math.min(viewport.X, viewport.Y), touch };
}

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
	const place = () => {
		const r = beamRect(touchScreen(parent, true));
		button.Position = UDim2.fromOffset(r.x, r.y);
		button.Size = UDim2.fromOffset(r.w, r.h);
	};
	place();
	const resized = parent.GetPropertyChangedSignal("AbsoluteSize").Connect(place);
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
			resized.Disconnect();
			pulse.Cancel();
			button.Destroy();
		},
	};
}
