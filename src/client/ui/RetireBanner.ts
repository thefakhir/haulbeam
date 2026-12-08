// The "update available" banner. When the live config retires this server (its content is older
// than minContentVersion), the server sets a Workspace attribute with the kick time; this banner
// shows a countdown until then. Plain text with no tweens or effects, so Lite mode needs no other
// form. Shown only after Ready, like every other UI. It sits below the top HUD (the Scrap counter
// ends at y 72, the Settings button at y 64, the tow tension bar at y 110) and below the
// first-time guide panel (y 120 to 220) so it never covers them, and its width is the screen
// width less a margin, capped at BANNER_MAX_WIDTH, so it fits a portrait phone; the text wraps
// and the banner grows in height to fit.
import { Players, RunService, Workspace } from "@rbxts/services";
import { ATTR_RETIRE_AT } from "shared/liveconfig/contract";
import { formatCountdown } from "shared/liveconfig/retire";
import { ATTR_READY } from "shared/tow/contract";
import { COLORS, RADIUS, SPACE, TYPE_SIZE, corner, uiFont } from "./theme";
import { GUIDE_PANEL_BOTTOM_PX } from "./TutorialGuide";

/** Top of the banner: below the top HUD, the tension bar and the first-time guide panel. */
const BANNER_TOP = GUIDE_PANEL_BOTTOM_PX + SPACE.cardGap;
const BANNER_MAX_WIDTH = 520;
const BANNER_MIN_HEIGHT = 44;

function retireAt(): number | undefined {
	const at = Workspace.GetAttribute(ATTR_RETIRE_AT);
	return typeIs(at, "number") ? at : undefined;
}

export function startRetireBanner(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamRetireBanner";
		gui.ResetOnSpawn = false;
		gui.DisplayOrder = 50;
		gui.Enabled = false;

		const label = new Instance("TextLabel");
		label.Name = "Banner";
		label.AnchorPoint = new Vector2(0.5, 0);
		label.Position = new UDim2(0.5, 0, 0, BANNER_TOP);
		label.Size = new UDim2(1, -2 * SPACE.cardGap, 0, BANNER_MIN_HEIGHT);
		label.AutomaticSize = Enum.AutomaticSize.Y;
		const limit = new Instance("UISizeConstraint");
		limit.MaxSize = new Vector2(BANNER_MAX_WIDTH, math.huge);
		limit.Parent = label;
		const padding = new Instance("UIPadding");
		padding.PaddingLeft = new UDim(0, SPACE.cardGap);
		padding.PaddingRight = new UDim(0, SPACE.cardGap);
		padding.PaddingTop = new UDim(0, SPACE.grid * 2);
		padding.PaddingBottom = new UDim(0, SPACE.grid * 2);
		padding.Parent = label;
		label.BackgroundColor3 = COLORS.surface2;
		label.BackgroundTransparency = 0.1;
		label.TextColor3 = COLORS.warn;
		label.FontFace = uiFont(Enum.FontWeight.Bold);
		label.TextSize = TYPE_SIZE.body;
		label.TextWrapped = true;
		corner(RADIUS.chip, label);
		label.Parent = gui;
		gui.Parent = player.WaitForChild("PlayerGui");

		let connection: RBXScriptConnection | undefined;
		const refresh = () => {
			const at = retireAt();
			gui.Enabled = at !== undefined;
			if (at === undefined) {
				connection?.Disconnect();
				connection = undefined;
				return;
			}
			if (connection) return;
			let last = "";
			connection = RunService.Heartbeat.Connect(() => {
				const kickAt = retireAt();
				if (kickAt === undefined) return;
				const text = `Update available. This server closes in ${formatCountdown(kickAt - Workspace.GetServerTimeNow())}. Rejoin to play the new version.`;
				if (text !== last) {
					last = text;
					label.Text = text;
				}
			});
		};
		Workspace.GetAttributeChangedSignal(ATTR_RETIRE_AT).Connect(refresh);
		refresh();
	});
}
