// A pickup prop shown in a ViewportFrame (the Scrap icon, the Beam Power cell). It shows the
// uploaded mesh (AssetLoader's template in ReplicatedStorage.HaulbeamArt) once it has loaded, and
// the primitive grammar's fallback spec until then or if the mesh is on its fallback.
import { ReplicatedStorage } from "@rbxts/services";
import { PartSpec } from "@haulbeam/primitive-bot-grammar";

const ART_FOLDER = "HaulbeamArt";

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

function primitiveModel(spec: ReadonlyArray<PartSpec>): Model {
	const model = new Instance("Model");
	for (const s of spec) partFor(s).Parent = model;
	return model;
}

/** A clone of the loaded mesh, or undefined while it is loading or on its fallback. */
function meshModel(artKey: string): Model | undefined {
	const t = ReplicatedStorage.FindFirstChild(ART_FOLDER)?.FindFirstChild(artKey);
	if (t === undefined || !t.IsA("Model") || t.GetAttribute("Fallback") !== false) return undefined;
	const m = t.Clone();
	m.PivotTo(new CFrame());
	return m;
}

/** Puts the model in the frame and points the camera at it, framed by its bounding box. */
function show(frame: ViewportFrame, camera: Camera, model: Model): void {
	frame.FindFirstChild("Prop")?.Destroy();
	model.Name = "Prop";
	model.Parent = frame;
	const [cf, size] = model.GetBoundingBox();
	const reach = math.max(size.X, size.Y, size.Z);
	const centre = cf.Position;
	camera.CFrame = CFrame.lookAt(centre.add(new Vector3(1.1, 1.1, -1.6).mul(reach * 1.45)), centre);
}

/** The prop `artKey` in a new ViewportFrame; `primitive` builds the fallback spec. */
export function propIcon(name: string, artKey: string, primitive: () => ReadonlyArray<PartSpec>): ViewportFrame {
	const frame = new Instance("ViewportFrame");
	frame.Name = name;
	frame.BackgroundTransparency = 1;
	frame.Ambient = Color3.fromRGB(170, 170, 190);
	frame.LightColor = Color3.fromRGB(255, 255, 255);
	frame.LightDirection = new Vector3(-1, -1, -1);
	const camera = new Instance("Camera");
	camera.FieldOfView = 30;
	camera.Parent = frame;
	frame.CurrentCamera = camera;

	const mesh = meshModel(artKey);
	show(frame, camera, mesh ?? primitiveModel(primitive()));
	if (mesh === undefined) {
		// Swap to the mesh when the art finishes loading (the folder may not exist yet).
		task.spawn(() => {
			const folder = ReplicatedStorage.WaitForChild(ART_FOLDER, 120);
			if (folder === undefined) return;
			while (folder.GetAttribute("Ready") !== true) folder.GetAttributeChangedSignal("Ready").Wait();
			const loaded = meshModel(artKey);
			if (loaded !== undefined && frame.Parent !== undefined) show(frame, camera, loaded);
		});
	}
	return frame;
}
