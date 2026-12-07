// The Beam Power gain pop (slice 3): when Beam Power rises (a tow by mass band, or a Capacitor
// charge), the pickup_power_cell prop pops beside the Scrap counter with "+N Beam Power" in
// Beam Power cyan, using the bible's number pop (scale 0.6 -> 1.15 -> 1.0, rise and fade). The
// cell is built locally from the primitive grammar's fallback spec until slice 1b's mesh ids land.
import { Players, TweenService } from "@rbxts/services";
import { PartSpec, buildPowerCellSpec } from "@haulbeam/primitive-bot-grammar";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { COLORS, uiFont } from "./theme";

function partFor(s: PartSpec): Part {
	const p = new Instance("Part");
	p.Shape = s.shape === "ball" ? Enum.PartType.Ball : s.shape === "cylinder" ? Enum.PartType.Cylinder : Enum.PartType.Block;
	p.Size = new Vector3(s.size.x, s.size.y, s.size.z);
	p.CFrame = new CFrame(s.offset.x, s.offset.y, s.offset.z).mul(
		CFrame.Angles(math.rad(s.rotationDeg.x), math.rad(s.rotationDeg.y), math.rad(s.rotationDeg.z)),
	);
	p.Color = Color3.fromHex(s.colorHex);
	p.Material = s.slot === "glow" ? Enum.Material.Neon : Enum.Material.SmoothPlastic;
	p.Anchored = true;
	return p;
}

/** The power cell in a ViewportFrame. */
export function powerCellIcon(): ViewportFrame {
	const frame = new Instance("ViewportFrame");
	frame.Name = "PowerCellIcon";
	frame.BackgroundTransparency = 1;
	frame.Ambient = Color3.fromRGB(170, 170, 190);
	frame.LightColor = Color3.fromRGB(255, 255, 255);
	frame.LightDirection = new Vector3(-1, -1, -1);
	const model = new Instance("Model");
	for (const s of buildPowerCellSpec()) partFor(s).Parent = model;
	model.Parent = frame;
	const camera = new Instance("Camera");
	camera.FieldOfView = 30;
	camera.CFrame = CFrame.lookAt(new Vector3(2, 2.2, -3), new Vector3(0, 0.75, 0));
	camera.Parent = frame;
	frame.CurrentCamera = camera;
	return frame;
}

function attrNumber(player: Player, name: string): number {
	const v = player.GetAttribute(name);
	return typeIs(v, "number") ? v : 0;
}

export function createBeamPowerPop(gui: ScreenGui): void {
	const player = Players.LocalPlayer;
	let shown = attrNumber(player, PLAYER_ATTR.beamPower);

	const pop = (delta: number) => {
		const holder = new Instance("Frame");
		holder.Name = "BeamPowerPop";
		holder.BackgroundTransparency = 1;
		holder.AnchorPoint = new Vector2(0, 0.5);
		holder.Position = new UDim2(0.5, 125, 0, 40);
		holder.Size = UDim2.fromOffset(200, 40);
		const icon = powerCellIcon();
		icon.Size = UDim2.fromOffset(40, 40);
		icon.Parent = holder;
		const label = new Instance("TextLabel");
		label.BackgroundTransparency = 1;
		label.Position = UDim2.fromOffset(42, 0);
		label.Size = new UDim2(1, -42, 1, 0);
		label.TextXAlignment = Enum.TextXAlignment.Left;
		label.FontFace = uiFont(Enum.FontWeight.Heavy);
		label.TextSize = 20;
		label.TextColor3 = COLORS.beamPower;
		label.Text = `+${delta} Beam Power`;
		label.Parent = holder;
		const scale = new Instance("UIScale");
		scale.Scale = 0.6;
		scale.Parent = holder;
		holder.Parent = gui;
		const grow = TweenService.Create(scale, new TweenInfo(0.15, Enum.EasingStyle.Quad), { Scale: 1.15 });
		grow.Completed.Once(() => TweenService.Create(scale, new TweenInfo(0.07), { Scale: 1 }).Play());
		grow.Play();
		TweenService.Create(holder, new TweenInfo(0.9, Enum.EasingStyle.Quart), {
			Position: new UDim2(0.5, 125, 0, 0),
		}).Play();
		task.delay(0.65, () => {
			TweenService.Create(label, new TweenInfo(0.25), { TextTransparency: 1 }).Play();
			TweenService.Create(icon, new TweenInfo(0.25), { ImageTransparency: 1 }).Play();
		});
		task.delay(0.95, () => holder.Destroy());
	};

	player.GetAttributeChangedSignal(PLAYER_ATTR.beamPower).Connect(() => {
		const now = attrNumber(player, PLAYER_ATTR.beamPower);
		if (now > shown) pop(now - shown);
		shown = now;
	});
}
