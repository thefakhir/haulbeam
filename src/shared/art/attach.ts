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

/** The template for a key, waiting up to `timeout` seconds for the server to publish it. */
export function waitTemplate(key: ArtModelKey, timeout = 30): Model | undefined {
	const folder = ReplicatedStorage.WaitForChild(ART_FOLDER_NAME, timeout);
	const t = folder?.WaitForChild(key, timeout);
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
