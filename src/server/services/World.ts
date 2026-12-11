// Builds the world in code: a deck to stand on, a spawn point, the dock bay, the collision groups
// and (slice 3) the Capacitor Rig. Runs before any character loads.
import { Workspace } from "@rbxts/services";
import { DOCK_BAY_PART, PHYSICAL_WRECKS_FOLDER } from "shared/tow/contract";
import { CAPACITOR_RIG } from "shared/training/contract";
import { CENTRAL_BAY } from "shared/tow/bay";
import { BayVolume, CAPACITOR_RIG_POSITION } from "shared/towserver/rules";
import { CAPACITOR_RIG_ASSET, cloneTemplate } from "./BotBuilder";

/** Collision groups. Wrecks never collide with characters or each other, so a tow can't fling anyone. */
export const WRECK_GROUP = "HaulbeamWrecks";
export const CHARACTER_GROUP = "HaulbeamCharacters";
/** Invisible boxes under on-deck art: characters stand on them, towed wrecks pass through. */
export const ART_HITBOX_GROUP = "HaulbeamArtHitboxes";
const BAY_COLOR = Color3.fromRGB(0, 200, 255);

/**
 * The shared central dock bay (slice 1). Each plot also has its own bay (shared/tow/bay); the
 * server and client check the boxes from there. The DockBay parts only mark where they are: they
 * are invisible, because a see-through box around the bay read as a debug volume around the wreck
 * (the bay's pad, gate and deck lines show players where to dock).
 */
export const DOCK_BAY: BayVolume = CENTRAL_BAY;

/** An invisible marker part for a dock bay box. Never collides, never queried. */
export function bayMarker(bay: BayVolume, parent: Instance): Part {
	const c = bay.centre;
	const h = bay.halfSize;
	const marker = part(DOCK_BAY_PART, new Vector3(h.x * 2, h.y * 2, h.z * 2), new Vector3(c.x, c.y, c.z), BAY_COLOR, parent);
	marker.CanCollide = false;
	marker.CanQuery = false;
	marker.CanTouch = false;
	marker.CastShadow = false;
	marker.Transparency = 1;
	return marker;
}

function part(name: string, size: Vector3, position: Vector3, color: Color3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.Position = position;
	p.Color = color;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Parent = parent;
	return p;
}

export function buildWorld(): void {
	Workspace.RegisterCollisionGroup(WRECK_GROUP);
	Workspace.RegisterCollisionGroup(CHARACTER_GROUP);
	Workspace.CollisionGroupSetCollidable(WRECK_GROUP, CHARACTER_GROUP, false);
	Workspace.CollisionGroupSetCollidable(WRECK_GROUP, WRECK_GROUP, false);
	Workspace.RegisterCollisionGroup(ART_HITBOX_GROUP);
	Workspace.CollisionGroupSetCollidable(ART_HITBOX_GROUP, WRECK_GROUP, false);

	const world = new Instance("Folder");
	world.Name = "HaulbeamWorld";
	world.Parent = Workspace;

	part("Deck", new Vector3(160, 2, 260), new Vector3(0, -1, 50), Color3.fromRGB(40, 46, 58), world);

	const spawn = new Instance("SpawnLocation");
	spawn.Name = "Spawn";
	spawn.Anchored = true;
	spawn.Size = new Vector3(8, 1, 8);
	spawn.Position = new Vector3(0, 0.5, -10);
	spawn.Neutral = true;
	spawn.Duration = 0;
	spawn.Parent = world;

	bayMarker(DOCK_BAY, Workspace);

	const wrecks = new Instance("Folder");
	wrecks.Name = PHYSICAL_WRECKS_FOLDER;
	wrecks.Parent = Workspace;

	buildCapacitorRig();
}

/** The rig mesh's charge ring; renamed to Ring, the name the client pulses (CapacitorPrompt). */
const RIG_MESH_RING = "glow_charge_ring";

/**
 * The Capacitor Rig (slice 3): the uploaded capacitor_rig mesh once AssetLoader has it, otherwise
 * the primitive fallback. Facing the spawn. Boot builds it again when the art has loaded.
 */
export function buildCapacitorRig(): Model {
	Workspace.FindFirstChild(CAPACITOR_RIG)?.Destroy();
	const built = cloneTemplate(CAPACITOR_RIG_ASSET);
	const rig = built.model;
	rig.Name = CAPACITOR_RIG;
	const meshRing = rig.FindFirstChild(RIG_MESH_RING);
	if (meshRing) meshRing.Name = "Ring";
	rig.SetAttribute("TemplateSource", built.source);
	const p = CAPACITOR_RIG_POSITION;
	rig.PivotTo(new CFrame(p.x, p.y, p.z).mul(CFrame.Angles(0, math.rad(-60), 0)));
	rig.Parent = Workspace;
	return rig;
}
