// Roblox side of placing art, shared by the server and the client: clone a template from
// ReplicatedStorage.HaulbeamArt, scale it to a hitbox and weld it on. The pure maths (scale,
// centre, look pick) is in shared/art/fit.ts.
import { ReplicatedStorage } from "@rbxts/services";
import { ART_MODELS, ArtModelKey } from "shared/generated/art";
import { boundsCentre, fitScale } from "./fit";

/** Must match AssetLoader.ART_FOLDER (server). */
export const ART_FOLDER_NAME = "HaulbeamArt";
/** Name of the look model welded onto a hitbox part. */
export const LOOK_NAME = "Look";

/** Must match AssetLoader.ATTR_ART_READY (server): set once every model has a template. */
export const ATTR_ART_READY_NAME = "Ready";
/** The server gives a model this long to load before it falls back (AssetLoader). */
export const ART_LOAD_TIMEOUT_SECONDS = 45;

/**
 * The template for a key. Waits until the server marks the art folder Ready (every model has its
 * mesh or fallback), so the client never settles on a fallback the server is about to replace.
 * The default wait is longer than the server's load timeout plus some replication time.
 */
export function waitTemplate(key: ArtModelKey, timeout = ART_LOAD_TIMEOUT_SECONDS + 15): Model | undefined {
	const deadline = os.clock() + timeout;
	const folder = ReplicatedStorage.WaitForChild(ART_FOLDER_NAME, timeout);
	if (folder === undefined) return undefined;
	while (folder.GetAttribute(ATTR_ART_READY_NAME) !== true && os.clock() < deadline) task.wait(0.25);
	const t = folder.WaitForChild(key, math.max(deadline - os.clock(), 1));
	return t !== undefined && t.IsA("Model") ? t : undefined;
}

export function isFallback(template: Model): boolean {
	return template.GetAttribute("Fallback") === true;
}

/**
 * Clones the template, scales it to fit the hitbox (with a little overhang), centres it on the
 * hitbox and welds every part to it. The look is visual only: no collision, no mass, no queries.
 * Returns the look's parts, so a caller can hide them with LocalTransparencyModifier.
 */
export function attachLook(hitbox: BasePart, key: ArtModelKey, template: Model, slack = 1.3): BasePart[] {
	const model = ART_MODELS[key];
	const look = template.Clone();
	look.Name = LOOK_NAME;
	const scale = fitScale(model.boundsMin, model.boundsMax, { x: hitbox.Size.X, y: hitbox.Size.Y, z: hitbox.Size.Z }, slack);
	if (scale > 0 && math.abs(scale - 1) > 1e-3) look.ScaleTo(scale);
	const c = boundsCentre(model.boundsMin, model.boundsMax);
	look.PivotTo(hitbox.CFrame.mul(new CFrame(-c.x * scale, -c.y * scale, -c.z * scale)));
	const parts = new Array<BasePart>();
	for (const d of look.GetDescendants()) {
		if (!d.IsA("BasePart")) continue;
		d.Anchored = false;
		d.CanCollide = false;
		d.CanQuery = false;
		d.CanTouch = false;
		d.Massless = true;
		const weld = new Instance("WeldConstraint");
		weld.Part0 = hitbox;
		weld.Part1 = d;
		weld.Parent = d;
		parts.push(d);
	}
	look.Parent = hitbox;
	return parts;
}
