// Builds the world in code: a deck to stand on, a spawn point, the dock bay, the collision groups
// and (slice 3) the Capacitor Rig. Runs before any character loads.
import { Workspace } from "@rbxts/services";
import { TOW } from "shared/content/generated";
import { DOCK_BAY_PART, PHYSICAL_WRECKS_FOLDER } from "shared/tow/contract";
import { CAPACITOR_RIG } from "shared/training/contract";
import { BayVolume, CAPACITOR_RIG_POSITION, dockBay } from "shared/towserver/rules";
import { CAPACITOR_RIG_ASSET, cloneTemplate } from "./BotBuilder";

/** Collision groups. Wrecks never collide with characters or each other, so a tow can't fling anyone. */
export const WRECK_GROUP = "HaulbeamWrecks";
export const CHARACTER_GROUP = "HaulbeamCharacters";
/** Invisible boxes under on-deck art: characters stand on them, towed wrecks pass through. */
export const ART_HITBOX_GROUP = "HaulbeamArtHitboxes";

/** The dock bay the server checks against; the DockBay part the client checks has the same box. */
export const DOCK_BAY: BayVolume = dockBay(TOW.dockBayRadiusStuds);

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

	const c = DOCK_BAY.centre;
	const h = DOCK_BAY.halfSize;
	// Axis-aligned, so the server's box check and the client's part-box check agree.
	const bay = part(
		DOCK_BAY_PART,
		new Vector3(h.x * 2, h.y * 2, h.z * 2),
		new Vector3(c.x, c.y, c.z),
		Color3.fromRGB(0, 200, 255),
		Workspace,
	);
	bay.CanCollide = false;
	bay.CanQuery = false;
	bay.CanTouch = false;
	bay.Transparency = 0.85;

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
