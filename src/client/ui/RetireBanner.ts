// The "update available" banner. When the live config retires this server (its content is older
// than minContentVersion), the server sets a Workspace attribute with the kick time; this banner
// shows a countdown until then. Plain text with no tweens or effects, so Lite mode needs no other
// form. Shown only after Ready, like every other UI.
import { Players, RunService, Workspace } from "@rbxts/services";
import { ATTR_RETIRE_AT } from "shared/liveconfig/contract";
import { formatCountdown } from "shared/liveconfig/retire";
import { ATTR_READY } from "shared/tow/contract";
import { COLORS, RADIUS, SPACE, TYPE_SIZE, corner, uiFont } from "./theme";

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
		label.Position = new UDim2(0.5, 0, 0, SPACE.cardGap);
		label.Size = UDim2.fromOffset(520, 44);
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
