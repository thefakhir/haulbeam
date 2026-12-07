// The Scrap icon: the pickup_scrap_cluster prop in a ViewportFrame, built locally from the
// primitive grammar's fallback spec (the restyled mesh arrives with slice 1b's asset ids).
import { buildScrapClusterSpec } from "@haulbeam/primitive-bot-grammar";

export function scrapIcon(): ViewportFrame {
	const frame = new Instance("ViewportFrame");
	frame.Name = "ScrapIcon";
	frame.BackgroundTransparency = 1;
	frame.Ambient = Color3.fromRGB(170, 170, 190);
	frame.LightColor = Color3.fromRGB(255, 255, 255);
	frame.LightDirection = new Vector3(-1, -1, -1);
	const model = new Instance("Model");
	for (const s of buildScrapClusterSpec()) {
		const p = new Instance("Part");
		p.Shape = s.shape === "ball" ? Enum.PartType.Ball : Enum.PartType.Block;
		p.Size = new Vector3(s.size.x, s.size.y, s.size.z);
		p.CFrame = new CFrame(s.offset.x, s.offset.y, s.offset.z).mul(
			CFrame.Angles(math.rad(s.rotationDeg.x), math.rad(s.rotationDeg.y), math.rad(s.rotationDeg.z)),
		);
		p.Color = Color3.fromHex(s.colorHex);
		p.Material = s.slot === "glow" ? Enum.Material.Neon : Enum.Material.SmoothPlastic;
		p.Anchored = true;
		p.Parent = model;
	}
	model.Parent = frame;
	const camera = new Instance("Camera");
	camera.FieldOfView = 30;
	camera.CFrame = CFrame.lookAt(new Vector3(2.2, 2.2, -3.2), new Vector3(0, 0.3, 0));
	camera.Parent = frame;
	frame.CurrentCamera = camera;
	return frame;
}
