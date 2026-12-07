// The "While you were away" claim screen. Shown when the server reports pending offline Scrap;
// CLAIM sends ClaimOffline (no amount: the server knows it) and the panel closes when the
// pending amount goes back to 0. It stays hidden while the player's economy is frozen.
import { Players, TweenService } from "@rbxts/services";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { COLORS, GLASS_TRANSPARENCY, MOTION, uiFont } from "./theme";
import { scrapIcon } from "./scrapIcon";

function durationText(seconds: number): string {
	const h = math.floor(seconds / 3600);
	const m = math.floor((seconds % 3600) / 60);
	return h > 0 ? `${h} h ${m} min` : `${math.max(1, m)} min`;
}

export function createOfflineClaim(gui: ScreenGui, claim: () => void): void {
	const player = Players.LocalPlayer;

	const panel = new Instance("Frame");
	panel.Name = "OfflineClaim";
	panel.AnchorPoint = new Vector2(0.5, 0.5);
	panel.Position = UDim2.fromScale(0.5, 0.5);
	panel.Size = UDim2.fromOffset(340, 260);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	panel.Visible = false;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 16);
	corner.Parent = panel;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.stroke;
	stroke.Parent = panel;
	const scale = new Instance("UIScale");
	scale.Parent = panel;
	panel.Parent = gui;

	const title = new Instance("TextLabel");
	title.BackgroundTransparency = 1;
	title.Position = UDim2.fromOffset(0, 14);
	title.Size = new UDim2(1, 0, 0, 30);
	title.FontFace = uiFont(Enum.FontWeight.Bold);
	title.TextSize = 24;
	title.TextColor3 = COLORS.textPrimary;
	title.Text = "While you were away";
	title.Parent = panel;

	const icon = scrapIcon();
	icon.AnchorPoint = new Vector2(0.5, 0);
	icon.Position = new UDim2(0.5, 0, 0, 52);
	icon.Size = UDim2.fromOffset(80, 80);
	icon.Parent = panel;

	const body = new Instance("TextLabel");
	body.BackgroundTransparency = 1;
	body.Position = UDim2.fromOffset(16, 136);
	body.Size = new UDim2(1, -32, 0, 48);
	body.TextWrapped = true;
	body.FontFace = uiFont(Enum.FontWeight.Regular);
	body.TextSize = 18;
	body.TextColor3 = COLORS.textPrimary;
	body.Parent = panel;

	const button = new Instance("TextButton");
	button.Name = "Claim";
	button.AnchorPoint = new Vector2(0.5, 1);
	button.Position = new UDim2(0.5, 0, 1, -16);
	button.Size = UDim2.fromOffset(180, 48);
	button.BackgroundColor3 = COLORS.accent;
	button.TextColor3 = COLORS.textOnAccent;
	button.FontFace = uiFont(Enum.FontWeight.Heavy);
	button.TextSize = 22;
	button.Text = "CLAIM";
	button.AutoButtonColor = true;
	const bCorner = new Instance("UICorner");
	bCorner.CornerRadius = new UDim(0, 10);
	bCorner.Parent = button;
	button.Parent = panel;

	let claiming = false;
	button.Activated.Connect(() => {
		if (claiming) return;
		claiming = true;
		button.Text = "...";
		claim();
		// If the server refuses (frozen, or the call was dropped), allow another try.
		task.delay(3, () => {
			claiming = false;
			button.Text = "CLAIM";
		});
	});

	const refresh = () => {
		const pending = player.GetAttribute(PLAYER_ATTR.offlinePending);
		const seconds = player.GetAttribute(PLAYER_ATTR.offlineSeconds);
		const amount = typeIs(pending, "number") ? pending : 0;
		// A frozen profile cannot claim (the server refuses ClaimOffline), so the panel would never
		// close: keep it hidden until the freeze is lifted.
		if (amount <= 0 || player.GetAttribute(PLAYER_ATTR.frozen) === true) {
			panel.Visible = false;
			return;
		}
		const away = typeIs(seconds, "number") && seconds > 0 ? ` in ${durationText(seconds)}` : "";
		body.Text = `Your fleet earned ${amount} Scrap${away}.`;
		if (!panel.Visible) {
			panel.Visible = true;
			scale.Scale = 0.94;
			TweenService.Create(scale, new TweenInfo(MOTION.standard, Enum.EasingStyle.Quart), { Scale: 1 }).Play();
		}
	};
	player.GetAttributeChangedSignal(PLAYER_ATTR.offlinePending).Connect(refresh);
	player.GetAttributeChangedSignal(PLAYER_ATTR.offlineSeconds).Connect(refresh);
	player.GetAttributeChangedSignal(PLAYER_ATTR.frozen).Connect(refresh);
	refresh();
}
