// A small Lite button (top right) that cycles the saved setting: AUTO -> ON -> OFF. It stands in
// until slice 1b's Settings screen exists; moving it there is a one-line change in fleetClient.
import { Players } from "@rbxts/services";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { nextLiteSetting } from "shared/fleet/perf";
import { LiteSetting, isLiteSetting } from "shared/profile/schema";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

export function createLiteToggle(gui: ScreenGui, save: (mode: LiteSetting) => void): void {
	const player = Players.LocalPlayer;
	const button = new Instance("TextButton");
	button.Name = "LiteToggle";
	button.AnchorPoint = new Vector2(1, 0);
	button.Position = new UDim2(1, -8, 0, 8);
	button.Size = UDim2.fromOffset(120, 34);
	button.BackgroundColor3 = COLORS.glassTint;
	button.BackgroundTransparency = GLASS_TRANSPARENCY;
	button.TextColor3 = COLORS.textPrimary;
	button.FontFace = uiFont(Enum.FontWeight.SemiBold);
	button.TextSize = 16;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 8);
	corner.Parent = button;
	button.Parent = gui;

	const current = (): LiteSetting => {
		const v = player.GetAttribute(PLAYER_ATTR.lite);
		return isLiteSetting(v) ? v : "auto";
	};
	const label = () => {
		button.Text = `LITE: ${current().upper()}`;
	};
	button.Activated.Connect(() => {
		const mode = nextLiteSetting(current());
		save(mode);
		button.Text = `LITE: ${mode.upper()}`;
	});
	player.GetAttributeChangedSignal(PLAYER_ATTR.lite).Connect(label);
	label();
}
