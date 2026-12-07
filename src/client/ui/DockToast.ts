// "+1" toast shown when the server confirms a dock. Session only: nothing is saved.
// Motion follows the bible's number pop: scale 0.6 -> 1.15 -> 1.0 in 220 ms, rise 40 px over
// 700 ms, fade out in the last 250 ms. Beam Power cyan, because each tow adds one.

import { TweenService } from "@rbxts/services";
import { COLORS, uiFont } from "./theme";

const RISE_PX = 40;
const RISE_SECONDS = 0.7;
const FADE_SECONDS = 0.25;

export interface DockToast {
	/** Pop a "+1". Returns how many docks this session has shown. */
	pop(): number;
}

export function createDockToast(parent: ScreenGui): DockToast {
	let docked = 0;

	return {
		pop() {
			docked += 1;
			const label = new Instance("TextLabel");
			label.Name = "DockToast";
			label.AnchorPoint = new Vector2(0.5, 0.5);
			label.Position = new UDim2(0.5, 0, 0.35, 0);
			label.Size = UDim2.fromOffset(160, 60);
			label.BackgroundTransparency = 1;
			label.Text = "+1";
			label.TextColor3 = COLORS.beamPower;
			label.FontFace = uiFont(Enum.FontWeight.Heavy);
			label.TextSize = 44;

			const outline = new Instance("UIStroke");
			outline.Color = COLORS.textOnAccent;
			outline.Thickness = 2;
			outline.Parent = label;

			const scale = new Instance("UIScale");
			scale.Scale = 0.6;
			scale.Parent = label;
			label.Parent = parent;

			const grow = TweenService.Create(scale, new TweenInfo(0.15, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {
				Scale: 1.15,
			});
			const settle = TweenService.Create(scale, new TweenInfo(0.07, Enum.EasingStyle.Quad, Enum.EasingDirection.In), {
				Scale: 1,
			});
			grow.Completed.Once(() => settle.Play());
			grow.Play();

			TweenService.Create(label, new TweenInfo(RISE_SECONDS, Enum.EasingStyle.Quart, Enum.EasingDirection.Out), {
				Position: new UDim2(0.5, 0, 0.35, -RISE_PX),
			}).Play();

			task.delay(RISE_SECONDS - FADE_SECONDS, () => {
				const info = new TweenInfo(FADE_SECONDS, Enum.EasingStyle.Linear);
				TweenService.Create(label, info, { TextTransparency: 1 }).Play();
				TweenService.Create(outline, info, { Transparency: 1 }).Play();
			});
			task.delay(RISE_SECONDS + 0.05, () => label.Destroy());
			return docked;
		},
	};
}
