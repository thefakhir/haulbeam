// Bot portraits for the Registry grid and the reveal card (slice 7): a ViewportFrame holding a
// clone of the bot's mesh template from ReplicatedStorage.HaulbeamArt, seen through the art
// bible's fixed preview camera (shared/registry/view previewCamera). An unseen model is the same
// render tinted black: its silhouette.
//
// A portrait exists only when the mesh has loaded (not on its fallback box) and Lite mode is off;
// otherwise callers show the family emblem image, which is cheaper and always there. Portraits
// are built on demand for the visible page only and kept in a small cache by model and look, so
// paging back and forth does not clone again.
import { ReplicatedStorage } from "@rbxts/services";
import { ART_FOLDER_NAME } from "shared/art/attach";
import { imageUri } from "shared/art/loadPlan";
import { ModelId } from "shared/content/generatedCollection";
import { ART_IMAGES, ArtImageKey } from "shared/generated/art";
import { previewCamera } from "shared/registry/view";

/** AssetLoader marks templates that are its fallback box with Fallback = true. */
const FALLBACK_ATTR = "Fallback";
const SILHOUETTE = new Color3(0, 0, 0);
/** Most portraits kept: one page of five models, seen and silhouette, plus the reveal card. */
const CACHE_LIMIT = 12;

/** The loaded mesh template for a model, or undefined (not loaded yet, fallback, no id). */
function meshTemplate(model: ModelId): Model | undefined {
	const t = ReplicatedStorage.FindFirstChild(ART_FOLDER_NAME)?.FindFirstChild(model);
	return t !== undefined && t.IsA("Model") && t.GetAttribute(FALLBACK_ATTR) === false ? t : undefined;
}

/** True when a portrait can be built for the model now. */
export function canPortrait(model: ModelId): boolean {
	return meshTemplate(model) !== undefined;
}

/** A new ViewportFrame with the model, or undefined when its mesh is not loaded. Not cached. */
export function buildPortrait(model: ModelId, silhouette: boolean): ViewportFrame | undefined {
	const template = meshTemplate(model);
	if (template === undefined) return undefined;
	const vf = new Instance("ViewportFrame");
	vf.Name = `Portrait_${model}`;
	vf.BackgroundTransparency = 1;
	vf.Size = UDim2.fromScale(1, 1);
	vf.Ambient = Color3.fromRGB(120, 116, 140);
	vf.LightColor = Color3.fromRGB(255, 250, 240);
	vf.LightDirection = new Vector3(-1, -1, 0.6);
	if (silhouette) vf.ImageColor3 = SILHOUETTE;
	const clone = template.Clone();
	clone.PivotTo(new CFrame());
	clone.Parent = vf;
	// Fit the camera to the clone as it stands (template axes: +Y up, front facing -Z).
	const [box, size] = clone.GetBoundingBox();
	const half = size.div(2);
	const c = box.Position;
	const cam = previewCamera(
		{ x: c.X - half.X, y: c.Y - half.Y, z: c.Z - half.Z },
		{ x: c.X + half.X, y: c.Y + half.Y, z: c.Z + half.Z },
	);
	const camera = new Instance("Camera");
	camera.FieldOfView = cam.fieldOfView;
	camera.CFrame = CFrame.lookAt(
		new Vector3(cam.position.x, cam.position.y, cam.position.z),
		new Vector3(cam.target.x, cam.target.y, cam.target.z),
	);
	camera.Parent = vf;
	vf.CurrentCamera = camera;
	return vf;
}

/** The family emblem as an ImageLabel filling its parent, tinted black for a silhouette. */
export function emblemImage(family: string, silhouette: boolean): ImageLabel | undefined {
	const key = `emblem_${family}`;
	if (!(key in ART_IMAGES)) return undefined;
	const uri = imageUri(ART_IMAGES[key as ArtImageKey].assetId);
	if (uri === "") return undefined;
	const img = new Instance("ImageLabel");
	img.Name = "Emblem";
	img.BackgroundTransparency = 1;
	img.Size = UDim2.fromScale(1, 1);
	img.ScaleType = Enum.ScaleType.Fit;
	img.Image = uri;
	if (silhouette) img.ImageColor3 = SILHOUETTE;
	return img;
}

/** A small cache of portraits, keyed by model and look; the oldest is destroyed past the limit. */
export class PortraitCache {
	private readonly entries = new Map<string, ViewportFrame>();
	private readonly order = new Array<string>();

	/** A cached or new portrait, unparented from wherever it was; undefined if none can be built. */
	take(model: ModelId, silhouette: boolean): ViewportFrame | undefined {
		const key = `${model}|${silhouette}`;
		const hit = this.entries.get(key);
		if (hit !== undefined) {
			// Least recently used goes first: a hit moves to the back of the line.
			const at = this.order.indexOf(key);
			if (at >= 0) this.order.remove(at);
			this.order.push(key);
			hit.Parent = undefined;
			return hit;
		}
		const built = buildPortrait(model, silhouette);
		if (built === undefined) return undefined;
		this.entries.set(key, built);
		this.order.push(key);
		while (this.order.size() > CACHE_LIMIT) {
			const old = this.order.shift();
			if (old === undefined) break;
			this.entries.get(old)?.Destroy();
			this.entries.delete(old);
		}
		return built;
	}

	/** Lets go of every portrait (Lite mode turned on, or the art changed). */
	clear(): void {
		for (const [, vf] of this.entries) vf.Destroy();
		this.entries.clear();
		this.order.clear();
	}
}
