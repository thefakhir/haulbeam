// The airlock prop (slice 8) at the -Z end of the Dock Ring deck: a hull-metal frame with a
// sealed door, a status strip and a sign panel. Built in code from primitives in the bible's hull
// metals (no mesh yet; the Derelict Hull dressing replaces it with the daily slices). The door
// stays shut for everyone: what it shows (sealed, "Derelict opens Saturday", open) is per player,
// drawn by the client from the AirlockState attribute (client/ui/AirlockView). Its parts are in
// the art-hitbox group, so towed wrecks pass through and characters do not.
import { Workspace } from "@rbxts/services";
import { AIRLOCK_DOOR, AIRLOCK_FACING, AIRLOCK_MODEL, AIRLOCK_POSITION } from "shared/tutorial/airlock";
import { ART_HITBOX_GROUP } from "./World";

/** Bible 2.2 hull metals. */
const DARK_METAL = Color3.fromHex("#343A4E");
const MID_METAL = Color3.fromHex("#5C6680");
const SHADOW_METAL = Color3.fromHex("#1B1E2B");
const HAZARD = Color3.fromHex("#FFB02E");
const FRAME_THICKNESS = 2;
const DEPTH = 3;

/** Names the client looks for. */
export const AIRLOCK_PARTS = { door: "Door", strip: "StatusStrip", sign: "Sign" } as const;

function part(model: Model, name: string, size: Vector3, offset: CFrame, color: Color3, base: CFrame): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.CFrame = base.mul(offset);
	p.Color = color;
	p.Material = Enum.Material.SmoothPlastic;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.CollisionGroup = ART_HITBOX_GROUP;
	p.CastShadow = false;
	p.Parent = model;
	return p;
}

/** Builds the airlock once. Safe to call again: the old one is replaced. */
export function buildAirlock(): Model {
	Workspace.FindFirstChild(AIRLOCK_MODEL)?.Destroy();
	const model = new Instance("Model");
	model.Name = AIRLOCK_MODEL;
	const at = AIRLOCK_POSITION;
	const f = AIRLOCK_FACING;
	const base = CFrame.lookAt(new Vector3(at.x, at.y, at.z), new Vector3(at.x + f.x, at.y, at.z + f.z));
	const w = AIRLOCK_DOOR.width;
	const h = AIRLOCK_DOOR.height;
	const outerW = w + FRAME_THICKNESS * 2;

	// Frame: two posts and a lintel, then a header with a hazard stripe.
	part(model, "PostLeft", new Vector3(FRAME_THICKNESS, h, DEPTH), new CFrame(-(w + FRAME_THICKNESS) / 2, h / 2, 0), DARK_METAL, base);
	part(model, "PostRight", new Vector3(FRAME_THICKNESS, h, DEPTH), new CFrame((w + FRAME_THICKNESS) / 2, h / 2, 0), DARK_METAL, base);
	part(model, "Lintel", new Vector3(outerW, FRAME_THICKNESS, DEPTH), new CFrame(0, h + FRAME_THICKNESS / 2, 0), DARK_METAL, base);
	part(model, "Header", new Vector3(outerW, 4, DEPTH - 0.5), new CFrame(0, h + FRAME_THICKNESS + 2, 0), MID_METAL, base);
	part(model, "Hazard", new Vector3(outerW, 0.4, DEPTH - 0.4), new CFrame(0, h + FRAME_THICKNESS + 0.2, 0), HAZARD, base);
	// The door slab, set back in the frame; the status strip runs across it at chest height.
	const door = part(model, AIRLOCK_PARTS.door, new Vector3(w, h, 1), new CFrame(0, h / 2, 0.5), SHADOW_METAL, base);
	model.PrimaryPart = door;
	const strip = part(model, AIRLOCK_PARTS.strip, new Vector3(w - 1, 0.5, 0.2), new CFrame(0, h * 0.55, -0.15), HAZARD, base);
	strip.CanCollide = false;
	strip.CanQuery = false;
	strip.CanTouch = false;
	// The sign panel on the header's face; the client puts the per-player text on it.
	const sign = part(model, AIRLOCK_PARTS.sign, new Vector3(outerW - 1, 3.2, 0.2), new CFrame(0, h + FRAME_THICKNESS + 2, -(DEPTH - 0.5) / 2 - 0.1), SHADOW_METAL, base);
	sign.CanCollide = false;
	sign.CanQuery = false;
	sign.CanTouch = false;
	model.Parent = Workspace;
	return model;
}
