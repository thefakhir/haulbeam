// The Scrap counter (top centre) with the dock rate and Beam Power under it. When Scrap rises,
// a "+N" pops beside it (bible 6.6 number pop, Scrap green) and the number ticks up over 400 ms
// with a 1.08 scale bump. The icon is the scrap cluster prop drawn in a ViewportFrame.
import { Players, TweenService } from "@rbxts/services";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";
import { scrapIcon } from "./scrapIcon";

const SCRAP_GREEN = Color3.fromHex("#7DFF6A");
const TICK_SECONDS = 0.4;

function numberText(n: number): string {
	const whole = math.floor(n);
	const [formatted] = string.gsub(string.reverse(tostring(whole)), "(%d%d%d)", "%1,");
	const out = string.reverse(formatted);
	return string.sub(out, 1, 1) === "," ? string.sub(out, 2) : out;
}

function attrNumber(player: Player, name: string): number {
	const v = player.GetAttribute(name);
	return typeIs(v, "number") ? v : 0;
}

export function createScrapCounter(gui: ScreenGui): void {
	const player = Players.LocalPlayer;

	const panel = new Instance("Frame");
	panel.Name = "ScrapCounter";
	panel.AnchorPoint = new Vector2(0.5, 0);
	panel.Position = new UDim2(0.5, 0, 0, 8);
	panel.Size = UDim2.fromOffset(230, 64);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 12);
	corner.Parent = panel;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.stroke;
	stroke.Parent = panel;
	panel.Parent = gui;

	const icon = scrapIcon();
	icon.Position = UDim2.fromOffset(8, 8);
	icon.Size = UDim2.fromOffset(48, 48);
	icon.Parent = panel;

	const amount = new Instance("TextLabel");
	amount.Name = "Amount";
	amount.BackgroundTransparency = 1;
	amount.Position = UDim2.fromOffset(62, 4);
	amount.Size = new UDim2(1, -70, 0, 34);
	amount.TextXAlignment = Enum.TextXAlignment.Left;
	amount.FontFace = uiFont(Enum.FontWeight.Bold);
	amount.TextSize = 30;
	amount.TextColor3 = SCRAP_GREEN;
	amount.Text = "0";
	const bump = new Instance("UIScale");
	bump.Parent = amount;
	amount.Parent = panel;

	const sub = new Instance("TextLabel");
	sub.Name = "Rate";
	sub.BackgroundTransparency = 1;
	sub.Position = UDim2.fromOffset(62, 38);
	sub.Size = new UDim2(1, -70, 0, 20);
	sub.TextXAlignment = Enum.TextXAlignment.Left;
	sub.FontFace = uiFont(Enum.FontWeight.Regular);
	sub.TextSize = 15;
	sub.TextColor3 = COLORS.textPrimary;
	sub.Parent = panel;

	let shown = attrNumber(player, PLAYER_ATTR.scrap);
	amount.Text = numberText(shown);
	const value = new Instance("NumberValue");
	value.Value = shown;
	value.Changed.Connect((v) => (amount.Text = numberText(v)));

	const pop = (delta: number) => {
		const label = new Instance("TextLabel");
		label.BackgroundTransparency = 1;
		label.AnchorPoint = new Vector2(0, 0.5);
		label.Position = new UDim2(1, 6, 0.5, 0);
		label.Size = UDim2.fromOffset(90, 28);
		label.TextXAlignment = Enum.TextXAlignment.Left;
		label.FontFace = uiFont(Enum.FontWeight.Heavy);
		label.TextSize = 22;
		label.TextColor3 = SCRAP_GREEN;
		label.Text = `+${numberText(delta)}`;
		const scale = new Instance("UIScale");
		scale.Scale = 0.6;
		scale.Parent = label;
		label.Parent = panel;
		const grow = TweenService.Create(scale, new TweenInfo(0.15, Enum.EasingStyle.Quad), { Scale: 1.15 });
		grow.Completed.Once(() => TweenService.Create(scale, new TweenInfo(0.07), { Scale: 1 }).Play());
		grow.Play();
		TweenService.Create(label, new TweenInfo(0.7, Enum.EasingStyle.Quart), {
			Position: new UDim2(1, 6, 0.5, -40),
		}).Play();
		task.delay(0.45, () => TweenService.Create(label, new TweenInfo(0.25), { TextTransparency: 1 }).Play());
		task.delay(0.75, () => label.Destroy());
	};

	const refreshSub = () => {
		const rate = attrNumber(player, PLAYER_ATTR.rate);
		const power = attrNumber(player, PLAYER_ATTR.beamPower);
		sub.Text = `+${string.format("%g", rate)}/s   ·   Beam Power ${numberText(power)}`;
	};

	player.GetAttributeChangedSignal(PLAYER_ATTR.scrap).Connect(() => {
		const target = attrNumber(player, PLAYER_ATTR.scrap);
		if (target > shown) pop(target - shown);
		shown = target;
		TweenService.Create(value, new TweenInfo(TICK_SECONDS, Enum.EasingStyle.Quad), { Value: target }).Play();
		bump.Scale = 1.08;
		TweenService.Create(bump, new TweenInfo(TICK_SECONDS), { Scale: 1 }).Play();
	});
	player.GetAttributeChangedSignal(PLAYER_ATTR.rate).Connect(refreshSub);
	player.GetAttributeChangedSignal(PLAYER_ATTR.beamPower).Connect(refreshSub);
	refreshSub();
}
